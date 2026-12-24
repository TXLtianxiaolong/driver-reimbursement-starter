// 端到端验收走查：对应需求文档 §8 与 tasks.md 任务组 10（10.1–10.8）。
// 全链路走真实 HTTP API：司机端 + 财务端 + 通知派发。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../helpers.js';
import { startDispatcher } from '../../server/notifications/dispatcher.js';
import { InAppChannel } from '../../server/notifications/channel.js';

const MSG = '高速费 120元 2026-12-20 京A12345 运单号YD20261220001';

async function dispatch(h) {
  const d = startDispatcher({ db: h.db, config: h.config, channel: new InAppChannel() });
  await d.tick();
  d.stop();
}

// 走完整提交链路：上传照片 → 聊天草稿 → （可选修改）→ 提交。
async function submitExpense(h, token, { message = MSG, patch = null, confirmDuplicate = false } = {}) {
  const photo = await h.uploadPhoto(token, '高速费-票据.png');
  const draft = await h.request('POST', '/api/driver/expenses/draft', { token, body: { message, photoIds: [photo.id] } });
  assert.equal(draft.status, 201, JSON.stringify(draft.json));
  let ex = draft.json.expense;
  if (patch) {
    const p = await h.request('PATCH', `/api/driver/expenses/${ex.id}`, { token, body: { expectedVersion: ex.version, ...patch } });
    assert.equal(p.status, 200, JSON.stringify(p.json));
    ex = p.json.expense;
  }
  const s = await h.request('POST', `/api/driver/expenses/${ex.id}/submit`, { token, body: { expectedVersion: ex.version, confirmDuplicate } });
  assert.equal(s.status, 200, JSON.stringify(s.json));
  return s.json.expense;
}

test('10.1 场景1：登录→聊天提交→核对补齐→确认提交，全链路', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const zhang = await h.login('zhangsan');
  const ex = await submitExpense(h, zhang.token);
  assert.equal(ex.status, 'pending_review');
  assert.equal(ex.type, '高速费');
  assert.equal(ex.amount, 120);
  assert.equal(ex.expenseDate, '2026-12-20');
  assert.equal(ex.plateNo, '京A12345');
  assert.equal(ex.waybillNo, 'YD20261220001');
  assert.equal(ex.driverName, '张三');
  assert.ok(ex.photos.length >= 1);
  const cai = await h.login('caiwu');
  const list = await h.request('GET', '/api/finance/expenses?status=pending_review', { token: cai.token });
  assert.ok(list.json.expenses.some(e => e.id === ex.id));
});

test('10.2 场景2：必填缺失被指出、补齐前不能提交、识别结果可修改', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const zhang = await h.login('zhangsan');
  const photo = await h.uploadPhoto(zhang.token);
  const draft = await h.request('POST', '/api/driver/expenses/draft', { token: zhang.token, body: { message: '停车费', photoIds: [photo.id] } });
  let ex = draft.json.expense;
  const bad = await h.request('POST', `/api/driver/expenses/${ex.id}/submit`, { token: zhang.token, body: { expectedVersion: ex.version } });
  assert.equal(bad.status, 422);
  assert.equal(bad.json.code, 'MISSING_FIELDS');
  const missing = bad.json.missing.map(m => m.field);
  for (const f of ['amount', 'expenseDate', 'plateNo']) assert.ok(missing.includes(f), f);
  assert.ok(!missing.includes('waybillNo'), 'D14：运单号不再必填');
  // 识别结果可修改；运单号留空直接提交（选填）
  const p = await h.request('PATCH', `/api/driver/expenses/${ex.id}`, { token: zhang.token, body: {
    expectedVersion: ex.version, amount: 120, expenseDate: '2026-12-21', plateNo: '京A12345',
  } });
  assert.equal(p.status, 200);
  ex = p.json.expense;
  const ok = await h.request('POST', `/api/driver/expenses/${ex.id}/submit`, { token: zhang.token, body: { expectedVersion: ex.version } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.expense.amount, 120);
  assert.equal(ok.json.expense.waybillNo, null);
  assert.equal(ok.json.expense.status, 'pending_review');
});

