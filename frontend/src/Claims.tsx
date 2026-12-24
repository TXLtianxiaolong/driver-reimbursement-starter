import { useEffect, useRef, useState } from "react";
import { Category, Icon } from "./Visuals.tsx";
import { categories, normalize, states, type Status } from "../../backend/claimRules.ts";
import {
  attachmentUrl,
  ClaimError,
  describeError,
  postJson,
  request,
  uploadAttachment,
  type Viewer,
} from "./api.ts";
type Row = {
  id: string;
  claimant: string;
  category: string;
  cents: string;
  spent: string;
  plate: string;
  waybill: string | null;
  purpose: string;
  missing: string | null;
  status: Status;
  submitter: string;
  source: string | null;
};
type Detail = Row & {
  files: string[];
  events: { actor: string; time: string; reason: string; status: Status }[];
};
const money = (row: Row) => (Number(row.cents) / 100).toFixed(2);
const base = "/api/claims/";
function Badge({ row }: { row: Row }) {
  return (
    <span className="badges">
      {row.missing && <span className="missing">无票</span>}
      <span className={row.status}>{states[row.status]}</span>
    </span>
  );
}
function Pictures(
  { files, claim, remove }: { files: string[]; claim?: string; remove?: (file: string) => void },
) {
  return (
    <div className="photos">
      {files.map((file, i) => {
        const url = claim ? base + claim + "/attachments/" + file : attachmentUrl(file);
        return (
          <div key={file}>
            <a href={url} target="_blank" rel="noreferrer">
              <img src={url} alt={"凭证 " + (i + 1)} />
            </a>
            {remove && (
              <button
                type="button"
                aria-label={"移除凭证 " + (i + 1)}
                onClick={() => remove(file)}
              >
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
type Open = (id: string) => void;
function Entry({ viewer, source, open }: { viewer: Viewer; source?: Detail; open: Open }) {
  const [drag, setDrag] = useState(false);
  const [category, setCategory] = useState(source?.category ?? "");
  const [files, setFiles] = useState(source?.files ?? []);
  const [none, setNone] = useState(!!source?.missing);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [failed, setFailed] = useState<File[]>([]);
  const [duplicate, setDuplicate] = useState<string>();
  const attempt = useRef({ body: "", key: "" });
  const dialog = useRef<HTMLDialogElement>(null);
  const [review, setReview] = useState<
    (ReturnType<typeof normalize> & { payload: Record<string, unknown> })
  >();
  const submitting = useRef(false);

  async function confirmSubmission() {
    if (!review || submitting.current || !dialog.current?.open) return;
    submitting.current = true;
    setBusy("提交中…");
    try {
      const result = await postJson<{ id: string }>("/api/claims", {
        ...review.payload,
        key: attempt.current.key,
      });
      open(result.id);
    } catch (e) {
      setError(describeError(e));
      if (e instanceof ClaimError) setDuplicate(e.duplicate);
    } finally {
      dialog.current?.close();
      submitting.current = false;
      setBusy("");
    }
  }
  async function upload(batch: File[]) {
    if (!batch.length) return;
    setBusy("上传中…");
    setError("");
    const retry: File[] = [];
    for (const file of batch) {
      try {
        const item = await uploadAttachment(file);
        setFiles((prev) => [...prev, item.id]);
      } catch (e) {
        setError(describeError(e));
        retry.push(file);
      }
    }
    setFailed(retry);
    setBusy("");
  }
  return (
    <form
      className="claimForm"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy || dialog.current?.open || (!none && failed.length)) return;
        setError("");
        setDuplicate(undefined);
        const data = {
          ...Object.fromEntries(new FormData(e.currentTarget)),
          files: none ? [] : files,
          noReceipt: none,
          source: source?.id,
        };
        try {
          const checked = normalize(data);
          const body = JSON.stringify(data);
          if (body !== attempt.current.body) attempt.current = { body, key: crypto.randomUUID() };
          setReview({ ...checked, payload: data });
          dialog.current?.showModal();
          dialog.current?.querySelector("h2")?.focus();
        } catch (e) {
          setError(describeError(e));
        }
      }}
    >
      <fieldset disabled={!!busy} className="columns">
        <section className="panel">
          <h3>
            <Icon name="receipt" />费用信息
          </h3>
          {source && <p className="warning">原单已拒绝 · {source.events.at(-1)?.reason}</p>}
          <div className="sum">
            <label>
              报销金额（元）<span>
                <b>¥</b>
                <input
                  name="amount"
                  placeholder="0.00"
                  required
                  inputMode="decimal"
                  defaultValue={source ? money(source) : ""}
                />
              </span>
            </label>
          </div>
          <fieldset className="pick">
            <legend>费用类型</legend>
            <div>
              {categories.map((c) => (
                <label key={c}>
                  <input
                    type="radio"
                    name="category"
                    required
                    value={c}
                    checked={category === c}
                    onChange={() => setCategory(c)}
                  />
                  <Category name={c} />
                  {c}
                </label>
              ))}
            </div>
          </fieldset>
          <label hidden={category !== "其他费用"}>
            费用用途<input
              name="purpose"
              disabled={category !== "其他费用"}
              required
              placeholder="请说明这笔费用的用途"
              maxLength={500}
              defaultValue={source?.purpose}
            />
          </label>
          <div className="pair">
            <label>
              发生日期<input
                type="date"
                name="spent"
                required
                defaultValue={source?.spent ??
                  new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(
                    0,
                    10,
                  )}
              />
            </label>
            <label>
              报销人<input
                name="claimant"
                maxLength={120}
                required
                defaultValue={source?.claimant ?? viewer.displayName ?? ""}
              />
            </label>
            <label>
              运单号 <small>选填</small>
              <input
                name="waybill"
                maxLength={120}
                placeholder="填写后自动查重"
                defaultValue={source?.waybill ?? ""}
              />
            </label>
            <label>
              车牌号 <small>选填</small>
              <input
                name="plate"
                maxLength={120}
                placeholder="请输入车牌号"
                defaultValue={source?.plate}
              />
            </label>
          </div>
        </section>
        <div className="side">
          <section className="panel">
            <h3>
              <Icon name="photo" />费用凭证
            </h3>
            <div className="toggle">
              {[false, true].map((v) => (
                <button
                  key={String(v)}
                  type="button"
                  aria-pressed={none === v}
                  onClick={() => {
                    setNone(v);
                    setError("");
                    setDuplicate(undefined);
                  }}
                >
                  {v ? "无票报销" : "上传凭证"}
                </button>
              ))}
            </div>
            <div hidden={!none}>
              <label>
                无票原因<textarea
                  name="missing"
                  required
                  disabled={!none}
                  placeholder="例如：路边停车只收现金，未提供收据"
                  rows={4}
                  maxLength={500}
                  defaultValue={source?.missing ?? ""}
                />
              </label>
              <small>
                {files.length
                  ? "已上传的图片不会随无票申请提交。切回上传凭证即可恢复。"
                  : "财务审核时会看到无票标记和你的说明。"}
              </small>
            </div>
            <div hidden={none}>
              <label
                className={"drop" + (drag ? " drag" : "")}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDrag(false);
                  if (!busy) upload([...failed, ...Array.from(e.dataTransfer.files)]);
                }}
              >
                <input
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const batch = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    if (batch.length) upload([...failed, ...batch]);
                  }}
                />
                <Icon name="photo" size={32} />
                <b>{busy === "上传中…" ? busy : files.length ? "继续添加图片" : "点击选择图片"}</b>
                <small>
                  支持多选<span className="desktop">，也可拖入此处</span>
                </small>
              </label>
              <small>支持 JPG、PNG、WebP，每张不超过 10 MB</small>
              <Pictures files={files} remove={(id) => setFiles(files.filter((f) => f !== id))} />
              {failed.length > 0 && (
                <div>
                  <p>上传失败：{failed.map((f) => f.name).join("、")}</p>
                  <button type="button" onClick={() => upload(failed)}>重试上传</button>{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setFailed([]);
                      setError("");
                    }}
                  >
                    移除失败项
                  </button>
                </div>
              )}
            </div>
          </section>
          <div className="actions">
            {error && <p className="error" role="alert">{error}</p>}
            {duplicate && (
              <button type="button" onClick={() => open(duplicate)}>查看重复单据</button>
            )}
            <button className="primary" type="submit" disabled={!none && !!failed.length}>
              {busy || "下一步，核对报销单"}
            </button>
          </div>
        </div>
      </fieldset>
      <dialog
        className="review"
        ref={dialog}
        aria-labelledby="review-title"
        onClose={() => setReview(undefined)}
        onCancel={(e) => {
          if (submitting.current) e.preventDefault();
        }}
      >
        <header>
          <h2 id="review-title" tabIndex={-1}>核对报销单</h2>
          <p>
            {source
              ? "确认后将生成新单，原申请保留。"
              : "确认后将送交财务审核，提交后不能直接修改。"}
          </p>
        </header>
        {review && (
          <div className="review-content">
            <div className="review-total">
              <Category name={review.category} />
              {review.category}
              <strong>¥ {(review.cents / 100).toFixed(2)}</strong>
            </div>
            <dl>
              {Object.entries({
                "报销人": review.claimant,
                "发生日期": review.spent,
                "费用用途": review.purpose,
                "运单号": review.waybill || "未填写",
                "车牌号": review.plate || "未填写",
              }).map(([k, v]) =>
                v && (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                )
              )}
            </dl>
            {review.missing ? <p className="warning">无票原因：{review.missing}</p> : (
              <>
                <b>费用凭证（{review.files.length} 张）</b>
                <Pictures files={review.files} />
              </>
            )}
          </div>
        )}
        <footer>
          <button type="button" disabled={!!busy} onClick={() => dialog.current?.close()}>
            返回修改
          </button>
          <button type="button" disabled={!!busy} className="primary" onClick={confirmSubmission}>
            {busy || "确认提交"}
          </button>
        </footer>
      </dialog>
    </form>
  );
}
function RecordView(
  { row, admin, open, reapply }: { row: Detail; admin: boolean; open: Open; reapply: () => void },
) {
  const [reject, setReject] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function decide(action: string) {
    setBusy(true);
    setError("");
    try {
      await postJson(base + row.id + "/" + action, { reason, confirmed });
      open(row.id);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="columns detail">
      <section className="panel">
        <div className="line">
          <h3>
            <Category name={row.category} />
            {row.category}
          </h3>
          <Badge row={row} />
        </div>
        <strong className="amount">¥ {money(row)}</strong>
        <dl>
          {Object.entries({
            "报销人": row.claimant,
            "发生日期": row.spent,
            "费用用途": row.purpose,
            "运单号": row.waybill,
            "车牌号": row.plate,
            "提交人": row.submitter,
            "报销单号": row.id,
          }).map(([k, v]) =>
            v && (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            )
          )}
        </dl>
        {row.source && (
          <button type="button" className="link" onClick={() => open(row.source!)}>
            查看原申请<Icon name="right" />
          </button>
        )}
        <h3>
          <Icon name="photo" />费用凭证
        </h3>
        {row.missing
          ? <p className="warning">无票原因：{row.missing}</p>
          : <Pictures claim={row.id} files={row.files} />}
      </section>
      <div className="side">
        <section className="panel">
          <h3>
            <Icon name="clock" />处理记录
          </h3>
          {row.events.map((e) => (
            <div className="event" key={e.status}>
              <strong>
                {{
                  pending: "提交申请",
                  approved: "审核通过",
                  paid: "登记付款",
                  rejected: "审核拒绝",
                }[e.status]}
              </strong>{" "}
              · {e.actor}
              <br />
              <small>{new Date(e.time).toLocaleString("zh-CN")}</small>
              {e.reason && <p className="warning">拒绝原因：{e.reason}</p>}
            </div>
          ))}
        </section>
        {!admin && row.status === "rejected" && (
          <button type="button" className="primary" onClick={reapply}>修改后重新申请</button>
        )}
        {admin && row.status === "pending" && (
          <fieldset disabled={busy} className="panel decision">
            {reject
              ? (
                <>
                  <label>
                    拒绝原因<textarea
                      maxLength={500}
                      placeholder="请告诉司机需要更正的内容"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <div className="line">
                    <button type="button" onClick={() => setReject(false)}>取消</button>
                    <button
                      className="danger"
                      type="button"
                      disabled={!reason.trim()}
                      onClick={() => decide("reject")}
                    >
                      确认拒绝
                    </button>
                  </div>
                </>
              )
              : (
                <div className="line">
                  <button className="red" type="button" onClick={() => setReject(true)}>
                    拒绝申请
                  </button>
                  <button className="primary" type="button" onClick={() => decide("approve")}>
                    <Icon name="check" />审核通过
                  </button>
                </div>
              )}
          </fieldset>
        )}
        {admin && row.status === "approved" && (
          <fieldset className="panel decision" disabled={busy}>
            <label className="check">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />已线下打款 ¥ {money(row)}，本次仅登记
            </label>
            <button
              className="primary"
              type="button"
              disabled={!confirmed}
              onClick={() => decide("mark-paid")}
            >
              登记已付款
            </button>
          </fieldset>
        )}
        {error && <p role="alert" className="error">{error}</p>}
      </div>
    </div>
  );
}
function Empty() {
  return (
    <svg aria-hidden="true" width="142" height="112" viewBox="0 0 142 112">
      <ellipse cx="71" cy="99" rx="56" ry="7" fill="#eef3ff" />
      <path fill="#b1c7ff" d="M23 45h94v48H23z" />
      <g transform="rotate(-9 70 50)">
        <rect
          x="40"
          y="11"
          width="61"
          height="78"
          rx="6"
          fill="white"
          stroke="#9cb6ff"
          strokeWidth="2"
        />
        <path
          d="M52 45h37M52 53h26M52 61h34"
          stroke="#d5e1ff"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <path
          stroke="#4473fb"
          strokeWidth="3"
          fill="none"
          d="m52 23 6 7 6-7m-6 7v9m-6-8h12m-12 4h12"
        />
      </g>
      <path fill="#739aff" d="M17 57h33l8 8h64l-8 32H29z" />
      <path fill="#d7e5ff" d="M15 58h37l8 8h65l-8 30H26z" />
      <path fill="#ffb44d" d="m112 8 3 9 8 3-8 3-3 9-3-9-8-3 8-3z" />
      <circle fill="#8aa9ff" cx="23" cy="31" r="4" />
    </svg>
  );
}
export function Claims({ viewer }: { viewer: Viewer }) {
  const admin = viewer.role === "admin";
  const [filter, setFilter] = useState(admin ? "pending" : "");
  const [query, setQuery] = useState("");
  const [missing, setMissing] = useState(false);
  const [type, setType] = useState("");
  const [page, setPage] = useState<
    { mode: "list" | "form" | "detail"; id?: string; source?: Detail }
  >({ mode: "list" });
  const [rows, setRows] = useState<Row[]>([]);
  const [row, setRow] = useState<Detail>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const listPosition = useRef(0);
  const session = useRef(crypto.randomUUID());
  const list = page.mode === "list";
  function navigate(next: typeof page) {
    const state = { session: session.current, mode: next.mode, id: next.id };
    if (list) {
      listPosition.current = globalThis.scrollY;
      history.pushState(state, "");
    } else {
      history.replaceState(state, "");
    }
    setBusy(next.mode !== "form");
    setPage(next);
  }
  const open = (id: string) => navigate({ mode: "detail", id });
  const create = () => navigate({ mode: "form" });
  const refresh = () => setPage({ ...page });
  useEffect(() => {
    const onBack = (e: PopStateEvent) => {
      setBusy(true);
      // 历史记录仅保存页面标识，跨账号切换时不恢复任何旧单据。
      if (e.state?.session === session.current && e.state.mode === "detail") {
        setPage({ mode: "detail", id: e.state.id });
      } else {
        setPage({ mode: "list" });
      }
    };
    globalThis.addEventListener("popstate", onBack);
    return () => globalThis.removeEventListener("popstate", onBack);
  }, []);
  useEffect(() => {
    if (list && !busy && listPosition.current) {
      globalThis.scrollTo(0, listPosition.current);
      listPosition.current = 0;
    }
  }, [list, busy, rows]);
  useEffect(() => {
    if (page.mode !== "list") globalThis.scrollTo(0, 0);
    setError("");
    setRow(undefined);
    if (page.mode === "form") return;
    const controller = new AbortController();
    const signal = controller.signal;
    setBusy(true);
    const load = page.id
      ? request<Detail>(base + page.id, { signal }).then((result) => {
        if (!signal.aborted) setRow(result);
      })
      : request<Row[]>(admin ? "/api/finance/claims" : "/api/claims", { signal }).then((result) => {
        if (!signal.aborted) setRows(result);
      });
    load.catch((e) => {
      if (!signal.aborted) setError(describeError(e));
    }).finally(() => {
      if (!signal.aborted) setBusy(false);
    });
    return () => controller.abort();
  }, [page, admin]);
  const match = rows.filter((r) =>
    (!missing || r.missing) && (!type || type === r.category) &&
    [r.id, r.waybill, r.claimant, r.plate, r.submitter, r.category].some((v) =>
      v?.toLowerCase().includes(query.trim().toLowerCase())
    )
  );
  const shown = match.filter((r) => !filter || filter === r.status);
  const narrowed = !!(query || type || missing);
  const clear = () => {
    setQuery("");
    setType("");
    setMissing(false);
  };
  const title = admin ? "财务审核" : "我的报销";
  const reload = (
    <button className="reload" aria-label="刷新" title="刷新" type="button" onClick={refresh}>
      <Icon name="refresh" />
    </button>
  );
  return (
    <div className="workspace">
      <div className="line toolbar">
        {list ? <h2>{title}</h2> : (
          <div className="crumb">
            <button type="button" onClick={() => history.back()}>
              <Icon name="back" />
              {admin ? "财务审核" : "我的记录"}
            </button>
            <span>/</span>
            <h2>{page.mode === "detail" ? "报销详情" : page.source ? "重新申请" : "新增报销"}</h2>
          </div>
        )}
        {list && !admin
          ? (
            <button className="primary" type="button" onClick={create}>
              <Icon name="plus" />新增报销
            </button>
          )
          : page.mode === "detail" || admin
          ? reload
          : null}
      </div>
      {page.mode === "form"
        ? <Entry source={page.source} viewer={viewer} open={open} />
        : error
        ? (
          <div className="panel">
            <p className="error" role="alert">{error}</p>
            <button type="button" onClick={refresh}>重新加载</button>
          </div>
        )
        : busy
        ? <div className="panel" role="status">正在加载…</div>
        : list
        ? (
          <>
            <section className="summary" aria-label="全部报销统计">
              {(["pending", "approved", "paid", "rejected"] as const).map((s, i) => {
                const items = rows.filter((r) => r.status === s);
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      clear();
                      setFilter(s);
                    }}
                    className={"metric m" + i}
                  >
                    <span>
                      <i>
                        <Icon name={["clock", "wallet", "check", "refresh"][i]} />
                      </i>
                      {states[s]}
                      <small>{items.length} 笔</small>
                    </span>
                    <b>
                      ¥ {(items.reduce((sum, r) => sum + Number(r.cents), 0) / 100).toLocaleString(
                        "zh-CN",
                        { minimumFractionDigits: 2, maximumFractionDigits: 2 },
                      )}
                    </b>
                  </button>
                );
              })}
            </section>
            <section className="ledger">
              <div className="tools">
                <h3>{admin ? "报销单列表" : "报销记录"}</h3>
                <div className="inputbox">
                  <Icon name="search" />
                  <input
                    type="search"
                    aria-label="搜索报销单"
                    placeholder="搜索报销人、运单号或单号"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                <select
                  aria-label="筛选费用类型"
                  value={type}
                  onChange={(e) => setType(e.target.value)}
                >
                  <option value="">全部费用</option>
                  {categories.map((c) => <option key={c}>{c}</option>)}
                </select>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={missing}
                    onChange={(e) => setMissing(e.target.checked)}
                  />仅无票
                </label>
                {!admin && reload}
              </div>
              <nav className="filters">
                {Object.entries({ "": "全部", ...states }).map(([k, v]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={filter === k}
                    onClick={() => setFilter(k)}
                  >
                    {v}
                    <small>
                      {k ? match.filter((r) => r.status === k).length : match.length}
                    </small>
                  </button>
                ))}
              </nav>
              <div className="columnsRow headings">
                <span>费用类型 / 单号</span>
                <span>发生日期</span>
                <span>报销人 / 提交人</span>
                <span>运单号</span>
                <span>金额（元）</span>
                <span>状态</span>
                <span>操作</span>
              </div>
              {!shown.length && (
                <div className="empty">
                  <Empty />
                  <h3>
                    {narrowed
                      ? "没有匹配的报销单"
                      : rows.length || admin
                      ? "暂无" + (filter ? states[filter as Status] : "") + "记录"
                      : "还没有报销记录"}
                  </h3>
                  {narrowed
                    ? <button type="button" className="link" onClick={clear}>清除筛选条件</button>
                    : filter && rows.length
                    ? (
                      <button
                        type="button"
                        className="link"
                        onClick={() => setFilter("")}
                      >
                        查看全部记录
                      </button>
                    )
                    : admin
                    ? <p>司机提交的报销单会显示在这里</p>
                    : (
                      <button type="button" className="link" onClick={create}>
                        提交第一笔报销<Icon name="right" size={16} />
                      </button>
                    )}
                </div>
              )}
              {shown.map((r) => (
                <button
                  type="button"
                  className="columnsRow record"
                  key={r.id}
                  onClick={() => open(r.id)}
                >
                  <span className="kind">
                    <Category name={r.category} />
                    <span>
                      {r.category}
                      <small>#{r.id.slice(0, 8)}</small>
                    </span>
                  </span>
                  <span className="date">{r.spent}</span>
                  <span className="person">
                    {r.claimant}
                    <small>{r.submitter}</small>
                  </span>
                  <span className="bill">{r.waybill || "—"}</span>
                  <strong>¥ {money(r)}</strong>
                  <Badge row={r} />
                  <span className="link">
                    {admin && r.status === "pending"
                      ? "审核"
                      : admin && r.status === "approved"
                      ? "登记"
                      : "查看"}
                    <Icon name="right" size={14} />
                  </span>
                </button>
              ))}
            </section>
          </>
        )
        : row && (
          <RecordView
            row={row}
            admin={admin}
            open={open}
            reapply={() => navigate({ mode: "form", source: row })}
          />
        )}
    </div>
  );
}
