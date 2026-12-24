// 司机端业务逻辑（任务组 3/4/5）。
// 校验/状态机/重复/乐观锁/权限全部调用内核 helper；写操作使用事务。
import { ApiError } from '../kernel/errors.js';
import { STATUS, assertTransition } from '../kernel/stateMachine.js';
import {
  getRow, getForDriver, toDto, assertVersion, assertDriverEditable,
  logEvent, listEvents, findDuplicates, nextCode, assertPhotoCount, replacePhotos,
} from '../kernel/expenses.js';
import { missingFields, formatErrors, toCents } from '../kernel/validators.js';
import { recognize } from './recognition.js';

function isEmpty(v) { return v === null || v === undefined || v === ''; }
// 文本字段规范化：空白视为清空（null）
function normText(v) { const s = String(v ?? '').trim(); return s === '' ? null : s; }

// 事务包装：BEGIN/COMMIT，异常 ROLLBACK 后原样抛出。
function inTransaction(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// 3.1/3.2：聊天提交生成草稿。一笔费用一张单；识别仅预填，失败不阻断。
export function createDraft(db, config, user, { message, photoIds } = {}) {
  const ids = [...new Set((photoIds || []).map(Number))];
  assertPhotoCount(ids.length, config); // D8 数量上限
  // 取本人照片的文件名供识别（模拟 OCR 线索）；归属校验由 replacePhotos 兜底
  const photos = ids
    .map(id => db.prepare('SELECT id, filename, owner_id FROM files WHERE id = ?').get(id))
    .filter(f => f && f.owner_id === user.id);
  const { fields, notes } = recognize({ message: String(message || ''), photos });
  const cents = fields.amount == null ? null : toCents(fields.amount);

  const id = inTransaction(db, () => {
    let newId;
    // 单号并发冲突由 UNIQUE 约束兜底，重试一次
    for (let attempt = 0; ; attempt++) {
      const code = nextCode(db);
      try {
        const r = db.prepare(
          `INSERT INTO expenses (code, driver_id, driver_name, type, amount_cents,
            expense_date, plate_no, waybill_no, status, version)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', 1)`
        ).run(code, user.id, user.name, fields.type ?? null, cents,
          fields.expenseDate ?? null, fields.plateNo ?? null, fields.waybillNo ?? null);
        newId = Number(r.lastInsertRowid);
        break;
      } catch (e) {
        if (attempt === 0 && String(e.message).includes('UNIQUE')) continue;
        throw e;
      }
    }
    replacePhotos(db, newId, ids, user);
    logEvent(db, { expenseId: newId, actorId: user.id, actorRole: 'driver', type: 'created' });
    return newId;
  });
  return {
    expense: toDto(db, getRow(db, id)),
    recognition: { fields, source: 'mock', notes },
  };
}

// 本人全部报销单（含草稿），updated_at 倒序。
export function listExpenses(db, user) {
  return db.prepare(
    'SELECT * FROM expenses WHERE driver_id = ? ORDER BY updated_at DESC, id DESC'
  ).all(user.id).map(r => toDto(db, r));
}

// 详情 + 历史（D7 倒序由内核 listEvents 保证）。
export function getDetail(db, id, user) {
  const row = getForDriver(db, id, user);
  return { expense: toDto(db, row), events: listEvents(db, row.id) };
}

// 3.3/5.1：核对/修改保存。顺序：assertDriverEditable → assertVersion →
// 已填字段格式校验 → 照片数量/归属 → UPDATE（version+1）→ logEvent('updated')。
export function updateExpense(db, config, user, id, body = {}) {
  const row = getForDriver(db, id, user);
  assertDriverEditable(row);                 // D1 修改截止点
  assertVersion(row, body.expectedVersion);  // D11 乐观锁
  const old = toDto(db, row);

  // 合并候选值：body 提供的字段覆盖，未提供保持原值；空串视为清空
  const cand = {
    type: 'type' in body ? normText(body.type) : old.type,
    amount: 'amount' in body ? (isEmpty(body.amount) ? null : body.amount) : old.amount,
    expenseDate: 'expenseDate' in body ? normText(body.expenseDate) : old.expenseDate,
    driverName: 'driverName' in body ? normText(body.driverName) : old.driverName,
    plateNo: 'plateNo' in body ? normText(body.plateNo) : old.plateNo,
    waybillNo: 'waybillNo' in body ? normText(body.waybillNo) : old.waybillNo,
  };
  const errs = formatErrors(cand);
  if (errs.length) {
    throw new ApiError(422, 'INVALID_FIELD', '字段格式不正确，请检查后重试', { errors: errs });
  }
  const cents = isEmpty(cand.amount) ? null : toCents(cand.amount);

  // photoIds 缺省不动照片；传 [] 清空
  let photoIds;
  if (body.photoIds !== undefined) {
    if (!Array.isArray(body.photoIds)) {
      throw new ApiError(422, 'INVALID_FIELD', '照片参数不正确', {
        errors: [{ field: 'photos', label: '票据照片', message: 'photoIds 须为数组' }],
      });
    }
    photoIds = [...new Set(body.photoIds.map(Number))];
    assertPhotoCount(photoIds.length, config);
  }

  // 修改痕迹（D7）：只记录实际变化的字段
  const newAmount = cents == null ? null : cents / 100;
  const changes = {};
  const diff = (field, from, to) => { if (from !== to) changes[field] = { from, to }; };
  diff('type', old.type, cand.type);
  diff('amount', old.amount, newAmount);
  diff('expenseDate', old.expenseDate, cand.expenseDate);
  diff('driverName', old.driverName, cand.driverName);
  diff('plateNo', old.plateNo, cand.plateNo);
  diff('waybillNo', old.waybillNo, cand.waybillNo);
  if (photoIds !== undefined) {
    const fromIds = old.photos.map(p => p.id);
    if (fromIds.join(',') !== photoIds.join(',')) changes.photos = { from: fromIds, to: photoIds };
  }

  inTransaction(db, () => {
    db.prepare(
      `UPDATE expenses SET type = ?, amount_cents = ?, expense_date = ?, driver_name = ?,
        plate_no = ?, waybill_no = ?, version = version + 1, updated_at = datetime('now')
       WHERE id = ?`
    ).run(cand.type, cents, cand.expenseDate, cand.driverName, cand.plateNo, cand.waybillNo, row.id);
    if (photoIds !== undefined) replacePhotos(db, row.id, photoIds, user);
    logEvent(db, {
      expenseId: row.id, actorId: user.id, actorRole: 'driver',
      type: 'updated', detail: { changes },
    });
  });
  return toDto(db, getRow(db, row.id));
}

// 4.x/5.4：提交/重提。顺序：assertDriverEditable → assertVersion → missingFields →
// formatErrors → findDuplicates → assertTransition；提交与状态变更同一事务。
export function submitExpense(db, user, id, body = {}) {
  const row = getForDriver(db, id, user);
  assertDriverEditable(row);
  assertVersion(row, body.expectedVersion);
  const dto = toDto(db, row);

  const missing = missingFields(dto); // 4.1 六项必填（D14 运单号选填）
  if (missing.length) {
    throw new ApiError(422, 'MISSING_FIELDS',
      '缺少必填项：' + missing.map(m => m.label).join('、'), { missing });
  }
  const errs = formatErrors(dto);
  if (errs.length) {
    throw new ApiError(422, 'INVALID_FIELD', '字段格式不正确，请检查后重试', { errors: errs });
  }
  const duplicates = findDuplicates(db, row); // D2 重复检查
  if (duplicates.length && body.confirmDuplicate !== true) {
    throw new ApiError(409, 'POSSIBLE_DUPLICATE',
      '存在费用类型、日期、金额与运单号（如有）完全相同的报销单，可能重复提交', { duplicates });
  }
  assertTransition(row.status, STATUS.PENDING_REVIEW); // D12 状态机
  const resubmit = row.status === STATUS.REJECTED;

  inTransaction(db, () => {
    // 重提：单号不变、清空拒绝原因、回到待审核；首次提交记 submitted
    db.prepare(
      `UPDATE expenses SET status = 'pending_review', reject_reason = NULL,
        submitted_at = datetime('now'), version = version + 1, updated_at = datetime('now')
       WHERE id = ?`
    ).run(row.id);
    logEvent(db, {
      expenseId: row.id, actorId: user.id, actorRole: 'driver',
      type: resubmit ? 'resubmitted' : 'submitted',
    });
  });
  return toDto(db, getRow(db, row.id));
}