test('D14 运单号选填：留空可提交，空值重复检查仍生效', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const zhang = await h.login('zhangsan');
  const msgNoWb = '高速费 120元 2026-12-20 京A12345';
  const first = await submitExpense(h, zhang.token, { message: msgNoWb });
  assert.equal(first.waybillNo, null);
  assert.equal(first.status, 'pending_review');
  // 第二张三要素相同且运单号同为空 → 仍提示重复（空值与空值视为相同）
  const photo = await h.uploadPhoto(zhang.token);
  const d2 = await h.request('POST', '/api/driver/expenses/draft', { token: zhang.token, body: { message: msgNoWb, photoIds: [photo.id] } });
  const ex2 = d2.json.expense;
  const dup = await h.request('POST', `/api/driver/expenses/${ex2.id}/submit`, { token: zhang.token, body: { expectedVersion: ex2.version } });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.code, 'POSSIBLE_DUPLICATE');
  assert.ok(dup.json.duplicates.some(d => d.id === first.id));
  const go = await h.request('POST', `/api/driver/expenses/${ex2.id}/submit`, { token: zhang.token, body: { expectedVersion: ex2.version, confirmDuplicate: true } });
  assert.equal(go.status, 200);
  // 填了运单号的单不与空值单命中
  const third = await submitExpense(h, zhang.token, { message: '高速费 120元 2026-12-20 京A12345 运单号YD20261220077' });
  assert.equal(third.status, 'pending_review');
});

test('10.3 场景3：四要素相同提示可能重复，可继续提交或返回修改', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const zhang = await h.login('zhangsan');
  const first = await submitExpense(h, zhang.token);
  // 第二张四要素全同 → 提示重复
  const photo = await h.uploadPhoto(zhang.token);
  const d2 = await h.request('POST', '/api/driver/expenses/draft', { token: zhang.token, body: { message: MSG, photoIds: [photo.id] } });
  let ex2 = d2.json.expense;
  const dup = await h.request('POST', `/api/driver/expenses/${ex2.id}/submit`, { token: zhang.token, body: { expectedVersion: ex2.version } });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.code, 'POSSIBLE_DUPLICATE');
  assert.ok(dup.json.duplicates.some(d => d.id === first.id));
  assert.ok(!dup.json.duplicates.some(d => d.id === ex2.id));
  // 路径1：继续提交
  const go = await h.request('POST', `/api/driver/expenses/${ex2.id}/submit`, { token: zhang.token, body: { expectedVersion: ex2.version, confirmDuplicate: true } });
  assert.equal(go.status, 200);
  // 路径2：返回修改（改金额后不再重复）
  const d3 = await h.request('POST', '/api/driver/expenses/draft', { token: zhang.token, body: { message: MSG, photoIds: [photo.id] } });
  let ex3 = d3.json.expense;
  const dup3 = await h.request('POST', `/api/driver/expenses/${ex3.id}/submit`, { token: zhang.token, body: { expectedVersion: ex3.version } });
  assert.equal(dup3.status, 409);
  const p3 = await h.request('PATCH', `/api/driver/expenses/${ex3.id}`, { token: zhang.token, body: { expectedVersion: ex3.version, amount: 130 } });
  ex3 = p3.json.expense;
  const ok3 = await h.request('POST', `/api/driver/expenses/${ex3.id}/submit`, { token: zhang.token, body: { expectedVersion: ex3.version } });
  assert.equal(ok3.status, 200);
});

