import { useEffect, useMemo, useState } from "react";
import {
  REIMBURSEMENT_CATEGORIES,
  type ReimbursementCategory,
  type ReimbursementStatus,
} from "../../backend/reimbursement_rules.ts";
import {
  type Attachment,
  attachmentUrl,
  deleteReimbursement,
  describeError,
  isConflictOrNotFound,
  type ReimbursementRecord,
  withdrawReimbursement,
} from "./api.ts";
import {
  AlertIcon,
  CategoryIcon,
  PlusIcon,
  ReceiptIcon,
  SparkleIcon,
  TruckIcon,
} from "./icons.tsx";
import { ImageLightbox } from "./ImageLightbox.tsx";
import {
  ACTION_LABEL,
  CATEGORY_META,
  DRIVER_QUICK_PRESETS,
  formatDateTime,
  formatYuan,
  type ReimbursementPrefill,
  STATUS_META,
  todayIso,
} from "./reimbursementMeta.ts";
import { ReimbursementModal } from "./ReimbursementModal.tsx";
import { useReimbursementSync } from "./useReimbursementSync.ts";

type StatusFilter = "all" | ReimbursementStatus;
type ViewMode = "cards" | "ledger";

function renderStatusStepper(status: ReimbursementStatus) {
  const steps: {
    key: string;
    label: string;
    state: "done" | "active" | "error-step" | "pending";
  }[] = [
    {
      key: "create",
      label: status === "draft" ? "草稿暂存" : "已提交报销",
      state: status === "draft" ? "active" : "done",
    },
    {
      key: "review",
      label: "财务核验",
      state: status === "draft"
        ? "pending"
        : status === "submitted"
        ? "active"
        : status === "rejected"
        ? "error-step"
        : "done",
    },
    {
      key: "decision",
      label: status === "rejected" ? "已驳回待修改" : "审核通过",
      state: status === "rejected"
        ? "error-step"
        : status === "approved" || status === "paid"
        ? "done"
        : "pending",
    },
    {
      key: "paid",
      label: status === "paid" ? "已打款到账" : "等待打款",
      state: status === "paid" ? "done" : status === "approved" ? "active" : "pending",
    },
  ];

  return (
    <div className="step-track" aria-label="报销进度">
      {steps.map((step, idx) => (
        <div key={step.key} className={`step-node ${step.state === "pending" ? "" : step.state}`}>
          <span className="step-dot">
            {step.state === "done" ? "✓" : step.state === "error-step" ? "!" : idx + 1}
          </span>
          <span>{step.label}</span>
        </div>
      ))}
    </div>
  );
}

