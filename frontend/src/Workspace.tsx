import { useCallback, useEffect, useRef, useState } from "react";
import {
  attachmentUrl,
  ConflictError,
  describeError,
  postJson,
  request,
  type Viewer,
} from "./api.ts";
import {
  actions,
  type Claim,
  type Decision,
  kinds,
  states,
  type Status,
} from "../../backend/claim.ts";
import { Editor } from "./Editor.tsx";
const statuses = Object.keys(states) as Status[];
const when = (date: string) => new Date(date).toLocaleString("zh-CN", { hour12: false });
const currency = (n: number) =>
  n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function Badge({ state }: { state: Status }) {
  return <span className={"badge " + state}>{states[state]}</span>;
}
export function Workspace({ viewer }: { viewer: Viewer }) {
  const finance = viewer.role === "admin";
  const [rows, list] = useState<Claim[]>([]);
  const [error, fail] = useState("");
  const [loading, load] = useState(true);
  const [tab, select] = useState<Status | "">(finance ? "pending" : "");
  const [current, open] = useState<Claim>();
  const [editing, edit] = useState(false);
  const [notes, show] = useState(false);
  const [driver, filter] = useState("");
  const [kind, choose] = useState("");
  const [day, pick] = useState("");
  const [submitted, setSubmittedDate] = useState(false);
  const dateLabel = submitted ? "首次提交日" : "费用日期";
  const [riskyOnly, filterRisks] = useState(false);
  const [notice, tell] = useState("");
  const serial = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++serial.current;
    try {
      const data = await request<Claim[]>("/api/claims");
      if (serial.current === n) {
        list(data);
        fail("");
      }
    } catch (e) {
      if (n === serial.current) fail(describeError(e));
    } finally {
      if (n === serial.current) load(false);
    }
  }, []);
  useEffect(() => {
    refresh();
    const refreshVisible = () => {
      if (!document.hidden) refresh();
    };
    const timer = setInterval(refreshVisible, 12000);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      document.removeEventListener("visibilitychange", refreshVisible);
      clearInterval(timer);
      serial.current++;
    };
  }, [refresh]);
  useEffect(() => {
    globalThis.scrollTo(0, 0);
  }, [editing, current, notes]);
  const filtered = rows.filter((r) =>
    (!driver || driver === r.owner) && (!kind || kind === r.kind) &&
    (!day || (submitted ? r.submittedDay : r.day) === day)
  );
  const inTab = filtered.filter((r) => !tab || r.status === tab);
  const risky = inTab.filter((r) => r.risks?.length);
  const scoped = riskyOnly ? filtered.filter((r) => r.risks?.length) : filtered;
  const visible = scoped.filter((r) => !tab || r.status === tab);
  const payable = scoped.filter((r) => r.status === "approved");
  const total = currency(
    payable.reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0) / 100,
  );
  const messages = rows.flatMap((row) =>
    row.history.filter((h) => h.delivered).map((h) => ({
      row,
      h,
    }))
  ).sort((a, b) => Date.parse(b.h.time) - Date.parse(a.h.time));
  const unread = messages.filter((m) => !m.h.seen).length;
  function reset() {
    filterRisks(false);
    filter("");
    choose("");
    pick("");
    setSubmittedDate(false);
  }
  function back() {
    edit(false);
    open(undefined);
    show(false);
    tell("");
    refresh();
  }
  function view(c: Claim) {
    open(c);
    tell("");
    show(false);
    if (!finance && c.history.some((h) => h.delivered && !h.seen)) {
      postJson("/api/claims", { id: c.id, version: c.version, action: "read" }).then(
        refresh,
        (e) => fail(describeError(e)),
      );
    }
  }
  const latest = current ? rows.find((r) => r.id === current.id) : undefined;
  const reopen = latest && current && latest.version !== current.version
    ? () => {
      edit(false);
      view(latest);
    }
    : undefined;
  if (editing) {
    return (
      <div className="driver">
        <Editor
          refresh={refresh}
          reopen={reopen}
          claim={current}
          name={viewer.displayName ?? ""}
          cancel={back}
          done={() => {
            back();
            reset();
            select("");
            tell("报销单已保存，等待财务审核。");
          }}
        />
      </div>
    );
  }
  if (current) {
    return (
      <Detail
        key={current.id + ":" + current.version}
        refresh={refresh}
        reopen={reopen}
        c={latest?.version === current.version ? latest : current}
        rows={rows}
        finance={finance}
        stale={latest?.version !== current.version}
        back={back}
        modify={() => edit(true)}
        finish={(msg) => {
          back();
          tell(msg);
        }}
      />
    );
  }
  return (
    <div className={finance ? "" : "driver"}>
      <div className="row title">
        <h2>{finance ? "报销管理" : notes ? "消息通知" : "我的报销"}</h2>
        {finance ? <button type="button" onClick={refresh}>刷新列表</button> : (
          <button
            type="button"
            onClick={() => {
              show(!notes);
              refresh();
            }}
          >
            {notes ? "返回记录" : "消息" + (unread ? " (" + unread + ")" : "")}
          </button>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && !notes && <p className="notice" role="status">{notice}</p>}
      {notes
        ? (
          <div className="panel">
            {!messages.length && "暂无消息"}
            {messages.map(({ row, h }) => (
              <button
                type="button"
                className="item"
                data-claim={row.id}
                key={row.id + h.version}
                onClick={() => view(row)}
              >
                <b>
                  {!h.seen ? "● " : ""}
                  {actions[h.action]} · {h.snapshot.kind} ¥{h.snapshot.amount}
                </b>
                <span>{h.reason}</span>
                <small>{when(h.time)} · {h.snapshot.waybill}</small>
              </button>
            ))}
          </div>
        )
        : (
          <>
            {!finance && (
              <section className="balance row">
                <div>
                  <span>待付款金额（元）</span>
                  <strong>{loading ? "—" : total}</strong>
                  <span>
                    {loading
                      ? "正在加载"
                      : `待付款 ${payable.length} 笔 · 待审核 ${
                        rows.filter((r) => r.status === "pending").length
                      } 笔`}
                  </span>
                </div>
                <button type="button" onClick={() => edit(true)}>＋ 新建报销</button>
              </section>
            )}
            <div className="tabs">
              {!finance && (
                <button
                  type="button"
                  className={!tab ? "active" : ""}
                  onClick={() => select("")}
                >
                  全部
                </button>
              )}
              {statuses.map((s) => (
                <button
                  type="button"
                  key={s}
                  className={tab === s ? "active" : ""}
                  onClick={() => {
                    select(s);
                    if (s === "approved") refresh();
                  }}
                >
                  {states[s]}
                  {finance && <b>{loading ? "—" : scoped.filter((r) => r.status === s).length}</b>}
                </button>
              ))}
            </div>
            <section className="panel book">
              {finance && (
                <div className="filters">
                  <label>
                    司机<select value={driver} onChange={(e) => filter(e.target.value)}>
                      <option value="">全部司机</option>
                      {[...new Map(rows.map((r) => [r.owner, r.name]))].map(([id, name]) => (
                        <option key={id} value={id}>{name}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    费用类型<select value={kind} onChange={(e) => choose(e.target.value)}>
                      <option value="">全部类型</option>
                      {kinds.map((k) => <option key={k}>{k}</option>)}
                    </select>
                  </label>
                  <label>
                    日期依据<select
                      value={submitted ? "submitted" : "expense"}
                      onChange={(e) => setSubmittedDate(e.target.value === "submitted")}
                    >
                      <option value="expense">费用日期</option>
                      <option value="submitted">首次提交日</option>
                    </select>
                  </label>
                  <label>
                    {dateLabel}
                    <input type="date" value={day} onChange={(e) => pick(e.target.value)} />
                  </label>
                  <button type="button" onClick={reset}>重置</button>
                  <button
                    type="button"
                    className="risk-switch"
                    aria-pressed={riskyOnly}
                    onClick={() => filterRisks(!riskyOnly)}
                  >
                    {riskyOnly ? "✓ " : ""}只看疑似重复 · {risky.length}
                  </button>
                </div>
              )}
              {finance && tab === "approved" && !loading && (
                <div className="payable-summary" role="status">
                  <span>
                    {driver || kind || day || riskyOnly ? "筛选后待付款" : "待付款"}{" "}
                    {payable.length} 笔
                  </span>
                  <strong>合计 ¥{total}</strong>
                </div>
              )}
              {finance && (
                <div className="columns head">
                  {["报销人", "费用类型", dateLabel, "车牌号", "运单号", "金额（元）", "操作"].map(
                    (x) => <span key={x}>{x}</span>,
                  )}
                </div>
              )}
              {!visible.length && (
                <div className="empty">
                  <svg width="74" height="74" viewBox="0 0 74 74" fill="none" aria-hidden="true">
                    <circle cx="37" cy="37" r="37" fill="#edf5f4" />
                    <path
                      d="M22 53V16h30v37l-5-3-5 3-5-3-5 3-5-3Z"
                      fill="white"
                      stroke="#358579"
                      strokeWidth="2"
                    />
                    <path d="M29 26h16m-16 7h16m-16 7h9" stroke="#358579" strokeWidth="2" />
                  </svg>
                  <h3>
                    {loading
                      ? "加载中…"
                      : !finance && !rows.length
                      ? "还没有报销记录"
                      : "暂无符合条件的记录"}
                  </h3>
                  <small>
                    {finance
                      ? "司机提交的费用将在相应分类中显示"
                      : !rows.length
                      ? "点击「新建报销」，发送费用信息和票据照片"
                      : "切换分类查看其他记录"}
                  </small>
                </div>
              )}
              {visible.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  className={finance ? "columns" : "item"}
                  data-claim={c.id}
                  onClick={() => view(c)}
                >
                  {finance
                    ? (
                      <>
                        <b>
                          {c.name}
                          {!!c.risks?.length && (
                            <span className="risk-tag">疑似重复报销 · {c.risks.length}</span>
                          )}
                          {c.indexMissing && <span className="risk-tag">票据查重未完成</span>}
                        </b>
                        <span>{c.kind}</span>
                        <span>{submitted ? c.submittedDay : c.day}</span>
                        <span>{c.plate}</span>
                        <span>{c.waybill}</span>
                        <b>¥{c.amount}</b>
                        <b className="link">
                          {c.status === "pending"
                            ? "审核"
                            : c.status === "approved"
                            ? "付款登记"
                            : "详情"} ›
                        </b>
                      </>
                    )
                    : (
                      <>
                        <div className="row">
                          <b>{c.kind} · ¥{c.amount}</b>
                          <Badge state={c.status} />
                        </div>
                        <small>{c.day} · {c.waybill}</small>
                        {c.status === "rejected" && (
                          <span className="reason">{c.history[0].reason}</span>
                        )}
                      </>
                    )}
                </button>
              ))}
            </section>
          </>
        )}
    </div>
  );
}
function Numbers({ c }: { c: Claim }) {
  return (
    <>
      {[["发票号码", c.invoiceNo, c.scannedInvoice], ["支付流水号", c.paymentNo, c.scannedPayment]]
        .map(([title, value, scanned]) => (
          <div key={title}>
            <dt>{title}</dt>
            <dd>
              {value || scanned || "—"}
              {scanned && value !== scanned && (
                <small>{value ? " · 识别值 " + scanned : " · 识别值"}</small>
              )}
            </dd>
          </div>
        ))}
    </>
  );
}
function Compare({ c, rows }: { c: Claim; rows: Claim[] }) {
  const [selected, select] = useState("");
  const risks = c.risks ?? [];
  const risk = risks.find((r) => r.id === selected) ?? risks[0];
  const match = rows.find((r) => r.id === risk?.id);
  if (!match || !risk) return null;
  return (
    <section className="panel risk-compare">
      <div className="row">
        <h3>疑似重复报销 · {risks.length} 笔关联单</h3>
        {risks.length > 1 && (
          <select
            aria-label="选择关联单"
            value={risk.id}
            onChange={(e) => select(e.target.value)}
          >
            {risks.map((r, i) => {
              const other = rows.find((row) => row.id === r.id);
              return (
                <option key={r.id} value={r.id}>
                  {i + 1} · {other?.name} · {other?.kind} ¥{other?.amount} · {r.id.slice(0, 8)}
                </option>
              );
            })}
          </select>
        )}
      </div>
      <p className="reason">{risk.reasons.join("　/　")}</p>
      <small>同一凭证可能包含多笔费用。请对照两张单据的金额、票据明细与付款状态后再处理。</small>
      <details>
        <summary>并排对比报销单与原件</summary>
        <div className="grid">
          {[c, match].map((item, i) => (
            <article key={item.id}>
              <div className="row">
                <b>{i ? "关联单" : "当前单"} · {item.name}</b>
                <Badge state={item.status} />
              </div>
              <dl>
                {[["费用", item.kind + " · ¥" + item.amount], ["费用日期", item.day], [
                  "车牌号",
                  item.plate,
                ], ["运单号", item.waybill]].map(([name, v], k) => {
                  const key = (["amount", "day", "plate", "waybill"] as const)[k];
                  return (
                    <div
                      key={name}
                      className={c[key] !== match[key] || (!k && c.kind !== match.kind)
                        ? "different"
                        : ""}
                    >
                      <dt>{name}</dt>
                      <dd>{v}</dd>
                    </div>
                  );
                })}
                <Numbers c={item} />
                <div>
                  <dt>单号</dt>
                  <dd>{item.id}</dd>
                </div>
              </dl>
              {[item.receipt, ...item.extraReceipts].map((id, n) => (
                <a key={id} href={attachmentUrl(id)} target="_blank" rel="noreferrer">
                  查看第 {n + 1} 张大图 ↗<img
                    loading="lazy"
                    className="receipt"
                    alt={i ? "关联票据" : "当前票据"}
                    src={attachmentUrl(id)}
                  />
                </a>
              ))}
            </article>
          ))}
        </div>
      </details>
    </section>
  );
}
function Detail(
  { c, rows, finance, stale, back, modify, finish, refresh, reopen }: {
    refresh: () => Promise<void>;
    reopen?: () => void;
    c: Claim;
    rows: Claim[];
    finance: boolean;
    stale: boolean;
    back: () => void;
    modify: () => void;
    finish: (msg: string) => void;
  },
) {
  const [reason, type] = useState("");
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [checked, check] = useState(false);
  const [payoutRef, setPayoutRef] = useState("");
  const payment = useRef<HTMLDialogElement>(null);
  const [loaded, ready] = useState<Set<string>>(() => new Set());
  const photos = [c.receipt, ...c.extraReceipts];
  async function decide(action: Decision) {
    if (busy) return;
    if (action === "reject" && !reason.trim()) {
      fail("请填写拒绝原因");
      return;
    }
    wait(true);
    fail("");
    try {
      const result = await postJson<{ delivered: boolean }>("/api/claims", {
        action,
        id: c.id,
        version: c.version,
        reason,
        paidConfirmed: checked,
        payoutRef: action === "pay" ? payoutRef.trim() : undefined,
      });
      finish(
        actions[action] +
          (result.delivered ? "，已通知司机。" : "，站内通知将自动补发，无需重复操作。"),
      );
    } catch (e) {
      if (e instanceof ConflictError) await refresh();
      fail(describeError(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className={finance ? "" : "driver"}>
      <div className="row title">
        <h2>报销详情</h2>
        <button type="button" onClick={back}>返回列表</button>
      </div>
      {finance && c.indexMissing && <p className="error">原件查重未完成，请人工核实票据。</p>}
      {finance && !stale && <Compare c={c} rows={rows} />}
      <div className={finance ? "split" : ""}>
        <section className="panel">
          {photos.map((id, i) => (
            <div key={id}>
              <div className="row">
                <h3>{i ? "补充凭证 " + i : "票据原件"}</h3>
                <a target="_blank" rel="noreferrer" href={attachmentUrl(id)}>查看大图 ↗</a>
              </div>
              <img
                className="receipt"
                alt={i ? "补充凭证 " + i : "票据原件"}
                onLoad={() => ready((prev) => new Set(prev).add(id))}
                onError={() => fail("无法加载原件，请返回列表重试。")}
                src={attachmentUrl(id)}
              />
            </div>
          ))}
        </section>
        <section className="panel form">
          <div className="row">
            <h3>{c.kind} · ¥{c.amount}</h3>
            <Badge state={c.status} />
          </div>
          <dl>
            <Numbers c={c} />
            {[
              ["报销人", c.name],
              ["费用日期", c.day],
              ["首次提交日", c.submittedDay],
              ["车牌号", c.plate],
              ["运单号", c.waybill],
              [
                "报销单号",
                c.id,
              ],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {c.status === "rejected" && <p className="error">拒绝原因 · {c.history[0].reason}</p>}
          {error && <p role="alert" className="error">{error}</p>}
          {stale
            ? (
              <div role="alert" className="error">
                {reopen
                  ? (
                    <>
                      <p>单据已更新，请重新核对最新信息和票据。</p>
                      <button type="button" onClick={reopen}>查看最新版本</button>
                    </>
                  )
                  : "请返回列表查看最新状态。"}
              </div>
            )
            : (
              <fieldset disabled={busy}>
                {!finance && (c.status === "pending" || c.status === "rejected") && (
                  <button type="button" className="wide primary" onClick={modify}>
                    {c.status === "pending" ? "修改报销单" : "修改并重提"}
                  </button>
                )}
                {finance && c.status === "pending" && (
                  <>
                    <label>
                      拒绝原因（退回时必填）<textarea
                        rows={2}
                        maxLength={500}
                        value={reason}
                        onChange={(e) => type(e.target.value)}
                      />
                    </label>
                    <div className="row">
                      <button type="button" className="reason" onClick={() => decide("reject")}>
                        审核不通过
                      </button>
                      <button
                        type="button"
                        className="primary"
                        disabled={loaded.size !== photos.length}
                        onClick={() => decide("approve")}
                      >
                        审核通过
                      </button>
                    </div>
                  </>
                )}
                {finance && c.status === "approved" && (
                  <>
                    <label>
                      付款回执编号
                      <input
                        maxLength={64}
                        value={payoutRef}
                        placeholder="填写线下转账回执编号"
                        onChange={(e) => {
                          setPayoutRef(e.target.value);
                          check(false);
                        }}
                      />
                    </label>
                    <label className="confirm">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => check(e.target.checked)}
                      />已按公司台账核对 {c.name} 的收款账号，确认回执金额 ¥{c.amount} 且转账成功
                    </label>
                    <button
                      type="button"
                      className="primary wide"
                      disabled={!checked || !payoutRef.trim()}
                      onClick={() => {
                        const dialog = payment.current;
                        if (typeof dialog?.showModal !== "function") {
                          fail("无法打开付款确认窗口，未登记付款。请使用新版浏览器。");
                          return;
                        }
                        if (!dialog.open) dialog.showModal();
                      }}
                    >
                      标记已付款
                    </button>
                    <dialog ref={payment} className="payment" aria-labelledby="payment-title">
                      <h3 id="payment-title">确认登记已付款？</h3>
                      <dl>
                        <div>
                          <dt>收款人</dt>
                          <dd>{c.name}</dd>
                        </div>
                        <div>
                          <dt>运单号</dt>
                          <dd>{c.waybill}</dd>
                        </div>
                        <div>
                          <dt>付款回执编号</dt>
                          <dd>{payoutRef.trim()}</dd>
                        </div>
                        <div>
                          <dt>付款金额</dt>
                          <dd>
                            <strong>¥{currency(Number(c.amount))}</strong>
                          </dd>
                        </div>
                      </dl>
                      <p>请确认线下转账已成功。登记后将通知司机，系统不会发起转账。</p>
                      <div className="row">
                        <button type="button" onClick={() => payment.current?.close()}>取消</button>
                        <button
                          type="button"
                          className="primary"
                          disabled={!checked}
                          onClick={() => {
                            payment.current?.close();
                            decide("pay");
                          }}
                        >
                          确认登记已付款
                        </button>
                      </div>
                    </dialog>
                  </>
                )}
              </fieldset>
            )}
        </section>
      </div>
      <section className="panel history">
        <h3>处理记录</h3>
        {c.history.map((h) => (
          <details key={h.version}>
            <summary>
              第 {h.version} 版 · {actions[h.action]} · {h.actor}
              <small>{when(h.time)}</small>
            </summary>
            {h.reason && <p className="reason">{h.reason}</p>}
            {h.action === "pay" && <p>付款回执编号 · {h.payoutRef || "历史记录未填写"}</p>}
            {finance && ["reject", "approve", "pay"].includes(h.action) && (
              <p>站内通知 · {h.delivered ? "已送达" : "等待自动补发"}</p>
            )}
            {h.snapshot.invoiceNo && <p>发票号码 · {h.snapshot.invoiceNo}</p>}
            {h.snapshot.paymentNo && <p>支付流水号 · {h.snapshot.paymentNo}</p>}
            <p>
              {h.snapshot.kind} ¥{h.snapshot.amount} · {h.snapshot.day} · {h.snapshot.plate} ·{" "}
              {h.snapshot.waybill}
              {[h.snapshot.receipt, ...(h.snapshot.extraReceipts ?? [])].map((id, i) => (
                <a key={id} target="_blank" rel="noreferrer" href={attachmentUrl(id)}>
                  {i ? " 补充凭证 " + i : " 当时的票据"} ↗
                </a>
              ))}
            </p>
          </details>
        ))}
      </section>
    </div>
  );
}
