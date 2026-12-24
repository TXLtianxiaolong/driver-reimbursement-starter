export const expenseTypes = [
  { value: "highway", label: "高速费" },
  { value: "parking", label: "停车费" },
  { value: "fuel", label: "油费" },
  { value: "electricity", label: "电费" },
] as const;

export type ExpenseType = (typeof expenseTypes)[number]["value"];

export const reimbursementStatuses = [
  "pending_review",
  "rejected",
  "approved",
  "paid",
] as const;

export type ReimbursementStatus = (typeof reimbursementStatuses)[number];

export const expenseTypeLabels: Record<ExpenseType, string> = {
  highway: "高速费",
  parking: "停车费",
  fuel: "油费",
  electricity: "电费",
};

export const statusLabels: Record<ReimbursementStatus, string> = {
  pending_review: "待审核",
  rejected: "审核未通过",
  approved: "待付款",
  paid: "已付款",
};

export type EventAction =
  | "submitted"
  | "edited"
  | "resubmitted"
  | "approved"
  | "rejected"
  | "paid";

export const eventLabels: Record<EventAction, string> = {
  submitted: "提交报销单",
  edited: "修改报销单",
  resubmitted: "重新提交报销单",
  approved: "审核通过",
  rejected: "审核不通过",
  paid: "标记已付款",
};

export interface ReimbursementDraft {
  expenseType: string;
  amount: string;
  expenseDate: string;
  reimburserName: string;
  plateNumber: string;
  waybillNumber: string;
  receiptAttachmentId: string;
}

export interface NormalizedReimbursement {
  expenseType: ExpenseType;
  amount: string;
  expenseDate: string;
  reimburserName: string;
  plateNumber: string;
  waybillNumber: string;
  receiptAttachmentId: string;
}

export interface ValidationIssue {
  field: keyof ReimbursementDraft;
  message: string;
}

export type ValidationResult =
  | { ok: true; value: NormalizedReimbursement }
  | { ok: false; missing: string[]; issues: ValidationIssue[] };

export const emptyDraft: ReimbursementDraft = {
  expenseType: "",
  amount: "",
  expenseDate: "",
  reimburserName: "",
  plateNumber: "",
  waybillNumber: "",
  receiptAttachmentId: "",
};

const fieldLabels: Record<keyof ReimbursementDraft, string> = {
  expenseType: "费用类型",
  amount: "金额",
  expenseDate: "费用日期",
  reimburserName: "报销人",
  plateNumber: "车牌号",
  waybillNumber: "运单号",
  receiptAttachmentId: "票据照片",
};

const draftFields = Object.keys(fieldLabels) as (keyof ReimbursementDraft)[];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const controlCharacters = /[\p{Cc}]/u;

