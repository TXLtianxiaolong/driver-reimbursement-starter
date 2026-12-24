// 任务 5.1–5.5：审核前修改、乐观锁并发、已审核截止点、退回原单重提、历史展示；越权。
// 说明：财务端接口由模块 B 开发，可能尚未实现。本文件用内核 helper（getForFinance/
// assertVersion/assertTransition）模拟财务侧读取与校验，或直接 UPDATE 状态模拟财务已审核。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, insertExpense } from '../helpers.js';
import { getForFinance, toDto, assertVersion, logEvent } from '../../server/kernel/expenses.js';
import { assertTransition } from '../../server/kernel/stateMachine.js';
import { ApiError } from '../../server/kernel/errors.js';

// 模拟财务提交审核结果（财务接口未实现，直接落库）
function simulateReview(h, id, status) {
  const cai = h.db.prepare('SELECT id FROM users WHERE username = ?').get('caiwu');
  h.db.prepare(
    `UPDATE expenses SET status = ?, reviewed_by = ?, reviewed_at = datetime('now'),
      version = version + 1, updated_at = datetime('now') WHERE id = ?`
  ).run(status, cai.id, id);
}

test('5.1 待审核修改成功，财务侧看到最新内容', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const row = insertExpense(h.db); // pending_review v1 金额 120
  const newPhoto = await h.uploadPhoto(z.token, '新支付截图.png');
  const patch = await h.request('PATCH', `/api/driver/expenses/${row.id}`, {
    token: z.token, body: { expectedVersion: 1, amount: 130, photoIds: [newPhoto.id] },
  });
  assert.equal(patch.status, 200);
  assert.equal(patch.json.expense.amount, 130);
  assert.equal(patch.json.expense.status, 'pending_review'); // 修改不改变状态
  assert.equal(patch.json.expense.version, 2);
  assert.deepEqual(patch.json.expense.photos.map(p => p.id), [newPhoto.id]);
  // 财务侧（内核视角）读取到最新内容
  const finRow = getForFinance(h.db, row.id);
  const finDto = toDto(h.db, finRow);
  assert.equal(finDto.amount, 130);
  assert.deepEqual(finDto.photos.map(p => p.id), [newPhoto.id]);
});

test('5.2 司机先保存，财务旧版本审核被拒 VERSION_CONFLICT（内核模拟财务侧校验）', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const row = insertExpense(h.db); // v1
  const pageVersion = row.version; // 财务页面加载时的版本
  const patch = await h.request('PATCH', `/api/driver/expenses/${row.id}`, {
    token: z.token, body: { expectedVersion: 1, amount: 150 },
  });
  assert.equal(patch.status, 200);
  // 财务在旧页面提交审核：财务接口未实现，用内核 assertVersion 模拟其第一步校验
  const fresh = h.db.prepare('SELECT * FROM expenses WHERE id = ?').get(row.id);
  assert.throws(
    () => assertVersion(fresh, pageVersion, '报销单内容已更新，请刷新查看最新内容后再审核'),
    e => e instanceof ApiError && e.status === 409 && e.code === 'VERSION_CONFLICT' &&
      e.extra.currentVersion === 2 && e.message.includes('刷新')
  );
  // 司机自己用旧版本保存同样被拒
  const stale = await h.request('PATCH', `/api/driver/expenses/${row.id}`, {
    token: z.token, body: { expectedVersion: 1, amount: 160 },
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.code, 'VERSION_CONFLICT');
  assert.equal(stale.json.currentVersion, 2);
  const unchanged = h.db.prepare('SELECT amount_cents FROM expenses WHERE id = ?').get(row.id);
  assert.equal(unchanged.amount_cents, 15000);
});

test('5.3 财务已审核后司机保存 → 409 ALREADY_REVIEWED，内容不被覆盖', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  for (const status of ['pending_payment', 'paid']) {
    const row = insertExpense(h.db, { status: 'pending_review' });
    simulateReview(h, row.id, status); // 模拟财务已提交审核结果
    const patch = await h.request('PATCH', `/api/driver/expenses/${row.id}`, {
      token: z.token, body: { expectedVersion: 2, amount: 999 },
    });
    assert.equal(patch.status, 409, status);
    assert.equal(patch.json.code, 'ALREADY_REVIEWED', status);
    assert.equal(patch.json.message, '该单已审核，请查看最新状态', status);
    // 提交同样被截止点阻止
    const sub = await h.request('POST', `/api/driver/expenses/${row.id}/submit`, {
      token: z.token, body: { expectedVersion: 2 },
    });
    assert.equal(sub.status, 409, status);
    assert.equal(sub.json.code, 'ALREADY_REVIEWED', status);
    // 已审核内容不被覆盖
    const after = h.db.prepare('SELECT amount_cents, status FROM expenses WHERE id = ?').get(row.id);
    assert.equal(after.amount_cents, 12000, status);
    assert.equal(after.status, status, status);
  }
});

