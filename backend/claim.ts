export const kinds = ["高速费", "停车费", "油费", "电费"];
export const states = {
  pending: "待审核",
  rejected: "审核未通过",
  approved: "待付款",
  paid: "已付款",
};
export const actions = {
  submit: "提交报销",
  edit: "修改报销",
  resubmit: "重新提交",
  reject: "审核未通过",
  approve: "审核通过",
  pay: "已付款",
};
export type Status = keyof typeof states;
export type Decision = "approve" | "reject" | "pay";
export const labels = {
  kind: "费用类型",
  amount: "金额",
  day: "费用日期",
  plate: "车牌号",
  waybill: "运单号",
  receipt: "票据照片",
};
export type Fields = Record<keyof typeof labels, string>;
export const keys = Object.keys(labels) as (keyof Fields)[];
export interface Entry {
  delivered: boolean;
  payoutRef: string | null;
  version: number;
  action: keyof typeof actions;
  reason: string;
  time: string;
  actor: string;
  seen: boolean;
  snapshot: Fields & { extraReceipts?: string[] } & Partial<import("./duplicates.ts").BillNumbers>;
}
export interface Claim extends Fields {
  extraReceipts: string[];
  submittedDay: string;
  invoiceNo: string;
  paymentNo: string;
  risks?: import("./duplicates.ts").Risk[];
  scannedInvoice?: string;
  scannedPayment?: string;
  indexMissing?: boolean;
  id: string;
  version: number;
  name: string;
  owner: string;
  status: Status;
  history: Entry[];
}
export function validate(f: Fields) {
  const missing = keys.filter((k) => !f[k].trim()).map((k) => labels[k]);
  if (missing.length) return "请补齐：" + missing.join("、");
  if (!kinds.includes(f.kind)) return "请选择支持的费用类型";
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(f.amount) || Number(f.amount) <= 0) {
    return "请填写大于零的金额，最多七位整数、两位小数";
  }
  const d = new Date(f.day);
  if (
    !/^[1-9]\d{3}-\d\d-\d\d$/.test(f.day) || !Number.isFinite(d.getTime()) ||
    d.toISOString().slice(0, 10) !== f.day
  ) return "请填写有效费用日期";
  if (f.plate.length > 20 || f.waybill.length > 64 || /[\p{Cc}]/u.test(f.plate + f.waybill)) {
    return "请检查车牌号（最多20字）与运单号（最多64字）";
  }
  return "";
}
