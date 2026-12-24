import { deepStrictEqual, match, strictEqual } from "node:assert/strict";
import { instructions, recognizeExpenses } from "./expenseRecognition.ts";

Deno.test("按北京时间解释相对日期，未知字段不进入表单", () => {
  match(instructions(new Date("2026-12-31T16:01:00Z")), /2027-01-01/);
  deepStrictEqual(
    recognizeExpenses({
      items: [null, {
        expenseType: "餐饮",
        amount: {},
        payeeAccount: "unexpected",
        noShipment: true,
      }],
    }, null),
    [],
  );
  deepStrictEqual(
    recognizeExpenses(null, {
      items: [{ amount: 85, shipmentNumber: "001", paymentMethod: "银行" }],
    })[0].fields,
    { amount: "85", shipmentNumber: "001" },
  );
});

Deno.test("图文顺序不同时按费用匹配，金额精度不产生假冲突", () => {
  const text = {
    items: [{ expenseType: "高速费", amount: 85 }, { expenseType: "油费", amount: 300 }],
  };
  const image = {
    items: [{ expenseType: "油费", amount: "330", receiptNumber: "A" }, {
      expenseType: "高速费",
      amount: "85.00",
      receiptNumber: "B",
    }],
  };
  const [toll, fuel] = recognizeExpenses(text, image);
  strictEqual(toll.fields.receiptNumber, "B");
  strictEqual(toll.conflicts.length, 0);
  strictEqual(fuel.fields.amount, undefined);
  deepStrictEqual(fuel.conflicts, [{ field: "amount", text: "300", image: "330" }]);
});

Deno.test("空结果保留手工入口，单侧识别可用，照片独有明细不丢失", () => {
  deepStrictEqual(recognizeExpenses(null, null), []);
  deepStrictEqual(recognizeExpenses({}, { items: "invalid" }), []);
  const items = recognizeExpenses({ items: [{ amount: 30 }] }, {
    items: [{ amount: 30 }, { amount: 50 }],
  });
  deepStrictEqual(items.map((i) => i.fields.amount), ["30", "50"]);
  strictEqual(recognizeExpenses({ items: [{ expenseType: "电费" }] }, null)[0].fromImage, false);
});
