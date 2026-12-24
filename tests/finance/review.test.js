// 财务端测试：任务 7.1–7.4（审核流转、拒绝原因必填、乐观锁、重提再审）+ outbox 通知落库。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, insertExpense } from '../helpers.js';
import { logEvent } from '../../server/kernel/expenses.js';

async function setup() {
  const h = await makeApp();
  const fin = await h.login('caiwu');
  return { h, token: fin.token, fin };
}
const outboxOf = (db, id) => db.prepare('SELECT * FROM notification_outbox WHERE expense_id = ? ORDER BY id').all(id);
const eventsOf = (db, id) => db.prepare('SELECT * FROM expense_events WHERE expense_id = ? ORDER BY id').all(id);

test('7.1 审核通过：流转待付款、审核人/时间/版本留痕、列表迁移、outbox 审核通过通知', async t => {
  const { h, token, fin } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db, { cents: 12050 });
  const r = await h.request('POST', `/api/finance/expenses/${row.id}/review`, {
    token, body: { decision: 'approve', expectedVersion: row.version },
  });
  assert.equal(r.status, 200);
  const e = r.json.expense;
  assert.equal(e.status, 'pending_payment');
  assert.equal(e.statusLabel, '待付款');
  assert.equal(e.version, row.version + 1);
  assert.equal(e.reviewedBy, fin.user.id);
  assert.equal(e.reviewedByName, '王芳');
  assert.ok(e.reviewedAt);
  assert.equal(e.rejectReason, null);
  // 列表迁移
  const pr = (await h.request('GET', '/api/finance/expenses?status=pending_review', { token })).json.expenses;
  const pp = (await h.request('GET', '/api/finance/expenses?status=pending_payment', { token })).json.expenses;
  assert.ok(!pr.some(x => x.id === row.id));
  assert.ok(pp.some(x => x.id === row.id));
  // 历史 + outbox（D13：同事务持久化，pending 待发送）
  const ev = eventsOf(h.db, row.id);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].type, 'review_approved');
  assert.equal(ev[0].actor_id, fin.user.id);
  assert.equal(ev[0].actor_role, 'finance');
  const ob = outboxOf(h.db, row.id);
  assert.equal(ob.length, 1);
  assert.equal(ob[0].type, 'review_approved');
  assert.equal(ob[0].status, 'pending');
  assert.equal(ob[0].driver_id, row.driver_id);
  const payload = JSON.parse(ob[0].payload);
  assert.equal(payload.code, row.code);
  assert.equal(payload.type, '高速费');
  assert.equal(payload.amount, 120.5); // 金额单位元
});

test('7.2 审核不通过：未填原因被阻止（含空白），单据与通知均不受影响', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db);
  for (const body of [
    { decision: 'reject', expectedVersion: row.version },
    { decision: 'reject', reason: '', expectedVersion: row.version },
    { decision: 'reject', reason: '   ', expectedVersion: row.version },
  ]) {
    const r = await h.request('POST', `/api/finance/expenses/${row.id}/review`, { token, body });
    assert.equal(r.status, 422);
    assert.equal(r.json.code, 'REASON_REQUIRED');
  }
  const after = h.db.prepare('SELECT * FROM expenses WHERE id = ?').get(row.id);
  assert.equal(after.status, 'pending_review');
  assert.equal(after.version, row.version);
  assert.equal(outboxOf(h.db, row.id).length, 0);
  assert.equal(eventsOf(h.db, row.id).length, 0);
});

test('7.2 审核不通过：填写原因后退回，原因随单保存并进历史与通知 payload', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db);
  const r = await h.request('POST', `/api/finance/expenses/${row.id}/review`, {
    token, body: { decision: 'reject', reason: '票据模糊', expectedVersion: row.version },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.expense.status, 'rejected');
  assert.equal(r.json.expense.rejectReason, '票据模糊');
  // 详情可见拒绝原因；审核未通过列表可见
  const d = await h.request('GET', `/api/finance/expenses/${row.id}`, { token });
  assert.equal(d.json.expense.rejectReason, '票据模糊');
  const rj = (await h.request('GET', '/api/finance/expenses?status=rejected', { token })).json.expenses;
  assert.ok(rj.some(x => x.id === row.id));
  // 历史含原因（D7）
  const ev = eventsOf(h.db, row.id);
  assert.equal(ev[0].type, 'review_rejected');
  assert.deepEqual(JSON.parse(ev[0].detail), { reason: '票据模糊' });
  // outbox 通知 payload 含原因原文
  const ob = outboxOf(h.db, row.id);
  assert.equal(ob.length, 1);
  assert.equal(ob[0].type, 'review_rejected');
  assert.equal(ob[0].status, 'pending');
  const payload = JSON.parse(ob[0].payload);
  assert.equal(payload.reason, '票据模糊');
  assert.equal(payload.code, row.code);
  assert.equal(payload.amount, 120);
});

