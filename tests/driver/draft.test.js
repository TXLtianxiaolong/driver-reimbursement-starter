// 任务 3.1–3.4：聊天提交生成草稿、识别回填与核对修改、照片上传/更换/上限。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../helpers.js';

const FULL_MSG = '高速费100元，2026-12-20，车牌京A12345，运单号YD20261220001';

test('3.1 发送一笔高速费生成一张草稿，报销人预填账号姓名，记 created 事件', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const photo = await h.uploadPhoto(z.token, '高速费-100元-2026-12-20.png');
  const r = await h.request('POST', '/api/driver/expenses/draft', {
    token: z.token, body: { message: '今天交了一笔高速费', photoIds: [photo.id] },
  });
  assert.equal(r.status, 201);
  const e = r.json.expense;
  assert.equal(e.status, 'draft');
  assert.equal(e.statusLabel, '草稿');
  assert.equal(e.driverName, '张三');
  assert.ok(e.code);
  assert.equal(e.photos.length, 1);
  assert.equal(e.photos[0].id, photo.id);
  assert.equal(r.json.recognition.source, 'mock');
  // 照片文件名线索模拟 OCR：类型/金额/日期回填
  assert.equal(e.type, '高速费');
  assert.equal(e.amount, 100);
  assert.equal(e.expenseDate, '2026-12-20');
  const d = await h.request('GET', `/api/driver/expenses/${e.id}`, { token: z.token });
  assert.equal(d.status, 200);
  assert.ok(d.json.events.some(ev => ev.type === 'created' && ev.actorName === '张三'));
});

test('3.1 两笔费用分别成单，不合并', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const a = await h.request('POST', '/api/driver/expenses/draft', {
    token: z.token, body: { message: '高速费120元 2026-12-20 京A12345 运单号YD20261220001' },
  });
  const b = await h.request('POST', '/api/driver/expenses/draft', {
    token: z.token, body: { message: '停车费20元 2026-12-21 京A12345 运单号YD20261221002' },
  });
  assert.equal(a.status, 201); assert.equal(b.status, 201);
  assert.notEqual(a.json.expense.id, b.json.expense.id);
  assert.notEqual(a.json.expense.code, b.json.expense.code);
  const list = await h.request('GET', '/api/driver/expenses', { token: z.token });
  assert.equal(list.json.expenses.length, 2);
});

test('3.2 消息识别回填全部字段；识别失败降级手填后可提交', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const ok = await h.request('POST', '/api/driver/expenses/draft', {
    token: z.token, body: { message: FULL_MSG },
  });
  assert.deepEqual(ok.json.recognition.fields, {
    type: '高速费', amount: 100, expenseDate: '2026-12-20',
    plateNo: '京A12345', waybillNo: 'YD20261220001',
  });
  // 识别失败：空 fields + notes，草稿仍生成
  const bad = await h.request('POST', '/api/driver/expenses/draft', {
    token: z.token, body: { message: '帮我报销' },
  });
  assert.equal(bad.status, 201);
  assert.deepEqual(bad.json.recognition.fields, {});
  assert.ok(bad.json.recognition.notes.some(n => n.includes('手动填写')));
  const e = bad.json.expense;
  assert.equal(e.type, null);
  assert.equal(e.amount, null);
  // 手动补齐后可提交
  const photo = await h.uploadPhoto(z.token);
  const patch = await h.request('PATCH', `/api/driver/expenses/${e.id}`, {
    token: z.token, body: {
      expectedVersion: e.version, type: '油费', amount: 350, expenseDate: '2026-12-18',
      plateNo: '京A12345', waybillNo: 'YD20261218002', photoIds: [photo.id],
    },
  });
  assert.equal(patch.status, 200);
  const sub = await h.request('POST', `/api/driver/expenses/${e.id}/submit`, {
    token: z.token, body: { expectedVersion: patch.json.expense.version },
  });
  assert.equal(sub.status, 200);
  assert.equal(sub.json.expense.status, 'pending_review');
});

