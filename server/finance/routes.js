// 财务端路由（任务组 6/7/8）。前缀 /api/finance，角色校验由 app.js 的 requireRole('finance') 完成。
import { Router } from 'express';
import { listExpenses, listDrivers, getDetail, reviewExpense, markPaid } from './service.js';

const router = Router();

// 6.1/6.2 分类列表与组合筛选
router.get('/expenses', (req, res) => {
  res.json({ expenses: listExpenses(req.app.locals.db, req.query) });
});

// 6.2 司机筛选下拉
router.get('/drivers', (req, res) => {
  res.json({ drivers: listDrivers(req.app.locals.db) });
});

// 6.3 详情（全字段 + 历史倒序）
router.get('/expenses/:id', (req, res) => {
  res.json(getDetail(req.app.locals.db, req.params.id));
});

// 7.x 审核通过/不通过
router.post('/expenses/:id/review', (req, res) => {
  res.json({ expense: reviewExpense(req.app.locals.db, req.user, req.params.id, req.body || {}) });
});

// 8.2 标记已付款
router.post('/expenses/:id/mark-paid', (req, res) => {
  res.json({ expense: markPaid(req.app.locals.db, req.user, req.params.id, req.body || {}) });
});

export default router;