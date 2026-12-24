import { ApiError } from './errors.js';
import { STATUS, STATUS_LABELS } from './stateMachine.js';

export function getRow(db, id) {
  return db.prepare('SELECT * FROM expenses WHERE id = ?').get(Number(id));
}

export function getPhotos(db, expenseId) {
  return db.prepare(
    `SELECT f.id, f.filename, f.content_type FROM expense_photos ep
     JOIN files f ON f.id = ep.file_id
     WHERE ep.expense_id = ? ORDER BY ep.position, f.id`
  ).all(expenseId).map(f => ({ id: f.id, filename: f.filename, url: `/api/files/${f.id}` }));
}

function userName(db, id) {
  if (id == null) return null;
  const u = db.prepare('SELECT name FROM users WHERE id = ?').get(id);
  return u ? u.name : null;
}

export function toDto(db, row) {
  return {
    id: row.id,
    code: row.code,
    driverId: row.driver_id,
    driverName: row.driver_name,
    type: row.type,
    amount: row.amount_cents == null ? null : row.amount_cents / 100,
    expenseDate: row.expense_date,
    plateNo: row.plate_no,
    waybillNo: row.waybill_no,
    photos: getPhotos(db, row.id),
    status: row.status,
    statusLabel: STATUS_LABELS[row.status],
    rejectReason: row.reject_reason,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    submittedAt: row.submitted_at,
    reviewedBy: row.reviewed_by,
    reviewedByName: userName(db, row.reviewed_by),
    reviewedAt: row.reviewed_at,
    paidBy: row.paid_by,
    paidByName: userName(db, row.paid_by),
    paidAt: row.paid_at,
  };
}

// 司机只能读本人单据（任务 2.5）；他人单据返回 403。
export function getForDriver(db, id, user) {
  const row = getRow(db, id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', '报销单不存在');
  if (row.driver_id !== user.id) throw new ApiError(403, 'NOT_OWNER', '无权访问他人的报销单');
  return row;
}

// 财务可读全部已提交单据；草稿对财务不可见。
export function getForFinance(db, id) {
  const row = getRow(db, id);
  if (!row || row.status === STATUS.DRAFT) throw new ApiError(404, 'NOT_FOUND', '报销单不存在');
  return row;
}

// D11 乐观锁：expectedVersion 与当前 version 不一致则拒绝。
export function assertVersion(row, expectedVersion, message = '内容已更新，请刷新后重试') {
  if (expectedVersion === undefined || expectedVersion === null ||
      Number(expectedVersion) !== row.version) {
    throw new ApiError(409, 'VERSION_CONFLICT', message, { currentVersion: row.version });
  }
}

// D1：以财务提交审核结果为修改截止点。审核通过后司机不能再按审核前路径保存。
export function assertDriverEditable(row) {
  if (![STATUS.DRAFT, STATUS.PENDING_REVIEW, STATUS.REJECTED].includes(row.status)) {
    throw new ApiError(409, 'ALREADY_REVIEWED', '该单已审核，请查看最新状态');
  }
}

export function logEvent(db, { expenseId, actorId = null, actorRole = null, type, detail = null }) {
  db.prepare(
    `INSERT INTO expense_events (expense_id, actor_id, actor_role, type, detail)
     VALUES (?, ?, ?, ?, ?)`
  ).run(expenseId, actorId, actorRole, type, detail == null ? null : JSON.stringify(detail));
}

// D7：详情按时间倒序展示审核记录与修改记录。
export function listEvents(db, expenseId) {
  return db.prepare(
    `SELECT e.*, u.name AS actor_name FROM expense_events e
     LEFT JOIN users u ON u.id = e.actor_id
     WHERE e.expense_id = ? ORDER BY e.id DESC`
  ).all(expenseId).map(e => ({
    id: e.id,
    type: e.type,
    actorId: e.actor_id,
    actorName: e.actor_name,
    actorRole: e.actor_role,
    detail: e.detail ? JSON.parse(e.detail) : null,
    createdAt: e.created_at,
  }));
}

// D2 默认：仅同一司机、四种正式状态参与、排除自身、四要素全同。
// D14：运单号选填，空值与空值视为相同（IS 为 null 安全比较）。
export function findDuplicates(db, row) {
  if (row.type == null || row.expense_date == null || row.amount_cents == null) return [];
  return db.prepare(
    `SELECT * FROM expenses
     WHERE driver_id = ? AND id <> ?
       AND status IN ('pending_review','rejected','pending_payment','paid')
       AND type = ? AND expense_date = ? AND amount_cents = ? AND waybill_no IS ?
     ORDER BY id`
  ).all(row.driver_id, row.id, row.type, row.expense_date, row.amount_cents, row.waybill_no ?? null)
    .map(r => toDto(db, r));
}

// 单号：BX + 日期 + 当日序号。并发冲突由 UNIQUE 约束兜底，调用方重试一次。
export function nextCode(db) {
  const d = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  const prefix = `BX${d}-`;
  const n = db.prepare('SELECT COUNT(*) AS n FROM expenses WHERE code LIKE ?')
    .get(prefix + '%').n;
  return prefix + String(n + 1).padStart(4, '0');
}

// D8：照片数量上限校验。
export function assertPhotoCount(count, config) {
  if (count > config.maxPhotos) {
    throw new ApiError(422, 'PHOTO_LIMIT', `每笔费用最多上传 ${config.maxPhotos} 张凭证照片`);
  }
}

// 替换单据照片。照片须存在且为本人上传。
export function replacePhotos(db, expenseId, photoIds, user) {
  const ids = [...new Set((photoIds || []).map(Number))];
  for (const fid of ids) {
    const f = db.prepare('SELECT * FROM files WHERE id = ?').get(fid);
    if (!f) throw new ApiError(422, 'PHOTO_NOT_FOUND', `照片 ${fid} 不存在`);
    if (f.owner_id !== user.id) throw new ApiError(403, 'NOT_OWNER', '不能使用他人上传的照片');
  }
  db.prepare('DELETE FROM expense_photos WHERE expense_id = ?').run(expenseId);
  ids.forEach((fid, i) => {
    db.prepare('INSERT INTO expense_photos (expense_id, file_id, position) VALUES (?, ?, ?)')
      .run(expenseId, fid, i);
  });
}