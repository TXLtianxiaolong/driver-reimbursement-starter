import {
  detectDuplicateWarnings,
  nextStatusForReview,
  parseAmountToCents,
  validateReimbursementInput,
} from "./reimbursement_rules.ts";

function assertEquals<T>(actual: T, expected: T): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertThrowsChinese(fn: () => unknown, expectedMessagePart?: string): void {
  let threw = false;
  let actualValue: unknown;
  try {
    actualValue = fn();
  } catch (error) {
    threw = true;
    const message = error instanceof Error ? error.message : String(error);
    if (!/[\u4e00-\u9fff]/.test(message)) {
      throw new Error(`Expected Chinese error message, got ${JSON.stringify(message)}`);
    }
    if (expectedMessagePart && !message.includes(expectedMessagePart)) {
      throw new Error(
        `Expected error message to include ${JSON.stringify(expectedMessagePart)}, got ${JSON.stringify(message)}`,
      );
    }
  }
  if (!threw) {
    throw new Error(
      `Expected function to throw, but it returned ${JSON.stringify(actualValue)}`,
    );
  }
}

function makeBaseInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    category: "fuel",
    amount: "42.85",
    expenseDate: "2026-12-24",
    vehiclePlate: "沪A88291",
    routeDesc: "上海 → 南京",
    merchant: "中石化",
    invoiceNo: "INV-001",
    notes: "备注",
    attachmentIds: [],
    submit: false,
    ...overrides,
  };
}

Deno.test("parseAmountToCents handles currency strings, numbers, and scientific notation accurately", () => {
  assertEquals(parseAmountToCents("385.5"), 38550);
  assertEquals(parseAmountToCents("¥1,280.05"), 128005);
  assertEquals(parseAmountToCents(0.01), 1);
  assertEquals(parseAmountToCents("0.01"), 1);
  assertEquals(parseAmountToCents(42.85), 4285);
  assertEquals(parseAmountToCents("42.85"), 4285);
  assertEquals(parseAmountToCents(1000000), 100000000);
  assertEquals(parseAmountToCents("1000000"), 100000000);
  assertEquals(parseAmountToCents(1e-2), 1);
  assertEquals(parseAmountToCents(1e6), 100000000);
  assertEquals(parseAmountToCents(19.99), 1999);
  assertEquals(parseAmountToCents(1.15), 115);
  assertEquals(parseAmountToCents(0.29), 29);
});

Deno.test("parseAmountToCents rejects out-of-range, >2 decimal, scientific sub-cent, and invalid values", () => {
  const invalidValues: unknown[] = [
    0,
    "0",
    -5,
    "-5",
    1000000.01,
    "1000000.01",
    12.345,
    "12.345",
    0.001,
    "0.001",
    1e-7,
    1e21,
    "abc",
    Number.NaN,
    "NaN",
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    "Infinity",
    null,
    undefined,
  ];
  for (const value of invalidValues) {
    assertThrowsChinese(() => parseAmountToCents(value));
  }
  assertThrowsChinese(() => parseAmountToCents(12.345), "两位小数");
  assertThrowsChinese(() => parseAmountToCents(0.001), "两位小数");
  assertThrowsChinese(() => parseAmountToCents(1e-7), "两位小数");
});

Deno.test("validateReimbursementInput validates amountCents strictly without falling back to amount", () => {
  assertEquals(
    validateReimbursementInput(makeBaseInput({ amountCents: 1, amount: undefined })).amountCents,
    1,
  );
  assertEquals(
    validateReimbursementInput(makeBaseInput({ amountCents: 100_000_000, amount: undefined }))
      .amountCents,
    100_000_000,
  );
  assertEquals(
    validateReimbursementInput(makeBaseInput({ amountCents: undefined, amount: 42.85 })).amountCents,
    4285,
  );
  assertEquals(
    validateReimbursementInput(makeBaseInput({ amountCents: null, amount: "0.01" })).amountCents,
    1,
  );

  for (
    const invalidCents of [
      0,
      -1,
      100_000_001,
      12.345,
      1.5,
      "100",
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]
  ) {
    assertThrowsChinese(() =>
      validateReimbursementInput(makeBaseInput({ amountCents: invalidCents, amount: "10.00" }))
    );
  }
});

