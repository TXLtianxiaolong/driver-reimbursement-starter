import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, insertExpense } from '../helpers.js';
import { STATUS, assertTransition, canTransition } from '../../server/kernel/stateMachine.js';
import { missingFields, toCents, formatErrors, isValidDate } from '../../server/kernel/validators.js';
import { getForDriver, getForFinance, assertVersion, assertDriverEditable, findDuplicates, assertPhotoCount } from '../../server/kernel/expenses.js';
import { enqueueNotification } from '../../server/kernel/outbox.js';
import { ApiError } from '../../server/kernel/errors.js';

const full = {
  type: '高速费', amount: 120, expenseDate: '2026-12-20', driverName: '张三',
  plateNo: '京A12345', waybillNo: 'YD20261220001', photos: [{ id: 1 }],
};

test('状态机：全部合法流转', () => {
  const legal = [
    ['draft', 'pending_review'], ['pending_review', 'pending_payment'],
    ['pending_review', 'rejected'], ['rejected', 'pending_review'],
    ['pending_payment', 'paid'],
  ];
  for (const [a, b] of legal) { assert.doesNotThrow(() => assertTransition(a, b)); assert.ok(canTransition(a, b)); }
});

test('状态机：非法流转被拒绝', () => {
  const illegal = [
    ['draft', 'paid'], ['draft', 'rejected'], ['pending_review', 'paid'],
    ['rejected', 'paid'], ['rejected', 'pending_payment'], ['paid', 'pending_review'],
    ['paid', 'paid'], ['pending_payment', 'rejected'], ['pending_payment', 'pending_review'],
  ];
  for (const [a, b] of illegal) {
    assert.throws(() => assertTransition(a, b), e => e instanceof ApiError && e.code === 'INVALID_TRANSITION');
  }
});

test('必填校验：六项逐项缺失与补齐（D14 运单号选填）', () => {
  assert.deepEqual(missingFields(full), []);
  for (const key of Object.keys(full).filter(k => k !== 'waybillNo')) {
    const dto = { ...full, [key]: key === 'photos' ? [] : '' };
    const missing = missingFields(dto);
    assert.equal(missing.length, 1, key);
    assert.equal(missing[0].field, key);
  }
  assert.equal(missingFields({}).length, 6);
  // 运单号留空不影响提交
  assert.deepEqual(missingFields({ ...full, waybillNo: '' }), []);
  assert.deepEqual(missingFields({ ...full, waybillNo: null }), []);
});

test('格式校验：金额/日期/车牌/运单/类型', () => {
  assert.equal(toCents('120.5'), 12050);
  assert.equal(toCents(120), 12000);
  assert.equal(toCents('0'), null);
  assert.equal(toCents('-5'), null);
  assert.equal(toCents('1.234'), null);
  assert.equal(toCents('abc'), null);
  assert.ok(isValidDate('2026-02-28'));
  assert.ok(!isValidDate('2026-02-30'));
  assert.ok(!isValidDate('2026/12/20'));
  assert.deepEqual(formatErrors(full), []);
  assert.equal(formatErrors({ ...full, plateNo: 'ABC123' }).length, 1);
  assert.equal(formatErrors({ ...full, waybillNo: 'x' }).length, 1);
  assert.equal(formatErrors({ ...full, type: '餐饮费' }).length, 1);
});

test('登录与角色：司机可登录，非财务调用财务接口被拒绝', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const bad = await h.request('POST', '/api/auth/login', { body: { username: 'zhangsan', password: 'wrong' } });
  assert.equal(bad.status, 401);
  const driver = await h.login('zhangsan');
  assert.equal(driver.user.role, 'driver');
  const me = await h.request('GET', '/api/auth/me', { token: driver.token });
  assert.equal(me.json.user.username, 'zhangsan');
  const fin = await h.request('GET', '/api/finance/expenses', { token: driver.token });
  assert.equal(fin.status, 403);
  const drv = await h.request('GET', '/api/driver/expenses', { token: (await h.login('caiwu')).token });
  assert.equal(drv.status, 403);
  const anon = await h.request('GET', '/api/driver/expenses');
  assert.equal(anon.status, 401);
});

