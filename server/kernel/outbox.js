// D13：通知先持久化（outbox），与审核/标记事务同库同事务写入，异步发送。
// type: review_approved | review_rejected | paid
export function enqueueNotification(db, { expenseId, driverId, type, payload }) {
  const r = db.prepare(
    `INSERT INTO notification_outbox (expense_id, driver_id, type, payload)
     VALUES (?, ?, ?, ?)`
  ).run(expenseId, driverId, type, JSON.stringify(payload || {}));
  return Number(r.lastInsertRowid);
}

export function logAlert(db, { kind, message, detail = null }) {
  db.prepare('INSERT INTO alerts (kind, message, detail) VALUES (?, ?, ?)')
    .run(kind, message, detail == null ? null : JSON.stringify(detail));
}