import { type FormEvent, useEffect, useState } from "react";
import { type Claim, type ClaimFields, claimStatuses, expenseTypes } from "../../shared/claims.ts";
import {
  attachmentUrl,
  decideClaim,
  describeError,
  loadClaimEvents,
  loadClaims,
  recognizeImage,
  recognizeText,
  saveClaim,
  uploadAttachment,
  type Viewer,
} from "./api.ts";
import { recognitionImageTypes, sourceImageLimit } from "./recognitionImage.ts";
import { recognizedExpenseDate } from "./claimRecognition.ts";
import { ConfirmAction } from "./ConfirmAction.tsx";

const labels = {
  expenseType: "费用类型",
  amount: "金额（元）",
  expenseDate: "费用日期",
  claimant: "报销人",
  plate: "车牌号",
  waybill: "运单号",
} as const;
const editableFields = ["amount", "expenseDate", "claimant", "plate", "waybill"] as const;
const extraction =
  "从费用说明或凭证提取 expenseType、amount、expenseDate、claimant、plate、waybill。" +
  "expenseType 只可用高速费、停车费、油费、电费。amount 为人民币元的数字字符串，" +
  "expenseDate 用 YYYY-MM-DD，只有输入明确写出年月日时才返回，缺少年份时不要推测。" +
  "claimant 为报销人而非商户。其他字段用字符串，未知字段省略。";

function ExpenseOptions() {
  return expenseTypes.map((type) => <option key={type}>{type}</option>);
}

