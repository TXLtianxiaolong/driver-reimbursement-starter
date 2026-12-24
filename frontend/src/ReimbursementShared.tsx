import { useEffect, useState } from "react";
import {
  attachmentUrl,
  describeError,
  type DuplicateWarning,
  type ReimbursementAttachment,
  type ReimbursementStatus,
} from "./api.ts";

export const statusLabels: Record<ReimbursementStatus, string> = {
  pending_review: "待审核",
  rejected: "审核未通过",
  pending_payment: "待付款",
  paid: "已付款",
};

export function statusLabel(status: string): string {
  return statusLabels[status as ReimbursementStatus] ?? status;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", { hour12: false });
}

export function groupFieldErrors(fieldErrors: {
  field: string;
  message: string;
}[]): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  for (const item of fieldErrors) {
    map[item.field] = [...(map[item.field] ?? []), item.message];
  }
  return map;
}

export function ImageLightbox(
  { id, filename, onClose }: { id: string; filename: string; onClose: () => void },
) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    globalThis.addEventListener("keydown", onKey);
    return () => globalThis.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="票据大图预览"
      onClick={onClose}
    >
      <div className="lightbox-body" onClick={(event) => event.stopPropagation()}>
        <div className="lightbox-bar">
          <strong>{filename}</strong>
          <div className="lightbox-actions">
            <a href={attachmentUrl(id)} target="_blank" rel="noreferrer">打开原图</a>
            <button type="button" onClick={onClose}>关闭预览</button>
          </div>
        </div>
        <img className="lightbox-image" src={attachmentUrl(id)} alt={filename} />
      </div>
    </div>
  );
}

export function AttachmentGallery(
  { attachments, emptyText = "暂无票据照片" }: {
    attachments: ReimbursementAttachment[];
    emptyText?: string;
  },
) {
  const [preview, setPreview] = useState<ReimbursementAttachment | null>(null);
  if (!attachments.length) return <p className="muted">{emptyText}</p>;
  return (
    <>
      <div className="photo-grid">
        {attachments.map((attachment) => (
          <figure className="photo-card" key={attachment.id}>
            <button
              type="button"
              className="photo-preview-button"
              aria-label={`查看票据大图 ${attachment.filename}`}
              onClick={() => setPreview(attachment)}
            >
              <img src={attachmentUrl(attachment.id)} alt={attachment.filename} />
            </button>
            <figcaption className="muted">{attachment.filename}</figcaption>
          </figure>
        ))}
      </div>
      {preview && (
        <ImageLightbox
          id={preview.id}
          filename={preview.filename}
          onClose={() => setPreview(null)}
        />
      )}
    </>
  );
}

export function DuplicateNotice(
  { duplicates, pending, confirmLabel = "继续提交", onConfirm, onAbandon }: {
    duplicates: DuplicateWarning[];
    pending?: boolean;
    confirmLabel?: string;
    onConfirm: () => void;
    onAbandon: () => void;
  },
) {
  return (
    <section className="duplicate-box" role="alert" aria-label="疑似重复提醒">
      <h3>发现疑似重复费用，请确认是否继续</h3>
      <p className="muted">
        以下信息与已有记录相似（费用类型、日期、金额及运单规则匹配）。继续将由你承担重复报销风险；放弃不会新建单据，也不会修改原单。
      </p>
      <ul className="duplicate-list">
        {duplicates.flatMap((warning, index) => [
          ...warning.matches.map((match) => (
            <li key={`${warning.itemIndex}-${match.id}`}>
              第 {warning.itemIndex+1} 笔疑似与单号 <strong className="mono">{match.number}</strong> 重复：{match.expenseType}，金额{" "}
              {match.amount} 元，费用日期 {match.expenseDate}，当前状态「{statusLabel(match.status)}」
            </li>
          )),
          ...(warning.batchItemIndexes.length
            ? [
              <li key={`batch-${index}`}>
                第 {warning.itemIndex+1} 笔与本次其他费用项（序号 {warning.batchItemIndexes.map((i) => i + 1).join("、")}）疑似重复
              </li>,
            ]
            : []),
        ])}
      </ul>
      <div className="button-row">
        <button type="button" className="primary" disabled={pending} onClick={onConfirm}>
          {confirmLabel}
        </button>
        <button type="button" disabled={pending} onClick={onAbandon}>
          放弃提交
        </button>
      </div>
    </section>
  );
}

export interface ConflictCurrent {
  status?: ReimbursementStatus;
  version?: number;
  rejectionReason?: string | null;
}

export function ConflictNotice(
  { message, current, reloading, onReload }: {
    message: string;
    current?: ConflictCurrent | null;
    reloading?: boolean;
    onReload: () => void;
  },
) {
  return (
    <section className="conflict-box" role="alert" aria-label="版本冲突提示">
      <h3>内容或状态已被他人更新</h3>
      <p>{message}</p>
      {current?.status && (
        <p>
          最新状态：<strong>{statusLabel(current.status)}</strong>
          {current.version ? `（版本 v${current.version}）` : ""}
        </p>
      )}
      {current?.rejectionReason && <p>最新拒绝原因：{current.rejectionReason}</p>}
      <div className="button-row">
        <button type="button" className="primary" disabled={reloading} onClick={onReload}>
          {reloading ? "正在加载…" : "加载最新内容"}
        </button>
      </div>
    </section>
  );
}

export function errorMessage(cause: unknown): string {
  return describeError(cause);
}
