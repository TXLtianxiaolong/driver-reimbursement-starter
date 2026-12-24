import { extractAiDraft } from "./reimbursementMeta.ts";

function stableStringify(value: unknown): string {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = (value as Record<string, unknown>)[key];
    }
    return JSON.stringify(sorted);
  }
  return JSON.stringify(value);
}

function assertEquals<T>(actual: T, expected: T): void {
  if (stableStringify(actual) !== stableStringify(expected)) {
    throw new Error(`Expected ${stableStringify(expected)}, got ${stableStringify(actual)}`);
  }
}

Deno.test("extractAiDraft extracts valid amount, date, category, plate, invoice, merchant, route, and notes", () => {
  const draft = extractAiDraft({
    category: "柴油",
    amount: "¥1,280.5元",
    expenseDate: "2026年5月3日",
    vehiclePlate: " 沪a88291 ",
    routeDesc: "上海宝山仓 → 南京江宁分拨中心",
    merchant: "中国石化昆山服务区加油站",
    invoiceNo: " inv-998877 ",
    notes: "0号柴油补油",
  });

  assertEquals(draft, {
    category: "fuel",
    amount: "1280.50",
    expenseDate: "2026-05-03",
    vehiclePlate: "沪A88291",
    routeDesc: "上海宝山仓 → 南京江宁分拨中心",
    merchant: "中国石化昆山服务区加油站",
    invoiceNo: "INV-998877",
    notes: "0号柴油补油",
  });
});

Deno.test("extractAiDraft supports valid currency prefixes, suffixes, and numeric bounds", () => {
  assertEquals(extractAiDraft({ amount: 42.85 }).amount, "42.85");
  assertEquals(extractAiDraft({ amount: 0.01 }).amount, "0.01");
  assertEquals(extractAiDraft({ amount: 1e-2 }).amount, "0.01");
  assertEquals(extractAiDraft({ amount: 1_000_000 }).amount, "1000000.00");
  assertEquals(extractAiDraft({ amount: "￥ 385.5" }).amount, "385.50");
  assertEquals(extractAiDraft({ amount: "CNY 180 元" }).amount, "180.00");
  assertEquals(extractAiDraft({ amount: "rmb45.20元" }).amount, "45.20");
  assertEquals(extractAiDraft({ amount: "1,000,000.00" }).amount, "1000000.00");
});

Deno.test("extractAiDraft rejects negative, zero, over-limit, >2-decimal, scientific-too-small, and dirty amounts", () => {
  const invalidAmounts: unknown[] = [
    -50,
    "-50.00",
    "¥-50.00",
    "-¥50.00",
    0,
    "0",
    "0.00",
    1000000.01,
    "1000000.01",
    "1,000,000.01",
    12.345,
    "12.345",
    1e-7,
    1.5e-2,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    "约 50 元",
    "50.00元起",
    "abc",
    "",
  ];

  for (const amount of invalidAmounts) {
    const draft = extractAiDraft({ amount });
    assertEquals(draft.amount, undefined);
  }
});

Deno.test("extractAiDraft validates real calendar dates and rejects invalid dates", () => {
  assertEquals(extractAiDraft({ expenseDate: "2024-02-29" }).expenseDate, "2024-02-29");
  assertEquals(extractAiDraft({ expenseDate: "2026/02/28" }).expenseDate, "2026-02-28");
  assertEquals(extractAiDraft({ date: "2026.12.24" }).expenseDate, "2026-12-24");

  const invalidDates: unknown[] = [
    "2026-02-29",
    "2026-13-01",
    "2026-00-10",
    "2026-04-31",
    "2026-02-30",
    "not-a-date",
    "",
  ];

  for (const expenseDate of invalidDates) {
    assertEquals(extractAiDraft({ expenseDate }).expenseDate, undefined);
  }
});

Deno.test("extractAiDraft returns empty object for null or empty result", () => {
  assertEquals(extractAiDraft(null), {});
  assertEquals(extractAiDraft({}), {});
});

Deno.test("extractAiDraft handles blurry/missing-amount receipts (AI-T7) without fabricating amount", () => {
  const draft = extractAiDraft({
    category: "fuel",
    amount: "",
    merchant: "   ",
  });
  assertEquals(draft, { category: "fuel" });
  assertEquals(draft.amount, undefined);
});
