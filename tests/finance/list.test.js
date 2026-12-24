// 财务端测试：任务 6.1–6.3（分类列表、组合筛选、详情）+ 角色权限。
// 造数一律用 insertExpense 直接落库，不依赖司机端接口。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, insertExpense } from '../helpers.js';
import { logEvent } from '../../server/kernel/expenses.js';

async function setup() {
  const h = await makeApp();
  const fin = await h.login('caiwu');
  return { h, token: fin.token, fin };
}
const ids = list => list.map(e => e.id).sort((a, b) => a - b);

test('6.1 四分类列表：各状态单据出现在对应列表，草稿不可见，财务可见全部司机', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const pr = insertExpense(h.db, { status: 'pending_review' });
  const rj = insertExpense(h.db, { status: 'rejected', reason: '票据模糊' });
  const pp = insertExpense(h.db, { status: 'pending_payment', driverUsername: 'lisi' });
  const pd = insertExpense(h.db, { status: 'paid', driverUsername: 'lisi' });
  insertExpense(h.db, { status: 'draft' }); // 草稿对财务视为不存在

  const expect = { pending_review: [pr.id], rejected: [rj.id], pending_payment: [pp.id], paid: [pd.id] };
  for (const [status, want] of Object.entries(expect)) {
    const r = await h.request('GET', `/api/finance/expenses?status=${status}`, { token });
    assert.equal(r.status, 200);
    assert.deepEqual(ids(r.json.expenses), want, status);
    for (const e of r.json.expenses) assert.equal(e.status, status);
  }
  // 财务可见全部司机（张三 + 李四）
  const all = [];
  for (const s of Object.keys(expect)) {
    all.push(...(await h.request('GET', `/api/finance/expenses?status=${s}`, { token })).json.expenses);
  }
  assert.deepEqual([...new Set(all.map(e => e.driverName))].sort(), ['张三', '李四'].sort());
});

test('6.1 状态变化后列表同步：审核通过后从待审核消失、出现在待付款', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db);
  const r = await h.request('POST', `/api/finance/expenses/${row.id}/review`, {
    token, body: { decision: 'approve', expectedVersion: row.version },
  });
  assert.equal(r.status, 200);
  const prList = (await h.request('GET', '/api/finance/expenses?status=pending_review', { token })).json.expenses;
  const ppList = (await h.request('GET', '/api/finance/expenses?status=pending_payment', { token })).json.expenses;
  assert.ok(!prList.some(e => e.id === row.id), '待审核列表不再包含该单');
  assert.ok(ppList.some(e => e.id === row.id), '待付款列表包含该单');
});

test('6.1 status 必填且仅允许四状态：缺失/非法/draft 均 422 INVALID_FIELD', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  for (const q of ['', '?status=', '?status=draft', '?status=foo']) {
    const r = await h.request('GET', '/api/finance/expenses' + q, { token });
    assert.equal(r.status, 422, q);
    assert.equal(r.json.code, 'INVALID_FIELD');
    assert.equal(r.json.errors[0].field, 'status');
  }
});

test('6.2 组合筛选：司机+类型+日期区间（D5 按 expense_date，含边界），条件 AND 组合', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const zhang = h.db.prepare(`SELECT id FROM users WHERE username='zhangsan'`).get().id;
  const li = h.db.prepare(`SELECT id FROM users WHERE username='lisi'`).get().id;
  const e1 = insertExpense(h.db, { type: '高速费', date: '2026-12-20' });
  const e2 = insertExpense(h.db, { type: '油费', date: '2026-12-18' });
  const e3 = insertExpense(h.db, { type: '油费', date: '2026-12-22' });
  const e4 = insertExpense(h.db, { driverUsername: 'lisi', type: '油费', date: '2026-12-20' });

  async function q(query) {
    const r = await h.request('GET', '/api/finance/expenses?status=pending_review&' + query, { token });
    assert.equal(r.status, 200, query);
    return ids(r.json.expenses);
  }
  assert.deepEqual(await q(`driverId=${zhang}`), ids([e1, e2, e3]));
  assert.deepEqual(await q('type=油费'), ids([e2, e3, e4]));
  assert.deepEqual(await q(`driverId=${zhang}&type=油费`), ids([e2, e3]));
  // 日期含边界：18 与 20 两端都命中
  assert.deepEqual(await q('dateFrom=2026-12-18&dateTo=2026-12-20'), ids([e1, e2, e4]));
  assert.deepEqual(await q(`driverId=${zhang}&type=油费&dateFrom=2026-12-18&dateTo=2026-12-22`), ids([e2, e3]));
  assert.deepEqual(await q(`driverId=${zhang}&type=油费&dateFrom=2026-12-21&dateTo=2026-12-23`), [e3.id]);
  assert.deepEqual(await q(`driverId=${li}&type=油费&dateFrom=2026-12-20&dateTo=2026-12-20`), [e4.id]);
  // 日期筛选按费用日期而非提交时间：今天提交的单，费用日期在区间外则不命中
  assert.deepEqual(await q('dateFrom=2026-12-23&dateTo=2026-12-25'), []);
});

