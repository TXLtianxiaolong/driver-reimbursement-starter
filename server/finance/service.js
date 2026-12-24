// 财务端业务逻辑（任务 6.1–6.3、7.1–7.4、8.1–8.2；第二轮 11.3 checks 留痕小扩展）。
// 状态机/权限/乐观锁/历史/outbox 全部复用内核 helper，见 docs/开发约定.md。
import { ApiError } from '../kernel/errors.js';
import { STATUS, EXPENSE_TYPES, assertTransition } from '../kernel/stateMachine.js';
import { isValidDate } from '../kernel/validators.js';
import { getRow, getForFinance, toDto, listEvents, assertVersion, logEvent } from '../kernel/expenses.js';
import { enqueueNotification } from '../kernel/outbox.js';

// 财务列表仅暴露四种正式状态，草稿对财务不可见。
const LIST_STATUSES = [STATUS.PENDING_REVIEW, STATUS.REJECTED, STATUS.PENDING_PAYMENT, STATUS.PAID];

function fieldError(field, label, message) {
  return new ApiError(422, 'INVALID_FIELD', message, { errors: [{ field, label, message }] });
}

// 11.3/D15：可选人工核对项留痕。checks 缺省或空数组视为未提供（返回 null，兼容旧调用）；
// 提供时必须为字符串数组，≤5 项、每项≤50 字符，非法 → 422 INVALID_FIELD。
// 服务端不强制 checks（确认门槛在 UI），仅写入事件 detail 留痕。
function parseChecks(body) {
  if (body.checks === undefined || body.checks === null) return null;
  const invalid = message => fieldError('checks', '核对项', message);
  if (!Array.isArray(body.checks)) throw invalid('checks 必须为字符串数组');
  if (body.checks.length > 5) throw invalid('checks 最多 5 项');
  for (const c of body.checks) {
    if (typeof c !== 'string' || c.trim() === '') throw invalid('checks 每项必须为非空字符串');
    if (c.length > 50) throw invalid('checks 每项不能超过 50 字符');
  }
  const checks = body.checks.map(c => c.trim());
  return checks.length === 0 ? null : checks;
}

// 同一事务包裹写操作：UPDATE + logEvent + enqueueNotification（D13）。
function inTransaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// 6.1/6.2：分类列表 + 司机/类型/日期区间组合筛选（日期按 expense_date，D5，含边界）。
export function listExpenses(db, query = {}) {
  const { status, driverId, type, dateFrom, dateTo } = query;
  if (!LIST_STATUSES.includes(status)) {
    throw fieldError('status', '状态', 'status 必填，且必须为 pending_review/rejected/pending_payment/paid 之一');
  }
  const where = ['status = ?'];
  const params = [status];
  if (driverId !== undefined && driverId !== '') {
    if (!/^\d+$/.test(String(driverId))) throw fieldError('driverId', '司机', 'driverId 必须为司机账号 ID');
    where.push('driver_id = ?');
    params.push(Number(driverId));
  }
  if (type !== undefined && type !== '') {
    if (!EXPENSE_TYPES.includes(type)) throw fieldError('type', '费用类型', '费用类型仅支持高速费、停车费、油费、电费');
    where.push('type = ?');
    params.push(type);
  }
  if (dateFrom !== undefined && dateFrom !== '') {
    if (!isValidDate(dateFrom)) throw fieldError('dateFrom', '起始日期', '日期格式须为 YYYY-MM-DD 且为有效日期');
    where.push('expense_date >= ?');
    params.push(dateFrom);
  }
  if (dateTo !== undefined && dateTo !== '') {
    if (!isValidDate(dateTo)) throw fieldError('dateTo', '截止日期', '日期格式须为 YYYY-MM-DD 且为有效日期');
    where.push('expense_date <= ?');
    params.push(dateTo);
  }
  return db.prepare(
    `SELECT * FROM expenses WHERE ${where.join(' AND ')} ORDER BY updated_at DESC, id DESC`
  ).all(...params).map(r => toDto(db, r));
}

