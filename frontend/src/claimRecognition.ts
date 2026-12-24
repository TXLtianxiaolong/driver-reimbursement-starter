function validDate(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const date = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
  const millis = Date.parse(date);
  if (Number.isFinite(millis) && new Date(millis).toISOString().startsWith(date)) return date;
}

export function recognizedExpenseDate(
  description: string,
  textDate: unknown,
  imageDate: unknown,
): string | undefined {
  const receiptDate = validDate(imageDate);
  if (receiptDate) return receiptDate;

  const proposedDate = validDate(textDate);
  if (!proposedDate) return;
  // Require a complete matching date in the original description.
  for (
    const [, year, month, day] of description.matchAll(
      /(?:^|[^0-9A-Za-z])(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?!\d)/g,
    )
  ) {
    if (`${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` === proposedDate) {
      return proposedDate;
    }
  }
}
