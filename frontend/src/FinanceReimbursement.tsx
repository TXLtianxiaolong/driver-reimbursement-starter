import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  describeError,
  fieldErrorsOf,
  getReimbursement,
  isApiCode,
  listReimbursements,
  listDrivers,
  expenseTypeOptions,
  payReimbursement,
  type ReimbursementDetail,
  type ReimbursementListItem,
  reviewReimbursement,
} from "./api.ts";
import { useHashRoute } from "./hashRoute.ts";
import {
  AttachmentGallery,
  ConflictNotice,
  type ConflictCurrent,
  formatDateTime,
  groupFieldErrors,
  statusLabel,
  statusLabels,
} from "./ReimbursementShared.tsx";

const financeTabs: { value: string; label: string }[] = [
  { value: "pending_review", label: "待审核" },
  { value: "pending_payment", label: "待付款" },
  { value: "rejected", label: "审核未通过" },
  { value: "paid", label: "已付款" },
  { value: "", label: "全部" },
];

export function FinanceReimbursement() {
  const route = useHashRoute();
  const match = /^\/bills\/([^/]+)$/.exec(route);
  if (match) return <FinanceReviewDetail key={match[1]} id={match[1]} />;
  return <FinanceHome />;
}

function FinanceHome() {
  const [status, setStatus] = useState("pending_review");
  const [records, setRecords] = useState<ReimbursementListItem[] | null>(null);
  const [error, setError] = useState("");
  const [refreshIndex, setRefreshIndex] = useState(0);
  const [drivers,setDrivers]=useState<{subject:string;displayName:string}[]>([]);
  const [driverError,setDriverError]=useState("");
  const [driverSubject,setDriver]=useState("");
  const [expenseType,setType]=useState("");
  const [expenseDate,setDate]=useState("");

  useEffect(()=>{
    let active=true;
    listDrivers().then(data=>{if(active){setDrivers(data.drivers);setDriverError("");}},
      cause=>{if(active)setDriverError(describeError(cause));});
    return ()=>{active=false;};
  },[refreshIndex]);

  useEffect(() => {
    let active = true;
    setError("");
    setRecords(null);
    listReimbursements(status || undefined,{driverSubject,expenseType,expenseDate}).then(
      (result) => {
        if (active) setRecords(result.reimbursements);
      },
      (cause) => {
        if (active) setError(describeError(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [status, refreshIndex, driverSubject, expenseType, expenseDate]);

  return (
    <div className="finance-workspace">
      <div className="page-heading">
        <div>
          <h2>财务报销审核</h2>
          <p className="muted">选择分类查看报销单，点击单号进入审核详情核对票据与收款信息。</p>
        </div>
        <button type="button" onClick={() => setRefreshIndex((n) => n + 1)}>刷新列表</button>
      </div>

      <div className="filter-bar" role="tablist" aria-label="报销单分类">
        {financeTabs.map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={status === tab.value}
            aria-pressed={status === tab.value}
            onClick={() => setStatus(tab.value)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="finance-filters">
        <label>司机<select value={driverSubject} onChange={e=>setDriver(e.target.value)}>
          <option value="">全部司机</option>
          {drivers.map(d=><option key={d.subject} value={d.subject}>{d.displayName}</option>)}
        </select></label>
        <label>费用类型<select value={expenseType} onChange={e=>setType(e.target.value)}>
          <option value="">全部类型</option>{expenseTypeOptions.map(t=><option key={t}>{t}</option>)}
        </select></label>
        <label>费用日期<input type="date" value={expenseDate} onChange={e=>setDate(e.target.value)}/></label>
        <button type="button" onClick={()=>{setDriver("");setType("");setDate("");}}>清空筛选</button>
      </div>
      {driverError && <p className="error" role="alert">{driverError}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <section className="panel finance-list-panel" aria-label="财务报销单列表">
        {error ? null : records === null
          ? <p role="status">正在加载…</p>
          : records.length === 0
          ? <p className="muted">当前分类暂无报销单。</p>
          : (
            <div className="table-wrap">
              <table className="finance-table">
                <thead>
                  <tr>
                    <th>业务单号</th>
                    <th>报销人</th>
                    <th>费用类型</th>
                    <th>金额（元）</th>
                    <th>费用日期</th>
                    <th>车牌号</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.id} data-bill-id={record.id}>
                      <td className="mono bill-number"><a href={`#/bills/${record.id}`}>{record.number}</a></td>
                      <td>{record.driverName ?? record.driverSubject}</td>
                      <td>{record.expenseType}</td>
                      <td className="amount-cell">{record.amount}</td>
                      <td>{record.expenseDate}</td>
                      <td>{record.plateNumber} {record.noShipment&&<span className="unlinked">无运单</span>}</td>
                      <td>
                        <span className={`status-badge status-${record.status}`}>
                          {statusLabels[record.status]}
                        </span>
                      </td>
                      <td>
                        <a className="button-link" href={`#/bills/${record.id}`}>
                          {record.status === "pending_review" || record.status === "pending_payment"
                            ? "查看处理"
                            : "查看"}
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>
    </div>
  );
}

function FinanceReviewDetail({ id }: { id: string }) {
  const [detail, setDetail] = useState<ReimbursementDetail | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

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
      <div className="finance-workspace">
        <p><a href="#/">← 返回财务列表</a></p>
        <section className="panel"><p className="error" role="alert">{error}</p></section>
      </div>
    );
  }
  if (!detail) return <div className="finance-workspace"><p role="status">正在加载报销单…</p></div>;

  const hasPaymentInfo = detail.paymentMethod !== undefined &&
    detail.payeeName !== undefined && detail.payeeAccount !== undefined;

  return (
    <div className="finance-workspace">
      <div className="page-heading">
        <div>
          <a href="#/">← 返回财务列表</a>
          <h2>报销单 <span className="mono">{detail.number}</span></h2>
          <p className="muted">版本 v{detail.version} · 提交于 {formatDateTime(detail.submittedAt)}</p>
        </div>
        <span className={`status-badge status-${detail.status}`}>{statusLabel(detail.status)}</span>
      </div>

      {notice && <p className="notice" role="status">{notice}</p>}

      <div className="review-layout">
        <section className="panel receipt-panel" aria-label="票据照片">
          <h3>票据照片（点击放大核对）</h3>
          <AttachmentGallery attachments={detail.attachments} />
          {detail.attachments.map((photo,i)=>photo.sharedReimbursements?.length ? <section key={photo.id} className="review-warning">
            <h3>票据 {i+1} · 已关联其他报销单</h3>
            <p>{photo.filename}</p>
            <p>有效申报合计 <strong>{photo.activeDeclaredAmount} 元</strong>（含本单，排除审核未通过）</p>
            {photo.sharedReimbursements.map(b=><p key={b.id}><a href={`#/bills/${b.id}`}>{b.number}</a> · {b.amount} 元 · {statusLabel(b.status)}</p>)}
          </section>:null)}
          <RelatedBills detail={detail}/>
        </section>

        <div className="review-side">
          <section className="panel" aria-label="报销内容">
            <h3>报销内容</h3>
            <dl className="detail-grid">
              <div><dt>报销人</dt><dd>{detail.driverName ?? detail.driverSubject}</dd></div>
              <div><dt>费用类型</dt><dd>{detail.expenseType}</dd></div>
              <div><dt>金额</dt><dd><strong>{detail.amount} 元</strong></dd></div>
              <div><dt>费用日期</dt><dd>{detail.expenseDate}</dd></div>
              <div><dt>车牌号</dt><dd>{detail.plateNumber}</dd></div>
              <div>
                <dt>运单号</dt>
                <dd>{detail.noShipment ? "不关联运单" : detail.shipmentNumber}</dd>
              </div>
              <div><dt>票号</dt><dd>{detail.receiptNumber || "未填写"}</dd></div>
            </dl>
          </section>

          <section className="panel payee-panel" aria-label="核对收款信息">
            <h3>核对收款信息</h3>
            {hasPaymentInfo
              ? (
                <>
                  <dl className="detail-grid" data-testid="payee-info">
                    <div><dt>报销人</dt><dd>{detail.driverName}</dd></div>
                    <div><dt>收款方式</dt><dd>{detail.paymentMethod}</dd></div>
                    <div><dt>收款人姓名</dt><dd>{detail.payeeName}</dd></div>
                    <div><dt>完整收款账号</dt><dd className="mono payee-account">{detail.payeeAccount}</dd></div>
                  </dl>
                  {detail.driverName !== detail.payeeName && (
                    <p className="conflict-hint">注意：收款人姓名与报销人姓名不一致，请重点核对。</p>
                  )}
                </>
              )
              : <p className="muted">当前状态为「{statusLabel(detail.status)}」，按权限不在详情展示完整收款信息。</p>}
          </section>

          {detail.status === "rejected" && (
            <section className="panel" aria-label="驳回信息">
              <h3>驳回信息</h3>
              <p>拒绝原因：{detail.rejectionReason}</p>
              <p className="muted">等待司机修改原单并重新提交，当前不可再次审核。</p>
            </section>
          )}

          {detail.status === "paid" && (
            <section className="panel" aria-label="付款记录">
              <h3>付款记录</h3>
              <dl className="detail-grid">
                <div><dt>实际付款时间</dt><dd>{formatDateTime(detail.paidAt)}</dd></div>
                <div><dt>系统标记时间</dt><dd>{formatDateTime(detail.paymentMarkedAt)}</dd></div>
                <div className="span-2"><dt>付款流水号/凭据</dt><dd>{detail.paymentReference || "未填写"}</dd></div>
              </dl>
            </section>
          )}

          {(detail.status === "pending_review" || detail.status === "pending_payment") && (
            <ReviewActionPanel
              key={`${detail.id}-${detail.version}`}
              detail={detail}
              onUpdated={(next, message) => {
                setDetail(next);
                setNotice(message);
              }}
            />
          )}

          {detail.status === "pending_payment" && (
            <p className="muted lock-hint">审核通过后内容已锁定：待付款单不提供退回或编辑入口，仅可在实际线下打款后标记已付款。</p>
          )}
        </div>
      </div>
    </div>
  );
}

function RelatedBills({detail}:{detail:ReimbursementDetail}){
  const related = new Map([...detail.receiptMatches??[],...detail.duplicates??[]].map(r=>[r.id,r]));
  if(!related.size)return null;
  return <section className="review-warning"><h3>疑似重复，请核对</h3>
    {[...related.values()].map(r=><p key={r.id}>
      <a href={`#/bills/${r.id}`}>{r.number}</a> · {r.expenseDate} · {r.expenseType} · {r.amount} 元 · {statusLabel(r.status)}
      {r.receiptNumber && r.receiptNumber===detail.receiptNumber && " · 票号相同"}
    </p>)}
  </section>;
}

function ReviewActionPanel(
  { detail, onUpdated }: {
    detail: ReimbursementDetail;
    onUpdated: (next: ReimbursementDetail, notice: string) => void;
  },
) {
  const [reason, setReason] = useState("");
  const [paidAt, setPaidAt] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [conflict, setConflict] = useState<{ message: string; current?: ConflictCurrent } | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  function handleConflictOrError(cause: unknown) {
    if (isApiCode(cause, "version_conflict") && cause instanceof ApiError) {
      setConflict({
        message: describeError(cause),
        current: cause.details.current as ConflictCurrent | undefined,
      });
    } else {
      setError(describeError(cause));
      setFieldErrors(groupFieldErrors(fieldErrorsOf(cause)));
    }
  }

  async function runReview(decision: "approve" | "reject") {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError("");
    setFieldErrors({});
    setConflict(null);
    try {
      const result = await reviewReimbursement(detail.id, {
        version: detail.version,
        decision,
        ...(decision === "reject" ? { reason } : {}),
      });
      onUpdated(
        result.reimbursement,
        decision === "approve" ? "已审核通过，单据进入「待付款」。" : "已审核不通过并驳回，司机可修改后重提。",
      );
    } catch (cause) {
      handleConflictOrError(cause);
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  async function runPay() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError("");
    setFieldErrors({});
    setConflict(null);
    try {
      let paidAtIso: string | undefined;
      if (paidAt.trim()) {
        const parsed = new Date(paidAt);
        if (Number.isNaN(parsed.getTime())) throw new Error("实际付款时间格式无效。");
        paidAtIso = parsed.toISOString();
      }
      const result = await payReimbursement(detail.id, {
        version: detail.version,
        ...(paidAtIso ? { paidAt: paidAtIso } : {}),
        paymentReference: paymentReference.trim(),
      });
      onUpdated(
        result.reimbursement,
        result.idempotent ? "该报销单此前已标记付款，本次未重复记录。" : "已标记为「已付款」并通知司机。",
      );
    } catch (cause) {
      handleConflictOrError(cause);
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  async function reloadLatest() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    try {
      const result = await getReimbursement(detail.id);
      onUpdated(result.reimbursement, "已加载最新单据状态与内容，请核对后再操作。");
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  return (
    <section className="panel action-panel" aria-label="审核付款操作">
      {error && <p className="error" role="alert">{error}</p>}
      {conflict && (
        <ConflictNotice
          message={conflict.message}
          current={conflict.current}
          reloading={pending}
          onReload={() => void reloadLatest()}
        />
      )}

      {detail.status === "pending_review" && (
        <>
          <h3>财务审核</h3>
          <p className="muted">请确认已核对票据与上方收款信息。审核通过后单据将锁定，不可退回。</p>
          <label className="block-label" htmlFor="reject-reason">拒绝原因（审核不通过时必填）</label>
          <textarea
            id="reject-reason"
            name="rejectReason"
            rows={3}
            maxLength={1000}
            placeholder="请说明需要修改的内容，勿填写完整收款账号"
            value={reason}
            disabled={pending}
            onChange={(event) => setReason(event.currentTarget.value)}
          />
          <div className="form-actions">
            <button
              type="button"
              className="primary"
              disabled={pending}
              onClick={() => void runReview("approve")}
            >
              {pending ? "处理中…" : "审核通过"}
            </button>
            <button
              type="button"
              className="danger"
              disabled={pending}
              onClick={() => void runReview("reject")}
            >
              审核不通过
            </button>
          </div>
        </>
      )}

      {detail.status === "pending_payment" && (
        <>
          <h3>线下打款后标记已付款</h3>
          <p className="muted">请先在线下完成转账并核对流水，再执行标记。标记后不可撤销。</p>
          <div className="form">
            <label htmlFor="paid-at">
              实际付款时间（选填，留空取系统当前时间）
              <input
                id="paid-at"
                type="datetime-local"
                name="paidAt"
                step={1}
                value={paidAt}
                disabled={pending}
                aria-invalid={Boolean(fieldErrors.paidAt?.length)}
                onChange={(event) => setPaidAt(event.currentTarget.value)}
              />
            </label>
            {fieldErrors.paidAt && <p className="field-error" role="alert">{fieldErrors.paidAt.join("；")}</p>}
            <label htmlFor="payment-reference">
              付款流水号/凭据参考（选填）
              <input
                id="payment-reference"
                name="paymentReference"
                maxLength={128}
                value={paymentReference}
                disabled={pending}
                onChange={(event) => setPaymentReference(event.currentTarget.value)}
              />
            </label>
          </div>
          <div className="form-actions">
            <button type="button" className="primary" disabled={pending} onClick={() => void runPay()}>
              {pending ? "标记中…" : "标记已付款"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
