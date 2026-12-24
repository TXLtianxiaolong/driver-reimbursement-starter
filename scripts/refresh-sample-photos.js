// 将库内票据照片替换为 data/ 下的真实尺寸样张（演示用）。
// 用法：node scripts/refresh-sample-photos.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, '..', 'data');
const db = openDb(path.join(dataDir, 'app.db'));

// 样张随仓库提交在 assets/sample-receipts/；data/ 为运行时目录（gitignore）。
const samples = {
  '高速费': '票据样张-高速费.jpg',
  '油费': '票据样张-油费.jpg',
  '停车费': '票据样张-停车费.jpg',
  '电费': '票据样张-电费.jpg',
};
const buffers = {};
for (const [k, name] of Object.entries(samples)) {
  const p = [path.join(__dirname, '..', 'assets', 'sample-receipts', name), path.join(dataDir, name)].find(fs.existsSync);
  if (p) buffers[k] = { name, buf: fs.readFileSync(p) };
}

const rows = db.prepare('SELECT id, filename FROM files').all();
let n = 0;
for (const r of rows) {
  const key = Object.keys(samples).find(k => r.filename.includes(k)) ||
    (r.filename.includes('测试票据') || r.filename.includes('清晰票据') ? '高速费' : null);
  if (!key || !buffers[key]) continue;
  const { name, buf } = buffers[key];
  db.prepare('UPDATE files SET filename = ?, content_type = ?, size = ?, data = ? WHERE id = ?')
    .run(name, 'image/jpeg', buf.length, buf, r.id);
  n++;
}
console.log(`已替换 ${n} 张照片为真实尺寸样张`);