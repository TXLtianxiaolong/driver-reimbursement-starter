// 通知模块测试（任务 9.1–9.4）：注入渠道 + 手动 dispatcher.tick() 驱动，不依赖定时器/sleep，
// 也不依赖财务端接口——用 insertExpense + enqueueNotification 直接造 outbox 数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, insertExpense } from '../helpers.js';
import { enqueueNotification } from '../../server/kernel/outbox.js';
import { startDispatcher } from '../../server/notifications/dispatcher.js';
import { InAppChannel } from '../../server/notifications/channel.js';

// 可编程渠道：按调用次数决定成功/失败，并记录每次收到的通知。
class ScriptedChannel {
  constructor(script) {
    this.calls = [];
    this.script = script; // (n, callIndex) => {ok:true} | {ok:false,error} | throw
  }
  async send(n) {
    this.calls.push(n);
    return this.script(n, this.calls.length);
  }
}
const alwaysOk = () => ({ ok: true });
const alwaysFail = () => ({ ok: false, error: 'IM 通道不可用' });

// 测试装置：内存库应用 + 手动派发器。pollIntervalMs 设很大，避免后台定时器干扰断言。
async function withApp({ channel, notification } = {}, fn) {
  const ch = channel ?? new InAppChannel();
  const t = await makeApp({
    channel: ch,
    configOverrides: {
      notification: { maxAttempts: 3, retryBaseDelayMs: 1, pollIntervalMs: 60_000_000, ...(notification || {}) },
    },
  });
  const dispatcher = startDispatcher({ db: t.db, config: t.config, channel: ch });
  try {
    await fn({ ...t, dispatcher, channel: ch });
  } finally {
    dispatcher.stop();
    await t.close();
  }
}

function enqueue(t, expense, type, payload) {
  return enqueueNotification(t.db, { expenseId: expense.id, driverId: expense.driver_id, type, payload });
}
const approvedPayload = (e) => ({ code: e.code, type: e.type, amount: e.amount_cents / 100 });
const paidPayload = (e) => ({ code: e.code, type: e.type, amount: e.amount_cents / 100 });

