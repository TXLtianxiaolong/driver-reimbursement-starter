import { useCallback, useEffect, useState } from "react";
import {
  eventLabels,
  expenseTypeLabels,
  expenseTypes,
  type ReimbursementEvent,
  type ReimbursementListResponse,
  type ReimbursementRecord,
  type ReimbursementStatus,
  reimbursementStatuses,
  statusLabels,
} from "../../backend/reimbursement.ts";
import {
  ApiError,
  attachmentUrl,
  describeError,
  type DriverOption,
  getReimbursement,
  listDrivers,
  listReimbursements,
  payReimbursement,
  reviewReimbursement,
} from "./api.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { formatAmount, formatTime, statusBadgeClass } from "./format.ts";

type ConfirmAction = { kind: "review"; decision: "approved" | "rejected" } | { kind: "pay" };

function FinanceDetail(
  { record, events }: { record: ReimbursementRecord; events: ReimbursementEvent[] },
) {
  return (
    <>
      <dl className="detail-grid">
        <div><dt>司机</dt><dd>{record.driverDisplayName}（{record.driverUsername}）</dd></div>
        <div><dt>报销人</dt><dd>{record.reimburserName}</dd></div>
        <div><dt>费用类型</dt><dd>{expenseTypeLabels[record.expenseType]}</dd></div>
        <div><dt>金额</dt><dd>{formatAmount(record.amount)}</dd></div>
        <div><dt>费用日期</dt><dd>{record.expenseDate}</dd></div>
        <div><dt>车牌号</dt><dd>{record.plateNumber}</dd></div>
        <div><dt>运单号</dt><dd>{record.waybillNumber}</dd></div>
        <div><dt>提交时间</dt><dd>{formatTime(record.submittedAt)}</dd></div>
        <div><dt>审核时间</dt><dd>{record.reviewedAt ? formatTime(record.reviewedAt) : "—"}</dd></div>
        <div><dt>付款时间</dt><dd>{record.paidAt ? formatTime(record.paidAt) : "—"}</dd></div>
      </dl>
      {record.status === "rejected" && record.rejectionReason && (
        <div className="reason-box" role="alert">
          <strong>拒绝原因：</strong>{record.rejectionReason}
        </div>
      )}
      <h3>票据照片</h3>
      <div className="receipt-preview">
        <img src={attachmentUrl(record.receiptAttachmentId)} alt="票据照片" />
        <a href={attachmentUrl(record.receiptAttachmentId)} target="_blank" rel="noreferrer">
          查看原图
        </a>
      </div>
      <h3>处理记录</h3>
      {events.length === 0
        ? <p className="muted">暂无处理记录。</p>
        : (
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
        )}
    </>
  );
}

