import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as defaultConfig } from './config.js';
import { authRouter, authMiddleware, requireRole } from './kernel/auth.js';
import { filesRouter } from './kernel/files.js';
import { ApiError } from './kernel/errors.js';
import driverRouter from './driver/routes.js';
import financeRouter from './finance/routes.js';
import notificationsRouter from './notifications/routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const publicDir = path.join(__dirname, '..', 'public');

// 应用工厂：测试用内存库 + 可注入通知渠道；生产入口见 index.js。
export function createApp({ db, config = defaultConfig, channel = null }) {
  const app = express();
  app.locals.db = db;
  app.locals.config = config;
  app.locals.channel = channel;

  app.use(express.json({ limit: '15mb' }));
  app.use(express.static(publicDir));

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRouter());
  app.use('/api/files', authMiddleware, filesRouter());
  app.use('/api/driver', authMiddleware, requireRole('driver'), driverRouter);
  app.use('/api/finance', authMiddleware, requireRole('finance'), financeRouter);
  // 通知模块内部含 /driver/notifications 与 /admin/alerts，按路由各自校验角色。
  app.use('/api', authMiddleware, notificationsRouter);

  app.use('/api', (req, res, next) => next(new ApiError(404, 'NOT_FOUND', '接口不存在')));

  app.use((err, req, res, next) => {
    if (err instanceof ApiError) {
      return res.status(err.status).json({ code: err.code, message: err.message, ...err.extra });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ code: 'PAYLOAD_TOO_LARGE', message: '请求内容过大' });
    }
    console.error(err);
    res.status(500).json({ code: 'INTERNAL', message: '服务器内部错误' });
  });

  return app;
}