export function hasControlCharacters(value: unknown): boolean {
  return typeof value === "string" && controlCharacters.test(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function compact(value: unknown): string {
  return text(value).replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim();
}

export function normalizeDate(value: unknown): string | null {
  const raw = text(value);
  const match = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(raw);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return null;
  return `${match[1]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function normalizeAmount(value: unknown): string | null {
  const raw = (typeof value === "number" ? String(value) : text(value))
    .replace(/[,，\s]/g, "")
    .replace(/^[¥￥]/, "")
    .replace(/元$/, "");
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(raw)) return null;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 9_999_999_999.99) return null;
  return amount.toFixed(2);
}

export function validateReimbursement(
  input: Partial<Record<keyof ReimbursementDraft, unknown>>,
): ValidationResult {
  const draft = Object.fromEntries(
    draftFields.map((field) => [field, text(input[field])]),
  ) as unknown as ReimbursementDraft;
  const missing: string[] = [];
  const issues: ValidationIssue[] = [];

  for (const field of draftFields) {
    if (hasControlCharacters(input[field])) {
      issues.push({ field, message: `${fieldLabels[field]}不能包含控制字符。` });
    }
  }

  if (!draft.expenseType) missing.push(fieldLabels.expenseType);
  else if (!expenseTypes.some((type) => type.value === draft.expenseType)) {
    issues.push({ field: "expenseType", message: "费用类型只能选择高速费、停车费、油费或电费。" });
  }

  let amount = "";
  if (!draft.amount) missing.push(fieldLabels.amount);
  else {
    const normalized = normalizeAmount(draft.amount);
    if (normalized) amount = normalized;
    else issues.push({ field: "amount", message: "金额应为大于 0 且最多两位小数的数字。" });
  }

  let expenseDate = "";
  if (!draft.expenseDate) missing.push(fieldLabels.expenseDate);
  else {
    const normalized = normalizeDate(draft.expenseDate);
    if (normalized) expenseDate = normalized;
    else issues.push({ field: "expenseDate", message: "费用日期应为有效的 YYYY-MM-DD 日期。" });
  }

  const reimburserName = compact(draft.reimburserName);
  if (!reimburserName) missing.push(fieldLabels.reimburserName);
  else if (reimburserName.length > 50) {
    issues.push({ field: "reimburserName", message: "报销人最多 50 个字符。" });
  }

  const plateNumber = compact(draft.plateNumber).toUpperCase();
  if (!plateNumber) missing.push(fieldLabels.plateNumber);
  else if (plateNumber.length > 20) {
    issues.push({ field: "plateNumber", message: "车牌号最多 20 个字符。" });
  }

  const waybillNumber = compact(draft.waybillNumber);
  if (!waybillNumber) missing.push(fieldLabels.waybillNumber);
  else if (waybillNumber.length > 50) {
    issues.push({ field: "waybillNumber", message: "运单号最多 50 个字符。" });
  }

  if (!draft.receiptAttachmentId) missing.push(fieldLabels.receiptAttachmentId);
  else if (!uuid.test(draft.receiptAttachmentId)) {
    issues.push({ field: "receiptAttachmentId", message: "票据照片无效，请重新上传。" });
  }

  if (missing.length > 0 || issues.length > 0) return { ok: false, missing, issues };
  return {
    ok: true,
    value: {
      expenseType: draft.expenseType as ExpenseType,
      amount,
      expenseDate,
      reimburserName,
      plateNumber,
      waybillNumber,
      receiptAttachmentId: draft.receiptAttachmentId,
    },
  };
}

export function validationMessage(result: Extract<ValidationResult, { ok: false }>): string {
  const parts: string[] = [];
  if (result.missing.length > 0) parts.push(`缺少必填项：${result.missing.join("、")}。`);
  for (const issue of result.issues) parts.push(issue.message);
  return parts.join(" ");
}

export const recognitionInstructions = [
  "从费用信息或票据中提取以下字段，只返回一个 JSON 对象，无法确认的字段省略：",
  "expenseType（只能是 highway 高速费、parking 停车费、fuel 油费、electricity 电费之一）、",
  "amount（数字，单位元）、expenseDate（YYYY-MM-DD）、reimburserName（报销人）、",
  "plateNumber（车牌号）、waybillNumber（运单号）。",
].join("");

const expenseTypeAliases = new Map<string, ExpenseType>([
  ["highway", "highway"],
  ["toll", "highway"],
  ["高速费", "highway"],
  ["高速", "highway"],
  ["过路费", "highway"],
  ["停车费", "parking"],
  ["parking", "parking"],
  ["停车", "parking"],
  ["油费", "fuel"],
  ["fuel", "fuel"],
  ["加油费", "fuel"],
  ["燃油费", "fuel"],
  ["电费", "electricity"],
  ["electricity", "electricity"],
  ["electric", "electricity"],
  ["充电费", "electricity"],
  ["充电", "electricity"],
]);

function pick(raw: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = raw[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

export function mapRecognition(
  raw: Record<string, unknown> | null | undefined,
): Partial<ReimbursementDraft> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Partial<ReimbursementDraft> = {};

  const typeValue = pick(raw, ["expenseType", "expense_type", "费用类型", "类型", "type"]);
  if (typeof typeValue === "string") {
    const mapped = expenseTypeAliases.get(typeValue.trim().toLowerCase());
    if (mapped) result.expenseType = mapped;
  }

  const amountValue = pick(raw, ["amount", "金额", "总金额", "费用金额"]);
  const amount = normalizeAmount(amountValue);
  if (amount) result.amount = amount;

  const dateValue = pick(raw, ["expenseDate", "expense_date", "费用日期", "日期", "date"]);
  const date = normalizeDate(dateValue);
  if (date) result.expenseDate = date;

  const reimburser = pick(raw, ["reimburserName", "reimburser", "报销人", "报销人姓名", "name"]);
  if (typeof reimburser === "string") {
    const value = compact(reimburser);
    if (value && value.length <= 50) result.reimburserName = value;
  }

  const plate = pick(raw, ["plateNumber", "plate_number", "plate", "车牌号", "车牌"]);
  if (typeof plate === "string") {
    const value = compact(plate).toUpperCase();
    if (value && value.length <= 20) result.plateNumber = value;
  }

  const waybill = pick(raw, ["waybillNumber", "waybill_number", "waybill", "运单号", "运单"]);
  if (typeof waybill === "string") {
    const value = compact(waybill);
    if (value && value.length <= 50) result.waybillNumber = value;
  }

  return result;
}

export interface ReimbursementRecord {
  id: string;
  driverSubject: string;
  driverUsername: string;
  driverDisplayName: string;
  expenseType: ExpenseType;
  amount: string;
  expenseDate: string;
  reimburserName: string;
  plateNumber: string;
  waybillNumber: string;
  receiptAttachmentId: string;
  receiptFilename: string;
  receiptContentType: string;
  receiptSize: number;
  status: ReimbursementStatus;
  rejectionReason: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  submittedAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  paidAt: string | null;
  paidBy: string | null;
}

export interface ReimbursementEvent {
  id: string;
  action: EventAction;
  actorSubject: string;
  actorDisplayName: string;
  reason: string | null;
  createdAt: string;
}

export interface DuplicateCandidate {
  id: string;
  expenseType: ExpenseType;
  amount: string;
  expenseDate: string;
  waybillNumber: string;
  plateNumber: string;
  status: ReimbursementStatus;
  submittedAt: string;
}

export interface ReimbursementListResponse {
  items: ReimbursementRecord[];
  counts: Record<ReimbursementStatus, number>;
  total: number;
  page: number;
  pageSize: number;
}

export interface NotificationItem {
  id: string;
  reimbursementId: string;
  kind: "approved" | "rejected" | "paid";
  message: string;
  readAt: string | null;
  createdAt: string;
}