export function FinanceWorkbench() {
  const [tab, setTab] = useState<ReimbursementStatus>("pending_review");
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [driverFilter, setDriverFilter] = useState("");
  const [expenseTypeFilter, setExpenseTypeFilter] = useState("");
  const [fromFilter, setFromFilter] = useState("");
  const [toFilter, setToFilter] = useState("");
  const [data, setData] = useState<ReimbursementListResponse | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState("");
  const [reloadToken, setReloadToken] = useState(0);
  const [notice, setNotice] = useState("");

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<
    { record: ReimbursementRecord; events: ReimbursementEvent[] } | null
  >(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [actionError, setActionError] = useState("");
  const [reason, setReason] = useState("");
  const [actionPending, setActionPending] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      setDetail(await getReimbursement(id));
      setDetailError("");
    } catch (cause) {
      setDetailError(describeError(cause));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    listDrivers().then(
      (response) => {
        if (!cancelled) setDrivers(response.items);
      },
      (cause) => {
        if (!cancelled) setListError(describeError(cause));
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setListLoading(true);
    listReimbursements({
      status: tab,
      driver: driverFilter || undefined,
      expenseType: expenseTypeFilter || undefined,
      from: fromFilter || undefined,
      to: toFilter || undefined,
    }).then(
      (response) => {
        if (cancelled) return;
        setData(response);
        setListError("");
        setListLoading(false);
      },
      (cause) => {
        if (cancelled) return;
        setListError(describeError(cause));
        setListLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [tab, driverFilter, expenseTypeFilter, fromFilter, toFilter, reloadToken]);

  function selectRecord(id: string) {
    setDetailId(id);
    setDetail(null);
    setDetailError("");
    setActionError("");
    setReason("");
    loadDetail(id);
  }

  function closeDetail() {
    setDetailId(null);
    setDetail(null);
    setDetailError("");
    setActionError("");
    setReason("");
    setConfirmAction(null);
  }

  useEffect(() => {
    if (detailId === null || confirmAction) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDetail();
    };
    addEventListener("keydown", onKeyDown);
    return () => removeEventListener("keydown", onKeyDown);
  }, [detailId, confirmAction]);

  function requestReview(decision: "approved" | "rejected") {
    if (!detail || actionPending) return;
    if (decision === "rejected" && !reason.trim()) {
      setActionError("审核不通过时必须填写拒绝原因。");
      return;
    }
    setActionError("");
    setConfirmAction({ kind: "review", decision });
  }

  function requestPay() {
    if (!detail || actionPending) return;
    setActionError("");
    setConfirmAction({ kind: "pay" });
  }

  function runConfirmedAction() {
    const action = confirmAction;
    if (!action) return;
    setConfirmAction(null);
    if (action.kind === "review") void submitReview(action.decision);
    else void markPaid();
  }

  async function refreshAll(id: string) {
    await loadDetail(id);
    setReloadToken((value) => value + 1);
  }

  async function submitReview(decision: "approved" | "rejected") {
    if (!detail || actionPending) return;
    const trimmed = reason.trim();
    if (decision === "rejected" && !trimmed) {
      setActionError("审核不通过时必须填写拒绝原因。");
      return;
    }
    setActionPending(true);
    setActionError("");
    try {
      await reviewReimbursement(detail.record.id, {
        version: detail.record.version,
        decision,
        reason: decision === "rejected" ? trimmed : undefined,
      });
      setReason("");
      setNotice(
        decision === "approved"
          ? "已审核通过，报销单进入待付款。"
          : "已标记审核不通过，司机将收到拒绝原因。",
      );
      await refreshAll(detail.record.id);
    } catch (cause) {
      setActionError(describeError(cause));
      if (cause instanceof ApiError && cause.status === 409) {
        await refreshAll(detail.record.id);
      }
    } finally {
      setActionPending(false);
    }
  }

  async function markPaid() {
    if (!detail || actionPending) return;
    setActionPending(true);
    setActionError("");
    try {
      await payReimbursement(detail.record.id, { version: detail.record.version });
      setNotice("已标记为已付款，司机将收到付款通知。");
      await refreshAll(detail.record.id);
    } catch (cause) {
      setActionError(describeError(cause));
      if (cause instanceof ApiError && cause.status === 409) {
        await refreshAll(detail.record.id);
      }
    } finally {
      setActionPending(false);
    }
  }

  function clearFilters() {
    setDriverFilter("");
    setExpenseTypeFilter("");
    setFromFilter("");
    setToFilter("");
  }

  const hasFilters = Boolean(driverFilter || expenseTypeFilter || fromFilter || toFilter);
  const counts = data?.counts;
  const totalAmount = (data?.items ?? []).reduce(
    (sum, record) => sum + (Number(record.amount) || 0),
    0,
  );

  return (
    <div className="finance-shell">
      {listError && <p className="error" role="alert">{listError}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}

      <section className="panel">
        <div className="finance-overview">
          <div className="overview-intro">
            <span className="overview-label">当前分类</span>
            <strong className="overview-title">{statusLabels[tab]}</strong>
            <span className="overview-desc">按状态查看报销单，点击列表中的「查看」进行审核与付款。</span>
          </div>
          <div className="overview-metrics">
            <div><strong>{data?.total ?? 0}</strong><span>报销单</span></div>
            <div><strong>{formatAmount(String(totalAmount.toFixed(2)))}</strong><span>合计金额</span></div>
          </div>
        </div>
        <div className="tabs finance-tabs" role="tablist" aria-label="报销单分类">
          {reimbursementStatuses.map((status) => (
            <button
              key={status}
              type="button"
              role="tab"
              aria-selected={tab === status}
              className={tab === status ? "tab active" : "tab"}
              onClick={() => setTab(status)}
            >
              {statusLabels[status]}
              {counts ? `（${counts[status] ?? 0}）` : ""}
            </button>
          ))}
        </div>

        <div className="filters">
          <label>
            司机
            <select value={driverFilter} onChange={(event) => setDriverFilter(event.currentTarget.value)}>
              <option value="">全部司机</option>
              {drivers.map((driver) => (
                <option key={driver.subject} value={driver.username}>
                  {driver.displayName}（{driver.username}）
                </option>
              ))}
            </select>
          </label>
          <label>
            费用类型
            <select
              value={expenseTypeFilter}
              onChange={(event) => setExpenseTypeFilter(event.currentTarget.value)}
            >
              <option value="">全部类型</option>
              {expenseTypes.map((type) => (
                <option key={type.value} value={type.value}>{type.label}</option>
              ))}
            </select>
          </label>
          <label>
            费用日期从
            <input
              type="date"
              value={fromFilter}
              onChange={(event) => setFromFilter(event.currentTarget.value)}
            />
          </label>
          <label>
            到
            <input
              type="date"
              value={toFilter}
              onChange={(event) => setToFilter(event.currentTarget.value)}
            />
          </label>
          {hasFilters && (
            <button type="button" onClick={clearFilters}>清空筛选</button>
          )}
          <button type="button" onClick={() => setReloadToken((value) => value + 1)}>
            刷新列表
          </button>
        </div>
      </section>

      <section className="panel finance-list" aria-label="报销单列表">
          {listLoading && !data && <p className="muted" role="status">正在加载…</p>}
          {data && data.items.length === 0
            ? <p className="muted">当前分类下没有符合条件的报销单。</p>
            : data && (
              <div className="table-wrap">
                <table className="finance-table">
                  <thead>
                    <tr>
                      <th>司机</th>
                      <th>费用类型</th>
                      <th>金额</th>
                      <th>费用日期</th>
                      <th>运单号</th>
                      <th>提交时间</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((record) => (
                      <tr
                        key={record.id}
                        className={detailId === record.id ? "selected" : undefined}
                      >
                        <td>{record.driverDisplayName}</td>
                        <td>{expenseTypeLabels[record.expenseType]}</td>
                        <td>{formatAmount(record.amount)}</td>
                        <td>{record.expenseDate}</td>
                        <td>{record.waybillNumber}</td>
                        <td>{formatTime(record.submittedAt)}</td>
                        <td>
                          <button type="button" onClick={() => selectRecord(record.id)}>
                            查看
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
      </section>

      {detailId !== null && (
        <div className="detail-modal-layer">
          <div className="detail-modal-scrim" aria-hidden="true" onClick={closeDetail} />
          <section
            className="detail-modal"
            role="dialog"
            aria-modal="true"
            aria-label="报销单详情"
          >
            <header className="detail-modal-head">
              <div className="detail-modal-title">
                <span className="detail-modal-eyebrow">报销单详情</span>
                <h2>
                  {detail
                    ? `${expenseTypeLabels[detail.record.expenseType]} · ${formatAmount(detail.record.amount)}`
                    : "正在加载…"}
                </h2>
              </div>
              <div className="detail-modal-actions">
                <button
                  type="button"
                  disabled={detailLoading}
                  onClick={() => {
                    setActionError("");
                    loadDetail(detailId);
                  }}
                >
                  刷新
                </button>
                <button
                  type="button"
                  className="modal-close"
                  aria-label="关闭详情窗口"
                  onClick={closeDetail}
                >
                  ×
                </button>
              </div>
            </header>
            <div className="detail-modal-body">
              {detailLoading && !detail && <p className="muted" role="status">正在加载…</p>}
                {detailError && <p className="error" role="alert">{detailError}</p>}
                {actionError && <p className="error" role="alert">{actionError}</p>}
                {detail && (
                  <>
                    <div className="detail-title">
                      <span className="amount">{formatAmount(detail.record.amount)}</span>
                      <span className={statusBadgeClass(detail.record.status)}>
                        {statusLabels[detail.record.status]}
                      </span>
                    </div>
                    {detail.record.status === "pending_review" && (
                      <div className="review-actions">
                        <label>
                          拒绝原因（审核不通过时必填）
                          <textarea
                            rows={2}
                            maxLength={500}
                            value={reason}
                            disabled={actionPending}
                            onChange={(event) => setReason(event.currentTarget.value)}
                          />
                        </label>
                        <div className="actions">
                          <button
                            type="button"
                            className="primary"
                            disabled={actionPending}
                            onClick={() => requestReview("approved")}
                          >
                            {actionPending ? "处理中…" : "审核通过"}
                          </button>
                          <button
                            type="button"
                            className="danger"
                            disabled={actionPending}
                            onClick={() => requestReview("rejected")}
                          >
                            审核不通过
                          </button>
                        </div>
                      </div>
                    )}
                    {detail.record.status === "approved" && (
                      <div className="review-actions">
                        <p className="muted">请在线下完成打款后，再在系统中标记已付款。</p>
                        <div className="actions">
                          <button
                            type="button"
                            className="primary"
                            disabled={actionPending}
                            onClick={requestPay}
                          >
                            {actionPending ? "处理中…" : "标记已付款"}
                          </button>
                        </div>
                      </div>
                    )}
                    <FinanceDetail record={detail.record} events={detail.events} />
                  </>
                )}
            </div>
          </section>
        </div>
      )}

      {confirmAction && detail && (
        <ConfirmDialog
          title={confirmAction.kind === "pay"
            ? "确认已付款？"
            : confirmAction.decision === "approved"
            ? "确认审核通过？"
            : "确认审核不通过？"}
          description={confirmAction.kind === "pay"
            ? "请确认已在线下完成打款。标记后报销单将变为已付款，且无法撤销。"
            : confirmAction.decision === "approved"
            ? "审核通过后报销单将进入待付款，司机将收到审核通过通知。"
            : "审核不通过后，司机将收到拒绝原因，并可修改后重新提交。"}
          details={[
            {
              label: "司机",
              value: `${detail.record.driverDisplayName}（${detail.record.driverUsername}）`,
            },
            { label: "费用类型", value: expenseTypeLabels[detail.record.expenseType] },
            { label: "金额", value: formatAmount(detail.record.amount) },
            { label: "费用日期", value: detail.record.expenseDate },
            { label: "运单号", value: detail.record.waybillNumber },
            ...(confirmAction.kind === "review" && confirmAction.decision === "rejected"
              ? [{ label: "拒绝原因", value: reason.trim() }]
              : []),
          ]}
          confirmLabel={confirmAction.kind === "pay"
            ? "确认已付款"
            : confirmAction.decision === "approved"
            ? "确认通过"
            : "确认不通过"}
          tone={confirmAction.kind === "review" && confirmAction.decision === "rejected"
            ? "danger"
            : "primary"}
          pending={actionPending}
          onConfirm={runConfirmedAction}
          onCancel={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