// 6.2：全部司机账号，供筛选下拉。
export function listDrivers(db) {
  return db.prepare(`SELECT id, name FROM users WHERE role = 'driver' ORDER BY id`).all();
}

// 6.3：详情 = 全字段 DTO + 历史倒序（D7）。草稿/不存在对财务均为 404。
export function getDetail(db, id) {
  const row = getForFinance(db, id);
  return { expense: toDto(db, row), events: listEvents(db, row.id) };
}

// 7.1–7.4：审核。顺序：decision 合法性 → reject 原因必填 → checks 合法性 → 乐观锁 → 状态机 → 事务写入。
// 11.3：checks 提供时写入事件 detail（approve：{checks?}；reject：{reason, checks?}），仅留痕。
export function reviewExpense(db, user, id, body = {}) {
  const { decision, expectedVersion } = body;
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (decision !== 'approve' && decision !== 'reject') {
    throw fieldError('decision', '审核决定', 'decision 必须为 approve 或 reject');
  }
  if (decision === 'reject' && reason === '') {
    throw new ApiError(422, 'REASON_REQUIRED', '审核不通过必须填写拒绝原因');
  }
  const checks = parseChecks(body);
  const row = getForFinance(db, id);
  // D11/D1：司机可能已先保存修改，过期页面上的审核提交必须被拒绝。
  assertVersion(row, expectedVersion, '报销单内容已更新，请刷新查看最新内容后再审核');
  const target = decision === 'approve' ? STATUS.PENDING_PAYMENT : STATUS.REJECTED;
  assertTransition(row.status, target);
  const eventType = decision === 'approve' ? 'review_approved' : 'review_rejected';
  let detail = null;
  if (decision === 'reject') detail = checks ? { reason, checks } : { reason };
  else if (checks) detail = { checks };
  inTransaction(db, () => {
    db.prepare(
      `UPDATE expenses SET status = ?, reject_reason = ?, reviewed_by = ?, reviewed_at = datetime('now'),
        updated_at = datetime('now'), version = version + 1 WHERE id = ?`
    ).run(target, decision === 'reject' ? reason : null, user.id, row.id);
    logEvent(db, {
      expenseId: row.id, actorId: user.id, actorRole: user.role, type: eventType, detail,
    });
    const payload = { code: row.code, type: row.type, amount: row.amount_cents == null ? null : row.amount_cents / 100 };
    if (decision === 'reject') payload.reason = reason;
    enqueueNotification(db, { expenseId: row.id, driverId: row.driver_id, type: eventType, payload });
  });
  return toDto(db, getRow(db, row.id));
}

// 8.2：手动标记已付款，仅待付款可标记；记录标记人与时间（D3：系统不记录收款信息）。
// 11.3：checks 提供时写入事件 detail {checks}，仅留痕，不影响流转与通知。
export function markPaid(db, user, id, body = {}) {
  const checks = parseChecks(body);
  const row = getForFinance(db, id);
  assertVersion(row, body.expectedVersion);
  assertTransition(row.status, STATUS.PAID);
  inTransaction(db, () => {
    db.prepare(
      `UPDATE expenses SET status = 'paid', paid_by = ?, paid_at = datetime('now'),
        updated_at = datetime('now'), version = version + 1 WHERE id = ?`
    ).run(user.id, row.id);
    logEvent(db, {
      expenseId: row.id, actorId: user.id, actorRole: user.role, type: 'payment_marked',
      detail: checks ? { checks } : null,
    });
    enqueueNotification(db, {
      expenseId: row.id, driverId: row.driver_id, type: 'paid',
      payload: { code: row.code, type: row.type, amount: row.amount_cents == null ? null : row.amount_cents / 100 },
    });
  });
  return toDto(db, getRow(db, row.id));
}