function ClaimEditor(
  { claim, viewer, onClose, onSaved }: {
    claim: Claim | null;
    viewer: Viewer;
    onClose: () => void;
    onSaved: () => void;
  },
) {
  const [id] = useState(() => claim?.id ?? crypto.randomUUID());
  const [fields, setFields] = useState<ClaimFields>(() =>
    claim
      ? {
        expenseType: claim.expenseType,
        amount: claim.amount,
        expenseDate: claim.expenseDate,
        claimant: claim.claimant,
        plate: claim.plate,
        waybill: claim.waybill,
        attachmentId: claim.attachmentId,
      }
      : {
        expenseType: "",
        amount: "",
        expenseDate: "",
        claimant: viewer.displayName ?? "",
        plate: "",
        waybill: "",
        attachmentId: "",
      }
  );
  const [message, setMessage] = useState("");
  const [photo, setPhoto] = useState<File>();
  const [photoError, setPhotoError] = useState("");
  const [draggingPhoto, setDraggingPhoto] = useState(false);
  const [sent, setSent] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [identifying, setIdentifying] = useState(false);
  const [confirmation, setConfirmation] = useState<"save" | "duplicate" | null>(null);
  const saveLabel = claim?.status === "rejected" ? "重新提交" : claim ? "保存修改" : "提交报销单";

  function change(key: keyof ClaimFields, value: string) {
    setFields((current) => ({ ...current, [key]: value }));
  }

  function selectPhoto(files: FileList | null) {
    if (busy || !files?.length) return;
    if (files.length !== 1) {
      setPhotoError("每张报销单只能附一张票据照片，请选择一张。");
      return;
    }
    const file = files[0];
    if (
      !recognitionImageTypes.includes(file.type) || file.size === 0 || file.size > sourceImageLimit
    ) {
      setPhotoError("请选择不超过 10 MiB 的 JPEG、PNG 或 WebP 图片。");
      return;
    }
    setPhoto(file);
    setPhotoError("");
    setError("");
  }

  async function identify(event: FormEvent) {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    if (busy || (!message.trim() && !photo)) return;
    setBusy(true);
    setIdentifying(true);
    setError("");
    setNotice("");
    const description = message.trim();
    try {
      // Keep the original receipt independent of recognition success.
      const uploaded = photo ? await uploadAttachment(photo) : null;
      if (uploaded) change("attachmentId", uploaded.id);
      setSent((previous) => [...previous, description, photo?.name ?? ""].filter(Boolean));
      const results = await Promise.allSettled([
        description ? recognizeText(description, extraction) : null,
        photo ? recognizeImage(photo, extraction) : null,
      ]);
      const [text, image] = results.map((result) =>
        result.status === "fulfilled" ? result.value : null
      );
      const suggested = { ...image, ...text };
      const recognized: Partial<ClaimFields> = {};
      if (expenseTypes.some((type) => type === suggested.expenseType)) {
        recognized.expenseType = String(suggested.expenseType);
      }
      for (const key of editableFields) {
        if (key === "expenseDate") continue;
        const value = suggested[key];
        if (typeof value === "string" || (key === "amount" && typeof value === "number")) {
          const normalized = String(value).trim();
          if (normalized) recognized[key] = normalized;
        }
      }
      const date = recognizedExpenseDate(description, text?.expenseDate, image?.expenseDate);
      if (date) recognized.expenseDate = date;
      setFields((current) => ({ ...current, ...recognized }));
      setNotice(
        Object.keys(recognized).length
          ? "识别完成，请核对并补齐报销信息。"
          : "暂未识别到字段，可手动填写。",
      );
      setMessage("");
      setPhoto(undefined);
      form.reset();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setIdentifying(false);
      setBusy(false);
    }
  }

  function requestSave() {
    if (busy) return;
    setError("");
    setNotice("");
    const missing: string[] = Object.keys(labels).filter((key) =>
      !fields[key as keyof typeof labels].trim()
    )
      .map((key) => labels[key as keyof typeof labels]);
    if (!fields.attachmentId) missing.push("票据照片");
    if (photo) {
      setError("请先点「上传并识别」，保存刚选的票据照片。");
      return;
    }
    if (missing.length) {
      setError(`请补齐${missing.join("、")}。`);
      return;
    }
    setConfirmation("save");
  }

  async function submit() {
    if (busy || !confirmation) return;
    setBusy(true);
    setError("");
    try {
      const result = await saveClaim(
        id,
        fields,
        claim?.version ?? null,
        confirmation === "duplicate",
      );
      if (result.duplicate) setConfirmation("duplicate");
      else onSaved();
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="editor">
      <header className="page-heading">
        <h2 className="page-title">{claim ? "修改报销单" : "提交报销"}</h2>
        <p>上传费用凭证，核对识别信息后提交财务审核。</p>
      </header>
      {claim?.rejectionReason && <p className="notice">拒绝原因：{claim.rejectionReason}</p>}
      <div className="editor-grid">
        <section className="panel chat" aria-labelledby="receipt-heading">
          <header className="card-heading">
            <span className="card-icon icon-upload" aria-hidden="true">↑</span>
            <div>
              <h3 id="receipt-heading">费用说明与票据</h3>
              <p className="muted">每笔费用上传一张票据。</p>
            </div>
          </header>
          {sent.map((item, index) => <p className="chat-message outgoing" key={index}>{item}</p>)}
          {identifying && <p className="notice" role="status">正在识别，请稍候…</p>}
          {notice && <p className="notice" role="status">{notice}</p>}
          <form className="form" onSubmit={identify}>
            <label>
              费用说明<textarea
                rows={2}
                value={message}
                maxLength={1000}
                disabled={busy}
                onChange={(event) => setMessage(event.target.value)}
                placeholder="如：12 月 20 日停车费 30 元，运单号 YD123"
              />
            </label>
            <label
              className={`receipt-drop${draggingPhoto ? " receipt-drop-active" : ""}`}
              aria-label="票据照片"
              onDragOver={(event) => {
                event.preventDefault();
                const acceptsFiles = event.dataTransfer.types.includes("Files");
                event.dataTransfer.dropEffect = acceptsFiles && !busy ? "copy" : "none";
                setDraggingPhoto(acceptsFiles && !busy);
              }}
              onDragLeave={(event) => {
                if (
                  !(event.relatedTarget instanceof Node) ||
                  !event.currentTarget.contains(event.relatedTarget)
                ) {
                  setDraggingPhoto(false);
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDraggingPhoto(false);
                selectPhoto(event.dataTransfer.files);
              }}
            >
              <span>{photo ? photo.name : "拖入票据图片，或点击选择"}</span>
              <span className="muted">
                {photo ? "可拖入或点击更换" : "JPEG、PNG、WebP，最大 10 MiB"}
              </span>
              <input
                type="file"
                aria-label="票据照片"
                accept={recognitionImageTypes.join(",")}
                disabled={busy}
                onChange={(event) => {
                  selectPhoto(event.currentTarget.files);
                  event.currentTarget.value = "";
                }}
              />
            </label>
            {photoError && <p className="error" role="alert">{photoError}</p>}
            <button
              type="submit"
              className="secondary"
              disabled={busy || (!message.trim() && !photo)}
            >
              {identifying ? "识别中…" : "上传并识别"}
            </button>
          </form>
        </section>
        <form
          className="panel form review"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            requestSave();
          }}
        >
          <header className="card-heading">
            <span className="card-icon" aria-hidden="true">✓</span>
            <div>
              <h3>核对报销信息</h3>
              <p className="muted">识别结果可修改，请核对日期和金额。</p>
            </div>
          </header>
          {fields.attachmentId && (
            <a
              className="receipt-link"
              href={attachmentUrl(fields.attachmentId)}
              target="_blank"
              rel="noreferrer"
            >
              查看当前票据照片
            </a>
          )}
          <div className="field-grid">
            <label>
              费用类型<select
                value={fields.expenseType}
                disabled={busy}
                required
                onChange={(event) => change("expenseType", event.target.value)}
              >
                <option value="">请选择</option>
                <ExpenseOptions />
              </select>
            </label>
            {editableFields.map((key) => (
              <label key={key}>
                {labels[key]}
                <input
                  value={fields[key]}
                  disabled={busy}
                  required
                  type={key === "expenseDate" ? "date" : "text"}
                  inputMode={key === "amount" ? "decimal" : undefined}
                  onChange={(event) => change(key, event.target.value)}
                />
              </label>
            ))}
          </div>
          {error && !confirmation && <p className="error" role="alert">{error}</p>}
          <div className="actions">
            <button className="primary" type="submit" disabled={busy}>{saveLabel}</button>
            {claim && <button type="button" disabled={busy} onClick={onClose}>返回记录</button>}
          </div>
        </form>
      </div>
      {confirmation && (
        <ConfirmAction
          title={confirmation === "duplicate" ? "可能是重复报销" : `确认${saveLabel}`}
          description={confirmation === "duplicate"
            ? "已有费用类型、金额、日期和运单号相同的报销单。请核对后再决定是否继续。"
            : claim?.status === "pending"
            ? "保存后，财务将看到更新后的报销信息。"
            : "提交后，报销单将进入待审核。"}
          confirmLabel={confirmation === "duplicate" ? "仍然提交" : `确认${saveLabel}`}
          busy={busy}
          error={error}
          onCancel={() => {
            setConfirmation(null);
            setError("");
          }}
          onConfirm={() => void submit()}
        >
          <p className="confirm-summary">
            {fields.expenseType} · ¥{fields.amount} · {fields.expenseDate}
          </p>
        </ConfirmAction>
      )}
    </section>
  );
}

