import { Router } from 'express';
import crypto from 'node:crypto';
import { ApiError } from './errors.js';

export function hashPassword(password, salt) {
  return crypto.createHash('sha256').update(salt + password).digest('hex');
}

export function createUser(db, { username, password, name, role }) {
  const salt = crypto.randomBytes(8).toString('hex');
  const r = db.prepare(
    'INSERT INTO users (username, name, role, salt, password_hash) VALUES (?, ?, ?, ?, ?)'
  ).run(username, name, role, salt, hashPassword(password, salt));
  return Number(r.lastInsertRowid);
}

export function publicUser(u) {
  return { id: u.id, username: u.username, name: u.name, role: u.role };
}

// Bearer token 会话认证。
export function authMiddleware(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return next(new ApiError(401, 'UNAUTHORIZED', '请先登录'));
  const u = req.app.locals.db.prepare(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`
  ).get(token);
  if (!u) return next(new ApiError(401, 'UNAUTHORIZED', '登录已失效，请重新登录'));
  req.user = u;
  req.token = token;
  next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new ApiError(403, 'FORBIDDEN', '无权执行该操作'));
    }
    next();
  };
}

export function authRouter() {
  const router = Router();

  router.post('/login', (req, res) => {
    const { username, password } = req.body || {};
    const db = req.app.locals.db;
    const u = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || ''));
    if (!u || hashPassword(String(password || ''), u.salt) !== u.password_hash) {
      throw new ApiError(401, 'LOGIN_FAILED', '账号或密码错误');
    }
    const token = crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, u.id);
    res.json({ token, user: publicUser(u) });
  });

  router.post('/logout', authMiddleware, (req, res) => {
    req.app.locals.db.prepare('DELETE FROM sessions WHERE token = ?').run(req.token);
    res.json({ ok: true });
  });

  router.get('/me', authMiddleware, (req, res) => {
    res.json({ user: publicUser(req.user) });
  });

  return router;
}