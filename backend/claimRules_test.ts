import { categories, InvalidClaim, normalize } from "./claimRules.ts";
const base = {
  category: "其他费用",
  amount: "20.01",
  spent: "2024-02-29",
  claimant: " 张 ",
  purpose: "搬运",
  noReceipt: true,
  missing: "无收据",
  files: [],
  waybill: "  ",
};
Deno.test("七类、金额分、运单去空和姓名", () => {
  for (const category of categories) {
    const c = normalize({ ...base, category });
    if (c.cents !== 2001 || c.waybill !== null || c.claimant !== "张") throw Error(category);
  }
  if (normalize({ ...base, waybill: " 001 " }).waybill !== "001") throw Error();
});
Deno.test("拒绝无效日期金额、缺项及矛盾凭证", () => {
  for (
    const update of [
      { spent: "2025-02-29" },
      { spent: "0000-01-01" },
      { amount: "0" },
      { amount: "1.001" },
      { amount: "-1" },
      { amount: "2e3" },
      { purpose: " " },
      { missing: " " },
      { category: "其他" },
      { claimant: " " },
      { noReceipt: false },
      { files: [crypto.randomUUID()] },
    ]
  ) {
    try {
      normalize({ ...base, ...update });
    } catch (e) {
      if (e instanceof InvalidClaim) continue;
      throw e;
    }
    throw Error(JSON.stringify(update));
  }
});
