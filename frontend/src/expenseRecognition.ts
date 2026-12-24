import { expenseTypeOptions, type RecognitionResult } from "./api.ts";

export const labels = {
  expenseType: "费用类型",
  amount: "金额",
  expenseDate: "费用日期",
  plateNumber: "车牌号",
  shipmentNumber: "运单号",
  receiptNumber: "票号",
};
type Field = keyof typeof labels;
type Candidate = Partial<Record<Field, string>>;
export type Conflict = { field: Field; text: string; image: string };

export function instructions(now = new Date()) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(now);
  return `今天是北京时间 ${today}。按原文顺序逐笔提取实际费用，不把合计当作另一笔费用。返回 {"items":[{"expenseType":"高速费","amount":"85.00","expenseDate":"YYYY-MM-DD","plateNumber":"车牌","shipmentNumber":"运单号","receiptNumber":"票号"}]}。费用类型仅限高速费、停车费、油费、电费，过路费归高速费，加油归油费。日期只取费用发生日，转换今天、昨天等相对日期。金额单位为元，编号保留前导零。省略不确定字段，不推测日期或编号，不提取收款信息。`;
}

function candidates(result: RecognitionResult | null): Candidate[] {
  if (!Array.isArray(result?.items)) return [];
  const rows: Candidate[] = [];
  for (const row of result.items) {
    if (!row || typeof row !== "object") continue;
    const item: Candidate = {};
    for (const field of Object.keys(labels) as Field[]) {
      const raw = row[field];
      const value = typeof raw === "string"
        ? raw.trim()
        : field === "amount" && typeof raw === "number"
        ? String(raw)
        : "";
      if (!value) continue;
      if (field === "expenseType" && !expenseTypeOptions.some((t) => t === value)) continue;
      if (field === "amount" && !/^\d+(?:\.\d{1,2})?$/.test(value)) continue;
      if (field === "expenseDate" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) continue;
      item[field] = value;
    }
    if (Object.keys(item).length) rows.push(item);
  }
  return rows;
}

export function recognizeExpenses(text: RecognitionResult | null, image: RecognitionResult | null) {
  const typed = candidates(text), photos = candidates(image);
  // Prefer matching type and amount over position when the receipt lists items in a different order.
  const pairs = new Map<Candidate, Candidate>();
  for (const keys of [["expenseType", "amount"], ["amount"], ["expenseType"], []] as Field[][]) {
    for (const row of typed) {
      if (pairs.has(row)) continue;
      const index = photos.findIndex((photo) =>
        keys.every((k) => row[k] && equal(k, row[k]!, photo[k]))
      );
      if (index !== -1) pairs.set(row, photos.splice(index, 1)[0]);
    }
  }
  const items = typed.map((row) => {
    const photo = pairs.get(row);
    const conflicts: Conflict[] = [];
    const fields = { ...photo, ...row };
    for (const field of Object.keys(labels) as Field[]) {
      const a = row[field], b = photo?.[field];
      if (a && b && !equal(field, a, b)) {
        conflicts.push({ field, text: a, image: b });
        delete fields[field];
      }
    }
    return { fields, conflicts, fromImage: !!photo };
  });
  for (const fields of photos) items.push({ fields, conflicts: [], fromImage: true });
  return items;
}
function equal(field: Field, a: string, b?: string) {
  return field === "amount" ? Number(a) === Number(b) : a === b;
}
