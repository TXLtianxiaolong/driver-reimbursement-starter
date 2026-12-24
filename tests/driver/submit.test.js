// 任务 4.1–4.4：六项必填校验（D14 运单号选填）、重复检查（D2）、重复交互两条路径、提交后状态展示。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, insertExpense } from '../helpers.js';

// 生成一张字段齐全的草稿；waybillSuffix 用于避免不同用例间互相命中重复。
async function fullDraft(h, token, suffix = '001') {
  const photo = await h.uploadPhoto(token);
  const r = await h.request('POST', '/api/driver/expenses/draft', {
    token, body: {
      message: `高速费120元，2026-12-20，车牌京A12345，运单号YD20261220${suffix}`,
      photoIds: [photo.id],
    },
  });
  assert.equal(r.status, 201);
  return { expense: r.json.expense, photo };
}

test('4.1 六项必填逐项缺失被阻止并指出缺失项，补齐后提交成功（D14 运单号不再必填）', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const cases = [
    ['type', '费用类型', '高速费'],
    ['amount', '金额', 120],
    ['expenseDate', '费用日期', '2026-12-20'],
    ['driverName', '报销人', '张三'],
    ['plateNo', '车牌号', '京A12345'],
    ['photos', '票据照片', null],
  ];
  let i = 0;
  for (const [field, label, refill] of cases) {
    i += 1;
    const { expense, photo } = await fullDraft(h, z.token, `10${i}`);
    // 清空该字段（照片传 []，其余传空串）
    const clearBody = { expectedVersion: expense.version };
    if (field === 'photos') clearBody.photoIds = [];
    else clearBody[field] = '';
    const cleared = await h.request('PATCH', `/api/driver/expenses/${expense.id}`, {
      token: z.token, body: clearBody,
    });
    assert.equal(cleared.status, 200, field);
    // 提交被阻止，且指出具体缺失项
    const blocked = await h.request('POST', `/api/driver/expenses/${expense.id}/submit`, {
      token: z.token, body: { expectedVersion: cleared.json.expense.version },
    });
    assert.equal(blocked.status, 422, field);
    assert.equal(blocked.json.code, 'MISSING_FIELDS', field);
    assert.deepEqual(blocked.json.missing, [{ field, label }], field);
    // 补齐后提交成功
    const fillBody = { expectedVersion: cleared.json.expense.version };
    if (field === 'photos') fillBody.photoIds = [photo.id];
    else fillBody[field] = refill;
    const filled = await h.request('PATCH', `/api/driver/expenses/${expense.id}`, {
      token: z.token, body: fillBody,
    });
    assert.equal(filled.status, 200, field);
    const sub = await h.request('POST', `/api/driver/expenses/${expense.id}/submit`, {
      token: z.token, body: { expectedVersion: filled.json.expense.version },
    });
    assert.equal(sub.status, 200, field);
    assert.equal(sub.json.expense.status, 'pending_review', field);
  }
});

test('4.1 空草稿提交：除预填报销人外五项缺失；清空报销人后六项全部缺失（D14）', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const r = await h.request('POST', '/api/driver/expenses/draft', { token: z.token, body: {} });
  const e = r.json.expense;
  assert.equal(e.driverName, '张三'); // 报销人预填账号姓名
  const sub = await h.request('POST', `/api/driver/expenses/${e.id}/submit`, {
    token: z.token, body: { expectedVersion: e.version },
  });
  assert.equal(sub.status, 422);
  assert.equal(sub.json.code, 'MISSING_FIELDS');
  assert.equal(sub.json.missing.length, 5);
  assert.ok(!sub.json.missing.some(m => m.field === 'driverName'));
  assert.ok(!sub.json.missing.some(m => m.field === 'waybillNo')); // 运单号选填，不算缺失
  const cleared = await h.request('PATCH', `/api/driver/expenses/${e.id}`, {
    token: z.token, body: { expectedVersion: e.version, driverName: '' },
  });
  assert.equal(cleared.status, 200);
  const sub2 = await h.request('POST', `/api/driver/expenses/${e.id}/submit`, {
    token: z.token, body: { expectedVersion: cleared.json.expense.version },
  });
  assert.equal(sub2.status, 422);
  assert.equal(sub2.json.missing.length, 6);
});

test('D14 运单号留空可提交：六项齐全即可提交成功，运单号为 null', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const photo = await h.uploadPhoto(z.token);
  const r = await h.request('POST', '/api/driver/expenses/draft', {
    token: z.token, body: {
      message: '高速费120元，2026-12-20，车牌京A12345', // 不含运单号
      photoIds: [photo.id],
    },
  });
  assert.equal(r.status, 201);
  const e = r.json.expense;
  assert.equal(e.waybillNo, null);
  const sub = await h.request('POST', `/api/driver/expenses/${e.id}/submit`, {
    token: z.token, body: { expectedVersion: e.version },
  });
  assert.equal(sub.status, 200);
  assert.equal(sub.json.expense.status, 'pending_review');
  assert.equal(sub.json.expense.waybillNo, null);
});

