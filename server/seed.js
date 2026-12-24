import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createUser } from './kernel/auth.js';

// D9 默认：复用"公司已有账号"——此处以账号适配层的种子数据模拟，
// 真实账号源接入前，登录接口与数据结构保持不变。
const ACCOUNTS = [
  { username: 'zhangsan', password: '123456', name: '张三', role: 'driver' },
  { username: 'lisi', password: '123456', name: '李四', role: 'driver' },
  { username: 'caiwu', password: '123456', name: '王芳', role: 'finance' },
  { username: 'admin', password: 'admin123', name: '管理员', role: 'admin' },
];

export function ensureSeed(db) {
  for (const a of ACCOUNTS) {
    const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(a.username);
    if (!exists) createUser(db, a);
  }
}

// 1x1 透明 PNG，样例票据占位。
export const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function sampleExpenses(db) {
  const zhang = db.prepare('SELECT id FROM users WHERE username = ?').get('zhangsan').id;
  const li = db.prepare('SELECT id FROM users WHERE username = ?').get('lisi').id;
  const cai = db.prepare('SELECT id FROM users WHERE username = ?').get('caiwu').id;
  const png = Buffer.from(SAMPLE_PNG_BASE64, 'base64');
  const rows = [
    { d: zhang, n: '张三', type: '高速费', cents: 12000, date: '2026-12-20', plate: '京A12345', wb: 'YD20261220001', status: 'pending_review' },
    { d: zhang, n: '张三', type: '油费', cents: 35000, date: '2026-12-18', plate: '京A12345', wb: 'YD20261218002', status: 'rejected', reason: '票据模糊，请更换清晰照片' },
    { d: li, n: '李四', type: '停车费', cents: 2000, date: '2026-12-19', plate: '京B67890', wb: 'YD20261219003', status: 'pending_payment' },
    { d: li, n: '李四', type: '电费', cents: 8800, date: '2026-12-15', plate: '京B67890', wb: 'YD20261215004', status: 'paid' },
  ];
  let i = 0;
  for (const r of rows) {
    i += 1;
    const code = `BX20261224-${String(i).padStart(4, '0')}`;
    const ex = db.prepare(
      `INSERT INTO expenses (code, driver_id, driver_name, type, amount_cents, expense_date,
        plate_no, waybill_no, status, reject_reason, version, submitted_at, reviewed_by, reviewed_at, paid_by, paid_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now'), ?, ?, ?, ?)`
    ).run(code, r.d, r.n, r.type, r.cents, r.date, r.plate, r.wb, r.status, r.reason || null,
      r.status === 'pending_review' ? null : cai,
      r.status === 'pending_review' ? null : new Date().toISOString(),
      r.status === 'paid' ? cai : null,
      r.status === 'paid' ? new Date().toISOString() : null);
    const eid = Number(ex.lastInsertRowid);
    const f = db.prepare(
      'INSERT INTO files (owner_id, filename, content_type, size, data) VALUES (?, ?, ?, ?, ?)'
    ).run(r.d, `${r.type}-票据.png`, 'image/png', png.length, png);
    db.prepare('INSERT INTO expense_photos (expense_id, file_id, position) VALUES (?, ?, 0)')
      .run(eid, Number(f.lastInsertRowid));
    db.prepare('INSERT INTO expense_events (expense_id, actor_id, actor_role, type, detail) VALUES (?, ?, ?, ?, ?)')
      .run(eid, r.d, 'driver', 'submitted', null);
  }
}

const isMain = process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const db = openDb(path.join(__dirname, '..', 'data', 'app.db'));
  ensureSeed(db);
  if (process.argv.includes('--sample')) {
    const n = db.prepare('SELECT COUNT(*) AS n FROM expenses').get().n;
    if (n === 0) { sampleExpenses(db); console.log('已写入 4 张样例报销单'); }
    else console.log('已有报销单数据，跳过样例写入');
  }
  console.log('账号种子数据就绪');
}