function ClaimDetails({ claim }: { claim: Claim }) {
  return (
    <>
      <dl className="claim-fields">
        <dt>司机</dt>
        <dd>{claim.driver}</dd>
        {Object.keys(labels).map((key) => {
          const field = key as keyof typeof labels;
          return (
            <div key={field}>
              <dt>{labels[field]}</dt>
              <dd>{claim[field]}</dd>
            </div>
          );
        })}
        <dt>状态</dt>
        <dd>{claimStatuses[claim.status]}</dd>
        {claim.rejectionReason && (
          <>
            <dt>拒绝原因</dt>
            <dd>{claim.rejectionReason}</dd>
          </>
        )}
      </dl>
      <a href={attachmentUrl(claim.attachmentId)} target="_blank" rel="noreferrer">查看票据照片</a>
    </>
  );
}

const decisionCopy = {
  approve: {
    title: "确认审核通过",
    description: "审核通过后，报销单将进入待付款，并通知司机。",
    label: "确认通过",
    result: "审核已通过，报销单已移至待付款。",
  },
  reject: {
    title: "确认拒绝报销",
    description: "司机将收到拒绝原因，并可修改后重新提交。",
    label: "确认拒绝",
    result: "报销单已拒绝，拒绝原因已通知司机。",
  },
  pay: {
    title: "确认标记已付款",
    description: "请核对线下付款已经完成。确认后，系统将登记为已付款并通知司机。",
    label: "确认已完成线下付款",
    result: "报销单已标记为已付款，付款状态已通知司机。",
  },
};

