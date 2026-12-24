import { strict as assert } from "node:assert";
import { Buffer } from "node:buffer";
import sharp from "sharp";
import { billNumbers, type Evidence, findRisks } from "../backend/duplicates.ts";
import { features, similar } from "./receipt-checks.ts";
Deno.test("号码识别区分发票、流水号与运单，保留前导零", () => {
  assert.deepEqual(billNumbers("发 票 号 码 ：００12 3456 支付流水号：ab-098765"), {
    invoiceNo: "00123456",
    paymentNo: "AB098765",
  });
  assert.deepEqual(billNumbers("运单号：123456789"), { invoiceNo: "", paymentNo: "" });
});
Deno.test("同一张单和空号码不关联，跨司机仅财务提示", () => {
  const a: Evidence = {
    status: "pending",
    id: "1",
    owner: "a",
    kind: "停车费",
    day: "2026-12-19",
    amount: "25",
    waybill: "123",
    receipt: "A",
    digest: "abc",
    invoiceNo: "",
    scannedInvoice: null,
    paymentNo: "",
    scannedPayment: null,
    similar: null,
  };
  const b = { ...a, owner: "b", id: "2", receipt: "B", digest: "def" };
  assert.deepEqual(findRisks([a, b])(a.id), []);
  const flagged = { ...a, invoiceNo: "AB123456", scannedInvoice: "AB123456" };
  const other = { ...b, scannedInvoice: "AB123456" };
  assert.deepEqual(findRisks([flagged, other])(a.id), [{ id: "2", reasons: ["发票号码相同"] }]);
  assert.deepEqual(findRisks([flagged, other], flagged)(a.id), []);
});
Deno.test("旋转、外框裁切和缩放检测，纯色图不误报", async () => {
  const buf = await sharp(
    Buffer.from(
      '<svg width="400" height="600"><rect width="400" height="600" fill="white"/><path fill="black" d="M50 60 H350 V140 H100 V500 H50Z M130 400 H270 V520 H130Z"/></svg>',
    ),
  ).png().toBuffer();
  const source = await features(buf, "");
  for (
    const other of [
      sharp(buf).rotate(90),
      sharp(buf).rotate(180),
      sharp(buf).rotate(270),
      sharp(buf).extract({ left: 25, top: 20, width: 360, height: 560 }),
      sharp(buf).resize(300),
    ]
  ) {
    assert(similar(source, await features(await other.png().toBuffer(), "")));
  }
  const tiny = await features(await sharp(buf).resize(1, 1).png().toBuffer(), "");
  assert.equal(similar(tiny, tiny), null);
  const scaled = await features(
    await sharp(buf).resize(300).png().toBuffer(),
    "320.00 820605 26789",
  );
  const another = await features(buf, "286.00 820608 56238");
  assert.equal(similar(another, scaled), null);
  assert(similar({ ...another, tokens: scaled.tokens }, scaled));
});