test('10.4 场景4：财务未审核时司机修改已提交信息与票据', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const zhang = await h.login('zhangsan');
  const cai = await h.login('caiwu');
  const ex = await submitExpense(h, zhang.token);
  const photoB = await h.uploadPhoto(zhang.token, '票据B.png');
  const p = await h.request('PATCH', `/api/driver/expenses/${ex.id}`, { token: zhang.token, body: { expectedVersion: ex.version, amount: 150, photoIds: [photoB.id] } });
  assert.equal(p.status, 200);
  const fin = await h.request('GET', `/api/finance/expenses/${ex.id}`, { token: cai.token });
  assert.equal(fin.json.expense.amount, 150);
  assert.deepEqual(fin.json.expense.photos.map(x => x.id), [photoB.id]);
});

test('10.5 场景5：拒绝必填原因→通知含原因→原单修改重提', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const zhang = await h.login('zhangsan');
  const cai = await h.login('caiwu');
  const ex = await submitExpense(h, zhang.token);
  const noReason = await h.request('POST', `/api/finance/expenses/${ex.id}/review`, { token: cai.token, body: { decision: 'reject', expectedVersion: ex.version } });
  assert.equal(noReason.status, 422);
  assert.equal(noReason.json.code, 'REASON_REQUIRED');
  const rej = await h.request('POST', `/api/finance/expenses/${ex.id}/review`, { token: cai.token, body: { decision: 'reject', reason: '票据模糊', expectedVersion: ex.version } });
  assert.equal(rej.status, 200);
  assert.equal(rej.json.expense.status, 'rejected');
  await dispatch(h);
  const notes = await h.request('GET', '/api/driver/notifications', { token: zhang.token });
  assert.ok(notes.json.notifications.some(n => n.type === 'review_rejected' && n.message.includes('票据模糊')));
  // 原单修改照片后重提：单号不变，回到待审核
  const detail = await h.request('GET', `/api/driver/expenses/${ex.id}`, { token: zhang.token });
  const photoNew = await h.uploadPhoto(zhang.token, '清晰票据.png');
  const p = await h.request('PATCH', `/api/driver/expenses/${ex.id}`, { token: zhang.token, body: { expectedVersion: detail.json.expense.version, photoIds: [photoNew.id] } });
  const re = await h.request('POST', `/api/driver/expenses/${ex.id}/submit`, { token: zhang.token, body: { expectedVersion: p.json.expense.version } });
  assert.equal(re.status, 200);
  assert.equal(re.json.expense.code, ex.code);
  assert.equal(re.json.expense.status, 'pending_review');
  const list = await h.request('GET', '/api/finance/expenses?status=pending_review', { token: cai.token });
  assert.ok(list.json.expenses.some(e => e.id === ex.id));
  // 历史可见拒绝原因与修改痕迹（D7）
  const d2 = await h.request('GET', `/api/driver/expenses/${ex.id}`, { token: zhang.token });
  assert.ok(d2.json.events.some(e => e.type === 'review_rejected' && e.detail?.reason === '票据模糊'));
  assert.ok(d2.json.events.some(e => e.type === 'updated'));
  assert.ok(d2.json.events.some(e => e.type === 'resubmitted'));
});

test('10.6 场景6：审核通过通知→线下打款→标记已付款→付款通知', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const zhang = await h.login('zhangsan');
  const cai = await h.login('caiwu');
  const ex = await submitExpense(h, zhang.token);
  const ap = await h.request('POST', `/api/finance/expenses/${ex.id}/review`, { token: cai.token, body: { decision: 'approve', expectedVersion: ex.version } });
  assert.equal(ap.status, 200);
  assert.equal(ap.json.expense.status, 'pending_payment');
  await dispatch(h);
  let notes = (await h.request('GET', '/api/driver/notifications', { token: zhang.token })).json.notifications;
  assert.ok(notes.some(n => n.type === 'review_approved'));
  assert.ok(!notes.some(n => n.type === 'paid'), '未标记不得发付款通知');
  const paid = await h.request('POST', `/api/finance/expenses/${ex.id}/mark-paid`, { token: cai.token, body: { expectedVersion: ap.json.expense.version } });
  assert.equal(paid.status, 200);
  assert.equal(paid.json.expense.status, 'paid');
  assert.equal(paid.json.expense.paidByName, '王芳');
  assert.ok(paid.json.expense.paidAt);
  await dispatch(h);
  notes = (await h.request('GET', '/api/driver/notifications', { token: zhang.token })).json.notifications;
  assert.ok(notes.some(n => n.type === 'paid'));
});

