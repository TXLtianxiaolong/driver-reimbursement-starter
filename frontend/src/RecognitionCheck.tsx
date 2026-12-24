import { type FormEvent, useState } from "react";
import { describeError, type RecognitionResult, recognizeImage, recognizeText } from "./api.ts";
import { recognitionImageTypes } from "./recognitionImage.ts";

type Run = { state: "pending" } | { state: "done"; value: RecognitionResult | null } | {
  state: "error";
  message: string;
};
type Mode = "text" | "image";

function Output({ run }: { run: Run | undefined }) {
  if (!run) return null;
  if (run.state === "pending") return <p className="muted" role="status">识别中…</p>;
  if (run.state === "error") return <p className="error" role="alert">{run.message}</p>;
  if (run.value === null) {
    return <p className="notice" role="status">未获得识别结果。可以检查模型配置或换个输入重试。</p>;
  }
  return <pre role="status">{JSON.stringify(run.value, null, 2)}</pre>;
}

export function RecognitionCheck() {
  const [runs, setRuns] = useState<Partial<Record<Mode, Run>>>({});
  const [instructions, setInstructions] = useState("");

  async function check(mode: Mode, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (runs[mode]?.state === "pending") return;
    const input = new FormData(event.currentTarget);
    setRuns((previous) => ({ ...previous, [mode]: { state: "pending" } }));
    try {
      const requestInstructions = instructions.trim() || undefined;
      let value: RecognitionResult | null;
      if (mode === "text") {
        const message = String(input.get("message") ?? "").trim();
        if (!message) throw new Error("请输入要识别的文本。");
        value = await recognizeText(message, requestInstructions);
      } else {
        const file = input.get("image");
        if (!(file instanceof File) || !file.size) throw new Error("请选择图片。");
        value = await recognizeImage(file, requestInstructions);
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
    <div>
      <div className="workspace-head">
        <div>
          <h2 id="recognition-heading">AI 识别调试</h2>
          <p>独立测试文本解析与票据图像识别接口，排查提示词与模型输出。</p>
        </div>
      </div>

      <section className="panel" aria-labelledby="recognition-heading">
        <div className="form" style={{ marginTop: 0 }}>
          <div className="field">
            <label className="field-label" htmlFor="recognition-instructions">
              提取要求（选填）
            </label>
            <textarea
              id="recognition-instructions"
              rows={2}
              maxLength={2000}
              placeholder="留空则使用默认识别指令，或输入自定义 JSON 提取规则"
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
            />
          </div>
        </div>
        <div className="check-grid">
          <form className="check-card form" onSubmit={(event) => check("text", event)}>
            <div className="field">
              <label className="field-label" htmlFor="recognition-text-input">文本识别测试</label>
              <textarea
                id="recognition-text-input"
                name="message"
                rows={3}
                maxLength={1000}
                placeholder="例如：今天开沪A88291跑苏州线过路费180元，江苏高速ETC"
                required
              />
            </div>
            <div>
              <button type="submit" className="btn primary" disabled={runs.text?.state === "pending"}>
                {runs.text?.state === "pending" ? "识别中…" : "识别文本"}
              </button>
            </div>
            <Output run={runs.text} />
          </form>
          <form className="check-card form" onSubmit={(event) => check("image", event)}>
            <div className="field">
              <label className="field-label" htmlFor="recognition-image-input">图片识别测试</label>
              <input
                id="recognition-image-input"
                name="image"
                type="file"
                accept={recognitionImageTypes.join(",")}
                required
              />
              <p className="muted file-hint" style={{ fontSize: "0.8rem" }}>
                支持 JPEG、PNG 或 WebP，单张不超过 10 MiB
              </p>
            </div>
            <div>
              <button type="submit" className="btn primary" disabled={runs.image?.state === "pending"}>
                {runs.image?.state === "pending" ? "识别中…" : "识别图片"}
              </button>
            </div>
            <Output run={runs.image} />
          </form>
        </div>
      </section>
    </div>
  );
}
