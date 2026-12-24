import { type ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  REIMBURSEMENT_CATEGORIES,
  type ReimbursementCategory,
} from "../../backend/reimbursement_rules.ts";
import { AiDraftGuard, type AiDraftField } from "./aiDraftGuard.ts";
import {
  type Attachment,
  attachmentUrl,
  createReimbursement,
  describeError,
  recognizeImage,
  recognizeText,
  type ReimbursementRecord,
  updateReimbursement,
  uploadAttachment,
} from "./api.ts";
import { CategoryIcon, SparkleIcon, UploadIcon } from "./icons.tsx";
import { recognitionImageTypes } from "./recognitionImage.ts";
import {
  AI_SENTENCE_EXAMPLES,
  CATEGORY_META,
  CATEGORY_PRESETS,
  extractAiDraft,
  type ParsedAiDraft,
  RECEIPT_AI_INSTRUCTIONS,
  type ReimbursementPrefill,
  todayIso,
} from "./reimbursementMeta.ts";

interface Props {
  editing: ReimbursementRecord | null;
  prefill?: ReimbursementPrefill | null;
  historyRecords: ReimbursementRecord[];
  onClose: () => void;
  onSaved: (record: ReimbursementRecord, submitted: boolean) => void;
  onPreviewImages: (attachments: Attachment[], index: number) => void;
}

interface UploadQueueItem {
  localId: string;
  file: File;
  status: "uploading" | "error";
  error?: string;
}

interface AiState {
  busy: boolean;
  slow: boolean;
  mode: "image" | "text" | null;
}

const MAX_ATTACHMENTS = 6;
const AI_SLOW_THRESHOLD_MS = 2000;

function uniqueStrings(values: readonly string[], limit: number): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= limit) break;
  }
  return result;
}

