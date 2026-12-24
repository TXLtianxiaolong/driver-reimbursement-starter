import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  ApiError,
  describeError,
  type DriverNotification,
  type DuplicateWarning,
  fieldErrorsOf,
  getPaymentDefault,
  getReimbursement,
  isApiCode,
  listNotifications,
  listReimbursements,
  type PaymentDefault,
  resubmitReimbursement,
  saveReimbursement,
  type ReimbursementDetail,
  type ReimbursementListItem,
  type ReimbursementStatus,
  submitReimbursements,
  type SubmittedReimbursement,
  type Viewer,
} from "./api.ts";
import {
  emptyExpenseForm,
  ExpenseForm,
  type ExpenseFormValue,
  expenseFormFromDetail,
  sameExpenseForm,
  toExpenseItem,
} from "./ExpenseForm.tsx";
import { navigate, useHashRoute } from "./hashRoute.ts";
import { ExpenseChat } from "./ExpenseChat.tsx";
import {
  AttachmentGallery,
  ConflictNotice,
  type ConflictCurrent,
  DuplicateNotice,
  formatDateTime,
  groupFieldErrors,
  statusLabel,
  statusLabels,
} from "./ReimbursementShared.tsx";

export function DriverReimbursement({ viewer }: { viewer: Viewer }) {
  const route = useHashRoute();
  const editMatch = /^\/bills\/([^/]+)\/edit$/.exec(route);
  const detailMatch = /^\/bills\/([^/]+)$/.exec(route);
  if (route === "/new") return <DriverNewForm viewer={viewer} />;
  if (route === "/chat") return <ExpenseChat />;
  if (editMatch) return <DriverEditForm key={editMatch[1]} id={editMatch[1]} />;
  if (detailMatch) return <DriverRecordDetail key={detailMatch[1]} id={detailMatch[1]} />;
  return <DriverHome />;
}

function StatusBadge({ status }: { status: ReimbursementStatus }) {
  return <span className={`status-badge status-${status}`}>{statusLabel(status)}</span>;
}

function DriverHome() {
  const [status, setStatus] = useState("");
  const [records, setRecords] = useState<ReimbursementListItem[] | null>(null);
  const [notifications, setNotifications] = useState<DriverNotification[]>([]);
  const [messageError, setMessageError] = useState("");
  const [error, setError] = useState("");
  const [refreshIndex, setRefreshIndex] = useState(0);

  useEffect(() => {
    let active = true;
    setError("");
    setRecords(null);
    listReimbursements(status || undefined)
      .then((data) => {
        if (active) setRecords(data.reimbursements);
      }, (cause) => {
        if (active) setError(describeError(cause));
      });
    return () => { active = false; };
  }, [status, refreshIndex]);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const data = await listNotifications();
        if (active) {
          setNotifications(data.notifications);
          setMessageError("");
        }
      } catch (cause) {
        if (active) setMessageError(describeError(cause));
      }
    }
    void load();
    return () => {active = false;};
  }, [refreshIndex]);

  return (
    <div className="driver-workspace">
      <div className="page-heading">
        <div>
          <h2>我的报销</h2>
          <p className="muted">查看本人报销进度，待审核或审核未通过的单据可修改。</p>
        </div>
        <div className="button-row">
          <button type="button" onClick={() => setRefreshIndex((n) => n + 1)}>刷新</button>
          <button type="button" onClick={() => navigate("/new")}>新建报销</button>
          <button type="button" className="primary" onClick={() => navigate("/chat")}>聊天报销</button>
        </div>
      </div>

      <div className="filter-bar" role="group" aria-label="按状态筛选">
        <button type="button" aria-pressed={status === ""} onClick={() => setStatus("")}>全部</button>
        {(Object.keys(statusLabels) as ReimbursementStatus[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={status === key}
            onClick={() => setStatus(key)}
          >
            {statusLabels[key]}
          </button>
        ))}
      </div>

      {error && <p className="error" role="alert">{error}</p>}

      <section aria-label="报销记录列表">
        {error ? null : records === null
          ? <p role="status">正在加载报销记录…</p>
          : records.length === 0
          ? <section className="panel empty-state"><p className="muted">暂无报销记录。</p></section>
          : (
            <div className="record-list">
              {records.map((record) => (
                <article className="panel record-card" key={record.id} data-bill-id={record.id}>
                  <div className="record-card-head">
                    <strong className="mono bill-number">{record.number}</strong>
                    <StatusBadge status={record.status} />
                  </div>
                  <div className="record-card-main">
                    <span>{record.expenseType} · {record.amount} 元</span>
                    <span className="muted">费用日期 {record.expenseDate} · {record.plateNumber}</span>
                  </div>
                  {record.status === "rejected" && (
                    <p className="record-hint">审核未通过，可查看原因并修改重提</p>
                  )}
                  <a className="button-link" href={`#/bills/${record.id}`}>查看详情</a>
                </article>
              ))}
            </div>
          )}
      </section>

      <section className="panel notification-panel" aria-label="消息通知">
        <h3>审核与付款通知</h3>
        {messageError && <p role="alert">{messageError} <button type="button" onClick={()=>setRefreshIndex(n=>n+1)}>重试消息</button></p>}
        {messageError && !notifications.length ? null : notifications.length === 0
          ? <p className="muted">暂无审核或付款通知。</p>
          : (
            <ul className="notification-list">
              {notifications.map((item) => (
                <li key={item.id}>
                  <p><a href={`#/bills/${item.reimbursementId}`}>{item.message}</a></p>
                  <div className="notification-meta">
                    <span className="muted">{formatDateTime(item.createdAt)}</span>
                    <a href={`#/bills/${item.reimbursementId}`}>查看单据</a>
                  </div>
                </li>
              ))}
            </ul>
          )}
      </section>
    </div>
  );
}

