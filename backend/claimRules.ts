export const categories = ["高速费", "停车费", "油费/电费", "维修费", "住宿费", "餐费", "其他费用"];
export const states = { pending: "待审核", approved: "待付款", paid: "已付款", rejected: "已拒绝" };
export type Status = keyof typeof states;
export const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export class InvalidClaim extends Error {}
export function field(value: unknown, label: string, required = false, max = 120) {
  if (value == null) value = "";
  if (typeof value !== "string" || value.includes("\0") || value.trim().length > max) {
    throw new InvalidClaim(label + "格式错误或超过" + max + "字");
  }
  const result = value.trim();
  if (required && !result) throw new InvalidClaim("请填写" + label);
  return result;
}
export function normalize(b: Record<string, unknown>) {
  const category = field(b.category, "费用类型", true);
  if (!categories.includes(category)) throw new InvalidClaim("费用类型无效");
  const amount = field(b.amount, "金额", true);
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(amount)) {
    throw new InvalidClaim("请输入正数金额，最多两位小数");
  }
  const [yuan, fen = ""] = amount.split(".");
  const cents = Number(yuan) * 100 + Number(fen.padEnd(2, "0"));
  if (!cents) throw new InvalidClaim("金额须大于零");
  const spent = field(b.spent, "发生日期", true);
  if (
    !/^(?!0000)\d{4}-\d\d-\d\d$/.test(spent) || !Number.isFinite(Date.parse(spent)) ||
    new Date(spent).toISOString().slice(0, 10) !== spent
  ) {
    throw new InvalidClaim("请选择有效日期");
  }
  const files = b.files;
  if (
    !Array.isArray(files) || files.some((f) => typeof f !== "string" || !uuid.test(f)) ||
    new Set(files).size !== files.length
  ) {
    throw new InvalidClaim("凭证列表无效");
  }
  const purpose = field(b.purpose, "费用用途", category === "其他费用", 500);
  const missing = field(b.missing, "无票原因", b.noReceipt === true, 500);
  if (b.noReceipt === true ? files.length : !files.length || missing) {
    throw new InvalidClaim("请上传凭证或选择无票并填写原因");
  }
  const source = field(b.source, "来源单号");
  if (source && !uuid.test(source)) throw new InvalidClaim("来源单号无效");
  return {
    category,
    cents,
    spent,
    claimant: field(b.claimant, "报销人", true),
    plate: field(b.plate, "车牌"),
    waybill: field(b.waybill, "运单号") || null,
    purpose,
    missing: missing || null,
    source: source || null,
    files: files as string[],
  };
}
