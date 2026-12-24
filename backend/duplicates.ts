import type { Status } from "./claim.ts";
export type BillNumbers = { invoiceNo: string; paymentNo: string };
export type Risk = { id: string; reasons: string[] };
export function normalizeNo(v: string) {
  return v.normalize("NFKC").replace(/[\s-]/g, "").toUpperCase();
}
export function billNumbers(text: string, model?: Record<string, unknown> | null): BillNumbers {
  const lines = text.normalize("NFKC").toUpperCase().split(/[\n,，;；。]/);
  function pick(name: string, label: RegExp) {
    const value = model?.[name];
    if (typeof value === "string" && /^[A-Z0-9]{6,64}$/.test(normalizeNo(value))) {
      return normalizeNo(value);
    }
    for (const line of lines) {
      const match = line.replace(/\s/g, "").match(label);
      if (!match) continue;
      const code = normalizeNo(match[1]);
      if (/^[A-Z0-9]{6,64}$/.test(code) && /\d/.test(code)) return code;
    }
    return "";
  }
  return {
    invoiceNo: pick("invoiceNo", /发票(?:号码|号)[:#]?([A-Z0-9-]+)/),
    paymentNo: pick(
      "paymentNo",
      /(?:支付流水号|交易流水号|流水号|支付单号|交易单号|交易号|支付订单号)[:#]?([A-Z0-9-]+)/,
    ),
  };
}

export type Evidence = BillNumbers & {
  status: Status;
  id: string;
  owner: string;
  kind: string;
  day: string;
  waybill: string;
  amount: string;
  receipt: string;
  digest: string | null;
  scannedInvoice: string | null;
  scannedPayment: string | null;
  similar: { receipt: string; reason: string }[] | null;
};

// Group only current claims. A change of receipt automatically drops obsolete matches.
export function findRisks(rows: Evidence[], candidate?: Evidence) {
  const indexes = new Map<string, Evidence[]>();
  const links = new Map<string, Map<string, Set<string>>>();
  function link(a: Evidence, b: Evidence, reason: string) {
    if (a.id === b.id) return;
    // A rejected claim is excluded for its owner, including finance's same-owner
    // comparisons. Cross-driver evidence stays visible only to finance.
    if (a.owner === b.owner && (a.status === "rejected" || b.status === "rejected")) return;
    for (const [source, target] of [[a, b], [b, a]]) {
      if (!links.has(source.id)) links.set(source.id, new Map());
      const group = links.get(source.id)!;
      if (!group.has(target.id)) group.set(target.id, new Set());
      group.get(target.id)!.add(reason);
    }
  }
  function index(row: Evidence, category: string, value: string | null, reason: string) {
    if (!value) return;
    const key = category + ":" + value;
    const group = indexes.get(key) ?? [];
    for (const other of group) link(row, other, reason);
    if (!candidate || candidate.id === row.id) group.push(row);
    indexes.set(key, group);
  }
  const byReceipt = new Map<string, Evidence[]>();
  for (
    const row of candidate
      ? [candidate, ...rows.filter((r) => r.owner === candidate.owner && r.id !== candidate.id)]
      : rows
  ) {
    index(
      row,
      "business",
      JSON.stringify([row.owner, row.kind, row.day, row.waybill, Number(row.amount)]),
      "类型、日期、运单号及金额相同",
    );
    index(row, "image", row.digest || row.receipt, "票据图片相同");
    for (const n of new Set([row.invoiceNo, row.scannedInvoice])) {
      index(row, "invoice", n && normalizeNo(n), "发票号码相同");
    }
    for (const n of new Set([row.paymentNo, row.scannedPayment])) {
      index(row, "payment", n && normalizeNo(n), "支付流水号相同");
    }
    const list = byReceipt.get(row.receipt) ?? [];
    list.push(row);
    byReceipt.set(row.receipt, list);
  }
  for (const row of candidate ? [candidate] : rows) {
    for (const related of row.similar ?? []) {
      for (const target of byReceipt.get(related.receipt) ?? []) link(row, target, related.reason);
    }
  }
  return (id: string): Risk[] =>
    Array.from(links.get(id) ?? [], ([id, reasons]) => ({ id, reasons: [...reasons] }));
}
