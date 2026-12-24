import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { config } from './config.js';
import { createApp } from './app.js';
import { ensureSeed } from './seed.js';
import { InAppChannel } from './notifications/channel.js';
import { startDispatcher } from './notifications/dispatcher.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = openDb(path.join(__dirname, '..', 'data', 'app.db'));
ensureSeed(db);

const channel = new InAppChannel();
const app = createApp({ db, config, channel });
const dispatcher = startDispatcher({ db, config, channel });

app.listen(config.port, () => {
  console.log(`司机垫付费用报销系统已启动: http://localhost:${config.port}`);
  console.log('演示账号: zhangsan/123456(司机) lisi/123456(司机) caiwu/123456(财务) admin/admin123(管理员)');
});

process.on('SIGINT', () => { dispatcher.stop(); process.exit(0); });