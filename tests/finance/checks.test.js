// 财务端测试：第二轮 11.3 checks 留痕小扩展（D15）。
// 覆盖：approve/reject/mark-paid 提供 checks 时事件 detail.checks 落库；
// 非法 checks（超 5 项 / 单项超 50 字符 / 非数组 / 非字符串项）→ 422 INVALID_FIELD 且零写入；
// 不带 checks 的旧调用保持兼容（detail 形状与第一轮一致）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, insertExpense } from '../helpers.js';

async function setup() {
  const h = await makeApp();
  const fin = await h.login('caiwu');
  return { h, token: fin.token, fin };
}
const eventsOf = (db, id) => db.prepare('SELECT * FROM expense_events WHERE expense_id = ? ORDER BY id').all(id);
const outboxOf = (db, id) => db.prepare('SELECT * FROM notification_outbox WHERE expense_id = ? ORDER BY id').all(id);

const APPROVE_CHECKS = ['票据清晰真实，与报销费用一致', '金额与票据核对无误'];
const PAID_CHECKS = ['已完成线下打款，收款人与报销人核对一致'];

test('11.3 审核通过带 checks：detail.checks 落库留痕，流转/通知不受影响', async t => {
  const { h, token, fin } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db);
  const r = await h.request('POST', `/api/finance/expenses/${row.id}/review`, {
    token, body: { decision: 'approve', expectedVersion: row.version, checks: APPROVE_CHECKS },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.expense.status, 'pending_payment');
  const ev = eventsOf(h.db, row.id);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].type, 'review_approved');
  assert.equal(ev[0].actor_id, fin.user.id);
  assert.deepEqual(JSON.parse(ev[0].detail), { checks: APPROVE_CHECKS });
  // 通知 payload 不含 checks（留痕只进事件，不改通知形状）
  const ob = outboxOf(h.db, row.id);
  assert.equal(ob.length, 1);
  const payload = JSON.parse(ob[0].payload);
  assert.ok(!('checks' in payload));
});

test('11.3 审核不通过带 checks：detail = {reason, checks}，原因与核对项同时留痕', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db);
  const r = await h.request('POST', `/api/finance/expenses/${row.id}/review`, {
    token, body: { decision: 'reject', reason: '票据模糊', expectedVersion: row.version, checks: ['已与司机确认退回原因'] },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.expense.status, 'rejected');
  const ev = eventsOf(h.db, row.id);
  assert.equal(ev[0].type, 'review_rejected');
  assert.deepEqual(JSON.parse(ev[0].detail), { reason: '票据模糊', checks: ['已与司机确认退回原因'] });
  // 通知 payload 仍只含 reason，不含 checks
  const payload = JSON.parse(outboxOf(h.db, row.id)[0].payload);
  assert.equal(payload.reason, '票据模糊');
  assert.ok(!('checks' in payload));
});

test('11.3 标记已付款带 checks：detail.checks 落库，paid 流转与通知不受影响', async t => {
  const { h, token, fin } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db, { status: 'pending_payment' });
  const r = await h.request('POST', `/api/finance/expenses/${row.id}/mark-paid`, {
    token, body: { expectedVersion: row.version, checks: PAID_CHECKS },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.expense.status, 'paid');
  assert.equal(r.json.expense.paidBy, fin.user.id);
  const ev = eventsOf(h.db, row.id);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].type, 'payment_marked');
  assert.deepEqual(JSON.parse(ev[0].detail), { checks: PAID_CHECKS });
  const ob = outboxOf(h.db, row.id);
  assert.equal(ob.length, 1);
  assert.equal(ob[0].type, 'paid');
  assert.ok(!('checks' in JSON.parse(ob[0].payload)));
});