test('单据权限：司机越权访问他人单据被拒绝，财务不可见草稿', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const row = insertExpense(h.db);
  const lisi = h.db.prepare('SELECT * FROM users WHERE username = ?').get('lisi');
  const zhang = h.db.prepare('SELECT * FROM users WHERE username = ?').get('zhangsan');
  assert.throws(() => getForDriver(h.db, row.id, lisi), e => e.code === 'NOT_OWNER' && e.status === 403);
  assert.ok(getForDriver(h.db, row.id, zhang));
  const draft = insertExpense(h.db, { status: 'draft' });
  assert.throws(() => getForFinance(h.db, draft.id), e => e.status === 404);
  assert.ok(getForFinance(h.db, row.id));
});

test('重复检查：同司机命中/不同司机不命中/排除自身/草稿不参与', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const a = insertExpense(h.db);
  const same = insertExpense(h.db, { status: 'pending_payment' });
  assert.deepEqual(findDuplicates(h.db, a).map(r => r.id), [same.id]);
  const other = insertExpense(h.db, { driverUsername: 'lisi' });
  assert.ok(!findDuplicates(h.db, other).some(r => r.id === a.id));
  assert.ok(!findDuplicates(h.db, a).some(r => r.id === a.id));
  insertExpense(h.db, { status: 'draft' });
  assert.equal(findDuplicates(h.db, a).length, 1);
});

test('重复检查：运单号空值与空值视为相同（D14）', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const a = insertExpense(h.db, { waybill: null });
  const b = insertExpense(h.db, { waybill: null, status: 'paid' });
  assert.deepEqual(findDuplicates(h.db, a).map(r => r.id), [b.id]);
  const c = insertExpense(h.db, { waybill: 'YD20261220009' });
  assert.equal(findDuplicates(h.db, c).length, 0, '一空一有值不命中');
  assert.equal(findDuplicates(h.db, a).length, 1, '有值单不与空值单命中');
});

test('并发控制：版本不一致拒绝，已审核后不可再编辑', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const row = insertExpense(h.db, { version: 3 });
  assert.doesNotThrow(() => assertVersion(row, 3));
  assert.throws(() => assertVersion(row, 2), e => e.code === 'VERSION_CONFLICT' && e.status === 409);
  assert.throws(() => assertVersion(row, undefined), e => e.code === 'VERSION_CONFLICT');
  assert.doesNotThrow(() => assertDriverEditable(row));
  for (const s of ['pending_payment', 'paid']) {
    const r = insertExpense(h.db, { status: s });
    assert.throws(() => assertDriverEditable(r), e => e.code === 'ALREADY_REVIEWED');
  }
  assert.doesNotThrow(() => assertDriverEditable(insertExpense(h.db, { status: 'rejected' })));
});

test('照片：上传/类型限制/大小限制/越权查看/数量上限', async t => {
  const h = await makeApp({ configOverrides: { maxPhotoBytes: 1024 } }); t.after(() => h.close());
  const zhang = await h.login('zhangsan');
  const f = await h.uploadPhoto(zhang.token);
  assert.ok(f.id > 0);
  const badType = await h.request('POST', '/api/files', { token: zhang.token, body: { filename: 'a.gif', contentType: 'image/gif', dataBase64: 'aGk=' } });
  assert.equal(badType.status, 422);
  const big = await h.request('POST', '/api/files', { token: zhang.token, body: { filename: 'big.png', contentType: 'image/png', dataBase64: Buffer.alloc(2048).toString('base64') } });
  assert.equal(big.status, 422);
  const lisi = await h.login('lisi');
  const cross = await h.request('GET', `/api/files/${f.id}`, { token: lisi.token });
  assert.equal(cross.status, 403);
  const fin = await h.request('GET', `/api/files/${f.id}`, { token: (await h.login('caiwu')).token });
  assert.equal(fin.status, 200);
  assert.throws(() => assertPhotoCount(6, h.config), e => e.code === 'PHOTO_LIMIT');
  assert.doesNotThrow(() => assertPhotoCount(5, h.config));
});

test('outbox：通知先持久化为 pending', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const row = insertExpense(h.db);
  const id = enqueueNotification(h.db, { expenseId: row.id, driverId: row.driver_id, type: 'review_approved', payload: { code: row.code } });
  const n = h.db.prepare('SELECT * FROM notification_outbox WHERE id = ?').get(id);
  assert.equal(n.status, 'pending');
  assert.equal(n.attempts, 0);
  assert.equal(JSON.parse(n.payload).code, row.code);
});