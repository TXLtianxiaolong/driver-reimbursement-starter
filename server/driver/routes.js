// 司机端路由（任务组 3/4/5）。内核已挂 /api/driver 前缀与 driver 角色校验。
// 请求/响应形状与错误码见 docs/开发约定.md。
import { Router } from 'express';
import * as service from './service.js';

const router = Router();

// 3.1 聊天提交生成草稿
router.post('/expenses/draft', (req, res) => {
  const { db, config } = req.app.locals;
  const result = service.createDraft(db, config, req.user, req.body || {});
  res.status(201).json(result);
});

// 本人记录列表（含草稿）
router.get('/expenses', (req, res) => {
  const { db } = req.app.locals;
  res.json({ expenses: service.listExpenses(db, req.user) });
});

// 详情 + 历史
router.get('/expenses/:id', (req, res) => {
  const { db } = req.app.locals;
  res.json(service.getDetail(db, req.params.id, req.user));
});

// 核对/修改保存
router.patch('/expenses/:id', (req, res) => {
  const { db, config } = req.app.locals;
  const expense = service.updateExpense(db, config, req.user, req.params.id, req.body || {});
  res.json({ expense });
});

// 提交/重提
router.post('/expenses/:id/submit', (req, res) => {
  const { db } = req.app.locals;
  const expense = service.submitExpense(db, req.user, req.params.id, req.body || {});
  res.json({ expense });
});

export default router;