test('10.7 场景7：司机仅见本人记录，财务可见全部并分类筛选', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const zhang = await h.login('zhangsan');
  const li = await h.login('lisi');
  const cai = await h.login('caiwu');
  const a = await submitExpense(h, zhang.token);
  const b = await submitExpense(h, li.token, { message: '油费 300元 2026-12-19 京B67890 运单号YD20261219002' });
  const zList = (await h.request('GET', '/api/driver/expenses', { token: zhang.token })).json.expenses;
  assert.ok(zList.some(e => e.id === a.id));
  assert.ok(!zList.some(e => e.id === b.id));
  const cross = await h.request('GET', `/api/driver/expenses/${b.id}`, { token: zhang.token });
  assert.equal(cross.status, 403);
  const all = (await h.request('GET', '/api/finance/expenses?status=pending_review', { token: cai.token })).json.expenses;
  assert.ok(all.some(e => e.id === a.id) && all.some(e => e.id === b.id));
  const filtered = (await h.request('GET', `/api/finance/expenses?status=pending_review&driverId=${b.driverId}&type=油费&dateFrom=2026-12-19&dateTo=2026-12-19`, { token: cai.token })).json.expenses;
  assert.deepEqual(filtered.map(e => e.id), [b.id]);
});

test('10.8 并发路径A：司机先保存，财务旧页面审核被拒，刷新后可审核', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const zhang = await h.login('zhangsan');
  const cai = await h.login('caiwu');
  const ex = await submitExpense(h, zhang.token);
  const finView = await h.request('GET', `/api/finance/expenses/${ex.id}`, { token: cai.token });
  const oldVersion = finView.json.expense.version;
  const p = await h.request('PATCH', `/api/driver/expenses/${ex.id}`, { token: zhang.token, body: { expectedVersion: ex.version, amount: 180 } });
  assert.equal(p.status, 200);
  const stale = await h.request('POST', `/api/finance/expenses/${ex.id}/review`, { token: cai.token, body: { decision: 'approve', expectedVersion: oldVersion } });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.code, 'VERSION_CONFLICT');
  const fresh = await h.request('GET', `/api/finance/expenses/${ex.id}`, { token: cai.token });
  assert.equal(fresh.json.expense.amount, 180);
  const ok = await h.request('POST', `/api/finance/expenses/${ex.id}/review`, { token: cai.token, body: { decision: 'approve', expectedVersion: fresh.json.expense.version } });
  assert.equal(ok.status, 200);
});

test('10.8 并发路径B：财务先审核，司机保存失败提示查看最新状态，内容不被覆盖', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const zhang = await h.login('zhangsan');
  const cai = await h.login('caiwu');
  const ex = await submitExpense(h, zhang.token);
  const drvView = await h.request('GET', `/api/driver/expenses/${ex.id}`, { token: zhang.token });
  const ap = await h.request('POST', `/api/finance/expenses/${ex.id}/review`, { token: cai.token, body: { decision: 'approve', expectedVersion: ex.version } });
  assert.equal(ap.status, 200);
  const save = await h.request('PATCH', `/api/driver/expenses/${ex.id}`, { token: zhang.token, body: { expectedVersion: drvView.json.expense.version, amount: 999 } });
  assert.equal(save.status, 409);
  assert.equal(save.json.code, 'ALREADY_REVIEWED');
  assert.ok(save.json.message.includes('已审核'));
  const after = await h.request('GET', `/api/finance/expenses/${ex.id}`, { token: cai.token });
  assert.equal(after.json.expense.amount, 120, '已审核内容不被覆盖');
});