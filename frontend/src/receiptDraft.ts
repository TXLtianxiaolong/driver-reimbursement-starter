import { type Draft, empty, missing } from "../../shared.ts";
export type Field = Exclude<keyof Draft, "files">;
export type Values = Partial<Record<Field, string>>;
export function receiptValues(values: Values): Values {
  const result: Values = {};
  for (const k of Object.keys(values) as Field[]) {
    const v = values[k]?.trim();
    if (v && !missing({ ...empty, [k]: v }).includes(k)) result[k] = v;
  }
  return result;
}
// Only the currently displayed category and its amount are serialized into a claim.
export class ReceiptDraft {
  private manual: Values = {};
  private amounts = new Map<string, string>();
  private receipts = new Map<string, Values>();
  private initial: Values = {};
  private selected = "";
  constructor(saved?: Draft) {
    if (saved) {
      this.selected = saved.kind;
      this.initial = {
        kind: saved.kind,
        date: saved.date,
        plate: saved.plate,
        waybill: saved.waybill,
        amount: saved.amount,
      };
    }
  }
  edit(k: Field, value: string) {
    if (k === "amount") this.amounts.set(this.selected, value);
    else this.manual[k] = value;
  }
  scan(id: string, values: Values, kindAtUpload: string) {
    const fields = receiptValues(values);
    // An unclassified amount can only be assigned to the category active at upload.
    if (!fields.kind && fields.amount && kindAtUpload) fields.kind = kindAtUpload;
    this.receipts.set(id, fields);
  }
  remove(id: string) {
    this.receipts.delete(id);
  }
  resolve(files: string[]): Draft {
    const sources = [this.initial, ...files.map((id) => this.receipts.get(id) ?? {})];
    const read = (key: Field) => this.manual[key] ?? sources.find((s) => s[key])?.[key] ?? "";
    let kind = read("kind");
    if (!kind && this.selected && this.amounts.has(this.selected)) kind = this.selected;
    if (kind && !this.selected && this.amounts.has("")) {
      this.amounts.set(kind, this.amounts.get("")!);
      this.amounts.delete("");
    }
    for (const receipt of this.receipts.values()) {
      if (!receipt.kind && receipt.amount && kind) receipt.kind = kind;
    }
    this.selected = kind;
    const amount = this.amounts.get(kind) ??
      sources.find((s) => (s.kind ?? "") === kind && s.amount)?.amount ?? "";
    return {
      kind,
      amount,
      date: read("date"),
      plate: read("plate"),
      waybill: read("waybill"),
      files,
    };
  }
}
