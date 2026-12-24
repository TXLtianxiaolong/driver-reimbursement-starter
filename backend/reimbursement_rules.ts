export const REIMBURSEMENT_CATEGORIES = [
  "fuel",
  "toll",
  "maintenance",
  "parking",
  "lodging",
  "other",
] as const;

export type ReimbursementCategory = (typeof REIMBURSEMENT_CATEGORIES)[number];

export const REIMBURSEMENT_STATUSES = [
  "draft",
  "submitted",
  "approved",
  "rejected",
  "paid",
] as const;

export type ReimbursementStatus = (typeof REIMBURSEMENT_STATUSES)[number];

export type ReviewDecision = "approve" | "reject" | "mark_paid";

export type ReimbursementAction =
  | "create_draft"
  | "submit"
  | "update"
  | "withdraw"
  | "approve"
  | "reject"
  | "mark_paid";

export interface ReimbursementInput {
  category: ReimbursementCategory;
  amountCents: number;
  expenseDate: string;
  vehiclePlate: string;
  routeDesc: string;
  merchant: string;
  invoiceNo: string;
  notes: string;
  attachmentIds: string[];
  submit: boolean;
}

export interface DuplicateCandidate {
  id: string;
  ownerSubject: string;
  status: ReimbursementStatus;
  invoiceNo: string;
  expenseDate: string;
  amountCents: number;
}

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function isValidCategory(value: unknown): value is ReimbursementCategory {
  return typeof value === "string" &&
    (REIMBURSEMENT_CATEGORIES as readonly string[]).includes(value);
}

function readOptionalText(
  raw: Record<string, unknown>,
  field: string,
  label: string,
  maxLength: number,
): string {
  const value = raw[field];
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new Error(`${label}格式不正确。`);
  const trimmed = value.trim();
  if (trimmed.length > maxLength) throw new Error(`${label}最多 ${maxLength} 个字符。`);
  return trimmed;
}

function numberToDecimalString(value: number): string {
  const str = String(value);
  if (!/[eE]/.test(str)) {
    return str;
  }
  const [mantissa, expPart] = str.split(/[eE]/);
  const exponent = Number(expPart);
  const negative = mantissa.startsWith("-");
  const unsigned = negative ? mantissa.slice(1) : mantissa;
  const [intPart, fracPart = ""] = unsigned.split(".");
  const digits = intPart + fracPart;
  const decimalPos = intPart.length + exponent;
  let result: string;
  if (decimalPos <= 0) {
    result = `0.${"0".repeat(-decimalPos)}${digits}`;
  } else if (decimalPos >= digits.length) {
    result = `${digits}${"0".repeat(decimalPos - digits.length)}`;
  } else {
    result = `${digits.slice(0, decimalPos)}.${digits.slice(decimalPos)}`;
  }
  return negative ? `-${result}` : result;
}

function parseDecimalStringToCents(cleaned: string): number {
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    throw new Error("报销金额格式不正确，最多保留两位小数。");
  }
  const [yuan, fen = ""] = cleaned.split(".");
  const cents = Number(yuan) * 100 + Number(fen.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents < 1 || cents > 100_000_000) {
    throw new Error("报销金额需在 0.01 元到 1,000,000 元之间。");
  }
  return cents;
}

export function parseAmountToCents(value: unknown): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("请输入有效的报销金额。");
    if (value <= 0) {
      throw new Error("报销金额需在 0.01 元到 1,000,000 元之间。");
    }
    return parseDecimalStringToCents(numberToDecimalString(value));
  }
  if (typeof value === "string") {
    const cleaned = value.trim().replace(/^[¥￥]/, "").replace(/,/g, "");
    return parseDecimalStringToCents(cleaned);
  }
  throw new Error("请输入有效的报销金额。");
}

function isRealCalendarDate(dateString: string): boolean {
  if (!datePattern.test(dateString)) return false;
  const [year, month, day] = dateString.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day;
}

export function validateReimbursementInput(
  raw: Record<string, unknown>,
): ReimbursementInput {
  if (!isValidCategory(raw.category)) {
    throw new Error("请选择有效的费用类型。");
  }
  let amountCents: number;
  if (raw.amountCents !== undefined && raw.amountCents !== null) {
    if (typeof raw.amountCents !== "number" || !Number.isInteger(raw.amountCents)) {
      throw new Error("报销金额格式不正确，需为整数分。");
    }
    if (raw.amountCents < 1 || raw.amountCents > 100_000_000) {
      throw new Error("报销金额需在 0.01 元到 1,000,000 元之间。");
    }
    amountCents = raw.amountCents;
  } else {
    amountCents = parseAmountToCents(raw.amount);
  }

  if (typeof raw.expenseDate !== "string" || !isRealCalendarDate(raw.expenseDate.trim())) {
    throw new Error("请选择有效的消费日期（YYYY-MM-DD）。");
  }
  const expenseDate = raw.expenseDate.trim();
  const vehiclePlate = readOptionalText(raw, "vehiclePlate", "车牌号", 32).toUpperCase();
  const routeDesc = readOptionalText(raw, "routeDesc", "行程或线路说明", 120);
  const merchant = readOptionalText(raw, "merchant", "商户或开票方", 120);
  const invoiceNo = readOptionalText(raw, "invoiceNo", "发票号", 64).toUpperCase();
  const notes = readOptionalText(raw, "notes", "备注说明", 500);

  let attachmentIds: string[] = [];
  if (raw.attachmentIds !== undefined) {
    if (!Array.isArray(raw.attachmentIds) || raw.attachmentIds.length > 6) {
      throw new Error("单笔报销最多上传 6 张票据附件。");
    }
    const seen = new Set<string>();
    attachmentIds = [];
    for (const item of raw.attachmentIds) {
      if (typeof item !== "string" || !uuidPattern.test(item)) {
        throw new Error("票据附件标识无效。");
      }
      const normalized = item.toLowerCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        attachmentIds.push(normalized);
      }
    }
  }

  const submit = raw.submit === true;
  return {
    category: raw.category,
    amountCents,
    expenseDate,
    vehiclePlate,
    routeDesc,
    merchant,
    invoiceNo,
    notes,
    attachmentIds,
    submit,
  };
}

export function nextStatusForReview(
  current: ReimbursementStatus,
  decision: ReviewDecision,
): ReimbursementStatus | null {
  if (decision === "approve" && current === "submitted") return "approved";
  if (decision === "reject" && current === "submitted") return "rejected";
  if (decision === "mark_paid" && current === "approved") return "paid";
  return null;
}

export function detectDuplicateWarnings(
  items: readonly DuplicateCandidate[],
): Map<string, string> {
  const warnings = new Map<string, string>();
  const active = items.filter((item) => item.status !== "draft");

  for (const item of active) {
    if (item.invoiceNo) {
      const sameInvoice = active.some(
        (other) => other.id !== item.id && other.invoiceNo === item.invoiceNo,
      );
      if (sameInvoice) {
        warnings.set(item.id, `疑似重复：存在相同发票号（${item.invoiceNo}）的报销记录`);
        continue;
      }
    }
    const sameDayAmount = active.some(
      (other) =>
        other.id !== item.id &&
        other.ownerSubject === item.ownerSubject &&
        other.expenseDate === item.expenseDate &&
        other.amountCents === item.amountCents,
    );
    if (sameDayAmount) {
      warnings.set(item.id, "疑似重复：同一司机当日存在相同金额的报销单");
    }
  }
  return warnings;
}