test('3.3 识别金额 100，司机改为 120 后提交按 120 落库', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const photo = await h.uploadPhoto(z.token);
  const r = await h.request('POST', '/api/driver/expenses/draft', {
    token: z.token, body: { message: FULL_MSG, photoIds: [photo.id] },
  });
  const e = r.json.expense;
  assert.equal(e.amount, 100);
  const patch = await h.request('PATCH', `/api/driver/expenses/${e.id}`, {
    token: z.token, body: { expectedVersion: e.version, amount: 120 },
  });
  assert.equal(patch.status, 200);
  assert.equal(patch.json.expense.amount, 120);
  assert.equal(patch.json.expense.version, e.version + 1);
  const sub = await h.request('POST', `/api/driver/expenses/${e.id}/submit`, {
    token: z.token, body: { expectedVersion: patch.json.expense.version },
  });
  assert.equal(sub.status, 200);
  assert.equal(sub.json.expense.amount, 120);
  const row = h.db.prepare('SELECT amount_cents FROM expenses WHERE id = ?').get(e.id);
  assert.equal(row.amount_cents, 12000);
  // 修改痕迹：updated 事件记录金额 100 → 120
  const d = await h.request('GET', `/api/driver/expenses/${e.id}`, { token: z.token });
  const upd = d.json.events.find(ev => ev.type === 'updated');
  assert.deepEqual(upd.detail.changes.amount, { from: 100, to: 120 });
});

test('3.4 照片更换/清空/查看；超过 5 张被阻止；他人照片/不存在照片被拒绝', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const p1 = await h.uploadPhoto(z.token, '小票1.png');
  const p2 = await h.uploadPhoto(z.token, '支付截图.png');
  const r = await h.request('POST', '/api/driver/expenses/draft', {
    token: z.token, body: { message: '高速费120元', photoIds: [p1.id] },
  });
  const e = r.json.expense;
  // 查看照片二进制（前端放大查看用同一接口）
  const img = await h.request('GET', `/api/files/${p1.id}`, { token: z.token });
  assert.equal(img.status, 200);
  assert.ok(img.res.headers.get('content-type').includes('image/png'));
  // 更换照片
  let patch = await h.request('PATCH', `/api/driver/expenses/${e.id}`, {
    token: z.token, body: { expectedVersion: e.version, photoIds: [p2.id] },
  });
  assert.equal(patch.status, 200);
  assert.deepEqual(patch.json.expense.photos.map(p => p.id), [p2.id]);
  // 清空照片
  patch = await h.request('PATCH', `/api/driver/expenses/${e.id}`, {
    token: z.token, body: { expectedVersion: patch.json.expense.version, photoIds: [] },
  });
  assert.equal(patch.status, 200);
  assert.equal(patch.json.expense.photos.length, 0);
  // 超过上限 5 张
  const many = [];
  for (let i = 0; i < 6; i++) many.push(await h.uploadPhoto(z.token, `票${i}.png`));
  const over = await h.request('PATCH', `/api/driver/expenses/${e.id}`, {
    token: z.token, body: { expectedVersion: patch.json.expense.version, photoIds: many.map(p => p.id) },
  });
  assert.equal(over.status, 422);
  assert.equal(over.json.code, 'PHOTO_LIMIT');
  const overDraft = await h.request('POST', '/api/driver/expenses/draft', {
    token: z.token, body: { message: 'x', photoIds: many.map(p => p.id) },
  });
  assert.equal(overDraft.status, 422);
  assert.equal(overDraft.json.code, 'PHOTO_LIMIT');
  // 5 张恰好允许
  const five = await h.request('PATCH', `/api/driver/expenses/${e.id}`, {
    token: z.token, body: { expectedVersion: patch.json.expense.version, photoIds: many.slice(0, 5).map(p => p.id) },
  });
  assert.equal(five.status, 200);
  assert.equal(five.json.expense.photos.length, 5);
  // 他人照片被拒绝
  const l = await h.login('lisi');
  const otherPhoto = await h.uploadPhoto(l.token);
  const cross = await h.request('PATCH', `/api/driver/expenses/${e.id}`, {
    token: z.token, body: { expectedVersion: five.json.expense.version, photoIds: [otherPhoto.id] },
  });
  assert.equal(cross.status, 403);
  assert.equal(cross.json.code, 'NOT_OWNER');
  // 不存在的照片
  const missing = await h.request('PATCH', `/api/driver/expenses/${e.id}`, {
    token: z.token, body: { expectedVersion: five.json.expense.version, photoIds: [99999] },
  });
  assert.equal(missing.status, 422);
  assert.equal(missing.json.code, 'PHOTO_NOT_FOUND');
  // 失败的操作不影响已保存照片（事务回滚）
  const d = await h.request('GET', `/api/driver/expenses/${e.id}`, { token: z.token });
  assert.equal(d.json.expense.photos.length, 5);
});