function FinanceDecision(
  { claim, refresh, onSaved }: {
    claim: Claim;
    refresh: () => void;
    onSaved: (message: string) => void;
  },
) {
  const [reason, setReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [decision, setDecision] = useState<keyof typeof decisionCopy | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const copy = decision ? decisionCopy[decision] : null;

  function requestDecision(action: keyof typeof decisionCopy) {
    setError("");
    setDecision(action);
  }

  async function run() {
    if (busy || !decision) return;
    setBusy(true);
    setError("");
    try {
      await decideClaim(claim, decision, reason);
      setDecision(null);
      onSaved(decisionCopy[decision].result);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form finance-decision">
      {claim.status === "pending" && (
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => requestDecision("approve")}
          >
            审核通过
          </button>
          <button type="button" disabled={busy} onClick={() => setRejecting(!rejecting)}>
            审核不通过
          </button>
        </div>
      )}
      {rejecting && (
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            if (reason.trim()) requestDecision("reject");
          }}
        >
          <label>
            拒绝原因<textarea
              required
              maxLength={500}
              value={reason}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <button type="submit" disabled={busy || !reason.trim()}>提交拒绝原因</button>
        </form>
      )}
      {claim.status === "approved" && (
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => requestDecision("pay")}
          >
            标记已付款
          </button>
        </div>
      )}
      {error && !decision && (
        <p className="error" role="alert">
          {error} <button type="button" onClick={refresh}>刷新列表</button>
        </p>
      )}
      {copy && (
        <ConfirmAction
          title={copy.title}
          description={copy.description}
          confirmLabel={copy.label}
          busy={busy}
          error={error}
          onCancel={() => setDecision(null)}
          onConfirm={() => void run()}
        >
          <p className="confirm-summary">{claim.driver} · {claim.expenseType} · ¥{claim.amount}</p>
          {decision === "reject" && <p className="confirm-summary">拒绝原因：{reason.trim()}</p>}
        </ConfirmAction>
      )}
    </div>
  );
}

