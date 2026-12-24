// 财务端测试：任务 8.1–8.2（打款核对要素、标记已付款留痕、非法状态拒绝）+ outbox 付款通知。
// 8.3 按 D3 默认不新增收款信息字段，任务保持待业务确认。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, insertExpense } from '../helpers.js';

async function setup() {
  const h = await makeApp();
  const fin = await h.login('caiwu');
  return { h, token: fin.token, fin };
}
const outboxOf = (db, id) => db.prepare('SELECT * FROM notification_outbox WHERE expense_id = ? ORDER BY id').all(id);

test('8.1 待付款详情提供打款核对要素：报销人/金额/单号/类型/日期/车牌/运单（D3：不记录收款信息）', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db, {
    status: 'pending_payment', driverUsername: 'lisi', type: '停车费', cents: 2000,
    date: '2026-12-19', plate: '京B67890', waybill: 'YD20261219003',
  });
  const r = await h.request('GET', `/api/finance/expenses/${row.id}`, { token });
  assert.equal(r.status, 200);
  const e = r.json.expense;
  assert.equal(e.status, 'pending_payment');
  assert.equal(e.driverName, '李四');
  assert.equal(e.amount, 20);
  assert.equal(e.code, row.code);
  assert.equal(e.type, '停车费');
  assert.equal(e.expenseDate, '2026-12-19');
  assert.equal(e.plateNo, '京B67890');
  assert.equal(e.waybillNo, 'YD20261219003');
  assert.equal(e.photos.length, 1);
  // D3 默认：系统不记录收款信息，DTO 不应出现收款字段（收款信息按线下渠道取得，前端详情已注明）
  for (const key of ['payee', 'payeeAccount', 'bankAccount', '收款信息']) {
    assert.ok(!(key in e), `DTO 不应包含收款字段 ${key}`);
  }
});

test('8.2 标记已付款：待付款→已付款，标记人/时间/版本留痕，列表迁移，outbox 付款通知', async t => {
  const { h, token, fin } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db, { status: 'pending_payment', cents: 8800, type: '电费' });
  const r = await h.request('POST', `/api/finance/expenses/${row.id}/mark-paid`, {
    token, body: { expectedVersion: row.version },
  });
  assert.equal(r.status, 200);
  const e = r.json.expense;
  assert.equal(e.status, 'paid');
  assert.equal(e.statusLabel, '已付款');
  assert.equal(e.paidBy, fin.user.id);
  assert.equal(e.paidByName, '王芳');
  assert.ok(e.paidAt);
  assert.equal(e.version, row.version + 1);
  // 列表迁移：待付款消失、已付款出现
  const pp = (await h.request('GET', '/api/finance/expenses?status=pending_payment', { token })).json.expenses;
  const pd = (await h.request('GET', '/api/finance/expenses?status=paid', { token })).json.expenses;
  assert.ok(!pp.some(x => x.id === row.id));
  assert.ok(pd.some(x => x.id === row.id));
  // 历史留痕
  const ev = h.db.prepare('SELECT * FROM expense_events WHERE expense_id = ?').all(row.id);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].type, 'payment_marked');
  assert.equal(ev[0].actor_id, fin.user.id);
  assert.equal(ev[0].actor_role, 'finance');
  // outbox：paid 通知 pending，payload 含 code/type/amount(元)
  const ob = outboxOf(h.db, row.id);
  assert.equal(ob.length, 1);
  assert.equal(ob[0].type, 'paid');
  assert.equal(ob[0].status, 'pending');
  assert.equal(ob[0].driver_id, row.driver_id);
  assert.deepEqual(JSON.parse(ob[0].payload), { code: row.code, type: '电费', amount: 88 });
  // 已付款详情可见标记人与时间
  const d = (await h.request('GET', `/api/finance/expenses/${row.id}`, { token })).json.expense;
  assert.equal(d.paidByName, '王芳');
  assert.ok(d.paidAt);
});

test('8.2 非待付款单标记被拒：待审核/审核未通过/已付款均 409 INVALID_TRANSITION，零写入', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  for (const status of ['pending_review', 'rejected', 'paid']) {
    const row = insertExpense(h.db, { status, reason: status === 'rejected' ? '票据模糊' : null });
    const r = await h.request('POST', `/api/finance/expenses/${row.id}/mark-paid`, {
      token, body: { expectedVersion: row.version },
    });
    assert.equal(r.status, 409, status);
    assert.equal(r.json.code, 'INVALID_TRANSITION');
    const after = h.db.prepare('SELECT * FROM expenses WHERE id = ?').get(row.id);
    assert.equal(after.status, status);
    assert.equal(after.version, row.version);
    assert.equal(after.paid_by, null);
    assert.equal(outboxOf(h.db, row.id).length, 0);
  }
});

test('8.2 标记已付款同样受乐观锁保护：旧版本/缺版本被拒', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db, { status: 'pending_payment' });
  h.db.prepare('UPDATE expenses SET version = version + 1 WHERE id = ?').run(row.id);
  const stale = await h.request('POST', `/api/finance/expenses/${row.id}/mark-paid`, {
    token, body: { expectedVersion: row.version },
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.code, 'VERSION_CONFLICT');
  assert.equal(stale.json.currentVersion, row.version + 1);
  const missing = await h.request('POST', `/api/finance/expenses/${row.id}/mark-paid`, { token, body: {} });
  assert.equal(missing.status, 409);
  assert.equal(missing.json.code, 'VERSION_CONFLICT');
  assert.equal(outboxOf(h.db, row.id).length, 0);
});

test('8.2 不存在/草稿标记 → 404；司机 token 标记 → 403', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  assert.equal((await h.request('POST', '/api/finance/expenses/99999/mark-paid', { token, body: { expectedVersion: 1 } })).status, 404);
  const draft = insertExpense(h.db, { status: 'draft' });
  assert.equal((await h.request('POST', `/api/finance/expenses/${draft.id}/mark-paid`, { token, body: { expectedVersion: 1 } })).status, 404);
  const driver = await h.login('zhangsan');
  const row = insertExpense(h.db, { status: 'pending_payment' });
  const r = await h.request('POST', `/api/finance/expenses/${row.id}/mark-paid`, {
    token: driver.token, body: { expectedVersion: row.version },
  });
  assert.equal(r.status, 403);
});