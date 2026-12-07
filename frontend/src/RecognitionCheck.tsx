import { type FormEvent, useState } from "react";
import {
  describeError,
  type ReceiptFields,
  recognizeReceipt,
  recognizeText,
  type TextRecognition,
} from "./api.ts";
import { receiptPhotoTypes } from "./receiptOcrImage.ts";

type Result = TextRecognition | ReceiptFields | null;
type Run = { state: "pending" } | { state: "done"; value: Result } | {
  state: "error";
  message: string;
};
type Mode = "text" | "receipt";

function Output({ run }: { run: Run | undefined }) {
  if (!run) return null;
  if (run.state === "pending") return <p className="muted" role="status">识别中…</p>;
  if (run.state === "error") return <p className="error" role="alert">{run.message}</p>;
  if (run.value === null) {
    return <p className="notice" role="status">未获得识别结果。可以检查模型配置或换个例子重试。</p>;
  }
  return <pre role="status">{JSON.stringify(run.value, null, 2)}</pre>;
}

export function RecognitionCheck() {
  const [runs, setRuns] = useState<Partial<Record<Mode, Run>>>({});

  async function check(mode: Mode, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (runs[mode]?.state === "pending") return;
    const input = new FormData(event.currentTarget);
    setRuns((previous) => ({ ...previous, [mode]: { state: "pending" } }));
    try {
      let value: Result;
      if (mode === "text") {
        const message = String(input.get("message") ?? "").trim();
        if (!message) throw new Error("请输入要识别的费用描述。");
        value = await recognizeText(message);
      } else {
        const file = input.get("receipt");
        if (!(file instanceof File) || !file.size) throw new Error("请选择票据照片。");
        value = await recognizeReceipt(file);
      }
      setRuns((previous) => ({ ...previous, [mode]: { state: "done", value } }));
    } catch (cause) {
      setRuns((previous) => ({
        ...previous,
        [mode]: { state: "error", message: describeError(cause) },
      }));
    }
  }

  return (
    <section className="panel" aria-labelledby="recognition-heading">
      <h2 id="recognition-heading">识别验证</h2>
      <p className="muted">输入一条费用描述或选择一张合成票据，查看模型返回的数据。</p>
      <div className="check-grid">
        <form className="check-card form" onSubmit={(event) => check("text", event)}>
          <label>
            费用描述
            <textarea
              name="message"
              rows={3}
              placeholder="例如，昨天付了 180 元高速费"
              maxLength={1000}
              required
            />
          </label>
          <button type="submit" className="primary" disabled={runs.text?.state === "pending"}>
            识别描述
          </button>
          <Output run={runs.text} />
        </form>
        <form className="check-card form" onSubmit={(event) => check("receipt", event)}>
          <label>
            票据照片
            <input name="receipt" type="file" accept={receiptPhotoTypes.join(",")} required />
          </label>
          <p className="muted file-hint">JPEG、PNG 或 WebP，最大 10 MiB</p>
          <button type="submit" className="primary" disabled={runs.receipt?.state === "pending"}>
            识别票据
          </button>
          <Output run={runs.receipt} />
        </form>
      </div>
    </section>
  );
}
