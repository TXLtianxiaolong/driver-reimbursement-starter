import { type Draft, labels, missing, types } from "../../shared.ts";
export function day(n = 0) {
  const t = new Date();
  t.setDate(t.getDate() - n);
  return new Date(+t - t.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
export function instructions(d: Draft) {
  return "今天" + day() +
    "。仅识别这一笔司机费用的明确字段，kind必须为高速费/停车费/油费/电费之一，amount实际支付金额数字，date为YYYY-MM-DD费用日期，plate中国车牌号，waybill运单号字符串保留前导零(不是交易号、发票号)。未提到时间就省略date，禁止把今天当作默认费用日期。不猜测、不补默认值。多笔返回multiple:true。当前缺少" +
    missing(d).map((k) => labels[k]).join("、");
}
export function extract(message: string, r: Record<string, unknown> | null, d: Draft) {
  const s = (message || String(r?.ocr ?? "")).replace(/[：:]/g, " ").trim();
  const out: Partial<Omit<Draft, "files">> = {};
  for (const k of ["kind", "date", "amount", "waybill", "plate"] as const) {
    const v = r?.[k];
    if (typeof v === "string" || typeof v === "number") out[k] = String(v).trim();
  }
  if (
    message &&
    !/(今天|昨天|前天|昨日|今日|上周|星期|礼拜|本周|日期|[年月日号]前|\d[月年/.-]\d|\d[日号])/.test(
      s,
    )
  ) delete out.date;
  if (message && /^(?:运单(?:号|编号)?|车牌号?)\s*(?:是|为|改为|改成)?\s*[\p{L}0-9_-]+$/u.test(s)) {
    delete out.amount;
    delete out.date;
  }
  const found = types.filter((_, i) =>
    [/高速|通行费|过路费/, /停车|parking/i, /油费|加油|汽油|柴油/, /充电|电费/][i].test(s)
  );
  if (message) {
    if (!found.length && !/(收费站|道路|通行|ETC|泊车|充电桩|油站|燃油|过桥)/i.test(s)) {
      delete out.kind;
    }
    if (out.plate && !s.toUpperCase().replace(/\s/g, "").includes(out.plate.toUpperCase())) {
      delete out.plate;
    }
    if (out.waybill && !s.includes(out.waybill)) delete out.waybill;
    if (
      out.amount && !/[元块钱费￥¥]|金额|支付|付款|实付|改为|改成|花了/.test(s) &&
      !/^\d+(\.\d+)?$/.test(s)
    ) delete out.amount;
  }
  if (found.length === 1) out.kind = found[0];
  if (out.kind && !types.includes(out.kind)) delete out.kind;
  const amt =
    s.match(/(?:金额|实付|合计|金额改成|金额改为|￥|¥|CNY|Total)\s*([\d]+(?:\.\d+)?)(?![\d.])/i)
      ?.[1] ??
      s.match(/(\d+(?:\.\d+)?)\s*[元块]/)?.[1] ??
      s.match(/(?:停车费|高速费|油费|电费)\s*(\d+(?:\.\d+)?)(?![\d年月日-])/)?.[1];
  if (amt) out.amount = amt;
  const date = s.match(/(?:(20\d\d)[年/.-])?(\d{1,2})[月/.-](\d{1,2})(?:日|号)?(?!\d)/);
  if (date && !/^\d+\.\d+$/.test(date[0])) {
    out.date = [date[1] || day().slice(0, 4), date[2].padStart(2, "0"), date[3].padStart(2, "0")]
      .join("-");
  }
  if (/今天|昨天|前天/.test(s)) out.date = day(s.includes("前天") ? 2 : s.includes("昨天") ? 1 : 0);
  const plate = s.toUpperCase().match(
    /[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼使领][A-Z][A-Z0-9]{5,6}/,
  )?.[0];
  if (plate) out.plate = plate;
  const way = s.match(/运单(?:号|编号)?(?:是|为|改成|改为)?\s*([A-Za-z0-9_-]+)/)?.[1];
  if (way) out.waybill = way;
  const need = missing(d).filter((k) => k !== "files");
  if (need.length === 1 && message) {
    if (need[0] === "waybill" && /^[\w-]+$/.test(s)) {
      return { fields: { waybill: s }, multiple: false };
    }
    if (need[0] === "amount" && /^\d+(\.\d+)?$/.test(s)) {
      return { fields: { amount: s }, multiple: false };
    }
  }
  return { fields: out, multiple: found.length > 1 || r?.multiple === true };
}
