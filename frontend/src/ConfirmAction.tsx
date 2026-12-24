import { type ReactNode, useEffect, useId, useRef } from "react";

export function ConfirmAction(
  { title, description, children, confirmLabel, busy, error, onCancel, onConfirm }: {
    title: string;
    description: string;
    children?: ReactNode;
    confirmLabel: string;
    busy: boolean;
    error: string;
    onCancel: () => void;
    onConfirm: () => void;
  },
) {
  const titleId = useId();
  const descriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (!busy) cancelButton.current?.focus();
  }, [busy, title]);

  return (
    <dialog
      className="confirm-dialog"
      ref={dialog}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <h2 id={titleId}>{title}</h2>
      <p id={descriptionId}>{description}</p>
      {children}
      {error && <p className="error" role="alert">{error}</p>}
      {busy && <p className="muted" role="status">正在处理，请稍候…</p>}
      <div className="actions">
        <button ref={cancelButton} type="button" disabled={busy} onClick={onCancel}>取消</button>
        <button type="button" className="primary" disabled={busy} onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
