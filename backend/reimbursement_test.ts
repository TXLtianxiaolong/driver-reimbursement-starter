import { deepStrictEqual, match, ok, strictEqual, throws } from "node:assert/strict";
import { HttpError } from "../local/http.ts";
import {
  type ExpenseInput,
  normalizeAmount,
  parseExpenseItems,
  parseSingleExpense,
  parseSubmissionId,
  parseVersion,
  sameExpense,
  validExpenseDate,
} from "./reimbursementInput.ts";

const attachmentId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function item(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    plateNumber: "沪A12345",
    shipmentNumber: "0012",
    noShipment: false,
    expenseType: "高速费",
    amount: "85",
    expenseDate: "2026-12-24",
    receiptNumber: "P-001",
    paymentMethod: "银行",
    payeeName: "测试司机",
    payeeAccount: "TEST-ACCOUNT",
    attachmentIds: [attachmentId],
    ...overrides,
  };
}

function assertInputError(overrides: Record<string, unknown>, pattern: RegExp): void {
  let error: unknown;
  try {
    parseSingleExpense(item(overrides));
  } catch (cause) {
    error = cause;
  }
  ok(error instanceof HttpError);
  match(JSON.stringify(error.details.fields), pattern);
}

Deno.test("金额统一为两位小数并拒绝非正数、过多小数和溢出", () => {
  strictEqual(normalizeAmount("85"), "85.00");
  strictEqual(normalizeAmount(85.1), "85.10");
  strictEqual(normalizeAmount("00085.09"), "85.09");
  strictEqual(normalizeAmount("0.01"), "0.01");
  for (const value of [0, "0.00", "-1", "1.234", "1e2", "abc", "99999999999999999"]) {
    strictEqual(normalizeAmount(value), null);
  }
});

Deno.test("费用日期校验真实自然日", () => {
  strictEqual(validExpenseDate("2024-02-29"), true);
  strictEqual(validExpenseDate("2023-02-29"), false);
  strictEqual(validExpenseDate("2026-12-24"), true);
  strictEqual(validExpenseDate("2026-12-24T00:00:00Z"), false);
});

Deno.test("费用项保留运单号前导零并支持显式不关联运单", () => {
  const parsed = parseSingleExpense(item());
  strictEqual(parsed.shipmentNumber, "0012");
  strictEqual(parsed.amount, "85.00");
  const unlinked = parseSingleExpense(item({ shipmentNumber: "", noShipment: true }));
  strictEqual(unlinked.shipmentNumber, null);
  strictEqual(unlinked.noShipment, true);
  assertInputError({ noShipment: true }, /不能填写运单号/u);
  assertInputError({ shipmentNumber: "  " }, /勾选不关联运单/u);
});

Deno.test("批次校验返回具体卡片和字段且不允许部分通过", () => {
  let error: unknown;
  try {
    parseExpenseItems([
      item(),
      item({ amount: "0", plateNumber: "", attachmentIds: [] }),
    ]);
  } catch (cause) {
    error = cause;
  }
  ok(error instanceof HttpError);
  strictEqual(error.status, 400);
  const fields = error.details.fields as { itemIndex: number; field: string }[];
  deepStrictEqual(
    fields.map((field) => [field.itemIndex, field.field]),
    [[1, "plateNumber"], [1, "amount"], [1, "attachmentIds"]],
  );
});

Deno.test("每单照片限制为 1 到 5 张且不能单内重复", () => {
  assertInputError({ attachmentIds: [] }, /1 到 5 张/u);
  assertInputError({ attachmentIds: [attachmentId, attachmentId] }, /不能.*重复关联/u);
  assertInputError({ attachmentIds: Array(6).fill(attachmentId) }, /1 到 5 张/u);
});

Deno.test("重复规则覆盖四要素和运单号双方存在条件", () => {
  const first = parseSingleExpense(item());
  const base: ExpenseInput = { ...first };
  strictEqual(sameExpense(base, { ...first, amount: "85.00" }), true);
  strictEqual(sameExpense(base, { ...first, expenseType: "油费" }), false);
  strictEqual(sameExpense(base, { ...first, expenseDate: "2026-12-23" }), false);
  strictEqual(sameExpense(base, { ...first, amount: "85.01" }), false);
  strictEqual(sameExpense(base, { ...first, shipmentNumber: "0013" }), false);
  strictEqual(sameExpense(base, { ...first, shipmentNumber: null, noShipment: true }), true);
  strictEqual(
    sameExpense(
      { ...first, shipmentNumber: null, noShipment: true },
      { ...first, shipmentNumber: "0013" },
    ),
    true,
  );
});

Deno.test("版本号和提交标识使用严格边界", () => {
  strictEqual(parseVersion(1), 1);
  for (const value of [0, -1, 1.2, "1", null, 2_147_483_648]) {
    throws(() => parseVersion(value), /版本号/u);
  }
  strictEqual(parseSubmissionId("  batch-001  "), "batch-001");
  throws(() => parseSubmissionId("  "), /submissionId/u);
  throws(() => parseSubmissionId("x".repeat(129)), /submissionId/u);
});

Deno.test("无效收款方式与缺失收款字段返回明确错误", () => {
  for (
    const [field, value] of [
      ["paymentMethod", "现金"],
      ["payeeName", " "],
      ["payeeAccount", ""],
    ]
  ) {
    let error: unknown;
    try {
      parseSingleExpense(item({ [field]: value }));
    } catch (cause) {
      error = cause;
    }
    ok(error instanceof HttpError);
    match((error.details.fields as { message: string }[])[0].message, /收款|银行/u);
  }
});