function DriverNewForm({ viewer }: { viewer: Viewer }) {
  const [defaults, setDefaults] = useState<PaymentDefault | null | undefined>(undefined);
  const [value, setValue] = useState<ExpenseFormValue | null>(null);
  const valueRef = useRef<ExpenseFormValue | null>(null);
  const submissionIdRef = useRef<string>(crypto.randomUUID());
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [error, setError] = useState("");
  const [duplicates, setDuplicates] = useState<DuplicateWarning[] | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [submitted, setSubmitted] = useState<{
    reimbursements: SubmittedReimbursement[];
    reused: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    getPaymentDefault()
      .then((result) => {
        if (!active) return;
        const initial = emptyExpenseForm(result.default);
        valueRef.current = initial;
        setDefaults(result.default);
        setValue(initial);
      })
      .catch(() => {
        if (!active) return;
        const initial = emptyExpenseForm(null);
        valueRef.current = initial;
        setDefaults(null);
        setValue(initial);
      });
    return () => {
      active = false;
    };
  }, []);

  function updateValue(next: ExpenseFormValue) {
    setDuplicates(null);
    valueRef.current = next;
    setValue(next);
  }

  async function runSubmit(confirmDuplicates: boolean) {
    if (pendingRef.current || !valueRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError("");
    setFieldErrors({});
    setDuplicates(null);
    try {
      const result = await submitReimbursements({
        submissionId: submissionIdRef.current,
        items: [toExpenseItem(valueRef.current)],
        confirmDuplicates,
      });
      setSubmitted(result);
      globalThis.scrollTo(0, 0);
    } catch (cause) {
      if (isApiCode(cause, "duplicate_expenses") && cause instanceof ApiError) {
        setDuplicates((cause.details.duplicates as DuplicateWarning[]) ?? []);
      } else {
        setError(describeError(cause));
        setFieldErrors(groupFieldErrors(fieldErrorsOf(cause)));
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  async function startAnother() {
    let latest: PaymentDefault | null = defaults ?? null;
    try {
      latest = (await getPaymentDefault()).default;
    } catch {
      // Keep the defaults already shown when a refresh fails.
    }
    submissionIdRef.current = crypto.randomUUID();
    const next = emptyExpenseForm(latest);
    valueRef.current = next;
    setDefaults(latest);
    setValue(next);
    setSubmitted(null);
    setDuplicates(null);
    setFieldErrors({});
    setError("");
  }

  if (!value || defaults === undefined) {
    return <div className="driver-workspace"><p role="status">正在准备报销单…</p></div>;
  }

  if (submitted) {
    return (
      <div className="driver-workspace">
        <section className="panel success-panel" aria-labelledby="submit-success-title">
          <h2 id="submit-success-title">{submitted.reused ? "该提交已受理" : "报销提交成功"}</h2>
          <p className="notice">
            {submitted.reused
              ? "本次提交此前已处理成功，系统未重复创建单据。"
              : "报销单已提交财务审核，可点击下方单号查看进度。"}
          </p>
          <ul className="submitted-list">
            {submitted.reimbursements.map((item) => (
              <li key={item.id} className="submitted-item">
                <div>
                  <a className="mono bill-number" href={`#/bills/${item.id}`}>{item.number}</a>
                  <span className="muted"> · {item.expenseType} · {item.amount} 元</span>
                </div>
                <StatusBadge status={item.status} />
              </li>
            ))}
          </ul>
          <div className="button-row">
            <a className="button-link primary" href={`#/bills/${submitted.reimbursements[0].id}`}>
              查看报销单详情
            </a>
            <button type="button" onClick={() => void startAnother()}>再提交一笔</button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="driver-workspace">
      <div className="page-heading">
        <div>
          <a href="#/">← 返回我的报销</a>
          <h2>手动填写报销单</h2>
          <p className="muted">报销人：{viewer.displayName ?? viewer.subject}（按登录账号确认）</p>
        </div>
      </div>
      <form
        className="panel"
        noValidate
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          void runSubmit(false);
        }}
      >
        {error && <p className="error" role="alert">{error}</p>}
        {duplicates && (
          <DuplicateNotice
            duplicates={duplicates}
            pending={pending}
            confirmLabel="继续提交"
            onConfirm={() => void runSubmit(true)}
            onAbandon={() => setDuplicates(null)}
          />
        )}
        <ExpenseForm
          value={value}
          onChange={updateValue}
          fieldErrors={fieldErrors}
          disabled={pending}
          onUploadError={(message) => setError(message)}
        />
        <div className="form-actions">
          <button className="primary" type="submit" disabled={pending}>
            {pending ? "正在提交…" : "确认提交"}
          </button>
        </div>
      </form>
    </div>
  );
}

function DriverRecordDetail({ id }: { id: string }) {
  const [detail, setDetail] = useState<ReimbursementDetail | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getReimbursement(id)
      .then((result) => {
        if (active) setDetail(result.reimbursement);
      })
      .catch((cause) => {
        if (active) setError(describeError(cause));
      });
    return () => {
      active = false;
    };
  }, [id]);

  if (error) {
    return (
      <div className="driver-workspace">
        <p><a href="#/">← 返回我的报销</a></p>
        <section className="panel"><p className="error" role="alert">{error}</p></section>
      </div>
    );
  }
  if (!detail) return <div className="driver-workspace"><p role="status">正在加载报销单…</p></div>;

  const editable = detail.status === "pending_review" || detail.status === "rejected";
  return (
    <div className="driver-workspace">
      <div className="page-heading">
        <div>
          <a href="#/">← 返回我的报销</a>
          <h2 className="mono">{detail.number}</h2>
        </div>
        <StatusBadge status={detail.status} />
      </div>

      {detail.status === "rejected" && (
        <section className="reject-banner" role="status" aria-label="拒绝原因">
          <h3>本次审核未通过原因</h3>
          <p>{detail.rejectionReason ?? "未填写原因"}</p>
        </section>
      )}

      <section className="panel">
        <dl className="detail-grid">
          <div><dt>金额</dt><dd>{detail.amount} 元</dd></div>
          <div><dt>费用类型</dt><dd>{detail.expenseType}</dd></div>
          <div><dt>费用日期</dt><dd>{detail.expenseDate}</dd></div>
          <div><dt>车牌号</dt><dd>{detail.plateNumber}</dd></div>
          <div>
            <dt>运单号</dt>
            <dd>{detail.noShipment ? "不关联运单" : detail.shipmentNumber}</dd>
          </div>
          <div><dt>票号</dt><dd>{detail.receiptNumber || "未填写"}</dd></div>
          <div><dt>报销人</dt><dd>{detail.driverName ?? detail.driverSubject}</dd></div>
          <div><dt>版本</dt><dd>v{detail.version}</dd></div>
          <div><dt>提交时间</dt><dd>{formatDateTime(detail.submittedAt)}</dd></div>
          {detail.reviewedAt && (
            <div><dt>审核时间</dt><dd>{formatDateTime(detail.reviewedAt)}</dd></div>
          )}
          {detail.paidAt && <div><dt>实际付款时间</dt><dd>{formatDateTime(detail.paidAt)}</dd></div>}
          {detail.status === "paid" && (
            <div><dt>付款流水号/凭据</dt><dd>{detail.paymentReference || "未填写"}</dd></div>
          )}
        </dl>

        {detail.paymentMethod !== undefined && (
          <>
            <h3>收款信息</h3>
            <dl className="detail-grid">
              <div><dt>收款方式</dt><dd>{detail.paymentMethod}</dd></div>
              <div><dt>收款人姓名</dt><dd>{detail.payeeName}</dd></div>
              <div className="span-2"><dt>收款账号</dt><dd className="mono">{detail.payeeAccount}</dd></div>
            </dl>
          </>
        )}

        <h3>票据照片</h3>
        <AttachmentGallery attachments={detail.attachments} />

        {!editable && (
          <p className="notice lock-note">
            {detail.status === "pending_payment"
              ? "财务已审核通过，单据内容与收款信息已锁定，请等待线下打款。"
              : "该报销单已完成付款，内容为只读。"}
          </p>
        )}
        {editable && (
          <div className="form-actions">
            <a className="button-link primary" href={`#/bills/${detail.id}/edit`}>
              {detail.status === "rejected" ? "修改并重新提交" : "修改报销单"}
            </a>
          </div>
        )}
      </section>
      <section className="panel timeline">
        <h3>处理记录</h3>
        <ol>{detail.events.map(event => <li key={event.id}>
          <strong>{actionLabels[event.action]}</strong> · {event.actorName}
          <p className="muted">{formatDateTime(event.createdAt)} · v{event.version}</p>
          {event.reason && <p>{event.reason}</p>}
        </li>)}</ol>
      </section>
    </div>
  );
}

