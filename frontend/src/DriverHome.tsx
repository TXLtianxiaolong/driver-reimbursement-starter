import {
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  type DuplicateCandidate,
  emptyDraft,
  eventLabels,
  expenseTypeLabels,
  expenseTypes,
  mapRecognition,
  type NotificationItem,
  recognitionInstructions,
  type ReimbursementDraft,
  type ReimbursementEvent,
  type ReimbursementRecord,
  statusLabels,
  type ValidationResult,
  validateReimbursement,
  validationMessage,
} from "../../backend/reimbursement.ts";
import {
  ApiError,
  attachmentUrl,
  createReimbursement,
  describeError,
  getReimbursement,
  listNotifications,
  listReimbursements,
  markNotificationsRead,
  recognizeImage,
  recognizeText,
  resubmitReimbursement,
  updateReimbursement,
  uploadAttachment,
  type Viewer,
} from "./api.ts";
import { ConfirmDialog, type ConfirmDetail } from "./ConfirmDialog.tsx";
import { formatAmount, formatTime, statusBadgeClass } from "./format.ts";
import { recognitionImageTypes } from "./recognitionImage.ts";

type ConfirmKind = "submit" | "edit" | "resubmit";

function summarizeDraft(draft: ReimbursementDraft): ConfirmDetail[] {
  return [
    {
      label: "费用类型",
      value: expenseTypes.find((type) => type.value === draft.expenseType)?.label ?? "—",
    },
    { label: "金额", value: formatAmount(draft.amount) },
    { label: "费用日期", value: draft.expenseDate || "—" },
    { label: "报销人", value: draft.reimburserName || "—" },
    { label: "车牌号", value: draft.plateNumber || "—" },
    { label: "运单号", value: draft.waybillNumber || "—" },
  ];
}

const quickPrompts = [
  "高速费 120 元",
  "停车费 25 元",
  "油费 300 元",
];

type ChatItem =
  | { id: string; from: "driver"; kind: "text"; text: string; at: number }
  | { id: string; from: "driver"; kind: "image"; src: string; at: number }
  | { id: string; from: "assistant"; kind: "text"; text: string; tone?: "error"; at: number }
  | { id: string; from: "assistant"; kind: "submitted"; record: ReimbursementRecord; at: number }
  | {
    id: string;
    from: "assistant";
    kind: "notice";
    tone: "approved" | "rejected" | "paid";
    title: string;
    message: string;
    notificationId: string;
    reimbursementId: string;
    at: number;
  };

type Sheet = "records" | "notifications" | null;

const notificationTitles = {
  approved: "审核通过",
  rejected: "审核未通过",
  paid: "已付款",
} as const;

const fieldLabelsByField: Record<keyof ReimbursementDraft, string> = {
  expenseType: "费用类型",
  amount: "金额",
  expenseDate: "费用日期",
  reimburserName: "报销人",
  plateNumber: "车牌号",
  waybillNumber: "运单号",
  receiptAttachmentId: "票据照片",
};

let sequence = 0;

function nextId(prefix: string): string {
  sequence += 1;
  return `${prefix}-${Date.now()}-${sequence}`;
}

function clock(at: number): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function draftFromRecord(record: ReimbursementRecord): ReimbursementDraft {
  return {
    expenseType: record.expenseType,
    amount: record.amount,
    expenseDate: record.expenseDate,
    reimburserName: record.reimburserName,
    plateNumber: record.plateNumber,
    waybillNumber: record.waybillNumber,
    receiptAttachmentId: record.receiptAttachmentId,
  };
}

function invalidFieldsOf(
  result: Extract<ValidationResult, { ok: false }>,
): Set<keyof ReimbursementDraft> {
  const fields = new Set<keyof ReimbursementDraft>(
    result.issues.map((issue) => issue.field),
  );
  for (const field of Object.keys(fieldLabelsByField) as (keyof ReimbursementDraft)[]) {
    if (result.missing.includes(fieldLabelsByField[field])) fields.add(field);
  }
  return fields;
}

function ImageIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="m4 17 5-5 4 4 2.5-2.5L20 18" />
    </svg>
  );
}

function DuplicatePrompt(
  { duplicates, pending, onContinue, onCancel }: {
    duplicates: DuplicateCandidate[];
    pending: boolean;
    onContinue: () => void;
    onCancel: () => void;
  },
) {
  return (
    <div className="alert-card" role="alert">
      <h3>发现可能重复的报销单</h3>
      <p>以下报销单的费用类型、费用日期、运单号和金额均相同：</p>
      <ul className="duplicate-list">
        {duplicates.map((item) => (
          <li key={item.id}>
            {expenseTypeLabels[item.expenseType]} · {item.expenseDate} · {item.waybillNumber} ·{" "}
            {formatAmount(item.amount)} · {statusLabels[item.status]}
          </li>
        ))}
      </ul>
      <p>请确认是否仍然提交。</p>
      <div className="actions">
        <button type="button" className="primary" disabled={pending} onClick={onContinue}>
          {pending ? "正在提交…" : "仍然提交"}
        </button>
        <button type="button" disabled={pending} onClick={onCancel}>返回修改</button>
      </div>
    </div>
  );
}

