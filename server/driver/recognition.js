// D10 识别适配层：当前为规则解析 mock。
// 接口约定：recognize({message, photos}) → {fields, notes}，photos 为 [{id, filename}]。
// 接入真实 OCR/多模态服务时只需替换本实现（可改为异步服务调用），调用方不变。
import { EXPENSE_TYPES } from '../kernel/stateMachine.js';
import { toCents, isValidDate, PLATE_RE, WAYBILL_RE } from '../kernel/validators.js';

const FIELD_LABELS = {
  type: '费用类型', amount: '金额', expenseDate: '费用日期', plateNo: '车牌号', waybillNo: '运单号',
};

// 常见口语别名（mock 规则的一部分）
const TYPE_ALIASES = [
  ['过路费', '高速费'], ['高速', '高速费'],
  ['加油', '油费'], ['充电', '电费'], ['停车', '停车费'],
];

// 去掉锚点后用于在长文本中扫描车牌候选，命中后仍用内核 PLATE_RE 校验。
const PLATE_SCAN_RE = new RegExp(PLATE_RE.source.slice(1, -1), 'g');

// 从一段文本（消息或照片文件名）中提取费用字段；只回填通过内核校验的值。
function parseText(text) {
  const fields = {};
  if (!text) return fields;
  let rest = String(text);

  // 费用类型：先匹配四种标准类型，再匹配口语别名
  for (const t of EXPENSE_TYPES) {
    if (rest.includes(t)) { fields.type = t; break; }
  }
  if (!fields.type) {
    for (const [alias, t] of TYPE_ALIASES) {
      if (rest.includes(alias)) { fields.type = t; break; }
    }
  }

  // 金额：如 120元 / 120.5 元 / 120块
  const amt = rest.match(/(\d+(?:\.\d{1,2})?)\s*(?:元|块钱|块)/);
  if (amt && toCents(amt[1]) !== null) fields.amount = Number(amt[1]);

  // 日期：2026-12-20 或 2026年12月20日
  let m = rest.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) m = rest.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (m) {
    const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    if (isValidDate(iso)) {
      fields.expenseDate = iso;
      rest = rest.replace(m[0], ' '); // 从剩余文本移除，避免干扰运单号扫描
    }
  }

  // 车牌号：扫描候选并用内核规则校验
  const plates = rest.match(PLATE_SCAN_RE) || [];
  const plate = plates.find(p => PLATE_RE.test(p));
  if (plate) {
    fields.plateNo = plate;
    rest = rest.replace(plate, ' ');
  }

  // 运单号：优先「运单号 XXX」显式标注，其次含字母+数字的 token
  const explicit = rest.match(/运单号?\s*[:：]?\s*([A-Za-z0-9-]{6,32})/);
  let waybill = explicit && WAYBILL_RE.test(explicit[1]) ? explicit[1] : null;
  if (!waybill) {
    const tokens = rest.match(/[A-Za-z0-9-]{6,32}/g) || [];
    waybill = tokens.find(t => WAYBILL_RE.test(t) && /[A-Za-z]/.test(t) && /\d/.test(t)) || null;
  }
  if (waybill) fields.waybillNo = waybill;

  return fields;
}

// 识别入口：照片文件名模拟 OCR 线索（如 高速费-120元-2026-12-20.png），
// 消息中的信息优先级高于照片；识别失败返回空 fields + notes 降级手填，不阻断流程。
export function recognize({ message, photos } = {}) {
  const fields = {};
  for (const p of photos || []) {
    const name = String(p?.filename || '').replace(/\.[A-Za-z0-9]+$/, '');
    const f = parseText(name);
    for (const [k, v] of Object.entries(f)) {
      if (fields[k] === undefined) fields[k] = v;
    }
  }
  Object.assign(fields, parseText(message));

  const notes = [];
  const got = Object.keys(fields);
  if (got.length === 0) {
    notes.push('未能从消息或照片中识别出费用信息，请在核对页手动填写全部字段');
  } else {
    notes.push('已识别：' + got.map(k => FIELD_LABELS[k]).join('、') + '，请核对');
    const missing = Object.keys(FIELD_LABELS).filter(k => fields[k] === undefined);
    if (missing.length) {
      notes.push('未能识别' + missing.map(k => FIELD_LABELS[k]).join('、') + '，请手动填写');
    }
  }
  return { fields, notes };
}