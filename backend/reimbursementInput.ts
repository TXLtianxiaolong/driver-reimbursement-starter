import { HttpError } from "../local/http.ts";

export const paymentMethods = ["银行", "微信", "支付宝"] as const;
export const expenseTypes = ["高速费", "停车费", "油费", "电费"] as const;
export const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export interface ExpenseInput {
  plateNumber: string;
  shipmentNumber: string | null;
  noShipment: boolean;
  expenseType: typeof expenseTypes[number];
  amount: string;
  expenseDate: string;
  receiptNumber: string | null;
  paymentMethod: typeof paymentMethods[number];
  payeeName: string;
  payeeAccount: string;
  attachmentIds: string[];
}

interface FieldError {
  itemIndex?: number;
  field: string;
  message: string;
}

function text(
  source: Record<string, unknown>,
  field: string,
  label: string,
  maximum: number,
  errors: FieldError[],
  itemIndex?: number,
  required = true,
): string | null {
  const value = source[field];
  if (value === undefined || value === null) {
    if (required) errors.push({ itemIndex, field, message: `请填写${label}。` });
    return null;
  }
  if (typeof value !== "string") {
    errors.push({ itemIndex, field, message: `${label}应为文本。` });
    return null;
  }
  const result = value.trim();
  if (required && !result) errors.push({ itemIndex, field, message: `请填写${label}。` });
  if (result.length > maximum) {
    errors.push({ itemIndex, field, message: `${label}最多 ${maximum} 个字符。` });
  }
  return result || null;
}

export function normalizeAmount(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  const source = String(value).trim();
  if (!source || source.length > 40 || !/^\d+(?:\.\d{1,2})?$/.test(source)) return null;
  const [integerPart, fractionPart = ""] = source.split(".");
  const integer = integerPart.replace(/^0+(?=\d)/, "");
  if (integer.length > 16) return null;
  if (integer === "0" && Number(fractionPart) === 0) return null;
  return `${integer}.${fractionPart.padEnd(2, "0")}`;
}

export function validExpenseDate(value: unknown): value is string {
  if (typeof value !== "string" || !datePattern.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function expenseItem(value: unknown, itemIndex?: number): ExpenseInput {
  const errors: FieldError[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "费用项格式无效。", {
      fields: [{ itemIndex, field: "item", message: "费用项应为对象。" }],
    });
  }
  const source = value as Record<string, unknown>;
  const plateNumber = text(source, "plateNumber", "车牌号", 32, errors, itemIndex);
  const shipmentNumber = text(source, "shipmentNumber", "运单号", 64, errors, itemIndex, false);
  const noShipment = source.noShipment ?? false;
  if (typeof noShipment !== "boolean") {
    errors.push({ itemIndex, field: "noShipment", message: "不关联运单标记应为布尔值。" });
  }
  if (noShipment === true && shipmentNumber) {
    errors.push({
      itemIndex,
      field: "shipmentNumber",
      message: "勾选不关联运单后不能填写运单号。",
    });
  }
  if (noShipment === false && !shipmentNumber) {
    errors.push({ itemIndex, field: "shipmentNumber", message: "请填写运单号或勾选不关联运单。" });
  }

  const rawType = source.expenseType;
  if (
    typeof rawType !== "string" || !expenseTypes.includes(rawType as typeof expenseTypes[number])
  ) {
    errors.push({ itemIndex, field: "expenseType", message: "请选择高速费、停车费、油费或电费。" });
  }
  const amount = normalizeAmount(source.amount);
  if (!amount) {
    errors.push({ itemIndex, field: "amount", message: "金额应大于零且最多两位小数。" });
  }
  if (!validExpenseDate(source.expenseDate)) {
    errors.push({ itemIndex, field: "expenseDate", message: "费用日期应为有效的 YYYY-MM-DD。" });
  }
  const receiptNumber = text(source, "receiptNumber", "票号", 128, errors, itemIndex, false);
  const rawMethod = source.paymentMethod;
  if (
    typeof rawMethod !== "string" ||
    !paymentMethods.includes(rawMethod as typeof paymentMethods[number])
  ) {
    errors.push({ itemIndex, field: "paymentMethod", message: "请选择银行、微信或支付宝。" });
  }
  const payeeName = text(source, "payeeName", "收款人姓名", 80, errors, itemIndex);
  const payeeAccount = text(source, "payeeAccount", "收款账号", 128, errors, itemIndex);

  const rawAttachments = source.attachmentIds;
  const attachmentIds: string[] = [];
  if (!Array.isArray(rawAttachments) || rawAttachments.length < 1 || rawAttachments.length > 5) {
    errors.push({ itemIndex, field: "attachmentIds", message: "每单请选择 1 到 5 张票据照片。" });
  } else {
    for (const id of rawAttachments) {
      if (typeof id !== "string" || !uuidPattern.test(id)) {
        errors.push({ itemIndex, field: "attachmentIds", message: "票据照片标识无效。" });
        break;
      }
      if (attachmentIds.includes(id)) {
        errors.push({ itemIndex, field: "attachmentIds", message: "同一照片不能在单内重复关联。" });
        break;
      }
      attachmentIds.push(id);
    }
  }
  if (errors.length) {
    throw new HttpError(400, "请检查费用信息并补齐必填项。", { fields: errors });
  }
  return {
    plateNumber: plateNumber!,
    shipmentNumber: noShipment === true ? null : shipmentNumber,
    noShipment: noShipment as boolean,
    expenseType: rawType as ExpenseInput["expenseType"],
    amount: amount!,
    expenseDate: source.expenseDate as string,
    receiptNumber,
    paymentMethod: rawMethod as ExpenseInput["paymentMethod"],
    payeeName: payeeName!,
    payeeAccount: payeeAccount!,
    attachmentIds,
  };
}

export function parseExpenseItems(value: unknown): ExpenseInput[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new HttpError(400, "至少提交一笔费用。", {
      fields: [{ field: "items", message: "费用项不能为空。" }],
    });
  }
  const fields: FieldError[] = [];
  const items: ExpenseInput[] = [];
  for (const [index, item] of value.entries()) {
    try {
      items.push(expenseItem(item, index));
    } catch (error) {
      if (!(error instanceof HttpError) || !Array.isArray(error.details.fields)) throw error;
      fields.push(...error.details.fields as FieldError[]);
    }
  }
  if (fields.length) {
    throw new HttpError(400, "请检查费用信息并补齐必填项。", { fields });
  }
  return items;
}

export function parseSingleExpense(value: unknown): ExpenseInput {
  return expenseItem(value);
}

export function parseSubmissionId(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 128) {
    throw new HttpError(400, "submissionId 应为 1 到 128 个字符。");
  }
  return value.trim();
}

export function parseVersion(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 2_147_483_647) {
    throw new HttpError(400, "请携带有效的报销单版本号。");
  }
  return value as number;
}

export function sameExpense(a: ExpenseInput, b: ExpenseInput): boolean {
  return a.expenseType === b.expenseType && a.expenseDate === b.expenseDate &&
    a.amount === b.amount &&
    (a.shipmentNumber === null || b.shipmentNumber === null ||
      a.shipmentNumber === b.shipmentNumber);
}
