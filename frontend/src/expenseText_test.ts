import { parseExpense } from "./expenseText.ts";
Deno.test("跨年、金额、车牌和运单分开识别", () => {
  const r = parseExpense("昨天停车费35.50元 车牌京A12345 运单号：yd-123", new Date(2026, 0, 1));
  if (
    r.kind !== "停车费" || r.day !== "2025-12-31" || r.amount !== "35.50" ||
    r.plate !== "京A12345" || r.waybill !== "YD-123"
  ) throw Error("识别失败");
});
Deno.test("不猜测金额、无效日期或多笔费用", () => {
  const r = parseExpense("2026年2月30日 电费 运单号12345");
  if (r.day || r.amount || Object.keys(parseExpense("油费30元 高速费15元")).length) {
    throw Error("误填");
  }
});