export function ReimbursementModal({
  editing,
  prefill,
  historyRecords,
  onClose,
  onSaved,
  onPreviewImages,
}: Props) {
  const recentPlates = useMemo(
    () =>
      uniqueStrings(
        [
          ...historyRecords.map((item) => item.vehiclePlate),
          "沪A88291",
          "苏E55102",
        ],
        4,
      ),
    [historyRecords],
  );

  const defaultPlate = editing?.vehiclePlate ?? prefill?.vehiclePlate ?? recentPlates[0] ?? "";

  const [category, setCategory] = useState<ReimbursementCategory>(
    editing?.category ?? prefill?.category ?? "fuel",
  );
  const [amount, setAmount] = useState(
    editing ? (editing.amountCents / 100).toFixed(2) : (prefill?.amount ?? ""),
  );
  const [expenseDate, setExpenseDate] = useState(
    editing?.expenseDate ?? prefill?.expenseDate ?? todayIso(),
  );
  const [vehiclePlate, setVehiclePlate] = useState(defaultPlate);
  const [routeDesc, setRouteDesc] = useState(editing?.routeDesc ?? prefill?.routeDesc ?? "");
  const [merchant, setMerchant] = useState(editing?.merchant ?? prefill?.merchant ?? "");
  const [invoiceNo, setInvoiceNo] = useState(editing?.invoiceNo ?? "");
  const [notes, setNotes] = useState(editing?.notes ?? prefill?.notes ?? "");
  const [attachments, setAttachments] = useState<Attachment[]>(editing?.attachments ?? []);

  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [aiMode, setAiMode] = useState<"image" | "text">(prefill?.initialAiMode ?? "image");
  const [quickSentence, setQuickSentence] = useState("");
  const [aiState, setAiState] = useState<AiState>({ busy: false, slow: false, mode: null });
  const [aiNotice, setAiNotice] = useState("");
  const [aiFields, setAiFields] = useState<Set<AiDraftField>>(() => new Set());

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const guardRef = useRef<AiDraftGuard>(new AiDraftGuard());
  const slowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const uploadIdCounterRef = useRef(0);
  const sessionVersionRef = useRef(0);
  const prevEditingIdRef = useRef<string | null>(editing?.id ?? null);

  const activeUploadCount = uploadQueue.filter((item) => item.status === "uploading").length;
  const isUploading = activeUploadCount > 0;

  function clearSlowTimer() {
    if (slowTimerRef.current !== null) {
      globalThis.clearTimeout(slowTimerRef.current);
      slowTimerRef.current = null;
    }
  }

  useEffect(() => {
    const guard = guardRef.current;
    return () => {
      sessionVersionRef.current += 1;
      clearSlowTimer();
      guard.invalidate("close");
    };
  }, []);

  useEffect(() => {
    const nextId = editing?.id ?? null;
    if (prevEditingIdRef.current === nextId) return;
    prevEditingIdRef.current = nextId;
    sessionVersionRef.current += 1;
    clearSlowTimer();
    guardRef.current.invalidate("switch");
    setCategory(editing?.category ?? prefill?.category ?? "fuel");
    setAmount(editing ? (editing.amountCents / 100).toFixed(2) : (prefill?.amount ?? ""));
    setExpenseDate(editing?.expenseDate ?? prefill?.expenseDate ?? todayIso());
    setVehiclePlate(editing?.vehiclePlate ?? prefill?.vehiclePlate ?? recentPlates[0] ?? "");
    setRouteDesc(editing?.routeDesc ?? prefill?.routeDesc ?? "");
    setMerchant(editing?.merchant ?? prefill?.merchant ?? "");
    setInvoiceNo(editing?.invoiceNo ?? "");
    setNotes(editing?.notes ?? prefill?.notes ?? "");
    setAttachments(editing?.attachments ?? []);
    setUploadQueue([]);
    setAiState({ busy: false, slow: false, mode: null });
    setAiNotice("");
    setAiFields(new Set());
    setError("");
  }, [editing, prefill, recentPlates]);

  const categoryPresets = CATEGORY_PRESETS[category];

  const suggestedMerchants = useMemo(
    () =>
      uniqueStrings(
        [
          ...historyRecords
            .filter((item) => item.category === category)
            .map((item) => item.merchant),
          ...categoryPresets.merchants,
        ],
        4,
      ),
    [category, categoryPresets.merchants, historyRecords],
  );

  const suggestedRoutes = useMemo(
    () =>
      uniqueStrings(
        [
          ...historyRecords
            .filter((item) => item.category === category)
            .map((item) => item.routeDesc),
          ...historyRecords.map((item) => item.routeDesc),
          ...categoryPresets.routes,
        ],
        4,
      ),
    [category, categoryPresets.routes, historyRecords],
  );

  function markFieldEdited(field: AiDraftField) {
    guardRef.current.markEdited(field);
    setAiFields((prev) => {
      if (!prev.has(field)) return prev;
      const next = new Set(prev);
      next.delete(field);
      return next;
    });
  }

  function applyDraftFields(draft: ParsedAiDraft): number {
    const filled: AiDraftField[] = [];
    if (draft.category !== undefined) {
      setCategory(draft.category);
      filled.push("category");
    }
    if (draft.amount !== undefined) {
      setAmount(draft.amount);
      filled.push("amount");
    }
    if (draft.expenseDate !== undefined) {
      setExpenseDate(draft.expenseDate);
      filled.push("expenseDate");
    }
    if (draft.vehiclePlate !== undefined) {
      setVehiclePlate(draft.vehiclePlate);
      filled.push("vehiclePlate");
    }
    if (draft.routeDesc !== undefined) {
      setRouteDesc(draft.routeDesc);
      filled.push("routeDesc");
    }
    if (draft.merchant !== undefined) {
      setMerchant(draft.merchant);
      filled.push("merchant");
    }
    if (draft.invoiceNo !== undefined) {
      setInvoiceNo(draft.invoiceNo);
      filled.push("invoiceNo");
    }
    if (draft.notes !== undefined) {
      setNotes(draft.notes);
      filled.push("notes");
    }
    if (filled.length > 0) {
      setAiFields((prev) => {
        const next = new Set(prev);
        for (const field of filled) next.add(field);
        return next;
      });
    }
    return filled.length;
  }

  async function runRecognition(
    mode: "image" | "text",
    task: () => Promise<ReturnType<typeof recognizeImage> extends Promise<infer R> ? R : never>,
  ) {
    const token = guardRef.current.beginRequest();
    clearSlowTimer();
    setAiState({ busy: true, slow: false, mode });
    setAiNotice("");

    slowTimerRef.current = globalThis.setTimeout(() => {
      if (!guardRef.current.isCurrentRequest(token)) return;
      setAiState((prev) => (prev.busy ? { ...prev, slow: true } : prev));
    }, AI_SLOW_THRESHOLD_MS);

    try {
      const recognized = await task();
      if (!guardRef.current.isCurrentRequest(token)) return;
      clearSlowTimer();
      setAiState({ busy: false, slow: false, mode: null });

      const rawDraft = extractAiDraft(recognized);
      const rawCount = Object.keys(rawDraft).length;
      if (!recognized || rawCount === 0) {
        setAiNotice("AI 识别暂未返回结果，请手动核对填写");
        return;
      }

      const applicable = guardRef.current.filterApplicableDraft(token, rawDraft);
      const appliedCount = applyDraftFields(applicable);
      if (appliedCount === 0) {
        setAiNotice("AI 识别已完成，已保留您手动修改的内容，未做覆盖。");
      } else if (appliedCount < rawCount) {
        setAiNotice(
          `AI 已自动回填 ${appliedCount} 项未编辑字段（已保留您手动修改的内容），请核对后提交。`,
        );
      } else if (mode === "image") {
        setAiNotice(`AI 自动识别并填充了 ${appliedCount} 项信息，请核对后提交。`);
      } else {
        setAiNotice(`AI 已从描述中提取并自动填入 ${appliedCount} 项字段，可继续补充票据或直接提交。`);
      }
    } catch {
      if (!guardRef.current.isCurrentRequest(token)) return;
      clearSlowTimer();
      setAiState({ busy: false, slow: false, mode: null });
      setAiNotice("AI 识别暂未返回结果，请手动核对填写");
    }
  }

  function startImageRecognition(file: File) {
    void runRecognition("image", () => recognizeImage(file, RECEIPT_AI_INSTRUCTIONS));
  }

  async function handleFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    if (attachments.length + activeUploadCount + files.length > MAX_ATTACHMENTS) {
      setError(`单笔报销最多上传 ${MAX_ATTACHMENTS} 张票据图片。`);
      return;
    }

    setError("");
    const currentSession = sessionVersionRef.current;
    const queuedItems: UploadQueueItem[] = files.map((file) => {
      uploadIdCounterRef.current += 1;
      return {
        localId: `upload-${uploadIdCounterRef.current}`,
        file,
        status: "uploading",
      };
    });

    setUploadQueue((prev) => [...prev, ...queuedItems]);

    let triggeredRecognition = false;
    for (const item of queuedItems) {
      if (sessionVersionRef.current !== currentSession) return;
      try {
        const saved = await uploadAttachment(item.file);
        if (sessionVersionRef.current !== currentSession) return;
        setAttachments((prev) =>
          prev.some((existing) => existing.id === saved.id) ? prev : [...prev, saved]
        );
        setUploadQueue((prev) => prev.filter((entry) => entry.localId !== item.localId));
        if (!triggeredRecognition) {
          triggeredRecognition = true;
          startImageRecognition(item.file);
        }
      } catch (cause) {
        if (sessionVersionRef.current !== currentSession) return;
        const message = describeError(cause);
        setUploadQueue((prev) =>
          prev.map((entry) =>
            entry.localId === item.localId
              ? { ...entry, status: "error", error: message }
              : entry
          )
        );
      }
    }
  }

  async function handleRetryUpload(localId: string) {
    const target = uploadQueue.find((item) => item.localId === localId && item.status === "error");
    if (!target) return;
    if (attachments.length + activeUploadCount >= MAX_ATTACHMENTS) {
      setError(`单笔报销最多上传 ${MAX_ATTACHMENTS} 张票据图片，请先移除已有票据后再重试。`);
      return;
    }

    setError("");
    const currentSession = sessionVersionRef.current;
    const hadNoAttachments = attachments.length === 0;
    setUploadQueue((prev) =>
      prev.map((entry) =>
        entry.localId === localId ? { ...entry, status: "uploading", error: undefined } : entry
      )
    );

    try {
      const saved = await uploadAttachment(target.file);
      if (sessionVersionRef.current !== currentSession) return;
      setAttachments((prev) =>
        prev.some((existing) => existing.id === saved.id) ? prev : [...prev, saved]
      );
      setUploadQueue((prev) => prev.filter((entry) => entry.localId !== localId));
      if (hadNoAttachments && !aiState.busy) {
        startImageRecognition(target.file);
      }
    } catch (cause) {
      if (sessionVersionRef.current !== currentSession) return;
      const message = describeError(cause);
      setUploadQueue((prev) =>
        prev.map((entry) =>
          entry.localId === localId ? { ...entry, status: "error", error: message } : entry
        )
      );
    }
  }

  function handleRemoveUploadItem(localId: string) {
    setUploadQueue((prev) => prev.filter((entry) => entry.localId !== localId));
  }

  function runTextAssist(textOverride?: string) {
    const sentence = (textOverride ?? quickSentence).trim();
    if (!sentence || saving) return;
    if (textOverride !== undefined) setQuickSentence(textOverride);
    setError("");
    void runRecognition("text", () => recognizeText(sentence, RECEIPT_AI_INSTRUCTIONS));
  }

  function handleClose() {
    if (saving) return;
    sessionVersionRef.current += 1;
    clearSlowTimer();
    guardRef.current.invalidate("close");
    onClose();
  }

  async function submitForm(submit: boolean) {
    if (saving || isUploading) return;
    setError("");
    if (!amount.trim()) {
      setError("请输入报销金额。");
      return;
    }
    clearSlowTimer();
    guardRef.current.invalidate("submit");
    setAiState({ busy: false, slow: false, mode: null });
    setSaving(true);
    try {
      const payload = {
        category,
        amount: amount.trim(),
        expenseDate,
        vehiclePlate,
        routeDesc,
        merchant,
        invoiceNo,
        notes,
        attachmentIds: attachments.map((item) => item.id),
        submit,
      };
      const record = editing
        ? await updateReimbursement(editing.id, payload)
        : await createReimbursement(payload);
      onSaved(record, submit);
    } catch (cause) {
      guardRef.current.endSubmitting();
      setError(describeError(cause));
    } finally {
      setSaving(false);
    }
  }

  const isRejectedEdit = editing?.status === "rejected";
  const modalTitle = isRejectedEdit
    ? "修改驳回单据并重提"
    : editing
    ? "编辑报销草稿"
    : prefill?.title || "新建运输报销单";

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reimbursement-modal-title"
      onClick={handleClose}
    >
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h3 id="reimbursement-modal-title">{modalTitle}</h3>
            <p className="muted" style={{ fontSize: "0.85rem" }}>
              拍照识票、点选常用预设或输入一句话，10 秒完成一笔报销
            </p>
          </div>
          <button type="button" className="btn sm" onClick={handleClose} disabled={saving}>
            关闭
          </button>
        </div>

        {isRejectedEdit && editing.rejectReason && (
          <div className="reject-callout" style={{ marginTop: 0, marginBottom: 16 }}>
            <span>
              <strong>财务驳回原因：</strong>
              {editing.rejectReason}
            </span>
          </div>
        )}

        <div className="ai-assist-box">
          <div className="ai-assist-head">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                fontWeight: 600,
                color: "#0e5548",
              }}
            >
              <SparkleIcon size={17} />
              <span>AI 智能填单助手</span>
            </div>
            <div className="ai-mode-switch" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={aiMode === "image"}
                className={aiMode === "image" ? "active" : ""}
                onClick={() => setAiMode("image")}
              >
                拍/传票据识单
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={aiMode === "text"}
                className={aiMode === "text" ? "active" : ""}
                onClick={() => setAiMode("text")}
              >
                一句话填单
              </button>
            </div>
          </div>

          {aiMode === "image"
            ? (
              <div className={`dropzone ${isUploading || aiState.busy ? "scanning" : ""}`}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: "0.92rem" }}>
                    {isUploading
                      ? `正在逐张上传票据（剩余 ${activeUploadCount} 张）…`
                      : aiState.busy && aiState.mode === "image"
                      ? "票据已上传，AI 正在后台识别字段（您可直接手动填写或提交）"
                      : "选择加油小票、过路费发票或维修结算单"}
                  </div>
                  <div className="muted" style={{ fontSize: "0.8rem", marginTop: 2 }}>
                    支持 JPEG、PNG、WebP（单张不超过 10 MiB，最多 6 张），上传后自动后台识别
                  </div>
                </div>
                <label className="btn ai-btn sm" style={{ position: "relative" }}>
                  <UploadIcon size={15} />
                  <span>{isUploading ? "上传中…" : "上传并识别"}</span>
                  <input
                    type="file"
                    accept={recognitionImageTypes.join(",")}
                    multiple
                    disabled={saving || isUploading}
                    onChange={handleFileUpload}
                    style={{ position: "absolute", inset: 0, opacity: 0, cursor: "pointer" }}
                  />
                </label>
              </div>
            )
            : (
              <>
                <div className="ai-quick-row">
                  <input
                    type="text"
                    placeholder="例：今天开沪A88291在京沪高速昆山服务区加油385.5元"
                    value={quickSentence}
                    disabled={saving}
                    onChange={(event) => setQuickSentence(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        runTextAssist();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn ai-btn"
                    disabled={saving || !quickSentence.trim()}
                    onClick={() => runTextAssist()}
                  >
                    <SparkleIcon size={15} />
                    <span>{aiState.busy && aiState.mode === "text" ? "解析中…" : "AI 填表"}</span>
                  </button>
                </div>
                <div className="ai-sample-chips">
                  {AI_SENTENCE_EXAMPLES.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      className="ai-sample-chip"
                      disabled={saving}
                      onClick={() => runTextAssist(sample)}
                    >
                      点选试用：{sample}
                    </button>
                  ))}
                </div>
              </>
            )}

          {aiState.busy && aiState.slow && (
            <p className="notice" role="status" style={{ marginTop: 10 }}>
              AI 识别超过 2 秒，您可以继续手动填写并直接保存/提交，手改内容不会被覆盖
            </p>
          )}

          {aiNotice && (
            <p className="notice" role="status" style={{ marginTop: 10 }}>
              {aiNotice}
            </p>
          )}

          {uploadQueue.length > 0 && (
            <div
              style={{
                display: "grid",
                gap: 8,
                marginTop: 10,
              }}
              aria-label="票据上传状态"
            >
              {uploadQueue.map((item) => (
                <div
                  key={item.localId}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "8px 12px",
                    borderRadius: 9,
                    border: item.status === "error"
                      ? "1px solid var(--red-border)"
                      : "1px solid var(--line-strong)",
                    background: item.status === "error" ? "var(--red-bg)" : "#ffffff",
                    fontSize: "0.84rem",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: 600,
                        color: item.status === "error" ? "var(--red-ink)" : "var(--ink)",
                        wordBreak: "break-all",
                      }}
                    >
                      {item.file.name}
                    </div>
                    <div
                      style={{
                        fontSize: "0.78rem",
                        color: item.status === "error" ? "var(--red-ink)" : "var(--muted)",
                      }}
                    >
                      {item.status === "uploading"
                        ? "正在上传票据…"
                        : `上传失败：${item.error || "请稍后重试"}`}
                    </div>
                  </div>
                  {item.status === "error" && (
                    <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn sm"
                        disabled={saving}
                        onClick={() => handleRetryUpload(item.localId)}
                      >
                        重试上传
                      </button>
                      <button
                        type="button"
                        className="btn sm danger"
                        disabled={saving}
                        onClick={() => handleRemoveUploadItem(item.localId)}
                      >
                        移除
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {attachments.length > 0 && (
            <div className="uploaded-list">
              {attachments.map((file, idx) => (
                <div className="uploaded-chip" key={file.id}>
                  <img
                    src={attachmentUrl(file.id)}
                    alt={file.filename}
                    style={{ cursor: "zoom-in" }}
                    onClick={() => onPreviewImages(attachments, idx)}
                  />
                  <button
                    type="button"
                    className="uploaded-remove"
                    title="移除此票据"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((item) => item.id !== file.id))}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <form
          className="form"
          style={{ marginTop: 0 }}
          onSubmit={(event) => {
            event.preventDefault();
            submitForm(true);
          }}
        >
          <div className="field">
            <div className="field-label">
              <span>费用类型 *</span>
              {aiFields.has("category") && <span className="ai-filled-tag">AI 已填入</span>}
            </div>
            <div className="cat-picker-grid" role="radiogroup" aria-label="选择费用类型">
              {REIMBURSEMENT_CATEGORIES.map((key) => {
                const meta = CATEGORY_META[key];
                const selected = category === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`cat-pick-btn ${selected ? "selected" : ""}`}
                    onClick={() => {
                      markFieldEdited("category");
                      setCategory(key);
                    }}
                  >
                    <span
                      className="cat-pick-icon"
                      style={{ color: meta.color, background: meta.bg }}
                    >
                      <CategoryIcon category={key} size={18} />
                    </span>
                    <span style={{ minWidth: 0 }}>
                      <strong>{meta.label}</strong>
                      <span>{meta.shortDesc}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="field-grid">
            <div className="field">
              <label className="field-label" htmlFor="rm-amount">
                <span>报销金额（元）*</span>
                {aiFields.has("amount") && <span className="ai-filled-tag">AI 已填入</span>}
              </label>
              <input
                id="rm-amount"
                className={`num ${aiFields.has("amount") ? "input-ai-flash" : ""}`}
                type="text"
                inputMode="decimal"
                placeholder="例如 385.50"
                value={amount}
                onChange={(event) => {
                  markFieldEdited("amount");
                  setAmount(event.target.value);
                }}
                required
              />
              <div className="chip-row" aria-label="常用金额快捷选项">
                {categoryPresets.amounts.map((presetVal) => (
                  <button
                    key={presetVal}
                    type="button"
                    className={`suggest-chip num ${amount === presetVal ? "active" : ""}`}
                    onClick={() => {
                      markFieldEdited("amount");
                      setAmount(presetVal);
                    }}
                  >
                    ¥ {Number(presetVal)}
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="rm-date">
                <span>消费日期 *</span>
                {aiFields.has("expenseDate") && <span className="ai-filled-tag">AI 已填入</span>}
              </label>
              <input
                id="rm-date"
                className={aiFields.has("expenseDate") ? "input-ai-flash" : ""}
                type="date"
                value={expenseDate}
                onChange={(event) => {
                  markFieldEdited("expenseDate");
                  setExpenseDate(event.target.value);
                }}
                required
              />
              <div className="chip-row">
                {[0, 1, 2].map((daysAgo) => {
                  const d = new Date();
                  d.setDate(d.getDate() - daysAgo);
                  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${
                    String(d.getDate()).padStart(2, "0")
                  }`;
                  const label = daysAgo === 0 ? "今天" : daysAgo === 1 ? "昨天" : "前天";
                  return (
                    <button
                      key={iso}
                      type="button"
                      className={`suggest-chip ${expenseDate === iso ? "active" : ""}`}
                      onClick={() => {
                        markFieldEdited("expenseDate");
                        setExpenseDate(iso);
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="rm-plate">
                <span>车牌号</span>
                {aiFields.has("vehiclePlate") && <span className="ai-filled-tag">AI 已填入</span>}
              </label>
              <input
                id="rm-plate"
                className={aiFields.has("vehiclePlate") ? "input-ai-flash" : ""}
                type="text"
                placeholder="如 沪A88291"
                maxLength={32}
                value={vehiclePlate}
                onChange={(event) => {
                  markFieldEdited("vehiclePlate");
                  setVehiclePlate(event.target.value);
                }}
              />
              {recentPlates.length > 0 && (
                <div className="chip-row" aria-label="常用车牌">
                  {recentPlates.map((plate) => (
                    <button
                      key={plate}
                      type="button"
                      className={`suggest-chip ${
                        vehiclePlate.trim().toUpperCase() === plate ? "active" : ""
                      }`}
                      onClick={() => {
                        markFieldEdited("vehiclePlate");
                        setVehiclePlate(plate);
                      }}
                    >
                      {plate}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="field">
              <label className="field-label" htmlFor="rm-invoice">
                <span>发票号 / 凭证号</span>
                {aiFields.has("invoiceNo") && <span className="ai-filled-tag">AI 已填入</span>}
              </label>
              <input
                id="rm-invoice"
                className={aiFields.has("invoiceNo") ? "input-ai-flash" : ""}
                type="text"
                placeholder="选填，用于防重复报销校验"
                maxLength={64}
                value={invoiceNo}
                onChange={(event) => {
                  markFieldEdited("invoiceNo");
                  setInvoiceNo(event.target.value);
                }}
              />
            </div>

            <div className="field full">
              <label className="field-label" htmlFor="rm-merchant">
                <span>商户 / 开票方</span>
                {aiFields.has("merchant") && <span className="ai-filled-tag">AI 已填入</span>}
              </label>
              <input
                id="rm-merchant"
                className={aiFields.has("merchant") ? "input-ai-flash" : ""}
                type="text"
                placeholder="如 中国石化昆山服务区加油站"
                maxLength={120}
                value={merchant}
                onChange={(event) => {
                  markFieldEdited("merchant");
                  setMerchant(event.target.value);
                }}
              />
              <div className="chip-row" aria-label="常用商户快捷填入">
                {suggestedMerchants.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={`suggest-chip ${merchant === item ? "active" : ""}`}
                    onClick={() => {
                      markFieldEdited("merchant");
                      setMerchant(item);
                    }}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>

            <div className="field full">
              <label className="field-label" htmlFor="rm-route">
                <span>行程 / 线路说明</span>
                {aiFields.has("routeDesc") && <span className="ai-filled-tag">AI 已填入</span>}
              </label>
              <input
                id="rm-route"
                className={aiFields.has("routeDesc") ? "input-ai-flash" : ""}
                type="text"
                placeholder="例如：上海宝山仓 → 南京江宁分拨中心"
                maxLength={120}
                value={routeDesc}
                onChange={(event) => {
                  markFieldEdited("routeDesc");
                  setRouteDesc(event.target.value);
                }}
              />
              <div className="chip-row" aria-label="常跑线路快捷填入">
                {suggestedRoutes.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={`suggest-chip ${routeDesc === item ? "active" : ""}`}
                    onClick={() => {
                      markFieldEdited("routeDesc");
                      setRouteDesc(item);
                    }}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>

            <div className="field full">
              <label className="field-label" htmlFor="rm-notes">
                <span>补充备注</span>
                {aiFields.has("notes") && <span className="ai-filled-tag">AI 已填入</span>}
              </label>
              <textarea
                id="rm-notes"
                className={aiFields.has("notes") ? "input-ai-flash" : ""}
                rows={2}
                maxLength={500}
                placeholder="可填写油耗升数、维修项目或异常情况说明"
                value={notes}
                onChange={(event) => {
                  markFieldEdited("notes");
                  setNotes(event.target.value);
                }}
              />
              <div className="chip-row" aria-label="常用备注模板">
                {categoryPresets.notesTemplates.map((tpl) => (
                  <button
                    key={tpl}
                    type="button"
                    className="suggest-chip"
                    onClick={() => {
                      markFieldEdited("notes");
                      setNotes(tpl);
                    }}
                  >
                    + {tpl}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {error && <p className="error" role="alert">{error}</p>}

          {isUploading && (
            <p className="notice" role="status" style={{ marginTop: 10 }}>
              票据上传中，上传完成后即可保存或提交
            </p>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn"
              disabled={saving || isUploading}
              onClick={() => submitForm(false)}
            >
              {isRejectedEdit ? "仅保存修改" : "暂存草稿"}
            </button>
            <button
              type="submit"
              className="btn primary"
              disabled={saving || isUploading}
            >
              {saving ? "正在提交…" : isRejectedEdit ? "重新提交审核" : "提交财务审核"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