function RecordForm(
  { draft, onChange, disabled, onPickReceipt, uploadingReceipt, invalid }: {
    draft: ReimbursementDraft;
    onChange: (next: ReimbursementDraft) => void;
    disabled: boolean;
    onPickReceipt: (file: File) => void;
    uploadingReceipt: boolean;
    invalid?: ReadonlySet<keyof ReimbursementDraft>;
  },
) {
  const fileInput = useRef<HTMLInputElement>(null);
  const lockUpload = disabled || uploadingReceipt;
  const mark = (field: keyof ReimbursementDraft) => invalid?.has(field) ? "field invalid" : "field";
  const receiptUrl = draft.receiptAttachmentId
    ? attachmentUrl(draft.receiptAttachmentId)
    : "";

  function set(field: keyof ReimbursementDraft, value: string) {
    onChange({ ...draft, [field]: value });
  }

  function pickReceipt(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) onPickReceipt(file);
  }

  return (
    <div className="chat-form">
      <div className={invalid?.has("expenseType") ? "field invalid" : "field"}>
        <span className="field-label">费用类型 <em>*</em></span>
        <div className="type-picker" role="group" aria-label="费用类型">
          {expenseTypes.map((type) => (
            <button
              key={type.value}
              type="button"
              aria-pressed={draft.expenseType === type.value}
              disabled={disabled}
              onClick={() => set("expenseType", type.value)}
            >
              {type.label}
            </button>
          ))}
        </div>
      </div>
      <div className="field-row">
        <label className={mark("amount")}>
          <span className="field-label">金额（元） <em>*</em></span>
          <span className="affix-input">
            <span aria-hidden="true">¥</span>
            <input
              value={draft.amount}
              inputMode="decimal"
              placeholder="例如 120.00"
              disabled={disabled}
              onChange={(event) => set("amount", event.currentTarget.value)}
            />
          </span>
        </label>
        <label className={mark("expenseDate")}>
          <span className="field-label">费用日期 <em>*</em></span>
          <input
            type="date"
            value={draft.expenseDate}
            disabled={disabled}
            onChange={(event) => set("expenseDate", event.currentTarget.value)}
          />
        </label>
      </div>
      <div className="field-row">
        <label className={mark("reimburserName")}>
          <span className="field-label">报销人 <em>*</em></span>
          <input
            value={draft.reimburserName}
            maxLength={50}
            disabled={disabled}
            onChange={(event) => set("reimburserName", event.currentTarget.value)}
          />
        </label>
        <label className={mark("plateNumber")}>
          <span className="field-label">车牌号 <em>*</em></span>
          <input
            value={draft.plateNumber}
            maxLength={20}
            placeholder="例如 京A12345"
            disabled={disabled}
            onChange={(event) => set("plateNumber", event.currentTarget.value)}
          />
        </label>
      </div>
      <label className={mark("waybillNumber")}>
        <span className="field-label">运单号 <em>*</em></span>
        <input
          value={draft.waybillNumber}
          maxLength={50}
          disabled={disabled}
          onChange={(event) => set("waybillNumber", event.currentTarget.value)}
        />
      </label>
      <div className={invalid?.has("receiptAttachmentId") ? "field receipt-field invalid" : "field receipt-field"}>
        <span className="field-label">票据照片 <em>*</em></span>
        <input
          ref={fileInput}
          type="file"
          className="visually-hidden"
          accept={recognitionImageTypes.join(",")}
          disabled={lockUpload}
          tabIndex={-1}
          onChange={pickReceipt}
        />
        {receiptUrl
          ? (
            <div className="receipt-box">
              <img src={receiptUrl} alt="票据照片预览" />
              <div className="receipt-actions">
                <button
                  type="button"
                  disabled={lockUpload}
                  onClick={() => fileInput.current?.click()}
                >
                  {uploadingReceipt ? "正在上传…" : "更换照片"}
                </button>
                <a href={receiptUrl} target="_blank" rel="noreferrer">查看原图</a>
                <span className="muted small">发票、小票或支付截图</span>
              </div>
            </div>
          )
          : (
            <button
              type="button"
              className="receipt-empty"
              disabled={lockUpload}
              onClick={() => fileInput.current?.click()}
            >
              <span className="receipt-plus" aria-hidden="true">+</span>
              <span>{uploadingReceipt ? "正在上传票据照片…" : "上传票据照片"}</span>
              <small>发票、收费小票或支付截图 · JPEG / PNG / WebP，最大 10 MiB</small>
            </button>
          )}
      </div>
    </div>
  );
}

function EventList({ events }: { events: ReimbursementEvent[] }) {
  if (events.length === 0) return <p className="muted">暂无处理记录。</p>;
  return (
    <ol className="timeline">
      {events.map((event) => (
        <li key={event.id}>
          <div className="timeline-head">
            <strong>{eventLabels[event.action]}</strong>
            <span className="muted">{formatTime(event.createdAt)}</span>
          </div>
          <div className="muted">{event.actorDisplayName}</div>
          {event.reason && <p className="reason-box">{event.reason}</p>}
        </li>
      ))}
    </ol>
  );
}

function DetailFields({ record }: { record: ReimbursementRecord }) {
  return (
    <dl className="detail-grid">
      <div><dt>费用类型</dt><dd>{expenseTypeLabels[record.expenseType]}</dd></div>
      <div><dt>金额</dt><dd>{formatAmount(record.amount)}</dd></div>
      <div><dt>费用日期</dt><dd>{record.expenseDate}</dd></div>
      <div><dt>报销人</dt><dd>{record.reimburserName}</dd></div>
      <div><dt>车牌号</dt><dd>{record.plateNumber}</dd></div>
      <div><dt>运单号</dt><dd>{record.waybillNumber}</dd></div>
      <div><dt>提交时间</dt><dd>{formatTime(record.submittedAt)}</dd></div>
      <div><dt>当前状态</dt><dd>{statusLabels[record.status]}</dd></div>
    </dl>
  );
}