const outboxRow = (t, id) => t.db.prepare('SELECT * FROM notification_outbox WHERE id = ?').get(id);
// 把 next_attempt_at 拨到过去，确定性地模拟"退避已到期"，不靠 sleep。
const forceDue = (t, id) =>
  t.db.prepare("UPDATE notification_outbox SET next_attempt_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(id);

async function driverNotifs(t, token) {
  const r = await t.request('GET', '/api/driver/notifications', { token });
  assert.equal(r.status, 200);
  return r.json.notifications;
}

// ---------- 9.1 渠道接入与送达 ----------

test('9.1 测试消息经 tick 后送达：outbox 置 sent，司机通知页可见', async () => {
  const ch = new ScriptedChannel(alwaysOk);
  await withApp({ channel: ch }, async (t) => {
    const { token } = await t.login('zhangsan');
    const e = insertExpense(t.db, { status: 'pending_payment' });
    const id = enqueue(t, e, 'review_approved', approvedPayload(e));

    // 派发前司机看不到（仅展示 sent）
    assert.deepEqual(await driverNotifs(t, token), []);

    const r = await t.dispatcher.tick();
    assert.equal(r.processed, 1);
    assert.equal(r.sent, 1);

    const row = outboxRow(t, id);
    assert.equal(row.status, 'sent');
    assert.ok(row.sent_at, 'sent_at 应已写入');
    assert.equal(ch.calls.length, 1);
    assert.equal(ch.calls[0].id, id);
    assert.equal(ch.calls[0].expenseId, e.id);
    assert.ok(ch.calls[0].payload.message.includes(e.code), '发送前应已渲染 payload.message');

    const list = await driverNotifs(t, token);
    assert.equal(list.length, 1);
    assert.equal(list[0].id, id);
    assert.equal(list[0].type, 'review_approved');
    assert.equal(list[0].expenseId, e.id);
    assert.equal(list[0].expenseCode, e.code);
    assert.equal(list[0].message, JSON.parse(row.payload).message);
    assert.ok(list[0].createdAt);
  });
});

test('9.1 先失败后成功：按策略重试后送达', async () => {
  // 第 1 次失败，之后成功；退避基数设大，验证"未到期不重发"后再人为拨到期。
  const ch = new ScriptedChannel((n, i) => (i === 1 ? { ok: false, error: '网络抖动' } : { ok: true }));
  await withApp({ channel: ch, notification: { retryBaseDelayMs: 60_000 } }, async (t) => {
    const { token } = await t.login('zhangsan');
    const e = insertExpense(t.db, { status: 'pending_payment' });
    const id = enqueue(t, e, 'review_approved', approvedPayload(e));

    await t.dispatcher.tick();
    let row = outboxRow(t, id);
    assert.equal(row.status, 'pending');
    assert.equal(row.attempts, 1);
    assert.equal(row.last_error, '网络抖动');
    assert.ok(row.next_attempt_at > new Date().toISOString(), '失败后应安排未来重试时间');
    assert.deepEqual(await driverNotifs(t, token), [], '未送达前司机不可见');

    // 未到期：再次 tick 不重发
    const r2 = await t.dispatcher.tick();
    assert.equal(r2.processed, 0);
    assert.equal(ch.calls.length, 1);

    // 退避到期后重试成功
    forceDue(t, id);
    const r3 = await t.dispatcher.tick();
    assert.equal(r3.sent, 1);
    row = outboxRow(t, id);
    assert.equal(row.status, 'sent');
    assert.equal(row.next_attempt_at, null);
    assert.equal(ch.calls.length, 2);
    const list = await driverNotifs(t, token);
    assert.equal(list.length, 1);
    assert.equal(list[0].id, id);
  });
});

test('9.1 恒失败：达到 maxAttempts 后 failed 并产生 notification_failed 告警', async () => {
  const ch = new ScriptedChannel(alwaysFail);
  await withApp({ channel: ch }, async (t) => {
    const { token } = await t.login('zhangsan');
    const admin = await t.login('admin', 'admin123');
    const e = insertExpense(t.db, { status: 'pending_payment' });
    const id = enqueue(t, e, 'paid', paidPayload(e));

    // maxAttempts=3：失败 3 次（每次失败后拨到期以驱动下一次）
    for (let i = 0; i < 3; i++) {
      await t.dispatcher.tick();
      const row = outboxRow(t, id);
      if (row.status === 'pending') forceDue(t, id);
    }
    const row = outboxRow(t, id);
    assert.equal(row.status, 'failed');
    assert.equal(row.attempts, 3);
    assert.equal(row.last_error, 'IM 通道不可用');
    assert.equal(row.next_attempt_at, null);
    assert.equal(ch.calls.length, 3, '不应超过 maxAttempts 次发送');

    // failed 后不再重发
    const r = await t.dispatcher.tick();
    assert.equal(r.processed, 0);
    assert.equal(ch.calls.length, 3);

    // 告警落库且管理员可见（D4）
    const alerts = t.db.prepare("SELECT * FROM alerts WHERE kind = 'notification_failed'").all();
    assert.equal(alerts.length, 1);
    const detail = JSON.parse(alerts[0].detail);
    assert.equal(detail.notificationId, id);
    assert.equal(detail.expenseId, e.id);
    assert.equal(detail.attempts, 3);

    const ra = await t.request('GET', '/api/admin/alerts', { token: admin.token });
    assert.equal(ra.status, 200);
    assert.equal(ra.json.alerts.length, 1);
    assert.equal(ra.json.alerts[0].kind, 'notification_failed');
    assert.ok(ra.json.alerts[0].message.includes(e.code));
    assert.equal(ra.json.alerts[0].detail.notificationId, id);

    // 未送达的通知司机不可见
    assert.deepEqual(await driverNotifs(t, token), []);
  });
});

test('9.1 渠道抛异常同样视为失败并计入重试与告警', async () => {
  const ch = new ScriptedChannel(() => { throw new Error('网络异常'); });
  await withApp({ channel: ch, notification: { maxAttempts: 2 } }, async (t) => {
    const e = insertExpense(t.db, { status: 'pending_payment' });
    const id = enqueue(t, e, 'paid', paidPayload(e));

    await t.dispatcher.tick();
    let row = outboxRow(t, id);
    assert.equal(row.status, 'pending');
    assert.equal(row.attempts, 1);
    assert.ok(row.last_error.includes('网络异常'));

    forceDue(t, id);
    await t.dispatcher.tick();
    row = outboxRow(t, id);
    assert.equal(row.status, 'failed');
    assert.equal(row.attempts, 2);
    const alerts = t.db.prepare("SELECT * FROM alerts WHERE kind = 'notification_failed'").all();
    assert.equal(alerts.length, 1);
  });
});

test('9.1 指数退避：next_attempt_at = now + base * 2^(attempts-1)', async () => {
  const ch = new ScriptedChannel(alwaysFail);
  const base = 60_000;
  await withApp({ channel: ch, notification: { maxAttempts: 5, retryBaseDelayMs: base } }, async (t) => {
    const e = insertExpense(t.db, { status: 'pending_payment' });
    const id = enqueue(t, e, 'paid', paidPayload(e));

    // 第 1 次失败 → 约 now + 60s
    await t.dispatcher.tick();
    let row = outboxRow(t, id);
    let delay = Date.parse(row.next_attempt_at) - Date.now();
    assert.ok(Math.abs(delay - base) < 5000, `第 1 次退避应约 ${base}ms，实际 ${delay}ms`);

    // 第 2 次失败 → 约 now + 120s
    forceDue(t, id);
    await t.dispatcher.tick();
    row = outboxRow(t, id);
    assert.equal(row.attempts, 2);
    delay = Date.parse(row.next_attempt_at) - Date.now();
    assert.ok(Math.abs(delay - base * 2) < 5000, `第 2 次退避应约 ${base * 2}ms，实际 ${delay}ms`);
  });
});

// ---------- 9.2 审核通过通知 ----------

test('9.2 审核通过通知文案与契约一致（金额两位小数）', async () => {
  await withApp({}, async (t) => {
    const { token } = await t.login('zhangsan');
    const e = insertExpense(t.db, { status: 'pending_payment', type: '高速费', cents: 12000 });
    enqueue(t, e, 'review_approved', approvedPayload(e));
    await t.dispatcher.tick();

    const list = await driverNotifs(t, token);
    assert.equal(list.length, 1);
    assert.equal(list[0].type, 'review_approved');
    assert.equal(list[0].message, `您的报销单 ${e.code}（高速费 120.00 元）已审核通过，等待付款。`);
  });
});

test('9.2 审核通过通知金额带角分时保留两位小数', async () => {
  await withApp({}, async (t) => {
    const { token } = await t.login('zhangsan');
    const e = insertExpense(t.db, { status: 'pending_payment', type: '油费', cents: 35050 });
    enqueue(t, e, 'review_approved', approvedPayload(e));
    await t.dispatcher.tick();
    const list = await driverNotifs(t, token);
    assert.equal(list[0].message, `您的报销单 ${e.code}（油费 350.50 元）已审核通过，等待付款。`);
  });
});

// ---------- 9.3 审核未通过通知 ----------

test('9.3 审核未通过通知包含拒绝原因原文「票据模糊」', async () => {
  await withApp({}, async (t) => {
    const { token } = await t.login('zhangsan');
    const e = insertExpense(t.db, { status: 'rejected', reason: '票据模糊' });
    enqueue(t, e, 'review_rejected', { ...approvedPayload(e), reason: '票据模糊' });
    await t.dispatcher.tick();

    const list = await driverNotifs(t, token);
    assert.equal(list.length, 1);
    assert.equal(list[0].type, 'review_rejected');
    assert.ok(list[0].message.includes('票据模糊'), '通知须含原因原文');
    assert.equal(list[0].message, `您的报销单 ${e.code} 审核未通过：票据模糊。请修改后重新提交。`);
  });
});

// ---------- 9.4 已付款通知 ----------

test('9.4 已付款通知文案与契约一致', async () => {
  await withApp({}, async (t) => {
    const { token } = await t.login('zhangsan');
    const e = insertExpense(t.db, { status: 'paid', cents: 8800 });
    enqueue(t, e, 'paid', paidPayload(e));
    await t.dispatcher.tick();

    const list = await driverNotifs(t, token);
    assert.equal(list.length, 1);
    assert.equal(list[0].type, 'paid');
    assert.equal(list[0].message, `您的报销单 ${e.code}（88.00 元）已付款。`);
    assert.equal(list[0].expenseCode, e.code);
  });
});

test('9.4 未标记已付款（未 enqueue paid）时司机看不到付款通知', async () => {
  await withApp({}, async (t) => {
    const { token } = await t.login('zhangsan');
    // 审核通过但财务尚未标记已付款：只有 review_approved 入队
    const e = insertExpense(t.db, { status: 'pending_payment' });
    enqueue(t, e, 'review_approved', approvedPayload(e));
    await t.dispatcher.tick();

    const list = await driverNotifs(t, token);
    assert.equal(list.length, 1);
    assert.equal(list.filter((n) => n.type === 'paid').length, 0, '未标记不发送付款通知');
    // outbox 中也不存在 paid 记录
    const paidRows = t.db.prepare("SELECT * FROM notification_outbox WHERE type = 'paid'").all();
    assert.equal(paidRows.length, 0);
  });
});

// ---------- 权限与隔离 ----------

test('司机只能看到本人通知，且按 sent_at 倒序（最新在前）', async () => {
  await withApp({}, async (t) => {
    const zhang = await t.login('zhangsan');
    const li = await t.login('lisi');
    const e1 = insertExpense(t.db, { driverUsername: 'zhangsan', status: 'pending_payment' });
    const e2 = insertExpense(t.db, { driverUsername: 'lisi', status: 'pending_payment', plate: '京B67890', waybill: 'YD20261219003' });
    const id1 = enqueue(t, e1, 'review_approved', approvedPayload(e1));
    enqueue(t, e2, 'review_approved', approvedPayload(e2));
    await t.dispatcher.tick();
    // 张三再收到一条付款通知（后发，应排最前）
    const id2 = enqueue(t, e1, 'paid', paidPayload(e1));
    await t.dispatcher.tick();

    const zList = await driverNotifs(t, zhang.token);
    assert.equal(zList.length, 2);
    assert.ok(zList.every((n) => n.expenseId === e1.id), '不得混入他人通知');
    assert.equal(zList[0].id, id2, '最新送达的排最前');
    assert.equal(zList[1].id, id1);

    const lList = await driverNotifs(t, li.token);
    assert.equal(lList.length, 1);
    assert.equal(lList[0].expenseId, e2.id);
  });
});

test('角色校验：非 driver 访问通知 403，非 admin 访问告警 403，未登录 401', async () => {
  await withApp({}, async (t) => {
    const zhang = await t.login('zhangsan');
    const caiwu = await t.login('caiwu');
    const admin = await t.login('admin', 'admin123');

    for (const u of [caiwu, admin]) {
      const r = await t.request('GET', '/api/driver/notifications', { token: u.token });
      assert.equal(r.status, 403);
      assert.equal(r.json.code, 'FORBIDDEN');
    }
    for (const u of [zhang, caiwu]) {
      const r = await t.request('GET', '/api/admin/alerts', { token: u.token });
      assert.equal(r.status, 403);
      assert.equal(r.json.code, 'FORBIDDEN');
    }
    for (const p of ['/api/driver/notifications', '/api/admin/alerts']) {
      const r = await t.request('GET', p);
      assert.equal(r.status, 401);
    }
    // admin 正常访问告警（空列表）
    const ok = await t.request('GET', '/api/admin/alerts', { token: admin.token });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json.alerts, []);
  });
});

// ---------- 前端页面可达性 ----------

test('通知页与告警页静态资源可访问', async () => {
  await withApp({}, async (t) => {
    for (const p of ['/driver/notifications.html', '/driver/notifications.js', '/admin/index.html']) {
      const r = await t.request('GET', p);
      assert.equal(r.status, 200, p + ' 应可访问');
    }
  });
});