test('11.3 review 非法 checks → 422 INVALID_FIELD：超 5 项/单项超 50 字符/非数组/非字符串项，零写入', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const badChecks = [
    ['1', '2', '3', '4', '5', '6'],        // 超 5 项
    ['长'.repeat(51)],                      // 单项超 50 字符
    '票据清晰真实',                          // 非数组：字符串
    { a: '票据清晰真实' },                   // 非数组：对象
    123,                                    // 非数组：数字
    [123],                                  // 数组含非字符串项
    [''],                                   // 空字符串项
  ];
  for (const checks of badChecks) {
    const row = insertExpense(h.db);
    const r = await h.request('POST', `/api/finance/expenses/${row.id}/review`, {
      token, body: { decision: 'approve', expectedVersion: row.version, checks },
    });
    assert.equal(r.status, 422, JSON.stringify(checks));
    assert.equal(r.json.code, 'INVALID_FIELD');
    assert.equal(r.json.errors[0].field, 'checks');
    // 零写入：状态/版本不变，无事件、无通知
    const after = h.db.prepare('SELECT * FROM expenses WHERE id = ?').get(row.id);
    assert.equal(after.status, 'pending_review');
    assert.equal(after.version, row.version);
    assert.equal(eventsOf(h.db, row.id).length, 0);
    assert.equal(outboxOf(h.db, row.id).length, 0);
  }
});

test('11.3 mark-paid 非法 checks → 422 INVALID_FIELD：超 5 项/单项超 50 字符/非数组，零写入', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const badChecks = [
    ['1', '2', '3', '4', '5', '6'],
    ['长'.repeat(51)],
    '已完成线下打款',
    [null],
  ];
  for (const checks of badChecks) {
    const row = insertExpense(h.db, { status: 'pending_payment' });
    const r = await h.request('POST', `/api/finance/expenses/${row.id}/mark-paid`, {
      token, body: { expectedVersion: row.version, checks },
    });
    assert.equal(r.status, 422, JSON.stringify(checks));
    assert.equal(r.json.code, 'INVALID_FIELD');
    assert.equal(r.json.errors[0].field, 'checks');
    const after = h.db.prepare('SELECT * FROM expenses WHERE id = ?').get(row.id);
    assert.equal(after.status, 'pending_payment');
    assert.equal(after.version, row.version);
    assert.equal(after.paid_by, null);
    assert.equal(eventsOf(h.db, row.id).length, 0);
    assert.equal(outboxOf(h.db, row.id).length, 0);
  }
});

test('11.3 边界与兼容：5 项×50 字符恰好合法；不带 checks 的旧调用 detail 形状不变', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  // 恰好 5 项、每项恰好 50 字符 → 200 且完整落库
  const maxChecks = Array.from({ length: 5 }, (_, i) => `${i}`.padEnd(50, '核'));
  const row = insertExpense(h.db);
  const ok = await h.request('POST', `/api/finance/expenses/${row.id}/review`, {
    token, body: { decision: 'approve', expectedVersion: row.version, checks: maxChecks },
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(JSON.parse(eventsOf(h.db, row.id)[0].detail), { checks: maxChecks });
  // 旧调用兼容：approve 不带 checks → detail 为 null；reject 不带 checks → 仅 {reason}；paid 不带 → null
  const r2 = insertExpense(h.db);
  await h.request('POST', `/api/finance/expenses/${r2.id}/review`, {
    token, body: { decision: 'approve', expectedVersion: r2.version },
  });
  assert.equal(eventsOf(h.db, r2.id)[0].detail, null);
  const r3 = insertExpense(h.db);
  await h.request('POST', `/api/finance/expenses/${r3.id}/review`, {
    token, body: { decision: 'reject', reason: '票据模糊', expectedVersion: r3.version },
  });
  assert.deepEqual(JSON.parse(eventsOf(h.db, r3.id)[0].detail), { reason: '票据模糊' });
  const r4 = insertExpense(h.db, { status: 'pending_payment' });
  await h.request('POST', `/api/finance/expenses/${r4.id}/mark-paid`, {
    token, body: { expectedVersion: r4.version },
  });
  assert.equal(eventsOf(h.db, r4.id)[0].detail, null);
});

test('11.3 详情历史 events 透出 checks：财务可在详情看到人工核对留痕', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db);
  await h.request('POST', `/api/finance/expenses/${row.id}/review`, {
    token, body: { decision: 'approve', expectedVersion: row.version, checks: APPROVE_CHECKS },
  });
  const d = await h.request('GET', `/api/finance/expenses/${row.id}`, { token });
  assert.equal(d.status, 200);
  const ev = d.json.events.find(e => e.type === 'review_approved');
  assert.deepEqual(ev.detail, { checks: APPROVE_CHECKS });
});