export function Reimbursements({ viewer }: { viewer: Viewer }) {
  const finance = viewer.role === "admin";
  const [tab, setTab] = useState(finance ? "pending" : "new");
  const [editing, setEditing] = useState<Claim | null>(null);
  const [filters, setFilters] = useState("");
  const [revision, setRevision] = useState(0);
  const [items, setItems] = useState<Claim[]>();
  const [events, setEvents] = useState<Awaited<ReturnType<typeof loadClaimEvents>>>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const refresh = () => setRevision((value) => value + 1);

  useEffect(() => {
    if (tab === "new") return;
    const controller = new AbortController();
    const query = new URLSearchParams(filters);
    if (finance) query.set("status", tab);
    setError("");
    if (tab === "notifications") setEvents(undefined);
    else setItems(undefined);

    async function load() {
      try {
        if (tab === "notifications") {
          const result = await loadClaimEvents(controller.signal);
          if (!controller.signal.aborted) setEvents(result);
        } else {
          const result = await loadClaims(query, controller.signal);
          if (!controller.signal.aborted) setItems(result);
        }
        if (!controller.signal.aborted) setError("");
      } catch (cause) {
        if (!controller.signal.aborted) setError(describeError(cause));
      }
    }
    void load();
    const timer = tab === "notifications" ? setInterval(() => void load(), 15000) : undefined;
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [finance, filters, revision, tab]);

  function switchTab(next: string) {
    setError("");
    setNotice("");
    setEditing(null);
    setTab(next);
  }

  const queueTitle = finance ? claimStatuses[tab as keyof typeof claimStatuses] : "我的报销";

  return (
    <div className={finance ? "workspace workspace-finance" : "workspace"}>
      <aside className="workspace-sidebar">
        <p className="sidebar-heading">{finance ? "财务工作台" : "司机工作台"}</p>
        <nav className="workspace-nav" aria-label={finance ? "财务处理状态" : "司机报销"}>
          {(finance ? Object.entries(claimStatuses) : [
            ["new", "提交报销"],
            ["records", "我的报销"],
            ["notifications", "通知"],
          ]).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={key === tab}
              onClick={() => switchTab(key)}
            >
              <span className="nav-icon" data-section={key} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      </aside>
      <div className="workspace-body">
        {finance && (
          <header className="page-heading">
            <h2 className="page-title">{queueTitle}</h2>
            <p>按司机、费用类型或费用日期查询单据。</p>
          </header>
        )}
        {notice && <p className="notice action-result" role="status">{notice}</p>}
        {!finance && (tab === "new" || editing) &&
          (
            <ClaimEditor
              key={editing?.id ?? "new"}
              claim={editing}
              viewer={viewer}
              onClose={() => {
                setEditing(null);
                refresh();
              }}
              onSaved={() => {
                switchTab("records");
                setNotice(
                  editing?.status === "pending" ? "修改已保存。" : "报销单已提交，等待财务审核。",
                );
                refresh();
              }}
            />
          )}
        {finance && (
          <form
            className="panel filters form"
            onSubmit={(event) => {
              event.preventDefault();
              const query = new URLSearchParams();
              for (const [key, value] of new FormData(event.currentTarget)) {
                if (typeof value === "string" && value.trim()) query.set(key, value.trim());
              }
              setFilters(query.toString());
              refresh();
            }}
          >
            <h3 className="filter-heading">筛选单据</h3>
            <label>
              司机<input name="driver" maxLength={80} placeholder="姓名或账号" />
            </label>
            <label>
              费用类型<select name="expenseType">
                <option value="">全部</option>
                <ExpenseOptions />
              </select>
            </label>
            <label>
              费用起始日<input name="from" type="date" />
            </label>
            <label>
              费用截止日<input name="to" type="date" />
            </label>
            <div className="actions">
              <button className="primary" type="submit">筛选</button>
              <button
                type="reset"
                onClick={() => {
                  setFilters("");
                  refresh();
                }}
              >
                重置
              </button>
            </div>
          </form>
        )}
        {error && (
          <p className="error" role="alert">
            {error} <button type="button" onClick={refresh}>重试</button>
          </p>
        )}
        {tab === "notifications" && (
          <section className="panel">
            <header className="list-heading">
              <h2>处理通知</h2>
            </header>
            {!events && !error && <p role="status">正在加载…</p>}
            {events?.length === 0 && <p className="empty-state">暂无通知。</p>}
            {events?.map((event) => (
              <article className="notification" key={event.id}>
                <strong className={`status status-${event.status}`}>
                  {event.status === "approved" ? "审核通过" : claimStatuses[event.status]}
                </strong>
                <p>
                  报销单 {event.claimId.slice(0, 8)} ·{" "}
                  {new Date(event.createdAt).toLocaleString("zh-CN")}
                </p>
                {event.reason && <p>拒绝原因：{event.reason}</p>}
              </article>
            ))}
          </section>
        )}
        {tab !== "new" && tab !== "notifications" && !editing &&
          (
            <section className="panel claim-list">
              <header className="list-heading">
                <h2>{finance ? "报销明细" : queueTitle}</h2>
                {items && <p className="muted">共 {items.length} 笔</p>}
              </header>
              {!items && !error && <p role="status">正在加载…</p>}
              {items?.length === 0 && <p className="empty-state">暂无报销记录。</p>}
              {items?.map((claim) => (
                <details className="claim" key={`${claim.id}-${claim.version}`}>
                  <summary>
                    <span className="claim-title">
                      <strong>{claim.expenseType}</strong>
                      <span className="muted">{claim.expenseDate} · {claim.id.slice(0, 8)}</span>
                    </span>
                    <span className="claim-meta">
                      {finance && <span className="muted">{claim.driver}</span>}
                      <span className={`status status-${claim.status}`}>
                        {claimStatuses[claim.status]}
                      </span>
                    </span>
                    <strong className="claim-amount">¥{claim.amount}</strong>
                  </summary>
                  <ClaimDetails claim={claim} />
                  {finance
                    ? (
                      <FinanceDecision
                        claim={claim}
                        refresh={refresh}
                        onSaved={(message) => {
                          setNotice(message);
                          refresh();
                        }}
                      />
                    )
                    : (claim.status === "pending" || claim.status === "rejected") &&
                      (
                        <div className="actions">
                          <button
                            type="button"
                            className="primary"
                            onClick={() => setEditing(claim)}
                          >
                            修改报销单
                          </button>
                        </div>
                      )}
                </details>
              ))}
            </section>
          )}
      </div>
    </div>
  );
}
