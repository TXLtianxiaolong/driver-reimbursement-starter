import { useEffect, useMemo, useState } from "react";
import {
  REIMBURSEMENT_CATEGORIES,
  type ReimbursementCategory,
  type ReimbursementStatus,
  type ReviewDecision,
} from "../../backend/reimbursement_rules.ts";
import {
  type Attachment,
  attachmentUrl,
  describeError,
  isConflictOrNotFound,
  reviewReimbursement,
} from "./api.ts";
import { AlertIcon, CategoryIcon, CheckCircleIcon, ReceiptIcon } from "./icons.tsx";
import { ImageLightbox } from "./ImageLightbox.tsx";
import {
  ACTION_LABEL,
  CATEGORY_META,
  formatDateTime,
  formatYuan,
  STATUS_META,
} from "./reimbursementMeta.ts";
import { useReimbursementSync } from "./useReimbursementSync.ts";

type AdminStatusFilter = "all" | Exclude<ReimbursementStatus, "draft">;

export function FinanceWorkspace({
  onNotify,
}: {
  onNotify: (message: string) => void;
}) {
  const {
    data,
    loading,
    syncing,
    syncError,
    refreshManual,
    refreshAfterWrite,
  } = useReimbursementSync();
  const [actionError, setActionError] = useState("");
  const [postWriteRefreshError, setPostWriteRefreshError] = useState("");
  const [statusFilter, setStatusFilter] = useState<AdminStatusFilter>("all");
  const [driverFilter, setDriverFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState<"all" | ReimbursementCategory>("all");
  const [keyword, setKeyword] = useState("");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rejectDraft, setRejectDraft] = useState<{ recordId: string; reason: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [lightbox, setLightbox] = useState<
    { recordId: string; attachments: Attachment[]; index: number } | null
  >(null);

  useEffect(() => {
    if (data && !syncError) {
      setPostWriteRefreshError("");
    }
  }, [data, syncError]);

  const filteredItems = useMemo(() => {
    const items = data?.items ?? [];
    const q = keyword.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (driverFilter !== "all" && item.ownerSubject !== driverFilter) return false;
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (q) {
        const hay = `${item.ownerName} ${item.ownerUsername} ${item.vehiclePlate} ${item.routeDesc} ${item.merchant} ${item.invoiceNo}`
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [categoryFilter, data, driverFilter, keyword, statusFilter]);

  useEffect(() => {
    if (filteredItems.length === 0) {
      if (selectedId !== null) setSelectedId(null);
      return;
    }
    if (!selectedId || !filteredItems.some((item) => item.id === selectedId)) {
      setSelectedId(filteredItems[0].id);
    }
  }, [filteredItems, selectedId]);

  const selected = useMemo(() => {
    if (filteredItems.length === 0) return null;
    return filteredItems.find((item) => item.id === selectedId) ?? filteredItems[0];
  }, [filteredItems, selectedId]);

  const isRejectingSelected = Boolean(
    selected && selected.status === "submitted" && rejectDraft?.recordId === selected.id,
  );
  const activeRejectReason = isRejectingSelected && rejectDraft ? rejectDraft.reason : "";

  useEffect(() => {
    if (!rejectDraft) return;
    const target = filteredItems.find((item) => item.id === rejectDraft.recordId);
    if (!target || target.status !== "submitted" || selected?.id !== rejectDraft.recordId) {
      setRejectDraft(null);
    }
  }, [filteredItems, rejectDraft, selected?.id]);

  useEffect(() => {
    if (!lightbox) return;
    const record = filteredItems.find((item) => item.id === lightbox.recordId);
    if (!record || record.attachments.length === 0) {
      setLightbox(null);
      return;
    }
    const currentAttachment = lightbox.attachments[lightbox.index];
    const sameAttachments = record.attachments.length === lightbox.attachments.length &&
      record.attachments.every((file, idx) => file.id === lightbox.attachments[idx]?.id);
    if (
      !currentAttachment ||
      !sameAttachments ||
      !record.attachments.some((file) => file.id === currentAttachment.id)
    ) {
      setLightbox(null);
    }
  }, [filteredItems, lightbox]);

  async function handleManualRefresh() {
    setActionError("");
    const ok = await refreshManual();
    if (ok) {
      setPostWriteRefreshError("");
    }
  }

  async function handleReview(decision: ReviewDecision) {
    if (!selected || submitting) return;
    const reason = decision === "reject" ? activeRejectReason.trim() : "";
    if (decision === "reject") {
      if (selected.status !== "submitted" || rejectDraft?.recordId !== selected.id) {
        setRejectDraft(null);
        return;
      }
      if (!reason) {
        setActionError("请填写具体的驳回原因，方便司机核对并补传票据。");
        return;
      }
    }

    setSubmitting(true);
    setActionError("");
    setPostWriteRefreshError("");
    let updatedId = selected.id;
    try {
      const updated = await reviewReimbursement(selected.id, decision, reason);
      updatedId = updated.id;
      setSelectedId(updatedId);
      setRejectDraft(null);
    } catch (cause) {
      if (isConflictOrNotFound(cause)) {
        setRejectDraft(null);
        setActionError("该报销单可能已被撤回或已审核，正在刷新队列。");
        void refreshManual();
      } else {
        setActionError(describeError(cause));
      }
      setSubmitting(false);
      return;
    }

    try {
      const refreshed = await refreshAfterWrite();
      if (refreshed) {
        const toastText = decision === "approve"
          ? "已审核通过，可随时标记打款。"
          : decision === "reject"
          ? "已驳回该报销单，司机端现已可见驳回原因。"
          : "已标记为打款结算，双端状态已同步。";
        onNotify(toastText);
      } else {
        setPostWriteRefreshError("操作已保存，但刷新队列失败，请点击重试。");
      }
    } finally {
      setSubmitting(false);
    }
  }

  const summary = data?.summary;
  const breakdown = useMemo(
    () => (data?.categoryBreakdown ?? []).filter((item) => item.amountCents > 0),
    [data],
  );
  const breakdownTotal = breakdown.reduce((sum, item) => sum + item.amountCents, 0);

  return (
    <div>
      <div className="workspace-head">
        <div>
          <h2>财务审核工作台</h2>
          <p>一屏对照报销明细与高清票据原图，审批结果实时回传司机端。</p>
        </div>
        <button
          type="button"
          className="btn"
          disabled={syncing}
          onClick={() => void handleManualRefresh()}
        >
          {syncing ? "刷新中…" : "刷新队列"}
        </button>
      </div>

      {actionError && (
        <p className="error" role="alert" style={{ marginBottom: 16 }}>
          {actionError}
        </p>
      )}

      {postWriteRefreshError
        ? (
          <div className="sync-banner" role="alert">
            <div className="sync-banner-text">
              <AlertIcon size={17} />
              <span>{postWriteRefreshError}</span>
            </div>
            <button
              type="button"
              className="btn sm"
              disabled={syncing}
              onClick={() => void handleManualRefresh()}
            >
              {syncing ? "刷新中…" : "重试刷新"}
            </button>
          </div>
        )
        : syncError && (
          <div className="sync-banner" role="alert">
            <div className="sync-banner-text">
              <AlertIcon size={17} />
              <span>同步失败：{syncError}（当前保留上次已加载的队列）</span>
            </div>
            <button
              type="button"
              className="btn sm"
              disabled={syncing}
              onClick={() => void handleManualRefresh()}
            >
              {syncing ? "刷新中…" : "重试刷新"}
            </button>
          </div>
        )}

      {summary && (
        <section className="kpi-grid" aria-label="车队报销总览">
          <div className="kpi-card">
            <div className="kpi-top">
              <span className="kpi-label">
                <span className="kpi-dot" style={{ background: "#d4880f" }} />
                待审核单据
              </span>
              <span className="kpi-meta-tag">优先处理</span>
            </div>
            <div className="kpi-value num">{summary.submittedCount} 笔</div>
            <div className="kpi-sub num">待审金额 {formatYuan(summary.submittedCents)}</div>
          </div>

          <div className="kpi-card">
            <div className="kpi-top">
              <span className="kpi-label">
                <span className="kpi-dot" style={{ background: "#124844" }} />
                车队报销总额
              </span>
              <span className="kpi-meta-tag num">{summary.totalCount} 笔</span>
            </div>
            <div className="kpi-value num">{formatYuan(summary.totalCents)}</div>
            <div className="kpi-sub">覆盖全部已提交运输单据</div>
          </div>

          <div className="kpi-card">
            <div className="kpi-top">
              <span className="kpi-label">
                <span className="kpi-dot" style={{ background: "#16804d" }} />
                已通过待打款
              </span>
              <span className="kpi-meta-tag num">{summary.approvedCount} 笔</span>
            </div>
            <div className="kpi-value num">{formatYuan(summary.approvedCents)}</div>
            <div className="kpi-sub">核准后可一键确认打款</div>
          </div>

          <div className="kpi-card">
            <div className="kpi-top">
              <span className="kpi-label">
                <span className="kpi-dot" style={{ background: "#1a6aa8" }} />
                已完成打款
              </span>
              <span className="kpi-meta-tag num">{summary.paidCount} 笔</span>
            </div>
            <div className="kpi-value num">{formatYuan(summary.paidCents)}</div>
            <div className="kpi-sub">另有 {summary.rejectedCount} 笔已驳回待司机重提</div>
          </div>
        </section>
      )}

      {breakdown.length > 0 && breakdownTotal > 0 && (
        <section className="breakdown-card" aria-label="车队费用构成">
          <div className="breakdown-header">
            <h3>车队费用类型构成展示</h3>
            <span className="muted num" style={{ fontSize: "0.84rem" }}>
              总计 {formatYuan(breakdownTotal)}
            </span>
          </div>
          <div className="breakdown-bar">
            {breakdown.map((entry) => (
              <div
                key={entry.category}
                className="breakdown-seg"
                title={`${CATEGORY_META[entry.category].label} ${formatYuan(entry.amountCents)}`}
                style={{
                  width: `${breakdownTotal > 0 ? (entry.amountCents / breakdownTotal) * 100 : 0}%`,
                  background: CATEGORY_META[entry.category].color,
                }}
              />
            ))}
          </div>
          <div className="breakdown-legend">
            {breakdown.map((entry) => {
              const pct = breakdownTotal > 0
                ? ((entry.amountCents / breakdownTotal) * 100).toFixed(2)
                : "0.00";
              return (
                <span className="legend-item num" key={entry.category}>
                  <span
                    className="legend-dot"
                    style={{ background: CATEGORY_META[entry.category].color }}
                  />
                  <span>{CATEGORY_META[entry.category].label}</span>
                  <strong>{formatYuan(entry.amountCents)}</strong>
                  <span className="muted">({pct}% · {entry.count}笔)</span>
                </span>
              );
            })}
          </div>
        </section>
      )}

      <div className="toolbar">
        <div className="pill-tabs" role="tablist" aria-label="按审批状态筛选">
          {([
            ["all", "全部单据", summary?.totalCount ?? 0],
            ["submitted", "待审核", summary?.submittedCount ?? 0],
            ["approved", "已通过", summary?.approvedCount ?? 0],
            ["rejected", "已驳回", summary?.rejectedCount ?? 0],
            ["paid", "已打款", summary?.paidCount ?? 0],
          ] as const).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={statusFilter === key}
              className={`pill-tab ${statusFilter === key ? "active" : ""}`}
              onClick={() => setStatusFilter(key)}
            >
              <span>{label}</span>
              <span className="pill-count num">{count}</span>
            </button>
          ))}
        </div>

        <div className="toolbar-filters">
          <select
            className="filter-select"
            aria-label="按司机筛选"
            value={driverFilter}
            onChange={(event) => setDriverFilter(event.target.value)}
          >
            <option value="all">全部司机</option>
            {(data?.drivers ?? []).map((driver) => (
              <option key={driver.subject} value={driver.subject}>
                {driver.displayName} ({driver.username})
              </option>
            ))}
          </select>

          <select
            className="filter-select"
            aria-label="按费用类型筛选"
            value={categoryFilter}
            onChange={(event) =>
              setCategoryFilter(event.target.value as "all" | ReimbursementCategory)}
          >
            <option value="all">全部类型</option>
            {REIMBURSEMENT_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>{CATEGORY_META[cat].label}</option>
            ))}
          </select>

          <input
            type="search"
            className="search-input"
            placeholder="搜司机 / 车牌 / 票号…"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
        </div>
      </div>

      {loading
        ? (
          <div className="panel empty-state">
            <p role="status">正在加载审核队列…</p>
          </div>
        )
        : filteredItems.length === 0
        ? (
          <div className="panel empty-state">
            <ReceiptIcon size={32} />
            <strong>当前筛选条件下没有待处理的报销单</strong>
            <p className="muted" style={{ fontSize: "0.88rem" }}>可切换顶部筛选标签查看其他状态单据。</p>
          </div>
        )
        : (
          <div className="finance-split">
            <div className="queue-pane" aria-label="报销单列表">
              <div className="queue-pane-head">
                <span>单据队列</span>
                <span className="num">{filteredItems.length} 笔</span>
              </div>
              <div className="queue-list">
                {filteredItems.map((item) => {
                  const cat = CATEGORY_META[item.category];
                  const st = STATUS_META[item.status];
                  const active = selected?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`queue-item ${active ? "selected" : ""}`}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <div className="queue-item-top">
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span
                            className="legend-dot"
                            style={{ background: cat.color, width: 10, height: 10 }}
                          />
                          <strong style={{ fontSize: "0.94rem" }}>
                            {cat.label} · {item.ownerName}
                          </strong>
                        </div>
                        <span className={st.badgeClass}>{st.label}</span>
                      </div>

                      <div className="queue-item-top">
                        <span className="queue-item-route">
                          {item.vehiclePlate || "未填车牌"}
                          {item.routeDesc ? ` · ${item.routeDesc}` : ""}
                        </span>
                        <span className="queue-item-amount num">{formatYuan(item.amountCents)}</span>
                      </div>

                      <div className="queue-item-sub">
                        <span className="num">{item.expenseDate} · {item.attachments.length} 张票据</span>
                        {item.duplicateWarning && (
                          <span className="badge badge-warn" style={{ padding: "1px 7px", fontSize: "0.72rem" }}>
                            疑似重复
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {selected && (
              <section className="detail-pane" aria-label="报销单详情与审核">
                <div className="detail-head">
                  <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                    <div
                      className="cat-icon"
                      style={{
                        color: CATEGORY_META[selected.category].color,
                        background: CATEGORY_META[selected.category].bg,
                        width: 48,
                        height: 48,
                      }}
                    >
                      <CategoryIcon category={selected.category} size={23} />
                    </div>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <h3 style={{ fontSize: "1.2rem" }}>
                          {CATEGORY_META[selected.category].label}
                        </h3>
                        <span className={STATUS_META[selected.status].badgeClass}>
                          {STATUS_META[selected.status].label}
                        </span>
                      </div>
                      <p className="muted" style={{ fontSize: "0.86rem", marginTop: 2 }}>
                        提交人：{selected.ownerName}（{selected.ownerUsername}） · 消费日期：
                        <span className="num">{selected.expenseDate}</span>
                      </p>
                    </div>
                  </div>

                  <div style={{ textAlign: "right" }}>
                    <div className="detail-amount num">{formatYuan(selected.amountCents)}</div>
                    <div className="muted num" style={{ fontSize: "0.8rem" }}>
                      提交于 {formatDateTime(selected.submittedAt)}
                    </div>
                  </div>
                </div>

                {selected.duplicateWarning && (
                  <div className="warning-banner" style={{ marginTop: 14 }}>
                    <AlertIcon size={18} />
                    <span>
                      <strong>风险提醒：</strong>
                      {selected.duplicateWarning}，请重点核对下方票据原件。
                    </span>
                  </div>
                )}

                {selected.status === "rejected" && selected.rejectReason && (
                  <div className="reject-callout">
                    <AlertIcon size={17} />
                    <span>
                      <strong>已驳回原因：</strong>
                      {selected.rejectReason}
                    </span>
                  </div>
                )}

                <div className="detail-grid">
                  <div className="detail-kv">
                    <span>车牌号</span>
                    <strong>{selected.vehiclePlate || "未填写"}</strong>
                  </div>
                  <div className="detail-kv">
                    <span>发票号 / 凭证号</span>
                    <strong className="num">{selected.invoiceNo || "未填写"}</strong>
                  </div>
                  <div className="detail-kv">
                    <span>商户 / 开票方</span>
                    <strong>{selected.merchant || "未填写"}</strong>
                  </div>
                  <div className="detail-kv">
                    <span>行程 / 线路说明</span>
                    <strong>{selected.routeDesc || "未填写"}</strong>
                  </div>
                  {selected.notes && (
                    <div className="detail-kv" style={{ gridColumn: "1 / -1" }}>
                      <span>司机补充备注</span>
                      <strong>{selected.notes}</strong>
                    </div>
                  )}
                </div>

                <div className="detail-section">
                  <h4>票据原件预览（点击查看大图）</h4>
                  {selected.attachments.length > 0
                    ? (
                      <div className="receipt-gallery">
                        {selected.attachments.map((file, idx) => (
                          <button
                            key={file.id}
                            type="button"
                            className="receipt-card"
                            onClick={() =>
                              setLightbox({
                                recordId: selected.id,
                                attachments: selected.attachments,
                                index: idx,
                              })}
                          >
                            <img src={attachmentUrl(file.id)} alt={file.filename} />
                            <div className="receipt-card-cap">{file.filename}</div>
                          </button>
                        ))}
                      </div>
                    )
                    : (
                      <p className="muted" style={{ fontSize: "0.88rem" }}>
                        该报销单未附带票据图片，请视情况驳回要求司机补传。
                      </p>
                    )}
                </div>

                {selected.status === "submitted" && (
                  <div className="review-box">
                    <div style={{ fontWeight: 600, fontSize: "0.94rem" }}>财务审核操作</div>
                    {!isRejectingSelected
                      ? (
                        <div className="action-row">
                          <button
                            type="button"
                            className="btn primary"
                            disabled={submitting}
                            onClick={() => handleReview("approve")}
                          >
                            <CheckCircleIcon size={16} />
                            <span>{submitting ? "处理中…" : "审核通过"}</span>
                          </button>
                          <button
                            type="button"
                            className="btn danger"
                            disabled={submitting}
                            onClick={() => {
                              setActionError("");
                              setRejectDraft({ recordId: selected.id, reason: "" });
                            }}
                          >
                            驳回并填写原因
                          </button>
                        </div>
                      )
                      : (
                        <div className="form" style={{ marginTop: 0 }}>
                          <div className="field">
                            <label className="field-label" htmlFor="reject-reason-input">
                              驳回原因（将直接展示给司机端）*
                            </label>
                            <textarea
                              id="reject-reason-input"
                              rows={2}
                              maxLength={300}
                              placeholder="例如：票据金额区域模糊，或发票号与历史记录重复，请重新上传清晰原件"
                              value={activeRejectReason}
                              onChange={(event) =>
                                setRejectDraft({
                                  recordId: selected.id,
                                  reason: event.target.value,
                                })}
                              autoFocus
                            />
                          </div>
                          <div className="action-row">
                            <button
                              type="button"
                              className="btn danger-solid"
                              disabled={submitting}
                              onClick={() => handleReview("reject")}
                            >
                              {submitting ? "提交中…" : "确认驳回"}
                            </button>
                            <button
                              type="button"
                              className="btn"
                              disabled={submitting}
                              onClick={() => setRejectDraft(null)}
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      )}
                  </div>
                )}

                {selected.status === "approved" && (
                  <div className="review-box">
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                      <div>
                        <strong style={{ fontSize: "0.94rem" }}>该单据已审核通过，等待打款</strong>
                        <p className="muted" style={{ fontSize: "0.84rem" }}>
                          完成对公或银行卡转账后，点击右侧按钮同步至司机端。
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn blue-solid"
                        disabled={submitting}
                        onClick={() => handleReview("mark_paid")}
                      >
                        {submitting ? "确认中…" : "标记已打款结算"}
                      </button>
                    </div>
                  </div>
                )}

                <div className="detail-section">
                  <h4>审批流转时间轴</h4>
                  <ul className="timeline">
                    {selected.logs.map((log) => (
                      <li className="timeline-item" key={log.id}>
                        <div>
                          <strong>{ACTION_LABEL[log.action]}</strong> · {log.actorName}
                          {log.comment ? `：${log.comment}` : ""}
                        </div>
                        <div className="timeline-meta num">{formatDateTime(log.createdAt)}</div>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}
          </div>
        )}

      {lightbox && (
        <ImageLightbox
          attachments={lightbox.attachments}
          index={lightbox.index}
          onChangeIndex={(nextIndex) =>
            setLightbox((prev) => (prev ? { ...prev, index: nextIndex } : null))}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