Deno.test("validateReimbursementInput rejects invalid calendar dates and accepts valid leap dates", () => {
  assertEquals(
    validateReimbursementInput(makeBaseInput({ expenseDate: "2024-02-29" })).expenseDate,
    "2024-02-29",
  );
  for (
    const invalidDate of ["2026-02-29", "2026-13-01", "2026-00-10", "2026-04-31", "2026/12/24"]
  ) {
    assertThrowsChinese(
      () => validateReimbursementInput(makeBaseInput({ expenseDate: invalidDate })),
      "消费日期",
    );
  }
});

Deno.test("validateReimbursementInput enforces max text lengths for all optional fields", () => {
  const cases: Array<{ field: string; maxLength: number; label: string }> = [
    { field: "vehiclePlate", maxLength: 32, label: "车牌号" },
    { field: "routeDesc", maxLength: 120, label: "行程或线路说明" },
    { field: "merchant", maxLength: 120, label: "商户或开票方" },
    { field: "invoiceNo", maxLength: 64, label: "发票号" },
    { field: "notes", maxLength: 500, label: "备注说明" },
  ];

  for (const { field, maxLength, label } of cases) {
    const atLimit = "A".repeat(maxLength);
    const result = validateReimbursementInput(makeBaseInput({ [field]: atLimit }));
    assertEquals(result[field as keyof typeof result], atLimit);

    const overLimit = "A".repeat(maxLength + 1);
    assertThrowsChinese(
      () => validateReimbursementInput(makeBaseInput({ [field]: overLimit })),
      `${label}最多 ${maxLength} 个字符`,
    );
  }
});

Deno.test("validateReimbursementInput allows 6 attachments and rejects 7 attachments", () => {
  const sixIds = Array.from(
    { length: 6 },
    (_, i) => `11111111-2222-3333-4444-55555555555${i}`,
  );
  assertEquals(
    validateReimbursementInput(makeBaseInput({ attachmentIds: sixIds })).attachmentIds,
    sixIds,
  );

  const sevenIds = [...sixIds, "11111111-2222-3333-4444-555555555556"];
  assertThrowsChinese(
    () => validateReimbursementInput(makeBaseInput({ attachmentIds: sevenIds })),
    "最多上传 6 张",
  );
});

Deno.test("validateReimbursementInput normalizes plate, invoice, and deduplicates attachments", () => {
  const id = "11111111-2222-3333-4444-555555555555";
  const result = validateReimbursementInput({
    category: "fuel",
    amount: "428.50",
    expenseDate: "2026-12-24",
    vehiclePlate: " 沪a88291 ",
    routeDesc: "上海 → 南京",
    merchant: "中石化",
    invoiceNo: " inv-001 ",
    notes: "备注",
    attachmentIds: [id, id.toUpperCase()],
    submit: true,
  });
  assertEquals(result.amountCents, 42850);
  assertEquals(result.vehiclePlate, "沪A88291");
  assertEquals(result.invoiceNo, "INV-001");
  assertEquals(result.attachmentIds, [id]);
  assertEquals(result.submit, true);
});

Deno.test("nextStatusForReview enforces valid review transitions", () => {
  assertEquals(nextStatusForReview("submitted", "approve"), "approved");
  assertEquals(nextStatusForReview("submitted", "reject"), "rejected");
  assertEquals(nextStatusForReview("approved", "mark_paid"), "paid");
  assertEquals(nextStatusForReview("submitted", "mark_paid"), null);
  assertEquals(nextStatusForReview("paid", "reject"), null);
  assertEquals(nextStatusForReview("draft", "approve"), null);
});

Deno.test("detectDuplicateWarnings flags duplicate invoice numbers and same-day same-amount claims", () => {
  const warnings = detectDuplicateWarnings([
    {
      id: "1",
      ownerSubject: "user:a",
      status: "submitted",
      invoiceNo: "INV-1",
      expenseDate: "2026-12-24",
      amountCents: 10000,
    },
    {
      id: "2",
      ownerSubject: "user:b",
      status: "approved",
      invoiceNo: "INV-1",
      expenseDate: "2026-12-23",
      amountCents: 20000,
    },
    {
      id: "3",
      ownerSubject: "user:a",
      status: "draft",
      invoiceNo: "INV-1",
      expenseDate: "2026-12-24",
      amountCents: 10000,
    },
  ]);
  assertEquals(warnings.has("1"), true);
  assertEquals(warnings.has("2"), true);
  assertEquals(warnings.has("3"), false);
});
