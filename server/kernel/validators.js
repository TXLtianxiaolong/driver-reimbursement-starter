import { EXPENSE_TYPES } from './stateMachine.js';

// 六项必填（D14：运单号选填，2026-12-24 确认）。photos 为照片数组。
export const REQUIRED_FIELDS = [
  ['type', '费用类型'],
  ['amount', '金额'],
  ['expenseDate', '费用日期'],
  ['driverName', '报销人'],
  ['plateNo', '车牌号'],
  ['photos', '票据照片'],
];

function isEmpty(v) {
  return v === null || v === undefined || v === '' ||
    (Array.isArray(v) && v.length === 0);
}

// 返回缺失项 [{field,label}]；提交前调用（任务 4.1，六项）。
export function missingFields(dto) {
  return REQUIRED_FIELDS
    .filter(([field]) => isEmpty(dto[field]))
    .map(([field, label]) => ({ field, label }));
}

// 金额转分；非法返回 null。>0、最多两位小数、上限 99999999.99。
export function toCents(v) {
  if (isEmpty(v)) return null;
  const s = String(v).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  if (cents <= 0 || cents > 9999999999) return null;
  return cents;
}

export function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// D9 默认：车牌号、运单号先做格式校验（权威数据源待业务确认）。
export const PLATE_RE = /^[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼使领][A-HJ-NP-Z][A-HJ-NP-Z0-9]{4,5}[A-HJ-NP-Z0-9挂学警港澳]$/;
export const WAYBILL_RE = /^[A-Za-z0-9-]{6,32}$/;

// 只校验已填写字段的格式；返回 [{field,label,message}]。
export function formatErrors(dto) {
  const errs = [];
  const push = (field, label, message) => errs.push({ field, label, message });
  if (!isEmpty(dto.type) && !EXPENSE_TYPES.includes(dto.type))
    push('type', '费用类型', '费用类型仅支持高速费、停车费、油费、电费');
  if (!isEmpty(dto.amount) && toCents(dto.amount) === null)
    push('amount', '金额', '金额须为大于 0 的数字，最多两位小数');
  if (!isEmpty(dto.expenseDate) && !isValidDate(dto.expenseDate))
    push('expenseDate', '费用日期', '费用日期格式须为 YYYY-MM-DD 且为有效日期');
  if (!isEmpty(dto.plateNo) && !PLATE_RE.test(String(dto.plateNo).trim()))
    push('plateNo', '车牌号', '车牌号格式不正确（如 京A12345）');
  if (!isEmpty(dto.waybillNo) && !WAYBILL_RE.test(String(dto.waybillNo).trim()))
    push('waybillNo', '运单号', '运单号须为 6-32 位字母、数字或短横线');
  if (!isEmpty(dto.driverName) && String(dto.driverName).trim().length > 30)
    push('driverName', '报销人', '报销人姓名过长');
  return errs;
}