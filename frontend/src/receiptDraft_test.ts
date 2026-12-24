import { ReceiptDraft } from "./receiptDraft.ts";
function eq(actual: string, expected: string) {
  if (actual !== expected) throw Error("期望 " + expected + "，实际 " + actual);
}
Deno.test("95 元高速票不串入其他类型，手填值独立恢复，删除票据撤销自动填入", () => {
  const d = new ReceiptDraft();
  const files = ["toll"];
  d.scan("toll", { kind: "高速费", amount: "95", date: "2026-12-24" }, "");
  eq(d.resolve(files).amount, "95");
  for (const k of ["停车费", "油费", "电费"]) {
    d.edit("kind", k);
    eq(d.resolve(files).amount, "");
  }
  d.edit("amount", "11.50");
  d.edit("plate", "沪A12345");
  d.edit("kind", "高速费");
  eq(d.resolve(files).amount, "95");
  d.remove("toll");
  eq(d.resolve([]).amount, "");
  eq(d.resolve([]).date, "");
  eq(d.resolve([]).plate, "沪A12345");
  d.edit("kind", "电费");
  eq(d.resolve([]).amount, "11.50");
});
Deno.test("换票和迟到的结果按票据与类型隔离", () => {
  const d = new ReceiptDraft();
  d.edit("kind", "停车费");
  d.resolve([]);
  d.edit("amount", "20");
  d.scan("toll", { kind: "高速费", amount: "95" }, "停车费");
  eq(d.resolve(["toll"]).amount, "20");
  d.edit("kind", "高速费");
  eq(d.resolve(["toll"]).amount, "95");
  d.scan("b", { kind: "高速费", amount: "55" }, "高速费");
  d.remove("toll");
  eq(d.resolve(["b"]).amount, "55");
  d.edit("amount", "60");
  d.remove("b");
  eq(d.resolve([]).amount, "60");
});
Deno.test("先填金额再选类别以及修改原单", () => {
  const d = new ReceiptDraft();
  d.edit("amount", "30");
  d.edit("kind", "油费");
  const original = d.resolve(["x"]);
  eq(original.amount, "30");
  const next = new ReceiptDraft(original);
  next.edit("kind", "停车费");
  eq(next.resolve(["x"]).amount, "");
  next.edit("kind", "油费");
  eq(next.resolve(["x"]).amount, "30");
});
