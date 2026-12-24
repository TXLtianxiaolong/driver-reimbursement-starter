import { Router } from 'express';
import { ApiError } from './errors.js';

// 凭证照片上传/查看。JSON base64 上传，存 SQLite BLOB。
export function filesRouter() {
  const router = Router();

  router.post('/', (req, res) => {
    const { db, config } = req.app.locals;
    const { filename, contentType, dataBase64 } = req.body || {};
    if (!filename || !dataBase64) throw new ApiError(422, 'INVALID_FILE', '缺少文件名或文件内容');
    if (!config.allowedPhotoTypes.includes(contentType)) {
      throw new ApiError(422, 'INVALID_FILE_TYPE', '照片仅支持 JPG、PNG、WebP 格式');
    }
    let buf;
    try { buf = Buffer.from(String(dataBase64), 'base64'); } catch { buf = null; }
    if (!buf || buf.length === 0) throw new ApiError(422, 'INVALID_FILE', '文件内容为空或非法');
    if (buf.length > config.maxPhotoBytes) {
      throw new ApiError(422, 'FILE_TOO_LARGE', `照片大小不能超过 ${Math.floor(config.maxPhotoBytes / 1024 / 1024)}MB`);
    }
    const r = db.prepare(
      'INSERT INTO files (owner_id, filename, content_type, size, data) VALUES (?, ?, ?, ?, ?)'
    ).run(req.user.id, String(filename).slice(0, 200), contentType, buf.length, buf);
    const id = Number(r.lastInsertRowid);
    res.status(201).json({ file: { id, filename, contentType, size: buf.length, url: `/api/files/${id}` } });
  });

  router.get('/:id', (req, res) => {
    const db = req.app.locals.db;
    const f = db.prepare('SELECT * FROM files WHERE id = ?').get(Number(req.params.id));
    if (!f) throw new ApiError(404, 'NOT_FOUND', '文件不存在');
    const allowed = f.owner_id === req.user.id ||
      ['finance', 'admin'].includes(req.user.role);
    if (!allowed) throw new ApiError(403, 'FORBIDDEN', '无权查看该文件');
    res.set('Content-Type', f.content_type);
    res.set('Cache-Control', 'private, max-age=3600');
    res.send(Buffer.from(f.data));
  });

  return router;
}