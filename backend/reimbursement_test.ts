import { deepStrictEqual, strictEqual } from "node:assert/strict";
import {
  emptyDraft,
  mapRecognition,
  normalizeAmount,
  normalizeDate,
  validateReimbursement,
  validationMessage,
} from "./reimbursement.ts";

const attachmentId = "11111111-2222-3333-4444-555555555555";

const validDraft = {
  expenseType: "highway",
  amount: "120",
  expenseDate: "2026-12-20",
  reimburserName: " 张三 ",
  plateNumber: "京a12345",
  waybillNumber: " YD001 ",
  receiptAttachmentId: attachmentId,
};

Deno.test("空表单返回全部必填项缺失", () => {
  const result = validateReimbursement(emptyDraft);
  strictEqual(result.ok, false);
  if (result.ok) return;
  deepStrictEqual(result.missing, [
    "费用类型",
    "金额",
    "费用日期",
    "报销人",
    "车牌号",
    "运单号",
    "票据照片",
  ]);
  deepStrictEqual(result.issues, []);
  strictEqual(
    validationMessage(result),
    "缺少必填项：费用类型、金额、费用日期、报销人、车牌号、运单号、票据照片。",
  );
});

Deno.test("缺少部分必填项时只列出缺少字段", () => {
  const result = validateReimbursement({
    ...validDraft,
    plateNumber: "   ",
    receiptAttachmentId: "",
  });
  strictEqual(result.ok, false);
  if (result.ok) return;
  deepStrictEqual(result.missing, ["车牌号", "票据照片"]);
  deepStrictEqual(result.issues, []);
});

Deno.test("规范化有效报销信息和格式", () => {
  const result = validateReimbursement(validDraft);
  strictEqual(result.ok, true);
  if (!result.ok) return;
  deepStrictEqual(result.value, {
    expenseType: "highway",
    amount: "120.00",
    expenseDate: "2026-12-20",
    reimburserName: "张三",
    plateNumber: "京A12345",
    waybillNumber: "YD001",
    receiptAttachmentId: attachmentId,
  });
});

Deno.test("金额格式与范围校验", () => {
  strictEqual(normalizeAmount("120"), "120.00");
  strictEqual(normalizeAmount("1,234.5"), "1234.50");
  strictEqual(normalizeAmount("¥ 88.80元"), "88.80");
  for (const invalid of ["", "0", "0.00", "-1", "12.345", "abc", "1e3", "10000000000"]) {
    strictEqual(normalizeAmount(invalid), null, `金额 ${invalid} 应无效`);
  }
  const result = validateReimbursement({ ...validDraft, amount: "12.345" });
  strictEqual(result.ok, false);
  if (result.ok) return;
  deepStrictEqual(result.missing, []);
  strictEqual(result.issues[0].field, "amount");
});

Deno.test("日期格式与真实日期校验", () => {
  strictEqual(normalizeDate("2026-12-20"), "2026-12-20");
  strictEqual(normalizeDate("2026/1/5"), "2026-01-05");
  strictEqual(normalizeDate("2026年12月20日"), "2026-12-20");
  for (const invalid of ["2026-02-30", "2026-13-01", "1999-12-31", "2026-4-31", "abc"]) {
    strictEqual(normalizeDate(invalid), null, `日期 ${invalid} 应无效`);
  }
  const result = validateReimbursement({ ...validDraft, expenseDate: "2026-02-30" });
  strictEqual(result.ok, false);
  if (result.ok) return;
  strictEqual(result.issues[0].field, "expenseDate");
});

Deno.test("非法费用类型、超长文本和无效票据编号被拒绝", () => {
  const result = validateReimbursement({
    ...validDraft,
    expenseType: "other",
    reimburserName: "张".repeat(51),
    receiptAttachmentId: "not-a-uuid",
  });
  strictEqual(result.ok, false);
  if (result.ok) return;
  deepStrictEqual(result.missing, []);
  deepStrictEqual(result.issues.map((issue) => issue.field), [
    "expenseType",
    "reimburserName",
    "receiptAttachmentId",
  ]);
});

Deno.test("识别结果映射支持中英文字段和别名", () => {
  deepStrictEqual(
    mapRecognition({
      费用类型: "高速费",
      金额: "¥1,200.5元",
      费用日期: "2026年12月20日",
      报销人: "张三",
      车牌号: "京a12345",
      运单号: "YD001",
    }),
    {
      expenseType: "highway",
      amount: "1200.50",
      expenseDate: "2026-12-20",
      reimburserName: "张三",
      plateNumber: "京A12345",
      waybillNumber: "YD001",
    },
  );
  deepStrictEqual(
    mapRecognition({
      expenseType: "fuel",
      amount: 300,
      expenseDate: "2026/11/2",
      plateNumber: "沪B88888",
    }),
    {
      expenseType: "fuel",
      amount: "300.00",
      expenseDate: "2026-11-02",
      plateNumber: "沪B88888",
    },
  );
});

Deno.test("无法确认的识别字段被忽略，空输入返回空对象", () => {
  deepStrictEqual(mapRecognition(null), {});
  deepStrictEqual(mapRecognition({}), {});
  deepStrictEqual(
    mapRecognition({
      expenseType: "未知类型",
      amount: "0",
      expenseDate: "2026-02-30",
      reimburserName: "  ",
      plateNumber: 123,
    }),
    {},
  );
});