export function DriverWorkspace({
  displayName,
  onNotify,
}: {
  displayName: string;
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
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<"all" | ReimbursementCategory>("all");
  const [monthFilter, setMonthFilter] = useState<string>("all");
  const [keyword, setKeyword] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("cards");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ReimbursementRecord | null>(null);
  const [prefill, setPrefill] = useState<ReimbursementPrefill | null>(null);
  const [lightbox, setLightbox] = useState<
    { recordId: string | null; attachments: Attachment[]; index: number } | null
  >(null);

  useEffect(() => {
    if (data && !syncError) {
      setPostWriteRefreshError("");
    }
  }, [data, syncError]);

  const allItems = useMemo(() => data?.items ?? [], [data]);

  const primaryPlate = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of allItems) {
      const plate = item.vehiclePlate.trim();
      if (!plate) continue;
      counts.set(plate, (counts.get(plate) ?? 0) + 1);
    }
    let best = "";
    let max = 0;
    for (const [plate, count] of counts) {
      if (count > max) {
        best = plate;
        max = count;
      }
    }
    return best || "未绑定默认车牌";
  }, [allItems]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const item of allItems) {
      if (item.expenseDate && item.expenseDate.length >= 7) {
        set.add(item.expenseDate.slice(0, 7));
      }
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [allItems]);

  const rejectedItems = useMemo(
    () => allItems.filter((item) => item.status === "rejected"),
    [allItems],
  );

  const filteredItems = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return allItems.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (monthFilter !== "all" && !item.expenseDate.startsWith(monthFilter)) return false;
      if (q) {
        const hay =
          `${item.vehiclePlate} ${item.routeDesc} ${item.merchant} ${item.invoiceNo} ${item.notes}`
            .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allItems, categoryFilter, keyword, monthFilter, statusFilter]);

  const filteredTotalCents = useMemo(
    () => filteredItems.reduce((sum, item) => sum + item.amountCents, 0),
    [filteredItems],
  );

  useEffect(() => {
    if (!lightbox || lightbox.recordId === null) return;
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

  function openNewModal(nextPrefill: ReimbursementPrefill | null = null) {
    setEditing(null);
    setPrefill(nextPrefill);
    setModalOpen(true);
  }

  function openDuplicateFromRecord(record: ReimbursementRecord) {
    openNewModal({
      title: `再来一笔 · ${CATEGORY_META[record.category].label}`,
      category: record.category,
      expenseDate: todayIso(),
      vehiclePlate: record.vehiclePlate,
      routeDesc: record.routeDesc,
      merchant: record.merchant,
      notes: record.notes,
    });
  }

  async function handleManualRefresh() {
    setActionError("");
    const ok = await refreshManual();
    if (ok) {
      setPostWriteRefreshError("");
    }
  }

  async function handleWithdraw(record: ReimbursementRecord) {
    setBusyId(record.id);
    setActionError("");
    setPostWriteRefreshError("");
    try {
      await withdrawReimbursement(record.id);
    } catch (cause) {
      if (isConflictOrNotFound(cause)) {
        setActionError("该报销单状态已变更，已自动刷新最新数据。");
        void refreshManual();
      } else {
        setActionError(describeError(cause));
      }
      setBusyId(null);
      return;
    }

    try {
      const refreshed = await refreshAfterWrite();
      if (refreshed) {
        onNotify("已将报销单撤回至草稿，可随时修改重新提交。");
      } else {
        setPostWriteRefreshError("操作已保存，但刷新列表失败，请点击重试。");
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(record: ReimbursementRecord) {
    setBusyId(record.id);
    setActionError("");
    setPostWriteRefreshError("");
    try {
      await deleteReimbursement(record.id);
    } catch (cause) {
      if (isConflictOrNotFound(cause)) {
        setActionError("该报销单状态已变更，已自动刷新最新数据。");
        void refreshManual();
      } else {
        setActionError(describeError(cause));
      }
      setBusyId(null);
      return;
    }

    try {
      const refreshed = await refreshAfterWrite();
      if (refreshed) {
        onNotify("草稿已删除。");
      } else {
        setPostWriteRefreshError("操作已保存，但刷新列表失败，请点击重试。");
      }
    } finally {
      setBusyId(null);
    }
  }

  const summary = data?.summary;
  const pendingReimburseCents = (summary?.submittedCents ?? 0) + (summary?.approvedCents ?? 0);
  const breakdown = useMemo(
    () => (data?.categoryBreakdown ?? []).filter((item) => item.amountCents > 0),
    [data],
  );
  const breakdownTotal = breakdown.reduce((sum, item) => sum + item.amountCents, 0);

  return (
    <div>
      <section className="driver-hero" aria-label="司机工作台概览">
        <div className="driver-hero-main">
          <h2>你好，{displayName}</h2>
          <div className="driver-hero-chips">
            <span className="hero-chip">
              <TruckIcon size={14} />
              <span>常用车辆 {primaryPlate}</span>
            </span>
            {summary && (
              <>
                <span className="hero-meta-sep" aria-hidden="true">·</span>
                <span className="hero-chip num">
                  待回款垫资 <strong>{formatYuan(pendingReimburseCents)}</strong>
                </span>
              </>
            )}
            <span className="hero-meta-sep" aria-hidden="true">·</span>
            <span className="hero-chip num">历史记录 {allItems.length} 笔</span>
          </div>
        </div>

        <div className="driver-hero-actions">
          <button
            type="button"
            className="btn hero-secondary"
            onClick={() => openNewModal({ title: "一句话 AI 极速记账", initialAiMode: "text" })}
          >
            <SparkleIcon size={15} />
            <span>一句话记账</span>
          </button>
          <button
            type="button"
            className="btn hero-primary"
            onClick={() => openNewModal({ initialAiMode: "image" })}
          >
            <PlusIcon size={17} />
            <span>拍照 / 新建报销单</span>
          </button>
        </div>
      </section>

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
              <span>同步失败：{syncError}（当前保留上次已加载的数据）</span>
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

      {rejectedItems.length > 0 && (
        <section className="todo-banner" role="alert">
          <div className="todo-banner-text">
            <AlertIcon size={18} />
            <span>
              <strong>你有 {rejectedItems.length} 笔报销单被财务退回修改：</strong>
              {CATEGORY_META[rejectedItems[0].category].label}（
              <span className="num">{formatYuan(rejectedItems[0].amountCents)}</span>）
              {rejectedItems[0].rejectReason ? ` — ${rejectedItems[0].rejectReason}` : ""}
            </span>
          </div>
          <button
            type="button"
            className="btn sm danger-solid"
            onClick={() => {
              setPrefill(null);
              setEditing(rejectedItems[0]);
              setModalOpen(true);
            }}
          >
            立即修改重提
          </button>
        </section>
      )}

      <section className="quick-presets-card" aria-label="高频报销快捷预设">
        <div className="section-head-row">
          <div>
            <h3>高频运输报销 · 一键预设发起</h3>
          </div>
          <span className="muted" style={{ fontSize: "0.82rem" }}>
            点击常用场景自动预填类型、参考金额与商户，少打字更省心
          </span>
        </div>
        <div className="preset-grid">
          {DRIVER_QUICK_PRESETS.map((preset) => {
            const cat = CATEGORY_META[preset.category];
            return (
              <button
                key={preset.id}
                type="button"
                className="preset-tile"
                onClick={() =>
                  openNewModal({
                    ...preset.prefill,
                    vehiclePlate: primaryPlate !== "未绑定默认车牌" ? primaryPlate : undefined,
                  })}
              >
                <div className="preset-tile-top">
                  <span
                    className="preset-tile-icon"
                    style={{ color: cat.color, background: cat.bg }}
                  >
                    <CategoryIcon category={preset.category} size={18} />
                  </span>
                  <span className="preset-badge num">{preset.badge}</span>
                </div>
                <div>
                  <strong>{preset.title}</strong>
                  <span>{preset.subtitle}</span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {summary && (
        <section className="kpi-grid" aria-label="个人报销概览">
          <div className="kpi-card">
            <div className="kpi-top">
              <span className="kpi-label">
                <span className="kpi-dot" style={{ background: "#124844" }} />
                累计申报总额
              </span>
              <span className="kpi-meta-tag">不含草稿</span>
            </div>
            <div className="kpi-value num">{formatYuan(summary.totalCents)}</div>
            <div className="kpi-sub">共 {summary.totalCount - summary.draftCount} 笔已提交记录</div>
          </div>

          <div className="kpi-card">
            <div className="kpi-top">
              <span className="kpi-label">
                <span className="kpi-dot" style={{ background: "#d4880f" }} />
                财务审核中
              </span>
              <span className="kpi-meta-tag num">{summary.submittedCount} 笔</span>
            </div>
            <div className="kpi-value num">{formatYuan(summary.submittedCents)}</div>
            <div className="kpi-sub">等待财务核验票据</div>
          </div>

          <div className="kpi-card">
            <div className="kpi-top">
              <span className="kpi-label">
                <span className="kpi-dot" style={{ background: "#c8384b" }} />
                需修改（已驳回）
              </span>
              <span className="kpi-meta-tag num">{summary.rejectedCount} 笔</span>
            </div>
            <div className="kpi-value num">{formatYuan(summary.rejectedCents)}</div>
            <div className="kpi-sub">
              {summary.rejectedCount > 0 ? "修改补图后可重新提交" : "当前无待修改单据"}
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-top">
              <span className="kpi-label">
                <span className="kpi-dot" style={{ background: "#1b6ca8" }} />
                已打款到账
              </span>
              <span className="kpi-meta-tag num">{summary.paidCount} 笔</span>
            </div>
            <div className="kpi-value num">{formatYuan(summary.paidCents)}</div>
            <div className="kpi-sub">
              另有 {summary.approvedCount} 笔已通过待打款（{formatYuan(summary.approvedCents)}）
            </div>
          </div>
        </section>
      )}

      {breakdown.length > 0 && breakdownTotal > 0 && (
        <section className="breakdown-card" aria-label="我的费用构成">
          <div className="breakdown-header">
            <h3>我的历史费用构成</h3>
            <span className="muted num" style={{ fontSize: "0.84rem" }}>
              非草稿合计 {formatYuan(breakdownTotal)}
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
                  <span className="muted">({pct}%)</span>
                </span>
              );
            })}
          </div>
        </section>
      )}

      <div className="section-head-row" style={{ marginTop: 22 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
          <h3>我的报销历史记录</h3>
          <span className="muted num" style={{ fontSize: "0.84rem" }}>
            当前筛选 {filteredItems.length} 笔 · 合计 {formatYuan(filteredTotalCents)}
          </span>
        </div>
        <div className="action-row">
          <button
            type="button"
            className="btn sm"
            disabled={syncing}
            onClick={() => void handleManualRefresh()}
          >
            {syncing ? "刷新中…" : "刷新列表"}
          </button>
          <div className="view-switch" role="tablist" aria-label="切换历史记录视图">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "cards"}
              className={viewMode === "cards" ? "active" : ""}
              onClick={() => setViewMode("cards")}
            >
              卡片视图
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "ledger"}
              className={viewMode === "ledger" ? "active" : ""}
              onClick={() => setViewMode("ledger")}
            >
              历史账本
            </button>
          </div>
        </div>
      </div>

      <div className="toolbar">
        <div className="pill-tabs" role="tablist" aria-label="按状态筛选">
          {([
            ["all", "全部", summary?.totalCount ?? 0],
            ["submitted", "待审核", summary?.submittedCount ?? 0],
            ["rejected", "已驳回", summary?.rejectedCount ?? 0],
            ["approved", "已通过", summary?.approvedCount ?? 0],
            ["paid", "已打款", summary?.paidCount ?? 0],
            ["draft", "草稿", summary?.draftCount ?? 0],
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
            aria-label="按月份筛选历史记录"
            value={monthFilter}
            onChange={(event) => setMonthFilter(event.target.value)}
          >
            <option value="all">全部月份</option>
            {availableMonths.map((month) => (
              <option key={month} value={month}>{month} 月</option>
            ))}
          </select>
          <select
            className="filter-select"
            aria-label="按费用类型筛选"
            value={categoryFilter}
            onChange={(event) =>
              setCategoryFilter(event.target.value as "all" | ReimbursementCategory)}
          >
            <option value="all">全部费用类型</option>
            {REIMBURSEMENT_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>{CATEGORY_META[cat].label}</option>
            ))}
          </select>
          <input
            type="search"
            className="search-input"
            placeholder="搜车牌 / 路线 / 商户 / 票号…"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
        </div>
      </div>

      {loading
        ? (
          <div className="panel empty-state">
            <p role="status">正在加载历史报销单…</p>
          </div>
        )
        : filteredItems.length === 0
        ? (
          <div className="panel empty-state">
            <ReceiptIcon size={32} />
            <strong>暂无符合条件的历史记录</strong>
            <p className="muted" style={{ fontSize: "0.88rem" }}>
              可以调整筛选条件，或点击上方「快捷报销预设」快速录入一笔新费用。
            </p>
          </div>
        )
        : viewMode === "ledger"
        ? (
          <div className="ledger-wrap">
            <table className="ledger-table">
              <thead>
                <tr>
                  <th>消费日期</th>
                  <th>费用类型与线路</th>
                  <th>车牌 / 票号</th>
                  <th>票据</th>
                  <th>金额</th>
                  <th>状态与到账时间</th>
                  <th style={{ textAlign: "right" }}>快捷操作</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  const cat = CATEGORY_META[item.category];
                  const st = STATUS_META[item.status];
                  return (
                    <tr key={item.id}>
                      <td className="num" style={{ whiteSpace: "nowrap" }}>{item.expenseDate}</td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span
                            className="legend-dot"
                            style={{ background: cat.color, flexShrink: 0 }}
                          />
                          <div>
                            <strong>{cat.label}</strong>
                            {item.routeDesc && (
                              <div className="muted" style={{ fontSize: "0.8rem" }}>
                                {item.routeDesc}
                              </div>
                            )}
                            {item.merchant && (
                              <div style={{ fontSize: "0.78rem", color: "var(--subtle)" }}>
                                {item.merchant}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        {item.vehiclePlate && <span className="plate-tag">{item.vehiclePlate}</span>}
                        {item.invoiceNo && (
                          <div className="num muted" style={{ fontSize: "0.78rem", marginTop: 3 }}>
                            {item.invoiceNo}
                          </div>
                        )}
                      </td>
                      <td>
                        {item.attachments.length > 0
                          ? (
                            <button
                              type="button"
                              className="btn sm"
                              onClick={() =>
                                setLightbox({
                                  recordId: item.id,
                                  attachments: item.attachments,
                                  index: 0,
                                })}
                            >
                              看票 ({item.attachments.length})
                            </button>
                          )
                          : <span className="muted" style={{ fontSize: "0.8rem" }}>无</span>}
                      </td>
                      <td className="num" style={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                        {formatYuan(item.amountCents)}
                      </td>
                      <td>
                        <span className={st.badgeClass}>{st.label}</span>
                        <div className="num muted" style={{ fontSize: "0.76rem", marginTop: 3 }}>
                          {item.paidAt
                            ? `打款 ${formatDateTime(item.paidAt)}`
                            : item.reviewedAt
                            ? `审核 ${formatDateTime(item.reviewedAt)}`
                            : item.submittedAt
                            ? `提交 ${formatDateTime(item.submittedAt)}`
                            : "尚未提交"}
                        </div>
                      </td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        <div className="action-row" style={{ justifyContent: "flex-end" }}>
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => {
                              setViewMode("cards");
                              setExpandedId(item.id);
                            }}
                          >
                            看流转
                          </button>
                          <button
                            type="button"
                            className="btn sm"
                            onClick={() => openDuplicateFromRecord(item)}
                          >
                            再来一笔
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
        : (
          <div className="claim-list">
            {filteredItems.map((item) => {
              const cat = CATEGORY_META[item.category];
              const st = STATUS_META[item.status];
              const expanded = expandedId === item.id;
              const isBusy = busyId === item.id;

              return (
                <article className="claim-card" key={item.id}>
                  <div className="claim-card-main">
                    <div className="claim-card-left">
                      <div
                        className="cat-icon"
                        style={{ color: cat.color, background: cat.bg }}
                      >
                        <CategoryIcon category={item.category} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div className="claim-title-row">
                          <span className="claim-title">{cat.label}</span>
                          {item.vehiclePlate && (
                            <span className="plate-tag">{item.vehiclePlate}</span>
                          )}
                          {item.routeDesc && (
                            <span style={{ color: "#324c55", fontSize: "0.92rem" }}>
                              {item.routeDesc}
                            </span>
                          )}
                        </div>
                        <div className="claim-meta">
                          <span className="num">{item.expenseDate}</span>
                          {item.merchant && <span>{item.merchant}</span>}
                          {item.invoiceNo && <span className="num">票号：{item.invoiceNo}</span>}
                          <span>票据：{item.attachments.length} 张</span>
                        </div>
                      </div>
                    </div>

                    <div className="claim-card-right">
                      <div className="claim-amount num">{formatYuan(item.amountCents)}</div>
                      <div
                        style={{
                          display: "flex",
                          gap: 6,
                          justifyContent: "flex-end",
                          flexWrap: "wrap",
                        }}
                      >
                        {item.duplicateWarning && (
                          <span className="badge badge-warn" title={item.duplicateWarning}>
                            疑似重复
                          </span>
                        )}
                        <span className={st.badgeClass}>{st.label}</span>
                      </div>
                    </div>
                  </div>

                  {item.status === "rejected" && item.rejectReason && (
                    <div className="reject-callout">
                      <AlertIcon size={17} />
                      <span>
                        <strong>财务驳回原因：</strong>
                        {item.rejectReason}
                      </span>
                    </div>
                  )}

                  <div className="claim-card-footer">
                    <div className="thumb-strip">
                      {item.attachments.length > 0
                        ? item.attachments.map((file, idx) => (
                          <button
                            key={file.id}
                            type="button"
                            className="thumb-btn"
                            title={`预览 ${file.filename}`}
                            onClick={() =>
                              setLightbox({
                                recordId: item.id,
                                attachments: item.attachments,
                                index: idx,
                              })}
                          >
                            <img src={attachmentUrl(file.id)} alt={file.filename} />
                          </button>
                        ))
                        : <span className="muted" style={{ fontSize: "0.82rem" }}>未附票据照片</span>}
                    </div>

                    <div className="action-row">
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => setExpandedId(expanded ? null : item.id)}
                      >
                        {expanded ? "收起进度" : "进度与历史记录"}
                      </button>

                      {item.status !== "draft" && (
                        <button
                          type="button"
                          className="btn sm"
                          disabled={isBusy}
                          title="复用此单据的车牌、线路与商户快速发起一笔新报销"
                          onClick={() => openDuplicateFromRecord(item)}
                        >
                          再来一笔
                        </button>
                      )}

                      {item.status === "draft" && (
                        <>
                          <button
                            type="button"
                            className="btn sm primary"
                            disabled={isBusy}
                            onClick={() => {
                              setPrefill(null);
                              setEditing(item);
                              setModalOpen(true);
                            }}
                          >
                            编辑 / 提交
                          </button>
                          <button
                            type="button"
                            className="btn sm danger"
                            disabled={isBusy}
                            onClick={() => handleDelete(item)}
                          >
                            删除
                          </button>
                        </>
                      )}

                      {item.status === "submitted" && (
                        <button
                          type="button"
                          className="btn sm"
                          disabled={isBusy}
                          onClick={() => handleWithdraw(item)}
                        >
                          {isBusy ? "撤回中…" : "撤回修改"}
                        </button>
                      )}

                      {item.status === "rejected" && (
                        <button
                          type="button"
                          className="btn sm primary"
                          disabled={isBusy}
                          onClick={() => {
                            setPrefill(null);
                            setEditing(item);
                            setModalOpen(true);
                          }}
                        >
                          修改并重新提交
                        </button>
                      )}
                    </div>
                  </div>

                  {expanded && (
                    <div className="claim-expand">
                      {renderStatusStepper(item.status)}
                      {item.notes && (
                        <p style={{ marginBottom: 12, fontSize: "0.88rem" }}>
                          <strong>备注说明：</strong>
                          {item.notes}
                        </p>
                      )}
                      <div
                        style={{
                          fontSize: "0.84rem",
                          fontWeight: 600,
                          color: "var(--muted)",
                          marginBottom: 8,
                        }}
                      >
                        完整流转记录
                      </div>
                      <ul className="timeline">
                        {item.logs.map((log) => (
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
                  )}
                </article>
              );
            })}
          </div>
        )}

      {modalOpen && (
        <ReimbursementModal
          editing={editing}
          prefill={prefill}
          historyRecords={allItems}
          onClose={() => {
            setModalOpen(false);
            setPrefill(null);
          }}
          onPreviewImages={(attachments, index) =>
            setLightbox({ recordId: null, attachments, index })}
          onSaved={async (_record, submitted) => {
            setModalOpen(false);
            setEditing(null);
            setPrefill(null);
            setActionError("");
            setPostWriteRefreshError("");
            const refreshed = await refreshAfterWrite();
            if (refreshed) {
              onNotify(submitted ? "报销单已提交，财务端现在即可实时审核！" : "报销单草稿已保存。");
            } else {
              setPostWriteRefreshError("操作已保存，但刷新列表失败，请点击重试。");
            }
          }}
        />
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
