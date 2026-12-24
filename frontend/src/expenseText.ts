// 只接受明确的单笔描述，避免把运单号或日期当金额。
export function parseExpense(text: string, today = new Date()) {
  const fields: Record<string, string> = {};
  const types = text.match(/高速费|停车费|油费|电费/g) ?? [];
  const amounts = [...text.matchAll(/(?:^|[^\d.])(\d{1,9}(?:\.\d{1,2})?)\s*元/g)];
  if (types.length > 1 || amounts.length > 1) return fields;
  if (types[0]) fields.kind = types[0];
  if (amounts.length) fields.amount = amounts[0][1];
  const dates = text.match(/今天|昨天|前天|\d{4}[-年/]\d{1,2}[-月/]\d{1,2}日?/g);
  if (dates?.length === 1) {
    const offset = ["今天", "昨天", "前天"].indexOf(dates[0]);
    const parts = dates[0].match(/\d+/g)?.map(Number);
    const day = parts
      ? new Date(parts[0], parts[1] - 1, parts[2])
      : new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
    if (
      !parts ||
      (day.getFullYear() === parts[0] && day.getMonth() + 1 === parts[1] &&
        day.getDate() === parts[2])
    ) {
      fields.day = day.toLocaleDateString("sv-SE");
    }
  }
  const plate = text.match(
    /车牌号?[\s:：]*([\u4e00-\u9fa5][A-Za-z][A-Za-z0-9]{5,6})(?![A-Za-z0-9])/,
  );
  const bill = text.match(/运单号?[\s:：]*([A-Za-z0-9_-]+)/);
  if (plate) fields.plate = plate[1].toUpperCase();
  if (bill) fields.waybill = bill[1].toUpperCase();
  return fields;
}
