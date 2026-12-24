export const types = ["高速费", "停车费", "油费", "电费"];
export const states = ["待审核", "审核未通过", "待付款", "已付款"];
export const labels = {
  kind: "费用类型",
  amount: "金额",
  date: "费用日期",
  plate: "车牌号",
  waybill: "运单号",
  files: "凭证照片",
};
export type Draft = {
  kind: string;
  amount: string;
  date: string;
  plate: string;
  waybill: string;
  files: string[];
};
export const empty: Draft = { kind: "", amount: "", date: "", plate: "", waybill: "", files: [] };
export type Entry = { action: string; reason: string; at: string; actor: string; snapshot: Draft };
export type Claim = {
  id: string;
  owner: string;
  name: string;
  status: string;
  version: number;
  data: Draft;
  events: Entry[];
};
export function missing(d: Draft) {
  const valid = {
    kind: types.includes(d.kind),
    amount: /^\d{1,9}(\.\d{1,2})?$/.test(d.amount) && Number(d.amount) > 0,
    date: /^\d{4}-\d\d-\d\d$/.test(d.date) && Number.isFinite(Date.parse(d.date)) &&
      new Date(d.date).toISOString().startsWith(d.date),
    plate: /^[\p{L}\d·-]{4,12}$/u.test(d.plate),
    waybill: /^[\w-]{1,64}$/.test(d.waybill),
    files: d.files.length > 0,
  };
  return (Object.keys(labels) as (keyof Draft)[]).filter((k) => !valid[k]);
}
export const money = (d: Draft) => Number(d.amount).toFixed(2);