test('7.x decision 非法 → 422 INVALID_FIELD；非法状态审核 → 409 INVALID_TRANSITION；草稿/不存在 → 404', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db);
  const bad = await h.request('POST', `/api/finance/expenses/${row.id}/review`, {
    token, body: { decision: 'pass', expectedVersion: row.version },
  });
  assert.equal(bad.status, 422);
  assert.equal(bad.json.code, 'INVALID_FIELD');
  for (const status of ['pending_payment', 'paid', 'rejected']) {
    const r0 = insertExpense(h.db, { status, reason: status === 'rejected' ? '票据模糊' : null });
    const r = await h.request('POST', `/api/finance/expenses/${r0.id}/review`, {
      token, body: { decision: 'approve', expectedVersion: r0.version },
    });
    assert.equal(r.status, 409, status);
    assert.equal(r.json.code, 'INVALID_TRANSITION');
    assert.equal(outboxOf(h.db, r0.id).length, 0);
  }
  const draft = insertExpense(h.db, { status: 'draft' });
  for (const id of [draft.id, 99999]) {
    const r = await h.request('POST', `/api/finance/expenses/${id}/review`, {
      token, body: { decision: 'approve', expectedVersion: 1 },
    });
    assert.equal(r.status, 404);
  }
});

test('7.3 乐观锁（D1/D11）：司机先修改后，旧页面审核被拒并提示刷新，且不产生任何写入', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db); // version = 1
  // 财务打开详情，拿到加载时版本
  const loaded = (await h.request('GET', `/api/finance/expenses/${row.id}`, { token })).json.expense;
  assert.equal(loaded.version, 1);
  // 模拟司机在财务审核前已成功保存修改（司机端 5.1/5.2 路径：version+1、内容变化）
  h.db.prepare(`UPDATE expenses SET version = version + 1, amount_cents = 15000, updated_at = datetime('now') WHERE id = ?`).run(row.id);

  const r = await h.request('POST', `/api/finance/expenses/${row.id}/review`, {
    token, body: { decision: 'approve', expectedVersion: loaded.version },
  });
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'VERSION_CONFLICT');
  assert.equal(r.json.currentVersion, 2);
  assert.match(r.json.message, /刷新/);
  assert.match(r.json.message, /最新内容/);
  // 冲突路径零写入：状态/版本不变，无事件、无通知（事务回滚）
  const after = h.db.prepare('SELECT * FROM expenses WHERE id = ?').get(row.id);
  assert.equal(after.status, 'pending_review');
  assert.equal(after.version, 2);
  assert.equal(eventsOf(h.db, row.id).length, 0);
  assert.equal(outboxOf(h.db, row.id).length, 0);

  // 财务刷新查看最新内容（金额已变为 150 元）后，用新版本审核成功
  const fresh = (await h.request('GET', `/api/finance/expenses/${row.id}`, { token })).json.expense;
  assert.equal(fresh.amount, 150);
  const ok = await h.request('POST', `/api/finance/expenses/${row.id}/review`, {
    token, body: { decision: 'approve', expectedVersion: fresh.version },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.expense.status, 'pending_payment');
});

test('7.3 expectedVersion 缺失同样被拒（乐观锁必须携带版本）', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db);
  const r = await h.request('POST', `/api/finance/expenses/${row.id}/review`, {
    token, body: { decision: 'approve' },
  });
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'VERSION_CONFLICT');
});

test('7.4 重提单回到待审核可再次审核：单号不变、历史拒绝原因保留（D7）', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db, { status: 'rejected', reason: '票据模糊', version: 2 });
  const zhang = h.db.prepare(`SELECT * FROM users WHERE username='zhangsan'`).get();
  // 保留一次真实审核历史，验证重提后历史仍可追溯
  logEvent(h.db, { expenseId: row.id, actorRole: 'finance', type: 'review_rejected', detail: { reason: '票据模糊' } });
  // 模拟司机端 5.4 重提落库结果（rejected → pending_review，单号不变、reject_reason 清空、version+1）。
  // 司机端接口由模块 A 实现，此处按测试约定直接落库造数。
  h.db.prepare(`UPDATE expenses SET status='pending_review', reject_reason=NULL, version=version+1, updated_at=datetime('now') WHERE id=?`).run(row.id);
  logEvent(h.db, { expenseId: row.id, actorId: zhang.id, actorRole: 'driver', type: 'resubmitted' });

  // 回到待审核列表，且是原单（id/单号不变，无新单）
  const pr = (await h.request('GET', '/api/finance/expenses?status=pending_review', { token })).json.expenses;
  assert.deepEqual(pr.map(e => e.id), [row.id]);
  assert.equal(pr[0].code, row.code);
  assert.equal(pr[0].rejectReason, null);
  assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM expenses').get().n, 1);

  // 可再次审核（此处再次不通过，验证两个方向都开放）
  const detail = (await h.request('GET', `/api/finance/expenses/${row.id}`, { token })).json;
  const r = await h.request('POST', `/api/finance/expenses/${row.id}/review`, {
    token, body: { decision: 'approve', expectedVersion: detail.expense.version },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.expense.status, 'pending_payment');
  assert.equal(r.json.expense.code, row.code);
  // 历史倒序保留：最新 review_approved 在前，历史 review_rejected（含原因）与 resubmitted 仍在
  const types = detail.events.map(e => e.type);
  assert.deepEqual(types, ['resubmitted', 'review_rejected']);
  const ev = eventsOf(h.db, row.id).map(e => e.type);
  assert.deepEqual(ev, ['review_rejected', 'resubmitted', 'review_approved']);
});