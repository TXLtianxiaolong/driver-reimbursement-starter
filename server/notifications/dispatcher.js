// D13：outbox 异步派发器。通知先持久化再发送，失败按 D4 策略指数退避重试，
// 达到最大次数后置 failed 并告警管理员（logAlert）。
// index.js 负责启动/停止；tick() 可手动调用，测试通过注入渠道 + 手动 tick 驱动，不依赖定时器。
import { logAlert } from '../kernel/outbox.js';
import { renderMessage, NOTIFICATION_TYPE_LABELS } from './templates.js';

// 注意：SQLite datetime('now') 为 UTC 秒级精度。这里 next_attempt_at / sent_at
// 统一存 JS 生成的 ISO 字符串（毫秒精度），到期比较也在 JS 中按字符串/Date 进行，避免精度不一致。
function nowIso() {
  return new Date().toISOString();
}

export function startDispatcher({ db, config, channel }) {
  const opts = config.notification || {};
  const maxAttempts = opts.maxAttempts ?? 5;
  const retryBaseDelayMs = opts.retryBaseDelayMs ?? 1000;
  const pollIntervalMs = opts.pollIntervalMs ?? 2000;

  let running = false; // 防止定时器与手动 tick 并发重入

  async function tick() {
    if (running) return { processed: 0, sent: 0, failed: 0 };
    running = true;
    let sent = 0, failed = 0;
    try {
      const now = nowIso();
      // 仅取 pending 且 next_attempt_at 为空或已到期的行（ISO 字符串可直接按字典序比较）
      const rows = db.prepare(
        `SELECT * FROM notification_outbox
         WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
         ORDER BY id`
      ).all(now);

      for (const row of rows) {
        const payload = JSON.parse(row.payload);
        // 发送前渲染文案并回写 payload（司机端 message 取 payload.message）
        payload.message = renderMessage(row.type, payload);
        db.prepare('UPDATE notification_outbox SET payload = ? WHERE id = ?')
          .run(JSON.stringify(payload), row.id);

        const notification = {
          id: row.id,
          expenseId: row.expense_id,
          driverId: row.driver_id,
          type: row.type,
          payload,
        };

        let result;
        try {
          result = await channel.send(notification);
        } catch (e) {
          result = { ok: false, error: e?.message || String(e) };
        }

        if (result && result.ok) {
          db.prepare(
            `UPDATE notification_outbox
             SET status = 'sent', sent_at = ?, next_attempt_at = NULL, last_error = NULL
             WHERE id = ?`
          ).run(nowIso(), row.id);
          sent += 1;
          continue;
        }

        // 失败：attempts+1，指数退避 next_attempt_at = now + base * 2^(attempts-1) 毫秒
        const error = String(result?.error ?? '发送失败');
        const attempts = row.attempts + 1;
        if (attempts >= maxAttempts) {
          db.prepare(
            `UPDATE notification_outbox
             SET status = 'failed', attempts = ?, last_error = ?, next_attempt_at = NULL
             WHERE id = ?`
          ).run(attempts, error, row.id);
          // D4：重试仍失败 → 告警管理员
          const expense = db.prepare('SELECT code FROM expenses WHERE id = ?').get(row.expense_id);
          const typeLabel = NOTIFICATION_TYPE_LABELS[row.type] || row.type;
          logAlert(db, {
            kind: 'notification_failed',
            message: `报销单 ${expense?.code ?? row.expense_id} 的「${typeLabel}」通知发送失败，已重试 ${attempts} 次，请管理员检查通知渠道。`,
            detail: {
              notificationId: row.id,
              expenseId: row.expense_id,
              expenseCode: expense?.code ?? null,
              driverId: row.driver_id,
              type: row.type,
              attempts,
              lastError: error,
            },
          });
          failed += 1;
        } else {
          const delayMs = retryBaseDelayMs * Math.pow(2, attempts - 1);
          db.prepare(
            `UPDATE notification_outbox
             SET attempts = ?, last_error = ?, next_attempt_at = ?
             WHERE id = ?`
          ).run(attempts, error, new Date(Date.now() + delayMs).toISOString(), row.id);
        }
      }
      return { processed: rows.length, sent, failed };
    } finally {
      running = false;
    }
  }

  const timer = setInterval(() => { tick().catch((e) => console.error('通知派发失败:', e)); }, pollIntervalMs);
  if (typeof timer.unref === 'function') timer.unref(); // 不阻塞进程退出

  return {
    tick,
    stop() { clearInterval(timer); },
  };
}
