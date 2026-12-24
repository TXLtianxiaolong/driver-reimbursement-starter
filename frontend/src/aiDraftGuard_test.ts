import { AiDraftGuard } from "./aiDraftGuard.ts";
import type { ParsedAiDraft } from "./reimbursementMeta.ts";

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

const sampleDraft: ParsedAiDraft = {
  category: "fuel",
  amount: "385.50",
  expenseDate: "2026-12-24",
  vehiclePlate: "沪A88291",
  merchant: "中国石化昆山服务区加油站",
  invoiceNo: "INV-001",
};

Deno.test("late AI result (>2s) does not overwrite manually edited amount but still fills untouched fields", () => {
  const guard = new AiDraftGuard("form-1");
  const token = guard.beginRequest();

  // 用户在识别超过 2 秒期间手动输入了金额
  guard.markEdited("amount");

  const applicable = guard.filterApplicableDraft(token, sampleDraft);
  assertEquals(applicable, {
    category: "fuel",
    expenseDate: "2026-12-24",
    vehiclePlate: "沪A88291",
    merchant: "中国石化昆山服务区加油站",
    invoiceNo: "INV-001",
  });
  assertEquals(applicable.amount, undefined);
});

Deno.test("late AI result does not refill vehiclePlate after user intentionally cleared it", () => {
  const guard = new AiDraftGuard("form-2");
  const token = guard.beginRequest();

  // 用户主动清空车牌号
  guard.markEdited("vehiclePlate");

  const applicable = guard.filterApplicableDraft(token, {
    vehiclePlate: "沪A88291",
    merchant: "高速服务区",
  });
  assertEquals(applicable, { merchant: "高速服务区" });
  assertEquals(applicable.vehiclePlate, undefined);
});

Deno.test("starting a second recognition invalidates the slow first request completely", () => {
  const guard = new AiDraftGuard("form-3");
  const firstToken = guard.beginRequest();
  const secondToken = guard.beginRequest();

  // 第一次慢请求晚到 -> 彻底丢弃
  assertEquals(guard.isCurrentRequest(firstToken), false);
  assertEquals(guard.filterApplicableDraft(firstToken, sampleDraft), {});

  // 第二次请求仍有效
  assertEquals(guard.isCurrentRequest(secondToken), true);
  assertEquals(guard.filterApplicableDraft(secondToken, { amount: "180.00", category: "toll" }), {
    amount: "180.00",
    category: "toll",
  });
});

Deno.test("closing modal or switching record invalidates in-flight recognition completely", () => {
  // 场景 A：关闭弹窗
  const closingGuard = new AiDraftGuard("form-close");
  const tokenA = closingGuard.beginRequest();
  closingGuard.invalidate("close");
  assertEquals(closingGuard.isClosed(), true);
  assertEquals(closingGuard.isCurrentRequest(tokenA), false);
  assertEquals(closingGuard.filterApplicableDraft(tokenA, sampleDraft), {});

  // 场景 B：切换单据
  const switchingGuard = new AiDraftGuard("form-record-1");
  const tokenB = switchingGuard.beginRequest();
  switchingGuard.markEdited("amount");
  switchingGuard.invalidate("switch");

  assertEquals(switchingGuard.isCurrentRequest(tokenB), false);
  assertEquals(switchingGuard.filterApplicableDraft(tokenB, sampleDraft), {});
  // 切换后新单据的已编辑集合已清空，新发起的请求可以正常应用
  assertEquals(switchingGuard.hasEdited("amount"), false);
  const newRecordToken = switchingGuard.beginRequest();
  assertEquals(
    switchingGuard.filterApplicableDraft(newRecordToken, { amount: "99.00" }),
    { amount: "99.00" },
  );
});

Deno.test("submitting before AI finishes discards late AI result even if submission later fails", () => {
  const guard = new AiDraftGuard("form-submit");
  const token = guard.beginRequest();

  // 用户不等 AI 直接保存/提交
  guard.invalidate("submit");
  assertEquals(guard.isSubmitting(), true);
  assertEquals(guard.filterApplicableDraft(token, sampleDraft), {});

  // 即使保存失败恢复表单，之前的旧请求仍彻底丢弃
  guard.endSubmitting();
  assertEquals(guard.isSubmitting(), false);
  assertEquals(guard.filterApplicableDraft(token, sampleDraft), {});
});