test('5.4 退回原单修改重提：单号不变、回到待审核、不生成新单、拒绝原因清空', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const row = insertExpense(h.db, { status: 'rejected', reason: '票据模糊，请更换清晰照片' });
  const before = h.db.prepare('SELECT COUNT(*) AS n FROM expenses').get().n;
  const newPhoto = await h.uploadPhoto(z.token, '清晰票据.png');
  const patch = await h.request('PATCH', `/api/driver/expenses/${row.id}`, {
    token: z.token, body: { expectedVersion: row.version, photoIds: [newPhoto.id] },
  });
  assert.equal(patch.status, 200);
  assert.equal(patch.json.expense.status, 'rejected'); // rejected 编辑后仍为 rejected
  const sub = await h.request('POST', `/api/driver/expenses/${row.id}/submit`, {
    token: z.token, body: { expectedVersion: patch.json.expense.version },
  });
  assert.equal(sub.status, 200);
  const e = sub.json.expense;
  assert.equal(e.id, row.id);
  assert.equal(e.code, row.code); // 单号不变
  assert.equal(e.status, 'pending_review');
  assert.equal(e.rejectReason, null);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM expenses').get().n, before); // 不生成新单
  // 财务可再次审核（内核状态机允许 pending_review → pending_payment/rejected）
  assert.doesNotThrow(() => assertTransition(e.status, 'pending_payment'));
  assert.doesNotThrow(() => assertTransition(e.status, 'rejected'));
  assert.ok(getForFinance(h.db, row.id));
});

test('5.5 重提后详情可见历史拒绝原因与修改痕迹，倒序排列', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const row = insertExpense(h.db, { status: 'rejected', reason: '票据模糊，请更换清晰照片' });
  // 模拟财务审核不通过的历史事件（财务接口未实现，用内核 logEvent 落库）
  const cai = h.db.prepare('SELECT id FROM users WHERE username = ?').get('caiwu');
  logEvent(h.db, {
    expenseId: row.id, actorId: cai.id, actorRole: 'finance',
    type: 'review_rejected', detail: { reason: '票据模糊，请更换清晰照片' },
  });
  const newPhoto = await h.uploadPhoto(z.token, '清晰票据.png');
  const patch = await h.request('PATCH', `/api/driver/expenses/${row.id}`, {
    token: z.token, body: { expectedVersion: row.version, amount: 125, photoIds: [newPhoto.id] },
  });
  assert.equal(patch.status, 200);
  const sub = await h.request('POST', `/api/driver/expenses/${row.id}/submit`, {
    token: z.token, body: { expectedVersion: patch.json.expense.version },
  });
  assert.equal(sub.status, 200);
  const d = await h.request('GET', `/api/driver/expenses/${row.id}`, { token: z.token });
  const events = d.json.events;
  // 倒序：最新事件在最前
  const ids = events.map(e => e.id);
  assert.deepEqual(ids, [...ids].sort((a, b) => b - a));
  assert.equal(events[0].type, 'resubmitted');
  // 历史拒绝原因原文可见
  const rej = events.find(e => e.type === 'review_rejected');
  assert.equal(rej.detail.reason, '票据模糊，请更换清晰照片');
  assert.equal(rej.actorName, '王芳');
  // 修改痕迹：金额与照片变更
  const upd = events.find(e => e.type === 'updated');
  assert.deepEqual(upd.detail.changes.amount, { from: 120, to: 125 });
  assert.deepEqual(upd.detail.changes.photos.to, [newPhoto.id]);
});

test('越权与权限：他人单据 403、不存在 404、非司机角色 403、未登录 401', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const l = await h.login('lisi');
  const row = insertExpense(h.db); // 张三的单
  for (const [method, path, body] of [
    ['GET', `/api/driver/expenses/${row.id}`, undefined],
    ['PATCH', `/api/driver/expenses/${row.id}`, { expectedVersion: row.version, amount: 1 }],
    ['POST', `/api/driver/expenses/${row.id}/submit`, { expectedVersion: row.version }],
  ]) {
    const r = await h.request(method, path, { token: l.token, body });
    assert.equal(r.status, 403, `${method} ${path}`);
    assert.equal(r.json.code, 'NOT_OWNER', `${method} ${path}`);
  }
  // 李四列表不含张三的单
  const list = await h.request('GET', '/api/driver/expenses', { token: l.token });
  assert.ok(!list.json.expenses.some(e => e.id === row.id));
  // 不存在
  const nf = await h.request('GET', '/api/driver/expenses/99999', { token: z.token });
  assert.equal(nf.status, 404);
  assert.equal(nf.json.code, 'NOT_FOUND');
  // 非司机角色
  const fin = await h.login('caiwu');
  const forbidden = await h.request('GET', '/api/driver/expenses', { token: fin.token });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.json.code, 'FORBIDDEN');
  // 未登录
  const anon = await h.request('GET', '/api/driver/expenses');
  assert.equal(anon.status, 401);
});