import { type Fields, kinds, labels } from "../../backend/claim.ts";

export const prompt =
  "只提取一笔费用的 kind（高速费、油费、停车费、电费之一）、amount（元，不带单位）、day（YYYY-MM-DD）、plate（车牌号）、waybill（运单号）、invoiceNo（发票号码字符串）、paymentNo（支付流水号字符串）。若有多笔费用，返回 multiple: true，不拼接不同费用的字段。";

type Draft = Partial<Fields>;
type Analysis = { fields: Draft; multiple: boolean; warnings: string[] };
const supported = ["kind", "amount", "day", "plate", "waybill"] as const;
const categoryPatterns: Record<string, RegExp> = {
  高速费: /高速|过路费?|通行费|ETC/i,
  停车费: /停车/,
  油费: /油费|加油|汽油|柴油/,
  电费: /电费|充电/,
};
const platePattern =
  /[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼使领][A-Z][·.]?[A-Z0-9]{5,6}/gi;
const billPattern =
  /(?:运\s*单\s*号?|(?<!交易|支付|订单)单\s*号)\s*[:#]?\s*([a-z0-9_-]+(?:\.[a-z0-9_-]+)*)/gi;
const datePattern = /(20\d\d)\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})日?/g;

function parseSource(input: string, today: Date): Analysis {
  // A Chinese comma separates clauses, even when the next amount has three digits.
  const text = input.replaceAll("，", "、").normalize("NFKC").replace(/\s+/g, " ").trim();
  const fields: Draft = {};
  // Keep digit boundaries even when OCR inserts spaces between Chinese characters.
  const remaining = text.replace(billPattern, (_, id) => {
    fields.waybill ??= id;
    return " ";
  })
    .replace(platePattern, (id) => {
      fields.plate ??= id;
      return " ";
    })
    .replace(datePattern, (_, year, month, day) => {
      fields.day ??= [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
      return " ";
    });
  if (!fields.day && /今天|昨天|前天/.test(text)) {
    const d = new Date(today);
    d.setDate(d.getDate() - (text.includes("前天") ? 2 : text.includes("昨天") ? 1 : 0));
    fields.day = [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0"),
    ].join("-");
  }
  const normalized = remaining.replace(/(?<=[\u4e00-\u9fff]) (?=[\u4e00-\u9fff])/g, "")
    .replace(/(?<=\d)\s*[·.]\s*(?=\d{1,2}(?!\d))/g, ".");
  const types = kinds.filter((k) => categoryPatterns[k].test(normalized));
  const amounts: string[] = [];
  // Consume a whole monetary token once, including its optional prefix and suffix.
  const money =
    /(实付|总计|金额|合计|高速费|停车费|油费|电费|¥)?\s*[:：]?\s*¥?\s*(?<![a-zA-Z0-9.·\-])(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?(?![\d.·]|,\d{3})\s*(元|块)?/g;
  for (const m of normalized.matchAll(money)) {
    const [token, prefix, integer, decimal, unit] = m;
    if (!unit && !prefix && !token.includes("¥")) continue;
    if (
      kinds.includes(prefix) && !unit &&
      /^[年月日升度公里号]/.test(normalized.slice(m.index + token.length))
    ) continue;
    amounts.push(integer.replaceAll(",", "") + (decimal ?? ""));
  }
  const multiple = types.length > 1 || amounts.length > 1 ||
    /(?:两|二|多|[2-9]|\d{2,})笔/.test(normalized) ||
    /\d\s*(?:\+|、|和|及|加上|另付)\s*¥?\s*\d+(?:\.\d+)?\s*[元块]/.test(normalized);
  if (multiple) return { fields: {}, multiple: true, warnings: [] };
  if (types.length) fields.kind = types[0];
  if (amounts.length) fields.amount = amounts[0];
  return { fields, multiple: false, warnings: [] };
}

export function mergeFields(current: Draft, incoming: Draft, source: string) {
  const delta: Draft = {}, warnings: string[] = [];
  for (const k of supported) {
    const next = incoming[k], old = current[k];
    if (!next) continue;
    if (!old) {
      delta[k] = next;
      continue;
    }
    const matches = k === "amount"
      ? Number(old) === Number(next)
      : old.trim().toUpperCase() === next.trim().toUpperCase();
    if (!matches) {
      warnings.push(labels[k] + "不一致（" + source + "：" + next + "，当前：" + old + "）");
    }
  }
  return { delta, warnings };
}

export function analyze(
  input: string,
  result: Record<string, unknown> | null,
  today = new Date(),
): Analysis {
  const raw = parseSource(input, today);
  const ocr = parseSource(typeof result?.text === "string" ? result.text : "", today);
  if (raw.multiple || ocr.multiple || result?.multiple === true) {
    return { multiple: true, fields: {}, warnings: [] };
  }
  const model: Draft = {};
  for (const k of supported) {
    const v = result?.[k];
    if (
      (typeof v === "string" || typeof v === "number") && String(v).trim() &&
      (k !== "kind" || kinds.includes(String(v)))
    ) model[k] = String(v).trim();
  }
  const fields = raw.fields, warnings: string[] = [];
  for (const source of [ocr.fields, model]) {
    const diff = mergeFields(fields, source, "识别结果");
    Object.assign(fields, diff.delta);
    warnings.push(...diff.warnings);
  }
  return { fields, multiple: false, warnings };
}

export function extract(
  input: string,
  result: Record<string, unknown> | null,
  today = new Date(),
): Draft {
  return analyze(input, result, today).fields;
}