test('D14 运单号空值重复检查：两单运单号均空且其余要素全同 → 409；一空一填 → 不命中', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  insertExpense(h.db, { waybill: null }); // 已提交单：运单号为空
  const photo = await h.uploadPhoto(z.token);
  const r = await h.request('POST', '/api/driver/expenses/draft', {
    token: z.token, body: {
      message: '高速费120元，2026-12-20，车牌京A12345',
      photoIds: [photo.id],
    },
  });
  const e = r.json.expense;
  const sub = await h.request('POST', `/api/driver/expenses/${e.id}/submit`, {
    token: z.token, body: { expectedVersion: e.version },
  });
  assert.equal(sub.status, 409); // 空值与空值视为相同（IS 空值安全比较）
  assert.equal(sub.json.code, 'POSSIBLE_DUPLICATE');
  const again = await h.request('POST', `/api/driver/expenses/${e.id}/submit`, {
    token: z.token, body: { expectedVersion: e.version, confirmDuplicate: true },
  });
  assert.equal(again.status, 200);
  // 一空一填：不视为重复
  const r2 = await h.request('POST', '/api/driver/expenses/draft', {
    token: z.token, body: {
      message: '高速费120元，2026-12-20，车牌京A12345，运单号YD20261220999',
      photoIds: [photo.id],
    },
  });
  const sub2 = await h.request('POST', `/api/driver/expenses/${r2.json.expense.id}/submit`, {
    token: z.token, body: { expectedVersion: r2.json.expense.version },
  });
  assert.equal(sub2.status, 200);
});

test('D14 运单号填写时格式校验仍生效：PATCH 非法 422，落库脏数据提交 422', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const { expense } = await fullDraft(h, z.token, '201');
  // 过短（<6 位）
  const short = await h.request('PATCH', `/api/driver/expenses/${expense.id}`, {
    token: z.token, body: { expectedVersion: expense.version, waybillNo: 'AB12' },
  });
  assert.equal(short.status, 422);
  assert.equal(short.json.code, 'INVALID_FIELD');
  assert.equal(short.json.errors[0].field, 'waybillNo');
  // 非法字符
  const badChar = await h.request('PATCH', `/api/driver/expenses/${expense.id}`, {
    token: z.token, body: { expectedVersion: expense.version, waybillNo: 'YD 2026#123' },
  });
  assert.equal(badChar.status, 422);
  assert.equal(badChar.json.code, 'INVALID_FIELD');
  // 合法格式（6 位含短横线）可通过
  const ok = await h.request('PATCH', `/api/driver/expenses/${expense.id}`, {
    token: z.token, body: { expectedVersion: expense.version, waybillNo: 'YD-123' },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.expense.waybillNo, 'YD-123');
  // 直接落库一张运单号非法的草稿（绕过 PATCH 校验），提交时仍被格式校验阻止
  const dirty = insertExpense(h.db, { status: 'draft', waybill: '短' });
  const sub = await h.request('POST', `/api/driver/expenses/${dirty.id}/submit`, {
    token: z.token, body: { expectedVersion: dirty.version },
  });
  assert.equal(sub.status, 422);
  assert.equal(sub.json.code, 'INVALID_FIELD');
  assert.ok(sub.json.errors.some(e => e.field === 'waybillNo'));
});

test('4.2 重复用例一：同司机另一单四要素全同 → 409 POSSIBLE_DUPLICATE', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const other = insertExpense(h.db); // 张三 pending_review 高速费 120 2026-12-20 YD20261220001
  const { expense } = await fullDraft(h, z.token);
  const sub = await h.request('POST', `/api/driver/expenses/${expense.id}/submit`, {
    token: z.token, body: { expectedVersion: expense.version },
  });
  assert.equal(sub.status, 409);
  assert.equal(sub.json.code, 'POSSIBLE_DUPLICATE');
  assert.deepEqual(sub.json.duplicates.map(d => d.id), [other.id]);
  assert.equal(sub.json.duplicates[0].code, other.code);
});

test('4.2 重复用例二：不同司机单据四要素全同 → 不命中，可提交', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  insertExpense(h.db, { driverUsername: 'lisi' }); // 李四的同要素单不参与比较
  const { expense } = await fullDraft(h, z.token);
  const sub = await h.request('POST', `/api/driver/expenses/${expense.id}/submit`, {
    token: z.token, body: { expectedVersion: expense.version },
  });
  assert.equal(sub.status, 200);
  assert.equal(sub.json.expense.status, 'pending_review');
});

