// 模拟识别：文本抽取 + 图片“OCR”（原型内不访问真实模型）
(function () {
const { iso, shift } = window.PROTO_DATA;

const SAMPLE_RECEIPTS = [
  { key: "toll", label: "高速费发票", fields: { type: "高速费", amount: 86, expenseDate: iso(shift(-1)), plate: "辽A·D8213", waybill: "YD-2026-0142" } },
  { key: "fuel", label: "加油小票", fields: { type: "油费", amount: 260, expenseDate: iso(shift(-1)), plate: "辽A·D8213", waybill: "YD-2026-0158" } },
  { key: "charge", label: "充电截图", fields: { type: "电费", amount: 42.6, expenseDate: iso(shift(0)), plate: "辽A·D8213", waybill: "YD-2026-0161" } },
  { key: "parking", label: "停车小票", fields: { type: "停车费", amount: 10, expenseDate: iso(shift(0)), plate: "辽A·D8213", waybill: "YD-2026-0162" } },
];

function parseExpenseText(text) {
  const fields = {};
  const hits = [];
  if (/高速|过路|etc/i.test(text)) { fields.type = "高速费"; hits.push("费用类型"); }
  else if (/停车/.test(text)) { fields.type = "停车费"; hits.push("费用类型"); }
  else if (/加油|燃油|汽油|柴油/.test(text)) { fields.type = "油费"; hits.push("费用类型"); }
  else if (/充电|电费/.test(text)) { fields.type = "电费"; hits.push("费用类型"); }

  const amount = text.match(/([0-9]+(?:\.[0-9]{1,2})?)\s*(?:元|块)/) || text.match(/¥\s*([0-9]+(?:\.[0-9]{1,2})?)/);
  if (amount) { fields.amount = Number(amount[1]); hits.push("金额"); }

  const d1 = text.match(/(20\d{2})\s*[年\-\/.]\s*(\d{1,2})\s*[月\-\/.]\s*(\d{1,2})/);
  const d2 = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
  if (d1) { fields.expenseDate = `${d1[1]}-${d1[2].padStart(2, "0")}-${d1[3].padStart(2, "0")}`; hits.push("费用日期"); }
  else if (d2) { fields.expenseDate = `${new Date().getFullYear()}-${d2[1].padStart(2, "0")}-${d2[2].padStart(2, "0")}`; hits.push("费用日期"); }
  else if (/昨天/.test(text)) { fields.expenseDate = iso(shift(-1)); hits.push("费用日期"); }
  else if (/前天/.test(text)) { fields.expenseDate = iso(shift(-2)); hits.push("费用日期"); }
  else if (/今天/.test(text)) { fields.expenseDate = iso(shift(0)); hits.push("费用日期"); }

  const plate = text.match(/[京津冀晋辽蒙鲁豫鄂湘粤桂琼渝川贵云藏陕甘青宁新][A-HJ-NP-Z][A-HJ-NP-Z0-9]{4,5}/);
  if (plate) { fields.plate = plate[0]; hits.push("车牌号"); }

  const way = text.match(/(?:运单|单号)\s*[:：#]?\s*([A-Za-z0-9][A-Za-z0-9-]{5,})/);
  if (way) { fields.waybill = way[1]; hits.push("运单号"); }

  return { fields, hits, source: "text" };
}

function recognizeImage(sampleKey, file) {
  return new Promise((resolve) => {
    setTimeout(() => {
      let sample = SAMPLE_RECEIPTS.find((s) => s.key === sampleKey);
      if (!sample) {
        const name = (file && file.name) || "";
        sample = SAMPLE_RECEIPTS.find((s) => name.includes(s.key)) ||
          SAMPLE_RECEIPTS[(file ? file.size : 7) % SAMPLE_RECEIPTS.length];
      }
      resolve({ fields: { ...sample.fields }, hits: ["费用类型", "金额", "费用日期", "车牌号", "运单号"], source: "image", sampleLabel: sample.label });
    }, 850 + Math.random() * 500);
  });
}

window.PROTO_RECOGNIZE = { parseExpenseText, recognizeImage, SAMPLE_RECEIPTS };
})();