test('6.2 筛选参数非法：type/日期/driverId 返回 422 INVALID_FIELD', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  for (const [query, field] of [
    ['type=餐饮费', 'type'], ['dateFrom=2026-13-01', 'dateFrom'],
    ['dateTo=2026/12/20', 'dateTo'], ['driverId=abc', 'driverId'],
  ]) {
    const r = await h.request('GET', '/api/finance/expenses?status=pending_review&' + query, { token });
    assert.equal(r.status, 422, query);
    assert.equal(r.json.code, 'INVALID_FIELD');
    assert.equal(r.json.errors[0].field, field);
  }
});

test('6.1 列表按 updated_at 倒序', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const a = insertExpense(h.db);
  const b = insertExpense(h.db);
  h.db.prepare(`UPDATE expenses SET updated_at='2026-12-24 10:00:00' WHERE id=?`).run(a.id);
  h.db.prepare(`UPDATE expenses SET updated_at='2026-12-24 12:00:00' WHERE id=?`).run(b.id);
  const r = await h.request('GET', '/api/finance/expenses?status=pending_review', { token });
  assert.deepEqual(r.json.expenses.map(e => e.id), [b.id, a.id]);
});

test('6.2 司机下拉：返回全部司机账号（不含财务/管理员）', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const r = await h.request('GET', '/api/finance/drivers', { token });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.drivers.map(d => d.name).sort(), ['张三', '李四'].sort());
  for (const d of r.json.drivers) assert.ok(Number.isInteger(d.id));
});

test('6.3 详情：全字段与提交内容一致、含照片与历史倒序（D7），财务可看照片', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  const row = insertExpense(h.db, {
    code: 'BXTEST-DETAIL-0001', type: '油费', cents: 12050, date: '2026-12-18',
    plate: '京A12345', waybill: 'YD20261218002',
  });
  const zhang = h.db.prepare(`SELECT * FROM users WHERE username='zhangsan'`).get();
  logEvent(h.db, { expenseId: row.id, actorId: zhang.id, actorRole: 'driver', type: 'submitted' });
  logEvent(h.db, { expenseId: row.id, actorId: zhang.id, actorRole: 'driver', type: 'updated',
    detail: { changes: { amount: { from: 100, to: 120.5 } } } });

  const r = await h.request('GET', `/api/finance/expenses/${row.id}`, { token });
  assert.equal(r.status, 200);
  const e = r.json.expense;
  assert.equal(e.code, 'BXTEST-DETAIL-0001');
  assert.equal(e.driverName, '张三');
  assert.equal(e.type, '油费');
  assert.equal(e.amount, 120.5); // 分转元
  assert.equal(e.expenseDate, '2026-12-18');
  assert.equal(e.plateNo, '京A12345');
  assert.equal(e.waybillNo, 'YD20261218002');
  assert.equal(e.status, 'pending_review');
  assert.equal(e.statusLabel, '待审核');
  assert.equal(e.version, row.version);
  assert.equal(e.photos.length, 1);
  assert.match(e.photos[0].url, /^\/api\/files\/\d+$/);
  // 历史倒序：最新事件在前，修改痕迹可见
  assert.equal(r.json.events.length, 2);
  assert.equal(r.json.events[0].type, 'updated');
  assert.deepEqual(r.json.events[0].detail.changes.amount, { from: 100, to: 120.5 });
  assert.equal(r.json.events[1].type, 'submitted');
  assert.equal(r.json.events[1].actorName, '张三');
  // 财务可读司机上传的票据照片（照片放大的数据来源）
  const photo = await h.request('GET', e.photos[0].url, { token });
  assert.equal(photo.status, 200);
  assert.equal(photo.res.headers.get('content-type'), 'image/png');
});

test('6.3 详情：不存在/草稿对财务均为 404', async t => {
  const { h, token } = await setup(); t.after(() => h.close());
  assert.equal((await h.request('GET', '/api/finance/expenses/99999', { token })).status, 404);
  const draft = insertExpense(h.db, { status: 'draft' });
  const r = await h.request('GET', `/api/finance/expenses/${draft.id}`, { token });
  assert.equal(r.status, 404);
  assert.equal(r.json.code, 'NOT_FOUND');
});

test('权限：司机 token 调用全部财务接口 403，未登录 401', async t => {
  const { h } = await setup(); t.after(() => h.close());
  const driver = await h.login('zhangsan');
  const row = insertExpense(h.db);
  const calls = [
    ['GET', '/api/finance/expenses?status=pending_review'],
    ['GET', '/api/finance/drivers'],
    ['GET', `/api/finance/expenses/${row.id}`],
    ['POST', `/api/finance/expenses/${row.id}/review`],
    ['POST', `/api/finance/expenses/${row.id}/mark-paid`],
  ];
  for (const [method, path] of calls) {
    const r = await h.request(method, path, { token: driver.token, body: method === 'POST' ? {} : undefined });
    assert.equal(r.status, 403, `${method} ${path}`);
    assert.equal(r.json.code, 'FORBIDDEN');
  }
  assert.equal((await h.request('GET', '/api/finance/expenses?status=pending_review')).status, 401);
});