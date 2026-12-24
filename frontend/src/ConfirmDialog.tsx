import { useEffect, useRef } from "react";

export interface ConfirmDetail {
  label: string;
  value: string;
}

export interface ConfirmDialogProps {
  title: string;
  description?: string;
  details?: ConfirmDetail[];
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "danger";
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  description,
  details,
  confirmLabel = "确认",
  cancelLabel = "取消",
  tone = "primary",
  pending = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const handlers = useRef({ onCancel, pending });
  handlers.current = { onCancel, pending };

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    confirmRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !handlers.current.pending) {
        event.preventDefault();
        event.stopPropagation();
        handlers.current.onCancel();
      }
    };
    addEventListener("keydown", onKeyDown);
    return () => {
      removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, []);

  return (
    <div className="confirm-layer">
      <div
        className="confirm-scrim"
        aria-hidden="true"
        onClick={() => {
          if (!pending) onCancel();
        }}
      />
      <section
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby={description ? "confirm-dialog-desc" : undefined}
      >
        <span className={`confirm-mark ${tone}`} aria-hidden="true">
          {tone === "danger" ? "!" : "?"}
        </span>
        <h2 id="confirm-dialog-title">{title}</h2>
        {description && <p id="confirm-dialog-desc" className="confirm-desc">{description}</p>}
        {details && details.length > 0 && (
          <dl className="confirm-details">
            {details.map((item) => (
              <div key={item.label}>
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="confirm-actions">
          <button type="button" disabled={pending} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={tone === "danger" ? "confirm-danger" : "primary"}
            disabled={pending}
            onClick={onConfirm}
          >
            {pending ? "处理中…" : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
