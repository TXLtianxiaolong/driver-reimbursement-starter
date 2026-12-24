import { useEffect } from "react";
import { type Attachment, attachmentUrl } from "./api.ts";

export function ImageLightbox({
  attachments,
  index,
  onChangeIndex,
  onClose,
}: {
  attachments: readonly Attachment[];
  index: number;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
}) {
  const current = attachments[index];

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowLeft" && index > 0) onChangeIndex(index - 1);
      if (event.key === "ArrowRight" && index < attachments.length - 1) onChangeIndex(index + 1);
    }
    globalThis.addEventListener("keydown", onKeyDown);
    return () => globalThis.removeEventListener("keydown", onKeyDown);
  }, [attachments.length, index, onChangeIndex, onClose]);

  if (!current) return null;

  return (
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="票据原图预览"
      onClick={onClose}
    >
      <div className="lightbox-inner" onClick={(event) => event.stopPropagation()}>
        <img src={attachmentUrl(current.id)} alt={current.filename} />
        <div className="lightbox-bar">
          <span>
            {current.filename}（{index + 1} / {attachments.length}）
          </span>
          {attachments.length > 1 && (
            <>
              <button
                type="button"
                className="ghost-light"
                disabled={index <= 0}
                onClick={() => onChangeIndex(index - 1)}
              >
                上一张
              </button>
              <button
                type="button"
                className="ghost-light"
                disabled={index >= attachments.length - 1}
                onClick={() => onChangeIndex(index + 1)}
              >
                下一张
              </button>
            </>
          )}
          <button type="button" className="ghost-light" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
