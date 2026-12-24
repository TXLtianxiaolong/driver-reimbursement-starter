import { db, type Tx } from "../local/db.ts";

export type NotificationEvent = "approved" | "rejected" | "paid";

interface NotificationSource {
  id: string;
  number: string;
  driver_subject: string;
  amount: string;
  version: number;
}

export async function queueNotification(
  connection: Tx,
  reimbursement: NotificationSource,
  eventType: NotificationEvent,
  reason?: string,
): Promise<void> {
  const messages = {
    approved: `报销单 ${reimbursement.number}（${reimbursement.amount} 元）已审核通过，等待付款。`,
    rejected:
      `报销单 ${reimbursement.number}（${reimbursement.amount} 元）审核未通过。原因：${reason}`,
    paid: `报销单 ${reimbursement.number}（${reimbursement.amount} 元）已付款。`,
  };
  await connection.query(
    `insert into reimbursement_notifications
       (reimbursement_id, recipient_subject, version, event_type, message)
     values ($1, $2, $3, $4, $5)
     on conflict (reimbursement_id, version, event_type) do nothing`,
    [
      reimbursement.id,
      reimbursement.driver_subject,
      reimbursement.version,
      eventType,
      messages[eventType],
    ],
  );
}

export async function flushNotifications(): Promise<void> {
  let pending: { id: number }[];
  try {
    pending = await db().query<{ id: number }>(
      `select id from reimbursement_notifications
        where status in ('pending', 'failed') and next_attempt_at <= now()
        order by id
        limit 100`,
    );
  } catch {
    console.warn("待发送通知读取失败，将稍后重试。");
    return;
  }
  for (const notification of pending) {
    try {
      await db().query(
        `update reimbursement_notifications
            set status = 'sent', attempt_count = attempt_count + 1,
                sent_at = now(), last_error = null
          where id = $1 and status <> 'sent'`,
        [notification.id],
      );
    } catch {
      try {
        await db().query(
          `update reimbursement_notifications
              set status = 'failed', attempt_count = attempt_count + 1,
                  next_attempt_at = now() + least(attempt_count + 1, 10) * interval '5 seconds',
                  last_error = '本地消息写入失败'
            where id = $1 and status <> 'sent'`,
          [notification.id],
        );
      } catch {
        console.warn("通知发送状态保存失败，将在重启或下次重试时恢复。");
      }
    }
  }
}
