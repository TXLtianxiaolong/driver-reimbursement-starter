import { once } from 'node:events';
import { openDb } from '../server/db.js';
import { ensureSeed, SAMPLE_PNG_BASE64 } from '../server/seed.js';
import { createApp } from '../server/app.js';
import { config } from '../server/config.js';
import { InAppChannel } from '../server/notifications/channel.js';

// 测试应用工厂：内存库 + 随机端口 + 可注入通知渠道。
export async function makeApp({ channel, configOverrides } = {}) {
  const db = openDb();
  ensureSeed(db);
  const cfg = {
    ...config, ...configOverrides,
    notification: { ...config.notification, ...(configOverrides?.notification || {}) },
  };
  const app = createApp({ db, config: cfg, channel: channel ?? new InAppChannel() });
  const server = app.listen(0);
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  async function request(method, path, { token, body } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(base + path, {
      method, headers, body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const ct = res.headers.get('content-type') || '';
    const json = ct.includes('json') ? await res.json() : null;
    return { status: res.status, json, res };
  }

  async function login(username, password = '123456') {
    const r = await request('POST', '/api/auth/login', { body: { username, password } });
    if (r.status !== 200) throw new Error('登录失败: ' + JSON.stringify(r.json));
    return r.json;
  }

  async function uploadPhoto(token, filename = '票据.png') {
    const r = await request('POST', '/api/files', {
      token, body: { filename, contentType: 'image/png', dataBase64: SAMPLE_PNG_BASE64 },
    });
    if (r.status !== 201) throw new Error('上传失败: ' + JSON.stringify(r.json));
    return r.json.file;
  }

  function close() { return new Promise(r => server.close(r)); }
  return { db, app, base, request, login, uploadPhoto, close, config: cfg };
}

// 直接落库一张报销单：供财务/通知/内核测试使用，不依赖司机端接口。
export function insertExpense(db, opts = {}) {
  const o = {
    driverUsername: 'zhangsan', type: '高速费', cents: 12000, date: '2026-12-20',
    plate: '京A12345', waybill: 'YD20261220001', status: 'pending_review',
    version: 1, reason: null, withPhoto: true, ...opts,
  };
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(o.driverUsername);
  const code = o.code || `BXTEST-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const r = db.prepare(
    `INSERT INTO expenses (code, driver_id, driver_name, type, amount_cents, expense_date,
      plate_no, waybill_no, status, reject_reason, version, submitted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
  ).run(code, u.id, u.name, o.type, o.cents, o.date, o.plate, o.waybill, o.status, o.reason, o.version);
  const id = Number(r.lastInsertRowid);
  if (o.withPhoto) {
    const png = Buffer.from(SAMPLE_PNG_BASE64, 'base64');
    const f = db.prepare(
      'INSERT INTO files (owner_id, filename, content_type, size, data) VALUES (?, ?, ?, ?, ?)'
    ).run(u.id, '票据.png', 'image/png', png.length, png);
    db.prepare('INSERT INTO expense_photos (expense_id, file_id, position) VALUES (?, ?, 0)')
      .run(id, Number(f.lastInsertRowid));
  }
  return db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
}

export { SAMPLE_PNG_BASE64 };