// 通知路由（任务组 9）：/driver/notifications（司机本人通知）、/admin/alerts（管理员告警）。
// 挂载在 /api 下（见 app.js），认证由 authMiddleware 完成，角色在各路由内自行校验。
import { Router } from 'express';
import { requireRole } from '../kernel/auth.js';

const router = Router();

// 司机通知列表：仅本人、仅 status=sent，sent_at 倒序（同刻按 id 倒序兜底）。
router.get('/driver/notifications', requireRole('driver'), (req, res) => {
  const db = req.app.locals.db;
  const rows = db.prepare(
    `SELECT n.id, n.type, n.payload, n.expense_id, n.created_at, e.code AS expense_code
     FROM notification_outbox n
     JOIN expenses e ON e.id = n.expense_id
     WHERE n.driver_id = ? AND n.status = 'sent'
     ORDER BY n.sent_at DESC, n.id DESC`
  ).all(req.user.id);
  const notifications = rows.map((r) => ({
    id: r.id,
    type: r.type,
    message: JSON.parse(r.payload).message ?? '',
    expenseId: r.expense_id,
    expenseCode: r.expense_code,
    createdAt: r.created_at,
  }));
  res.json({ notifications });
});

// 管理员告警列表：倒序（最新在前）。
router.get('/admin/alerts', requireRole('admin'), (req, res) => {
  const db = req.app.locals.db;
  const rows = db.prepare('SELECT * FROM alerts ORDER BY id DESC').all();
  const alerts = rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    message: r.message,
    detail: r.detail == null ? null : JSON.parse(r.detail),
    createdAt: r.created_at,
  }));
  res.json({ alerts });
});

export default router;