test('4.2 重复用例三：原单重提排除自身 → 不提示重复', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const row = insertExpense(h.db, { status: 'rejected', reason: '票据模糊，请更换清晰照片' });
  const newPhoto = await h.uploadPhoto(z.token, '清晰票据.png');
  const patch = await h.request('PATCH', `/api/driver/expenses/${row.id}`, {
    token: z.token, body: { expectedVersion: row.version, photoIds: [newPhoto.id] },
  });
  assert.equal(patch.status, 200);
  const sub = await h.request('POST', `/api/driver/expenses/${row.id}/submit`, {
    token: z.token, body: { expectedVersion: patch.json.expense.version },
  });
  assert.equal(sub.status, 200); // 四要素未变，但因排除自身不提示重复
  assert.equal(sub.json.expense.status, 'pending_review');
});

test('4.3 重复提示路径一：确认继续提交成功', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  insertExpense(h.db);
  const { expense } = await fullDraft(h, z.token);
  const first = await h.request('POST', `/api/driver/expenses/${expense.id}/submit`, {
    token: z.token, body: { expectedVersion: expense.version },
  });
  assert.equal(first.status, 409);
  const again = await h.request('POST', `/api/driver/expenses/${expense.id}/submit`, {
    token: z.token, body: { expectedVersion: expense.version, confirmDuplicate: true },
  });
  assert.equal(again.status, 200);
  assert.equal(again.json.expense.status, 'pending_review');
});

test('4.3 重复提示路径二：返回修改金额后提交不再命中', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  insertExpense(h.db);
  const { expense } = await fullDraft(h, z.token);
  const first = await h.request('POST', `/api/driver/expenses/${expense.id}/submit`, {
    token: z.token, body: { expectedVersion: expense.version },
  });
  assert.equal(first.status, 409);
  assert.equal(first.json.code, 'POSSIBLE_DUPLICATE');
  // 返回核对页修改金额后再提交
  const patch = await h.request('PATCH', `/api/driver/expenses/${expense.id}`, {
    token: z.token, body: { expectedVersion: expense.version, amount: 130 },
  });
  assert.equal(patch.status, 200);
  const again = await h.request('POST', `/api/driver/expenses/${expense.id}/submit`, {
    token: z.token, body: { expectedVersion: patch.json.expense.version },
  });
  assert.equal(again.status, 200);
  assert.equal(again.json.expense.amount, 130);
});

test('4.4 提交成功后列表与详情均显示待审核，记 submitted 事件与 submittedAt', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const { expense } = await fullDraft(h, z.token);
  const sub = await h.request('POST', `/api/driver/expenses/${expense.id}/submit`, {
    token: z.token, body: { expectedVersion: expense.version },
  });
  assert.equal(sub.status, 200);
  assert.equal(sub.json.expense.status, 'pending_review');
  assert.equal(sub.json.expense.statusLabel, '待审核');
  assert.equal(sub.json.expense.version, expense.version + 1);
  assert.ok(sub.json.expense.submittedAt);
  const list = await h.request('GET', '/api/driver/expenses', { token: z.token });
  const item = list.json.expenses.find(e => e.id === expense.id);
  assert.equal(item.status, 'pending_review');
  assert.equal(item.statusLabel, '待审核');
  const detail = await h.request('GET', `/api/driver/expenses/${expense.id}`, { token: z.token });
  assert.equal(detail.json.expense.statusLabel, '待审核');
  assert.ok(detail.json.events.some(ev => ev.type === 'submitted'));
});

test('4.x 格式校验：PATCH 非法车牌被拒；落库脏数据提交被拒 INVALID_FIELD', async t => {
  const h = await makeApp(); t.after(() => h.close());
  const z = await h.login('zhangsan');
  const { expense } = await fullDraft(h, z.token);
  const bad = await h.request('PATCH', `/api/driver/expenses/${expense.id}`, {
    token: z.token, body: { expectedVersion: expense.version, plateNo: 'ABC123' },
  });
  assert.equal(bad.status, 422);
  assert.equal(bad.json.code, 'INVALID_FIELD');
  assert.equal(bad.json.errors[0].field, 'plateNo');
  // 直接落库一张格式非法的草稿（绕过 PATCH 校验），提交时仍被格式校验阻止
  const dirty = insertExpense(h.db, { status: 'draft', plate: '不合法车牌' });
  const sub = await h.request('POST', `/api/driver/expenses/${dirty.id}/submit`, {
    token: z.token, body: { expectedVersion: dirty.version },
  });
  assert.equal(sub.status, 422);
  assert.equal(sub.json.code, 'INVALID_FIELD');
});