const actionLabels: Record<string,string> = {submitted:"提交报销",updated:"修改单据",resubmitted:"重新提交",approved:"审核通过",rejected:"审核未通过",paid:"已付款"};

function DriverEditForm({ id }: { id: string }) {
  const [detail, setDetail] = useState<ReimbursementDetail | null>(null);
  const detailRef = useRef<ReimbursementDetail | null>(null);
  const [value, setValue] = useState<ExpenseFormValue | null>(null);
  const valueRef = useRef<ExpenseFormValue | null>(null);
  const baselineRef = useRef<ExpenseFormValue | null>(null);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [conflict, setConflict] = useState<{ message: string; current?: ConflictCurrent } | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateWarning[] | null>(null);
  const duplicateActionRef = useRef<"save" | "resubmit">("save");
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  useEffect(() => {
    let active = true;
    getReimbursement(id)
      .then((result) => {
        if (!active) return;
        const next = expenseFormFromDetail(result.reimbursement);
        detailRef.current = result.reimbursement;
        valueRef.current = next;
        baselineRef.current = next;
        setDetail(result.reimbursement);
        setValue(next);
      })
      .catch((cause) => {
        if (active) setLoadError(describeError(cause));
      });
    return () => {
      active = false;
    };
  }, [id]);

  function updateValue(next: ExpenseFormValue) {
    setDuplicates(null);
    valueRef.current = next;
    setValue(next);
  }

  async function loadLatest() {
    setPending(true);
    try {
      const result = await getReimbursement(id);
      const next = expenseFormFromDetail(result.reimbursement);
      detailRef.current = result.reimbursement;
      valueRef.current = next;
      baselineRef.current = next;
      setDetail(result.reimbursement);
      setValue(next);
      setError("");
      setFieldErrors({});
      setConflict(null);
      setDuplicates(null);
      setNotice("已加载最新单据内容与状态。");
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setPending(false);
    }
  }

  async function runAction(action: "save" | "resubmit", confirmDuplicates: boolean) {
    if (pendingRef.current || !detailRef.current || !valueRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError("");
    setNotice("");
    setFieldErrors({});
    setDuplicates(null);
    try {
      let current = detailRef.current;
      const dirty = !sameExpenseForm(valueRef.current, baselineRef.current!);
      if (action === "save" || dirty) {
        const saved = await saveReimbursement(id, {
          version: current.version,
          item: toExpenseItem(valueRef.current),
          confirmDuplicates,
        });
        current = saved.reimbursement;
        detailRef.current = current;
        setDetail(current);
        const synced = expenseFormFromDetail(current);
        valueRef.current = synced;
        baselineRef.current = synced;
        setValue(synced);
      }
      if (action === "resubmit") {
        await resubmitReimbursement(id, { version: current.version, confirmDuplicates });
        navigate(`/bills/${id}`);
        return;
      }
      setConflict(null);
      setNotice(`修改已保存（当前仍为「${statusLabel(current.status)}」，版本 v${current.version}）。`);
    } catch (cause) {
      if (isApiCode(cause, "duplicate_expenses") && cause instanceof ApiError) {
        duplicateActionRef.current = action;
        setDuplicates((cause.details.duplicates as DuplicateWarning[]) ?? []);
      } else if (isApiCode(cause, "version_conflict") && cause instanceof ApiError) {
        setConflict({
          message: describeError(cause),
          current: cause.details.current as ConflictCurrent | undefined,
        });
      } else {
        setError(describeError(cause));
        setFieldErrors(groupFieldErrors(fieldErrorsOf(cause)));
      }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  if (loadError) {
    return (
      <div className="driver-workspace">
        <p><a href={`#/bills/${id}`}>← 返回详情</a></p>
        <section className="panel"><p className="error" role="alert">{loadError}</p></section>
      </div>
    );
  }
  if (!detail || !value) return <div className="driver-workspace"><p role="status">正在加载…</p></div>;

  if (detail.status !== "pending_review" && detail.status !== "rejected") {
    return (
      <div className="driver-workspace">
        <section className="panel">
          <p className="notice">该报销单当前状态为「{statusLabel(detail.status)}」，不可修改。</p>
          <a className="button-link" href={`#/bills/${id}`}>查看最新详情</a>
        </section>
      </div>
    );
  }

  return (
    <div className="driver-workspace">
      <div className="page-heading">
        <div>
          <a href={`#/bills/${id}`}>← 返回详情</a>
          <h2>修改报销单 <span className="mono">{detail.number}</span></h2>
          <p className="muted">当前状态：{statusLabel(detail.status)} · 版本 v{detail.version}</p>
        </div>
      </div>

      {detail.status === "rejected" && (
        <section className="reject-banner" role="status" aria-label="拒绝原因">
          <h3>本次拒绝原因（修改后请确认重新提交）</h3>
          <p>{detail.rejectionReason ?? "未填写原因"}</p>
        </section>
      )}

      <section className="panel">
        <form noValidate onSubmit={(event) => event.preventDefault()}>
          {notice && <p className="notice" role="status">{notice}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          {conflict && (
            <ConflictNotice
              message={conflict.message}
              current={conflict.current}
              reloading={pending}
              onReload={() => void loadLatest()}
            />
          )}
          {duplicates && (
            <DuplicateNotice
              duplicates={duplicates}
              pending={pending}
              confirmLabel="确认继续"
              onConfirm={() => void runAction(duplicateActionRef.current, true)}
              onAbandon={() => setDuplicates(null)}
            />
          )}
          <ExpenseForm
            value={value}
            onChange={updateValue}
            fieldErrors={fieldErrors}
            disabled={pending}
            onUploadError={(message) => setError(message)}
          />
          <div className="form-actions">
            {detail.status === "rejected" ? (
              <>
                <button type="button" className="primary" disabled={pending} onClick={() => void runAction("resubmit", false)}>
                  {pending ? "处理中…" : "确认重新提交"}
                </button>
                <button type="button" disabled={pending} onClick={() => void runAction("save", false)}>
                  保存修改
                </button>
              </>
            ) : (
              <button type="button" className="primary" disabled={pending} onClick={() => void runAction("save", false)}>
                {pending ? "保存中…" : "保存修改"}
              </button>
            )}
            <a className="button-link" href={`#/bills/${id}`}>取消</a>
          </div>
        </form>
      </section>
    </div>
  );
}