export function DriverHome({ viewer }: { viewer: Viewer }) {
  const [messages, setMessages] = useState<ChatItem[]>(() => [
    {
      id: "welcome",
      from: "assistant",
      kind: "text",
      text: `${viewer.displayName ? `${viewer.displayName}，您好！` : "您好！"}我是报销助手。\n` +
        "直接发送费用描述和票据照片，我会帮您识别并整理成报销单，提交前都可以核对修改。\n" +
        "例如：高速费 120 元，车牌 京A12345，运单 YD20261224，12 月 20 日。",
      at: Date.now(),
    },
  ]);
  const [input, setInput] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState("");
  const [recognizing, setRecognizing] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<ReimbursementDraft>(emptyDraft);
  const [formError, setFormError] = useState("");
  const [formInvalid, setFormInvalid] = useState<ReadonlySet<keyof ReimbursementDraft>>(new Set());
  const [saving, setSaving] = useState(false);
  const [confirmKind, setConfirmKind] = useState<ConfirmKind | null>(null);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [createDuplicates, setCreateDuplicates] = useState<DuplicateCandidate[]>([]);

  const [sheet, setSheet] = useState<Sheet>(null);
  const [records, setRecords] = useState<ReimbursementRecord[]>([]);
  const [listError, setListError] = useState("");
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<
    { record: ReimbursementRecord; events: ReimbursementEvent[] } | null
  >(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detailActionError, setDetailActionError] = useState("");
  const [detailNotice, setDetailNotice] = useState("");
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState<ReimbursementDraft | null>(null);
  const [editError, setEditError] = useState("");
  const [editInvalid, setEditInvalid] = useState<ReadonlySet<keyof ReimbursementDraft>>(new Set());
  const [editSaving, setEditSaving] = useState(false);
  const [editUploading, setEditUploading] = useState(false);
  const [resubmitting, setResubmitting] = useState(false);
  const [resubmitDuplicates, setResubmitDuplicates] = useState<DuplicateCandidate[]>([]);

  const bodyRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<HTMLDivElement>(null);
  const composerFileRef = useRef<HTMLInputElement>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  const objectUrls = useRef<string[]>([]);
  const seenNotifications = useRef<Set<string> | null>(null);
  const formOpenRef = useRef(formOpen);
  formOpenRef.current = formOpen;

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    requestAnimationFrame(() => {
      const container = bodyRef.current;
      if (container) container.scrollTo({ top: container.scrollHeight, behavior });
    });
  }, []);

  const scrollToDraft = useCallback(() => {
    setTimeout(() => {
      const container = bodyRef.current;
      const anchor = draftRef.current;
      if (!container || !anchor) return;
      container.scrollTo({ top: Math.max(0, anchor.offsetTop - 8), behavior: "smooth" });
    }, 80);
  }, []);

  useEffect(() => () => {
    for (const url of objectUrls.current) URL.revokeObjectURL(url);
  }, []);

  useEffect(() => {
    const inputElement = messageInputRef.current;
    if (!inputElement) return;
    if (!input) {
      inputElement.style.height = "44px";
      return;
    }
    inputElement.style.height = "auto";
    inputElement.style.height = `${Math.min(Math.max(inputElement.scrollHeight, 44), 122)}px`;
  }, [input]);

  function appendAssistant(text: string, tone?: "error") {
    setMessages((previous) => [
      ...previous,
      { id: nextId("msg"), from: "assistant", kind: "text", text, tone, at: Date.now() },
    ]);
  }

  const refreshRecords = useCallback(async (silent = false) => {
    try {
      const data = await listReimbursements();
      setRecords(data.items);
      setListError("");
    } catch (cause) {
      if (!silent) setListError(describeError(cause));
    }
  }, []);

  const refreshNotifications = useCallback(async (silent = false) => {
    try {
      const data = await listNotifications();
      setNotifications(data.items);
      setUnreadCount(data.unreadCount);
      const seen = seenNotifications.current;
      if (seen === null) {
        seenNotifications.current = new Set(data.items.map((item) => item.id));
        return;
      }
      const fresh = data.items
        .filter((item) => !seen.has(item.id))
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
      if (fresh.length === 0) return;
      for (const item of fresh) seen.add(item.id);
      setMessages((previous) => [
        ...previous,
        ...fresh.map((item): ChatItem => ({
          id: nextId("notice"),
          from: "assistant",
          kind: "notice",
          tone: item.kind,
          title: notificationTitles[item.kind],
          message: item.message,
          notificationId: item.id,
          reimbursementId: item.reimbursementId,
          at: new Date(item.createdAt).getTime() || Date.now(),
        })),
      ]);
      if (!formOpenRef.current) scrollToBottom();
    } catch (cause) {
      if (!silent) setListError(describeError(cause));
    }
  }, [scrollToBottom]);

  useEffect(() => {
    void refreshRecords();
    void refreshNotifications();
    const timer = setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void refreshRecords(true);
      void refreshNotifications(true);
    }, 15000);
    return () => clearInterval(timer);
  }, [refreshRecords, refreshNotifications]);

  useEffect(() => {
    if (!sheet || confirmKind) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSheet(null);
      setDetailId(null);
      setDetail(null);
      setEditing(false);
      setEditDraft(null);
    };
    addEventListener("keydown", onKeyDown);
    return () => removeEventListener("keydown", onKeyDown);
  }, [sheet, confirmKind]);

  function chooseImage(file: File | null) {
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    if (!file) {
      setImageFile(null);
      setImagePreview("");
      return;
    }
    const url = URL.createObjectURL(file);
    objectUrls.current.push(url);
    setImageFile(file);
    setImagePreview(url);
    scrollToBottom();
  }

  function pickComposerImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0] ?? null;
    event.currentTarget.value = "";
    if (file) chooseImage(file);
  }

  async function sendMessage() {
    if (recognizing) return;
    const textValue = input.trim();
    const file = imageFile;
    if (!textValue && !file) return;
    const at = Date.now();
    const outgoing: ChatItem[] = [];
    if (textValue) {
      outgoing.push({ id: nextId("msg"), from: "driver", kind: "text", text: textValue, at });
    }
    if (file) {
      let src = imagePreview;
      if (!src) {
        src = URL.createObjectURL(file);
        objectUrls.current.push(src);
      }
      outgoing.push({ id: nextId("msg"), from: "driver", kind: "image", src, at });
    }
    setMessages((previous) => [...previous, ...outgoing]);
    setInput("");
    setImageFile(null);
    setImagePreview("");
    setRecognizing(true);
    setFormError("");
    setFormInvalid(new Set());
    setCreateDuplicates([]);
    setFormOpen(false);
    setDraft(emptyDraft);
    scrollToBottom();

    const errors: string[] = [];
    let receiptId = "";
    let merged: Partial<ReimbursementDraft> = {};
    try {
      if (file) {
        try {
          receiptId = (await uploadAttachment(file)).id;
        } catch (cause) {
          errors.push(`票据上传失败：${describeError(cause)}`);
        }
      }
      if (textValue) {
        try {
          merged = {
            ...merged,
            ...mapRecognition(await recognizeText(textValue, recognitionInstructions)),
          };
        } catch (cause) {
          errors.push(`文字识别失败：${describeError(cause)}`);
        }
      }
      if (file) {
        try {
          const imageResult = mapRecognition(await recognizeImage(file, recognitionInstructions));
          merged = { ...merged, ...imageResult };
          if (Object.keys(imageResult).length === 0) {
            errors.push("未能从票据图片中识别出字段，请手动填写。");
          }
        } catch (cause) {
          errors.push(`图片识别失败：${describeError(cause)}`);
        }
      }
      const next: ReimbursementDraft = {
        ...emptyDraft,
        reimburserName: viewer.displayName ?? "",
        ...merged,
        receiptAttachmentId: receiptId,
      };
      setDraft(next);
      setFormOpen(true);
      appendAssistant(
        Object.keys(merged).length > 0
          ? "已识别费用信息，请核对并补齐必填项后提交。"
          : "未获得有效识别结果，请手动填写以下信息。",
      );
      if (errors.length > 0) setFormError(errors.join(" "));
    } finally {
      setRecognizing(false);
      scrollToDraft();
    }
  }

  function onComposerKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void sendMessage();
  }

  function updateDraft(next: ReimbursementDraft) {
    setDraft(next);
    if (formError) setFormError("");
    if (formInvalid.size > 0) setFormInvalid(new Set());
    if (createDuplicates.length > 0) setCreateDuplicates([]);
  }

  async function uploadDraftReceipt(file: File) {
    setUploadingReceipt(true);
    setFormError("");
    try {
      const uploaded = await uploadAttachment(file);
      setDraft((previous) => ({ ...previous, receiptAttachmentId: uploaded.id }));
      setFormInvalid((previous) => {
        if (!previous.has("receiptAttachmentId")) return previous;
        const next = new Set(previous);
        next.delete("receiptAttachmentId");
        return next;
      });
      setCreateDuplicates([]);
    } catch (cause) {
      setFormError(describeError(cause));
    } finally {
      setUploadingReceipt(false);
    }
  }

  async function uploadEditReceipt(file: File) {
    setEditUploading(true);
    setEditError("");
    try {
      const uploaded = await uploadAttachment(file);
      setEditDraft((previous) =>
        previous ? { ...previous, receiptAttachmentId: uploaded.id } : previous
      );
      setEditInvalid((previous) => {
        if (!previous.has("receiptAttachmentId")) return previous;
        const next = new Set(previous);
        next.delete("receiptAttachmentId");
        return next;
      });
    } catch (cause) {
      setEditError(describeError(cause));
    } finally {
      setEditUploading(false);
    }
  }

  function discardDraft() {
    setFormOpen(false);
    setDraft(emptyDraft);
    setFormError("");
    setFormInvalid(new Set());
    setCreateDuplicates([]);
    appendAssistant("已放弃本次草稿，如需报销请重新发送费用信息。");
    scrollToBottom();
  }

  async function submitNew(allowDuplicate: boolean) {
    if (saving) return;
    const validation = validateReimbursement(draft);
    if (!validation.ok) {
      setFormError(validationMessage(validation));
      setFormInvalid(invalidFieldsOf(validation));
      setCreateDuplicates([]);
      scrollToDraft();
      return;
    }
    setSaving(true);
    setFormError("");
    setFormInvalid(new Set());
    try {
      const response = await createReimbursement({ ...draft, allowDuplicate });
      if (!response.created) {
        setCreateDuplicates(response.duplicates ?? []);
        scrollToDraft();
        return;
      }
      setCreateDuplicates([]);
      setFormOpen(false);
      setDraft(emptyDraft);
      if (response.record) {
        setMessages((previous) => [
          ...previous,
          {
            id: nextId("submitted"),
            from: "assistant",
            kind: "submitted",
            record: response.record!,
            at: Date.now(),
          },
        ]);
      } else {
        appendAssistant("报销单已提交，等待财务审核。");
      }
      await refreshRecords(true);
      scrollToBottom();
    } catch (cause) {
      setFormError(describeError(cause));
      scrollToDraft();
    } finally {
      setSaving(false);
    }
  }

  async function openDetail(id: string) {
    setDetailId(id);
    setDetail(null);
    setDetailError("");
    setDetailActionError("");
    setDetailNotice("");
    setEditing(false);
    setEditDraft(null);
    setEditError("");
    setEditInvalid(new Set());
    setResubmitDuplicates([]);
    setDetailLoading(true);
    try {
      setDetail(await getReimbursement(id));
    } catch (cause) {
      setDetailError(describeError(cause));
    } finally {
      setDetailLoading(false);
    }
  }

  function closeDetail() {
    setDetailId(null);
    setDetail(null);
    setEditing(false);
    setEditDraft(null);
    setDetailError("");
    setDetailActionError("");
    setDetailNotice("");
    setEditError("");
    setEditInvalid(new Set());
    setResubmitDuplicates([]);
  }

  async function reloadDetail(id: string) {
    try {
      setDetail(await getReimbursement(id));
      setDetailError("");
    } catch (cause) {
      setDetailError(describeError(cause));
    }
  }

  function openSheet(next: Exclude<Sheet, null>) {
    if (next === "records") closeDetail();
    setSheet(next);
    if (next === "records") void refreshRecords(true);
    else void refreshNotifications(true);
  }

  function closeSheet() {
    setSheet(null);
    closeDetail();
  }

  function openRecordDetail(id: string) {
    setSheet("records");
    void openDetail(id);
  }

  function viewFromNotification(notificationId: string, reimbursementId: string) {
    void markRead([notificationId]);
    openRecordDetail(reimbursementId);
  }

  async function refreshAll() {
    await Promise.all([
      refreshRecords(),
      refreshNotifications(true),
      detailId ? reloadDetail(detailId) : Promise.resolve(),
    ]);
  }

  function startEdit() {
    if (!detail) return;
    setEditDraft(draftFromRecord(detail.record));
    setEditError("");
    setEditInvalid(new Set());
    setDetailActionError("");
    setDetailNotice("");
    setEditing(true);
  }

  function updateEditDraft(next: ReimbursementDraft) {
    setEditDraft(next);
    if (editError) setEditError("");
    if (editInvalid.size > 0) setEditInvalid(new Set());
  }

  function cancelEdit() {
    setEditing(false);
    setEditDraft(null);
    setEditError("");
    setEditInvalid(new Set());
  }

  async function saveEdit() {
    if (!detail || !editDraft || editSaving) return;
    const validation = validateReimbursement(editDraft);
    if (!validation.ok) {
      setEditError(validationMessage(validation));
      setEditInvalid(invalidFieldsOf(validation));
      return;
    }
    setEditSaving(true);
    setEditError("");
    setEditInvalid(new Set());
    try {
      await updateReimbursement(detail.record.id, {
        ...editDraft,
        version: detail.record.version,
      });
      setEditing(false);
      setEditDraft(null);
      setDetailActionError("");
      setDetailNotice(
        detail.record.status === "rejected"
          ? "修改已保存，可点击重新提交。"
          : "修改已保存。",
      );
      await reloadDetail(detail.record.id);
      await refreshRecords(true);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setDetailActionError(describeError(cause));
        setEditing(false);
        setEditDraft(null);
        await reloadDetail(detail.record.id);
        await refreshRecords(true);
      } else {
        setEditError(describeError(cause));
      }
    } finally {
      setEditSaving(false);
    }
  }

  async function doResubmit(allowDuplicate: boolean) {
    if (!detail || resubmitting) return;
    setResubmitting(true);
    setDetailActionError("");
    setDetailNotice("");
    try {
      const response = await resubmitReimbursement(detail.record.id, {
        version: detail.record.version,
        allowDuplicate,
      });
      if (!response.resubmitted) {
        setResubmitDuplicates(response.duplicates ?? []);
        return;
      }
      setResubmitDuplicates([]);
      setDetailNotice("已重新提交，等待财务审核。");
      await reloadDetail(detail.record.id);
      await refreshRecords(true);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setDetailActionError(describeError(cause));
        await reloadDetail(detail.record.id);
        await refreshRecords(true);
      } else {
        setDetailActionError(describeError(cause));
      }
    } finally {
      setResubmitting(false);
    }
  }

  function requestSubmitNew() {
    if (saving) return;
    const validation = validateReimbursement(draft);
    if (!validation.ok) {
      setFormError(validationMessage(validation));
      setFormInvalid(invalidFieldsOf(validation));
      setCreateDuplicates([]);
      scrollToDraft();
      return;
    }
    setConfirmKind("submit");
  }

  function requestSaveEdit() {
    if (!detail || !editDraft || editSaving) return;
    const validation = validateReimbursement(editDraft);
    if (!validation.ok) {
      setEditError(validationMessage(validation));
      setEditInvalid(invalidFieldsOf(validation));
      return;
    }
    setConfirmKind("edit");
  }

  function requestResubmit() {
    if (!detail || resubmitting) return;
    setConfirmKind("resubmit");
  }

  function runConfirmedAction() {
    const kind = confirmKind;
    if (!kind) return;
    setConfirmKind(null);
    if (kind === "submit") void submitNew(false);
    else if (kind === "edit") void saveEdit();
    else void doResubmit(false);
  }

  async function markRead(ids?: string[]) {
    try {
      const result = await markNotificationsRead(ids);
      setUnreadCount(result.unreadCount);
      const now = new Date().toISOString();
      setNotifications((previous) =>
        previous.map((item) =>
          !ids || ids.includes(item.id) ? { ...item, readAt: item.readAt ?? now } : item
        )
      );
    } catch (cause) {
      setListError(describeError(cause));
    }
  }

  const canEdit = detail?.record.status === "pending_review" ||
    detail?.record.status === "rejected";
  const liveValidation = validateReimbursement(draft);
  const draftIssueCount = liveValidation.ok
    ? 0
    : liveValidation.missing.length + liveValidation.issues.length;

  function renderMessage(item: ChatItem) {
    if (item.from === "driver") {
      return (
        <div className="chat-row driver" key={item.id}>
          <div className="chat-stack">
            {item.kind === "text"
              ? <div className="chat-bubble">{item.text}</div>
              : (
                <div className="chat-bubble image-bubble">
                  <img src={item.src} alt="已发送的票据照片" />
                </div>
              )}
            <span className="chat-time">{clock(item.at)}</span>
          </div>
        </div>
      );
    }
    return (
      <div className="chat-row assistant" key={item.id}>
        <span className="chat-avatar" aria-hidden="true">助</span>
        <div className="chat-stack">
          {item.kind === "text" && (
            <div className={item.tone === "error" ? "chat-bubble error" : "chat-bubble"}>
              {item.text}
            </div>
          )}
          {item.kind === "submitted" && (
            <div className="chat-card submitted-card">
              <div className="card-head">
                <span className="success-title">
                  <span className="ok-mark" aria-hidden="true">✓</span>报销单已提交
                </span>
                <span className={statusBadgeClass(item.record.status)}>
                  {statusLabels[item.record.status]}
                </span>
              </div>
              <div className="submitted-summary">
                <strong>{formatAmount(item.record.amount)}</strong>
                <span>
                  {expenseTypeLabels[item.record.expenseType]} · {item.record.expenseDate}
                </span>
              </div>
              <div className="submitted-meta">
                <span>报销人 {item.record.reimburserName}</span>
                <span>车牌 {item.record.plateNumber}</span>
                <span>运单 {item.record.waybillNumber}</span>
              </div>
              <p className="muted small">
                已交由财务审核，审核结果会在这里通知您；财务审核完成前仍可修改。
              </p>
              <div className="card-actions">
                <button
                  type="button"
                  onClick={() => openRecordDetail(item.record.id)}
                >
                  查看报销单
                </button>
              </div>
            </div>
          )}
          {item.kind === "notice" && (
            <div className={`chat-card notice-card ${item.tone}`}>
              <div className="card-head">
                <strong>{item.title}</strong>
                <span className="chat-time">{clock(item.at)}</span>
              </div>
              <p>{item.message}</p>
              <div className="card-actions">
                <button
                  type="button"
                  onClick={() => viewFromNotification(item.notificationId, item.reimbursementId)}
                >
                  查看报销单
                </button>
              </div>
            </div>
          )}
          {item.kind !== "notice" && <span className="chat-time">{clock(item.at)}</span>}
        </div>
      </div>
    );
  }

  const sheetLabel = sheet === "notifications"
    ? "通知"
    : detailId
    ? "报销单详情"
    : "我的报销记录";

  return (
    <div className="driver-shell chat-shell">
      <section className="chat-panel" aria-label="报销助手聊天面板">
        <header className="chat-head">
          <div className="chat-identity">
            <span className="chat-avatar" aria-hidden="true">助</span>
            <div>
              <strong>报销助手</strong>
              <span className="chat-status">自动识别费用和票据信息</span>
            </div>
          </div>
          <div className="chat-head-actions">
            <button type="button" onClick={() => openSheet("records")}>
              记录{records.length > 0 ? ` ${records.length}` : ""}
            </button>
            <button type="button" onClick={() => openSheet("notifications")}>
              通知
              {unreadCount > 0 && (
                <span className="count-pill">{unreadCount > 99 ? "99+" : unreadCount}</span>
              )}
            </button>
          </div>
        </header>

        {listError && <p className="chat-banner error" role="alert">{listError}</p>}

        <div className="chat-body" ref={bodyRef} aria-label="聊天记录">
          <span className="chat-day">今天</span>
          {messages.map(renderMessage)}
          {messages.length === 1 && !formOpen && (
            <div className="quick-prompts" aria-label="快捷输入">
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => {
                    setInput(prompt);
                    messageInputRef.current?.focus();
                  }}
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}
          {recognizing && (
            <div className="chat-row assistant" role="status" aria-label="正在识别费用信息">
              <span className="chat-avatar" aria-hidden="true">助</span>
              <div className="chat-stack">
                <div className="chat-bubble typing" aria-hidden="true">
                  <span /><span /><span />
                </div>
              </div>
            </div>
          )}
          {formOpen && (
            <div className="chat-row assistant" ref={draftRef}>
              <span className="chat-avatar" aria-hidden="true">助</span>
              <div className="chat-stack">
                <div className="chat-card draft-card">
                  <div className="card-head">
                    <div>
                      <strong>核对报销信息</strong>
                      <p className="muted small">识别结果可修改，补齐必填项后确认提交</p>
                    </div>
                    <span className={draftIssueCount === 0 ? "pill ok" : "pill warn"}>
                      {draftIssueCount === 0 ? "信息已完整" : `待完善 ${draftIssueCount} 项`}
                    </span>
                  </div>
                  {formError && <p className="chat-error" role="alert">{formError}</p>}
                  {createDuplicates.length > 0 && (
                    <DuplicatePrompt
                      duplicates={createDuplicates}
                      pending={saving}
                      onContinue={() => void submitNew(true)}
                      onCancel={() => setCreateDuplicates([])}
                    />
                  )}
                  <RecordForm
                    draft={draft}
                    onChange={updateDraft}
                    disabled={saving || recognizing}
                    onPickReceipt={uploadDraftReceipt}
                    uploadingReceipt={uploadingReceipt}
                    invalid={formInvalid}
                  />
                  <div className="card-actions">
                    <button
                      type="button"
                      className="primary"
                      disabled={saving || recognizing}
                      onClick={requestSubmitNew}
                    >
                      {saving ? "正在提交…" : "确认提交"}
                    </button>
                    <button type="button" disabled={saving} onClick={discardDraft}>放弃</button>
                  </div>
                  <p className="card-foot">提交后直接交由财务审核；财务未审核前仍可修改。</p>
                </div>
              </div>
            </div>
          )}
        </div>

        <footer className="chat-composer">
          {imagePreview && (
            <div className="attach-preview">
              <img src={imagePreview} alt="待发送票据照片" />
              <span className="name">{imageFile?.name ?? "票据照片"}</span>
              <button
                type="button"
                className="remove"
                onClick={() => chooseImage(null)}
                aria-label="移除票据照片"
              >
                移除
              </button>
            </div>
          )}
          <div className="composer-row">
            <button
              type="button"
              className="attach-btn"
              aria-label="添加票据照片"
              title="添加票据照片"
              disabled={recognizing}
              onClick={() => composerFileRef.current?.click()}
            >
              <ImageIcon />
            </button>
            <input
              ref={composerFileRef}
              type="file"
              className="visually-hidden"
              accept={recognitionImageTypes.join(",")}
              disabled={recognizing}
              tabIndex={-1}
              onChange={pickComposerImage}
            />
            <textarea
              ref={messageInputRef}
              rows={1}
              maxLength={1000}
              placeholder="例如：高速费 120 元"
              value={input}
              disabled={recognizing}
              aria-label="费用描述"
              onChange={(event) => setInput(event.currentTarget.value)}
              onKeyDown={onComposerKeyDown}
            />
            <button
              type="button"
              className="send-btn"
              disabled={recognizing || (!input.trim() && !imageFile)}
              onClick={() => void sendMessage()}
            >
              {recognizing ? "识别中" : "发送"}
            </button>
          </div>
          <p className="composer-hint">发送文字或票据照片，助手先整理成报销单，由您确认后提交</p>
        </footer>

        {sheet && (
          <div className="sheet-layer">
            <div className="sheet-scrim" onClick={closeSheet} aria-hidden="true" />
            <section className="chat-sheet" role="dialog" aria-modal="true" aria-label={sheetLabel}>
              <header className="sheet-head">
                <div className="sheet-title">
                  {sheet === "records" && detailId
                    ? (
                      <button type="button" className="sheet-back" onClick={closeDetail}>
                        ← 返回
                      </button>
                    )
                    : (
                      <span className="sheet-mark" aria-hidden="true">
                        {sheet === "records" ? "单" : "知"}
                      </span>
                    )}
                  <h2>{sheetLabel}</h2>
                </div>
                <div className="sheet-head-actions">
                  {sheet === "notifications" && unreadCount > 0 && (
                    <button type="button" onClick={() => void markRead()}>全部已读</button>
                  )}
                  {sheet === "records" && (
                    <button type="button" onClick={() => void refreshAll()}>刷新</button>
                  )}
                  <button
                    type="button"
                    className="sheet-close"
                    aria-label="关闭面板"
                    onClick={closeSheet}
                  >
                    ×
                  </button>
                </div>
              </header>
              <div className="sheet-body">
                {sheet === "notifications"
                  ? (
                    notifications.length === 0
                      ? (
                        <div className="empty-state">
                          <span className="empty-mark" aria-hidden="true">知</span>
                          <p>暂无通知</p>
                          <p className="small">审核结果和付款通知会显示在这里，也会出现在聊天中。</p>
                        </div>
                      )
                      : (
                        <ul className="notification-list">
                          {notifications.map((item) => (
                            <li
                              key={item.id}
                              className={item.readAt ? "notification" : "notification unread"}
                            >
                              <div className="section-head">
                                <strong>{notificationTitles[item.kind]}</strong>
                                <span className="muted">{formatTime(item.createdAt)}</span>
                              </div>
                              <p>{item.message}</p>
                              <div className="actions">
                                {!item.readAt && (
                                  <button
                                    type="button"
                                    onClick={() => void markRead([item.id])}
                                  >
                                    标记已读
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    viewFromNotification(item.id, item.reimbursementId)}
                                >
                                  查看报销单
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )
                  )
                  : detailId
                  ? (
                    <>
                      {detailError && <p className="error" role="alert">{detailError}</p>}
                      {detailActionError && <p className="error" role="alert">{detailActionError}</p>}
                      {detailNotice && <p className="notice" role="status">{detailNotice}</p>}
                      {detailLoading && !detail && (
                        <p className="muted" role="status">正在加载…</p>
                      )}
                      {detail && (
                        <>
                          <div className="detail-title">
                            <span className="amount">{formatAmount(detail.record.amount)}</span>
                            <span className={statusBadgeClass(detail.record.status)}>
                              {statusLabels[detail.record.status]}
                            </span>
                          </div>
                          {detail.record.status === "rejected" && detail.record.rejectionReason && (
                            <div className="reason-box" role="alert">
                              <strong>拒绝原因：</strong>{detail.record.rejectionReason}
                            </div>
                          )}
                          {editing && editDraft
                            ? (
                              <div className="edit-card">
                                <h3>修改报销单</h3>
                                <RecordForm
                                  draft={editDraft}
                                  onChange={updateEditDraft}
                                  disabled={editSaving}
                                  onPickReceipt={uploadEditReceipt}
                                  uploadingReceipt={editUploading}
                                  invalid={editInvalid}
                                />
                                {editError && <p className="error" role="alert">{editError}</p>}
                                <div className="actions">
                                  <button
                                    type="button"
                                    className="primary"
                                    disabled={editSaving || editUploading}
                                    onClick={requestSaveEdit}
                                  >
                                    {editSaving ? "正在保存…" : "保存修改"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={editSaving}
                                    onClick={cancelEdit}
                                  >
                                    取消
                                  </button>
                                </div>
                              </div>
                            )
                            : (
                              <>
                                <DetailFields record={detail.record} />
                                <h3>票据照片</h3>
                                <div className="receipt-preview">
                                  <img
                                    src={attachmentUrl(detail.record.receiptAttachmentId)}
                                    alt="票据照片"
                                  />
                                  <a
                                    href={attachmentUrl(detail.record.receiptAttachmentId)}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    查看原图
                                  </a>
                                </div>
                                {canEdit && (
                                  <div className="actions">
                                    <button type="button" onClick={startEdit}>修改报销单</button>
                                  </div>
                                )}
                                {detail.record.status === "rejected" && (
                                  <div className="resubmit-card">
                                    <p className="muted">修改完成后，可重新提交给财务审核。</p>
                                    {resubmitDuplicates.length > 0
                                      ? (
                                        <DuplicatePrompt
                                          duplicates={resubmitDuplicates}
                                          pending={resubmitting}
                                          onContinue={() => void doResubmit(true)}
                                          onCancel={() => setResubmitDuplicates([])}
                                        />
                                      )
                                      : (
                                        <div className="actions">
                                          <button
                                            type="button"
                                            className="primary"
                                            disabled={resubmitting}
                                            onClick={requestResubmit}
                                          >
                                            {resubmitting ? "正在提交…" : "重新提交"}
                                          </button>
                                        </div>
                                      )}
                                  </div>
                                )}
                              </>
                            )}
                          <h3>处理记录</h3>
                          <EventList events={detail.events} />
                        </>
                      )}
                    </>
                  )
                  : records.length === 0
                  ? (
                    <div className="empty-state">
                      <span className="empty-mark" aria-hidden="true">单</span>
                      <p>还没有报销记录</p>
                      <p className="small">回到聊天发送费用信息和票据照片，即可提交第一笔报销。</p>
                    </div>
                  )
                  : (
                    <ul className="record-list">
                      {records.map((record) => (
                        <li key={record.id}>
                          <button
                            type="button"
                            className="record-card"
                            onClick={() => void openDetail(record.id)}
                          >
                            <div className="section-head">
                              <span>
                                <strong>{expenseTypeLabels[record.expenseType]}</strong>{" "}
                                {formatAmount(record.amount)}
                              </span>
                              <span className={statusBadgeClass(record.status)}>
                                {statusLabels[record.status]}
                              </span>
                            </div>
                            <div className="muted small">
                              {record.expenseDate} · {record.plateNumber} · 运单 {record.waybillNumber}
                            </div>
                            {record.status === "rejected" && record.rejectionReason && (
                              <div className="reason-inline">
                                拒绝原因：{record.rejectionReason}
                              </div>
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
              </div>
            </section>
          </div>
        )}
      </section>
      {confirmKind && (
        <ConfirmDialog
          title={confirmKind === "submit"
            ? "确认提交报销单？"
            : confirmKind === "edit"
            ? "确认保存修改？"
            : "确认重新提交？"}
          description={confirmKind === "submit"
            ? "提交后将交由财务审核，财务审核完成前仍可修改。"
            : confirmKind === "edit"
            ? "保存后修改内容将立即生效，并同步给财务查看。"
            : "重新提交后报销单将回到待审核，由财务重新审核。"}
          details={confirmKind === "edit" && editDraft
            ? summarizeDraft(editDraft)
            : confirmKind === "resubmit" && detail
            ? summarizeDraft(draftFromRecord(detail.record))
            : summarizeDraft(draft)}
          confirmLabel={confirmKind === "submit"
            ? "确认提交"
            : confirmKind === "edit"
            ? "确认保存"
            : "确认重新提交"}
          pending={saving || editSaving || resubmitting}
          onConfirm={runConfirmedAction}
          onCancel={() => setConfirmKind(null)}
        />
      )}
    </div>
  );
}
