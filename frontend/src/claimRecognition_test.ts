import { strictEqual } from "node:assert";
import { recognizedExpenseDate } from "./claimRecognition.ts";

Deno.test("保留票据日期并拒绝文字识别补出的年份", () => {
  strictEqual(recognizedExpenseDate("12月20日", "2023-12-20", "2026-12-20"), "2026-12-20");
  strictEqual(recognizedExpenseDate("12月20日", "2023-12-20", null), undefined);
});

Deno.test("没有可用票据日期时使用文字中明确且有效的日期", () => {
  strictEqual(recognizedExpenseDate("2026 年 3 月 5 日", "2026-03-05", "2026-02-30"), "2026-03-05");
  strictEqual(recognizedExpenseDate("2026/3/5", "2026-03-06", null), undefined);
});
