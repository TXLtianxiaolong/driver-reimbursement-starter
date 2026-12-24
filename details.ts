export type Extras = Record<string, string>;
export function extraFields(kind: string): [string, string, string][] {
  switch (kind) {
    case "电费":
      return [["charge", "充电量（度）", "decimal"], ["fee", "服务费（元）", "decimal"]];
    case "油费":
      return [["litres", "加油量（升）", "decimal"], ["price", "单价（元/升）", "decimal"]];
    case "高速费":
      return [["entry", "入口收费站", "text"], ["exit", "出口收费站", "text"]];
    case "停车费":
      return [["start", "入场时间", "datetime-local"], ["end", "出场时间", "datetime-local"]];
    default:
      return [];
  }
}
export type Supplement = {
  fields: string[];
  questions: string[];
  answers: string[];
  replace: boolean;
};
export function requestedFields(s?: Supplement | null) {
  return ["停车费", "油费", "高速费", "电费"].flatMap(extraFields).filter(([k]) =>
    s?.fields.includes(k)
  );
}

export function validParkingTime(value: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value + ":00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 16) === value;
}
