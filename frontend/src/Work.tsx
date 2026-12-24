import { useEffect, useRef, useState } from "react";
import {
  type Claim,
  type Draft,
  empty,
  type Entry,
  labels,
  missing,
  money,
  states,
  types,
} from "../../shared.ts";
import {
  attachmentUrl,
  describeError,
  postJson,
  recognizeImage,
  request,
  uploadAttachment,
  type Viewer,
} from "./api.ts";
import { prepareTicket } from "./recognitionImage.ts";
import { extract, instructions } from "./extract.ts";

const icons = {
  brand: "M4 19V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v16l-4-2-4 2-4-2-4 2ZM8 10l3 3 5-6",
  camera: "M3 7h4l2-3h6l2 3h4v13H3ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  photo: "M3 3h18v18H3ZM3 17l6-6 4 4 3-3 5 5M15 8h.2",
  send: "M12 20V4M5 11l7-7 7 7",
  list: "M5 5h14M5 12h14M5 19h14",
  exit: "M10 4H4v16h6M9 12h12m-5-5 5 5-5 5",
  plus: "M5 12h14M12 5v14",
  back: "M19 12H5m7-7-7 7 7 7",
  bot: "M4 9q0-3 3-3h10q3 0 3 3v8q0 2-2 2H6q-2 0-2-2ZM9 11v2m6-2v2M12 6V3M2 12v2m20-2v2",
};
export function Icon({ n }: { n: keyof typeof icons }) {
  return (
    <svg
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icons[n]} />
    </svg>
  );
}
function Photos({ files }: { files: string[] }) {
  return (
    <div className="photos">
      {files.map((f) => (
        <a key={f} href={attachmentUrl(f)} target="_blank" rel="noreferrer">
          <img src={attachmentUrl(f)} alt="凭证原图" />
        </a>
      ))}
    </div>
  );
}
function summary(d: Draft, name: string) {
  return name + " · " + d.kind + "  ¥" + money(d) + "\n" + d.date + "  /  " + d.plate + "\n运单 " +
    d.waybill + "  /  凭证 " + d.files.length + " 张";
}
function timeline(e: Entry) {
  return e.action + (e.reason ? " · " + e.reason : "") + " · " +
    new Date(e.at).toLocaleString("zh-CN", { hour12: false });
}
function History({ c }: { c: Claim }) {
  return (
    <div className="history">
      {c.events.map((e, i) => (
        <details key={i}>
          <summary>{timeline(e)}</summary>
          <p>{e.actor} · {summary(e.snapshot, c.name)}</p>
          <Photos files={e.snapshot.files} />
        </details>
      ))}
    </div>
  );
}
const save = (data: object) => postJson<{ duplicate?: boolean; id: string }>("/api/claims", data);
import { type Field, ReceiptDraft, receiptValues } from "./receiptDraft.ts";
type Ticket = { id: string; state: string; suggestions?: Partial<Record<Field, string>> };
function ExpenseForm(
  { claim, name, done, onDirty, cancel, setSending }: {
    setSending: (v: boolean) => void;
    claim?: Claim;
    name: string;
    done: (msg: string) => void;
    onDirty: () => void;
    cancel: () => void;
  },
) {
  const [draft, setDraft] = useState(claim?.data ?? empty);
  const [tickets, setTickets] = useState<Ticket[]>(
    draft.files.map((id) => ({ id, state: "已上传" })),
  );
  const [uploading, setUploading] = useState(false),
    [failed, setFailed] = useState<File[]>([]),
    [problem, setProblem] = useState("");
  const [posting, setPosting] = useState(false),
    [error, setError] = useState(""),
    [duplicate, setDuplicate] = useState(false),
    [checked, setChecked] = useState(false);
  const live = useRef(true),
    current = useRef(draft),
    key = useRef(crypto.randomUUID()),
    locked = useRef(false);
  const [model] = useState(() => new ReceiptDraft(claim?.data));
  const action = claim ? (claim.status === states[0] ? "保存修改" : "重新提交") : "提交";
  const invalid = missing(draft);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  function update(patch: Partial<Draft>) {
    current.current = { ...current.current, ...patch };
    setDraft(current.current);
    key.current = crypto.randomUUID();
    setDuplicate(false);
    setError("");
    onDirty();
  }
  function edit(k: Field, value: string) {
    model.edit(k, value);
    update(model.resolve(current.current.files));
  }
  function remove(id: string) {
    model.remove(id);
    update(model.resolve(current.current.files.filter((f) => f !== id)));
    setTickets((prev) => prev.filter((t) => t.id !== id));
  }
  async function scan(id: string, file: File, kindAtUpload: string) {
    const result = await recognizeImage(file, instructions(current.current)).catch(() => null);
    if (!live.current || !current.current.files.includes(id)) return;
    const { fields, multiple } = extract("", result, current.current);
    const suggestions = multiple ? {} : receiptValues(fields);
    if (!locked.current) {
      model.scan(id, suggestions, kindAtUpload);
      const before = current.current;
      const next = model.resolve(before.files);
      if ((Object.keys(labels) as (keyof Draft)[]).some((k) => before[k] !== next[k])) update(next);
    }
    const brief = [suggestions.kind, suggestions.amount && ("¥" + suggestions.amount)].filter(
      Boolean,
    ).join(" ");
    const state = multiple
      ? "识别到多笔费用，请分单填写"
      : Object.keys(suggestions).length
      ? brief ? "票面信息：" + brief : "已识别，请核对"
      : "未识别出信息，请手动填写";
    setTickets((prev) => prev.map((t) => t.id === id ? { id, state, suggestions } : t));
  }
  async function upload(files: File[]) {
    if (!files.length || uploading || posting) return;
    const kindAtUpload = current.current.kind;
    setUploading(true);
    setProblem("");
    setFailed([]);
    setDuplicate(false);
    setError("");
    const retry: File[] = [];
    for (const source of files) {
      if (!live.current) return;
      try {
        const file = await prepareTicket(source);
        const { id } = await uploadAttachment(file);
        if (!live.current) return;
        update({ files: [...current.current.files, id] });
        setTickets((prev) => [...prev, { id, state: "正在识别，可直接填写" }]);
        void scan(id, file, kindAtUpload);
      } catch (e) {
        retry.push(source);
        setProblem(
          e instanceof TypeError || e instanceof DOMException
            ? "上传中断，请检查网络后重试。"
            : describeError(e),
        );
      }
    }
    setFailed(retry);
    setUploading(false);
  }
  async function submit(proceed = false) {
    if (posting || uploading || failed.length || locked.current) return;
    setChecked(true);
    setError("");
    if (invalid.length) {
      document.getElementById("field-" + invalid[0])?.scrollIntoView({ block: "center" });
      return;
    }
    locked.current = true;
    setPosting(true);
    setSending(true);
    try {
      const result = await save({
        id: claim?.id,
        version: claim?.version,
        action,
        data: draft,
        key: key.current,
        continue: proceed,
      });
      if (result.duplicate) {
        setDuplicate(true);
        return;
      }
      done("已" + action + " · " + result.id + "，待财务审核");
    } catch (e) {
      setError(describeError(e));
    } finally {
      locked.current = false;
      setPosting(false);
      setSending(false);
    }
  }
  function hint(k: keyof Draft, tip: string) {
    return checked && invalid.includes(k) && <small className="invalid">{tip}</small>;
  }
  return (
    <form
      className="expense"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!duplicate) submit();
      }}
    >
      <div className="thread sheet">
        {claim && (
          <div className="original">
            {claim.id} · {claim.status}
            {claim.events[0].reason && <p>退回原因：{claim.events[0].reason}</p>}
            <button type="button" disabled={posting || uploading} onClick={cancel}>取消修改</button>
          </div>
        )}
        <fieldset disabled={posting}>
          <section className="paper" id="field-files">
            <div className="row">
              <strong className="grow">
                票据凭证{tickets.length ? " · " + tickets.length + " 张" : ""}
              </strong>
              <small>自动识别 · 可手填</small>
            </div>
            {tickets.map((t) => (
              <div key={t.id} className="ticket">
                <a target="_blank" rel="noreferrer" href={attachmentUrl(t.id)}>
                  <img src={attachmentUrl(t.id)} alt="查看凭证" />
                </a>
                <div className="grow">
                  <b>上传成功</b>
                  <small>{t.state}</small>
                  {t.suggestions?.kind && draft.kind && t.suggestions.kind !== draft.kind && (
                    <small className="invalid">票据类型与所选费用不符，请核对或换票。</small>
                  )}
                  {(Object.keys(t.suggestions ?? {}) as Field[]).map((k) => {
                    const val = t.suggestions![k]!;
                    if (
                      k === "amount" && t.suggestions?.kind && draft.kind !== t.suggestions.kind
                    ) return null;
                    return (k === "amount" ? Number(draft[k]) !== Number(val) : draft[k] !== val) &&
                      (
                        <button
                          key={k}
                          type="button"
                          onClick={() => edit(k, val)}
                        >
                          采用票面{labels[k]} {val}
                        </button>
                      );
                  })}
                </div>
                <button type="button" onClick={() => remove(t.id)}>移除</button>
              </div>
            ))}
            <div className="pickers">
              {["拍照", "从相册选择"].map((s, i) => (
                <label key={s}>
                  <Icon n={i ? "photo" : "camera"} />
                  {s}
                  <input
                    type="file"
                    aria-label={s}
                    accept="image/*"
                    capture={i ? undefined : "environment"}
                    multiple={!!i}
                    disabled={uploading}
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      upload(files);
                    }}
                  />
                </label>
              ))}
            </div>
            <small>发票、小票或支付截图 · 支持多张，大图自动压缩</small>
            {uploading && <p role="status">正在处理并上传凭证…</p>}
            {!!failed.length && (
              <div className="invalid" role="alert">
                {failed.length} 张未上传。{problem}
                <div className="row">
                  <button type="button" onClick={() => upload(failed)}>重试上传</button>
                  <button type="button" onClick={() => setFailed([])}>忽略失败项</button>
                </div>
              </div>
            )}
            {hint("files", "请至少上传一张有效凭证。")}
          </section>
          <section className="paper fields">
            <div className="row">
              <strong className="grow">费用信息</strong>
              <small>报销人 · {name}</small>
            </div>
            <div id="field-kind" role="group" aria-label="费用类型">
              <span>费用类型</span>
              <small>一笔费用一张单，切换类型会切换对应金额。</small>
              <div className="choices">
                {types.map((t) => (
                  <button
                    type="button"
                    aria-pressed={draft.kind === t}
                    key={t}
                    onClick={() => edit("kind", t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
              {hint("kind", "请选择费用类型。")}
            </div>
            <label id="field-amount">
              报销金额（元）<input
                aria-label="报销金额"
                inputMode="decimal"
                placeholder="请输入本笔金额"
                value={draft.amount}
                onChange={(e) => edit("amount", e.target.value.normalize("NFKC").trim())}
              />
              {hint("amount", "请输入大于零的金额，最多两位小数。")}
            </label>
            <label id="field-date">
              费用日期<input
                aria-label="费用日期"
                type="date"
                value={draft.date}
                onChange={(e) => edit("date", e.target.value)}
              />
              {hint("date", "请选择费用发生日期。")}
            </label>
            <label id="field-plate">
              车牌号<input
                aria-label="车牌号"
                placeholder="例如 沪A12345"
                value={draft.plate}
                onChange={(e) =>
                  edit("plate", e.target.value.normalize("NFKC").toUpperCase().replace(/\s/g, ""))}
              />
              {hint("plate", "请输入 4–12 位车牌号。")}
            </label>
            <label id="field-waybill">
              运单号<input
                aria-label="运单号"
                placeholder="请输入运单号"
                value={draft.waybill}
                onChange={(e) => edit("waybill", e.target.value.normalize("NFKC").trim())}
              />
              {hint("waybill", "请填写 1–64 位字母、数字、短横线或下划线。")}
            </label>
          </section>
        </fieldset>
      </div>
      <footer>
        {error && <div className="invalid" role="alert">{error}</div>}
        {duplicate
          ? (
            <div role="alert">
              已有相同类型、日期、运单号和金额的报销单，仍要提交吗？<div className="row">
                <button type="button" disabled={posting} onClick={() => setDuplicate(false)}>
                  返回核对
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={posting}
                  onClick={() => submit(true)}
                >
                  继续提交
                </button>
              </div>
            </div>
          )
          : (
            <div className="row">
              <div className="grow">
                <small>
                  {invalid.length ? "还需检查 " + invalid.length + " 项" : "核对无误后提交"}
                </small>
                <strong>¥ {invalid.includes("amount") ? "0.00" : money(draft)}</strong>
              </div>
              <button
                className="primary"
                type="submit"
                disabled={posting || uploading || failed.length > 0}
              >
                {posting ? "正在保存…" : action === "提交" ? "确认提交" : action}
              </button>
            </div>
          )}
      </footer>
    </form>
  );
}
function Driver(
  { viewer, rows, reload, exit }: {
    viewer: Viewer;
    rows: Claim[];
    reload: () => void;
    exit: () => void;
  },
) {
  const [list, setList] = useState(false),
    [editing, setEditing] = useState<Claim>(),
    [revision, setRevision] = useState(0),
    [notice, setNotice] = useState("");
  const dirty = useRef(false);
  const [sending, setSending] = useState(false);
  const name = viewer.displayName || "本人";
  function reset(c?: Claim) {
    setEditing(c);
    setRevision((n) => n + 1);
    setList(false);
    dirty.current = false;
    setNotice("");
  }
  function open(c?: Claim) {
    if (dirty.current && !globalThis.confirm("放弃当前未保存的内容？")) return;
    reset(c);
  }
  function done(msg: string) {
    reset();
    setNotice(msg);
    reload();
    setList(true);
  }

  const notifications = rows.flatMap((c) =>
    c.events.filter((e) => ["审核通过", "审核未通过", "已付款"].includes(e.action)).map((e) => ({
      c,
      e,
    }))
  ).sort((a, b) => b.e.at.localeCompare(a.e.at));
  const [seen, setSeen] = useState(() => localStorage.getItem(viewer.subject) || "");
  const latest = notifications[0]?.e.at || "";
  return (
    <section className="phone">
      <header>
        {list
          ? (
            <button type="button" aria-label="返回" onClick={() => setList(false)}>
              <Icon n="back" />
            </button>
          )
          : (
            <span className="logo">
              <Icon n="brand" />
            </span>
          )}
        <div className="grow">
          <b>{list ? "我的报销" : editing ? "修改报销" : "新建报销"}</b>
          <small>
            {list ? name + " · " + rows.length + " 笔" : editing ? editing.id : "司机端 · " + name}
          </small>
        </div>
        {list
          ? (
            <button type="button" onClick={exit}>
              <Icon n="exit" />退出
            </button>
          )
          : (
            <button
              type="button"
              onClick={() => {
                if (sending) return;
                setList(true);
                reload();
                setSeen(latest);
                localStorage.setItem(viewer.subject, latest);
              }}
            >
              <Icon n="list" />我的报销{latest > seen && <i />}
            </button>
          )}
      </header>
      {notice && list && <div role="status" className="noticebar">{notice}</div>}
      <div className="formhost" hidden={list}>
        <ExpenseForm
          key={revision}
          setSending={setSending}
          name={name}
          claim={editing}
          done={done}
          onDirty={() => {
            dirty.current = true;
          }}
          cancel={() => open()}
        />
      </div>
      {list && (
        <div className="thread records">
          <button type="button" className="primary" onClick={() => open()}>
            <Icon n="plus" />新建报销
          </button>
          {notifications.length > 0 && (
            <details open>
              <summary>处理通知</summary>
              {notifications.slice(0, 6).map(({ c, e }, i) => (
                <p key={i}>{c.id} · {timeline(e)}</p>
              ))}
            </details>
          )}
          {!rows.length && <p>还没有记录，提交后可在这里查看进度。</p>}
          {rows.map((c) => (
            <article key={c.id}>
              <strong>{c.data.kind}¥{money(c.data)}</strong>
              <em>{c.status}</em>
              <p>
                {c.id} · {c.data.date}
                <br />
                {c.data.plate} · 运单 {c.data.waybill}
              </p>
              <Photos files={c.data.files} />
              <History c={c} />
              {states.indexOf(c.status) < 2 && (
                <button
                  type="button"
                  onClick={() => open(c)}
                >
                  {c.status === states[0] ? "修改报销" : "修改并重提"} →
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
function Finance({ rows, reload, exit }: { rows: Claim[]; reload: () => void; exit: () => void }) {
  const [tab, setTab] = useState(0),
    [owner, setOwner] = useState(""),
    [kind, setKind] = useState(""),
    [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [selected, pick] = useState<Claim>(),
    [reason, setReason] = useState(""),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false);
  const match = rows.filter((c) =>
    (!owner || owner === c.owner) && (!kind || kind === c.data.kind) &&
    (!from || c.data.date >= from) && (!to || c.data.date <= to)
  );
  const shown = match.filter((c) => c.status === states[tab]);
  const stale = selected && rows.find((c) => c.id === selected.id)?.version !== selected.version;
  function open(c?: Claim) {
    pick(c);
    setReason("");
    setNote("");
  }
  async function act(action: string) {
    if (!selected || busy) return;
    if (
      action === "已付款" &&
      !globalThis.confirm(
        "请确认已核对 " + selected.name + " 的收款信息及线下付款回执，实际支付 ¥" +
          money(selected.data) + "。此操作只登记结果。",
      )
    ) return;
    setBusy(true);
    try {
      await save({
        key: crypto.randomUUID(),
        id: selected.id,
        version: selected.version,
        reason,
        action,
      });
      open();
      setNote(selected.id + " · 已记录" + action);
    } catch (e) {
      setNote(describeError(e));
    } finally {
      setBusy(false);
      reload();
    }
  }
  return (
    <section className="finance">
      <header>
        <span className="logo">
          <Icon n="brand" />
        </span>
        <b className="grow">行程账本　/　财务端</b>
        <button type="button" onClick={exit}>
          <Icon n="exit" />退出
        </button>
      </header>
      <main>
        <div className="row">
          <h1 className="grow">报销工作台</h1>
          <button type="button" onClick={reload}>刷新记录</button>
        </div>
        <nav>
          {states.map((s, i) => (
            <button
              type="button"
              className={i === tab ? "active" : ""}
              key={s}
              onClick={() => {
                setTab(i);
                open();
              }}
            >
              {s}
              {match.filter((c) => c.status === s).length}
            </button>
          ))}
        </nav>
        <section className="board">
          <div className="filters">
            <select aria-label="司机" value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">全部司机</option>
              {[...new Map(rows.map((c) => [c.owner, c.name]))].map(([id, n]) => (
                <option key={id} value={id}>{n}</option>
              ))}
            </select>
            <select aria-label="费用类型" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">全部费用</option>
              {types.map((t) => <option key={t}>{t}</option>)}
            </select>
            费用日期 <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /> 至
            {" "}
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            <button
              type="button"
              onClick={() => {
                setOwner("");
                setKind("");
                setFrom("");
                setTo("");
              }}
            >
              重置
            </button>
          </div>
          {note && !selected && <p role="status">{note}</p>}
          <table>
            <thead>
              <tr>
                {["报销单号", "司机", "车牌号", "运单号", "费用日期", "类型", "金额", "操作"].map(
                  (t) => <th key={t}>{t}</th>,
                )}
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => (
                <tr key={c.id}>
                  <td>{c.id}</td>
                  <td>{c.name}</td>
                  <td>{c.data.plate}</td>
                  <td>{c.data.waybill}</td>
                  <td>{c.data.date}</td>
                  <td>{c.data.kind}</td>
                  <td>
                    <strong>¥{money(c.data)}</strong>
                  </td>
                  <td>
                    <button
                      type="button"
                      onClick={() => open(c)}
                    >
                      查看详情 →
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!shown.length && <center>暂无符合条件的报销单</center>}
          <p>
            共 {shown.length}{" "}
            笔　合计
            ¥{(shown.reduce((a, c) => a + Math.round(Number(c.data.amount) * 100), 0) / 100)
              .toFixed(2)}
          </p>
        </section>
      </main>
      {selected && (
        <div className="veil">
          <aside>
            <div className="row">
              <b className="grow">{selected.id}</b>
              <button type="button" disabled={busy} onClick={() => open()}>关闭 ×</button>
            </div>
            <em>{selected.status}</em>
            <h2>¥{money(selected.data)}</h2>
            <p>{summary(selected.data, selected.name)}</p>
            <Photos files={selected.data.files} />
            <h3>处理记录</h3>
            <History c={selected} />
            {note && <p className="error">{note}</p>}
            {stale
              ? (
                <button type="button" onClick={() => open(rows.find((c) => c.id === selected.id))}>
                  单据已更新，点击重新核对
                </button>
              )
              : tab === 0
              ? (
                <>
                  <textarea
                    placeholder="审核未通过时，请填写拒绝原因"
                    maxLength={500}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <div className="row">
                    <button
                      type="button"
                      className="danger"
                      disabled={busy}
                      onClick={() => act("审核未通过")}
                    >
                      审核未通过
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={() => act("审核通过")}
                    >
                      审核通过
                    </button>
                  </div>
                </>
              )
              : tab === 2
              ? (
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => act("已付款")}
                >
                  已线下打款，标记已付款
                </button>
              )
              : null}
          </aside>
        </div>
      )}
    </section>
  );
}
export function Work({ viewer, exit }: { viewer: Viewer; exit: () => void }) {
  const [rows, set] = useState<Claim[]>([]), [error, fail] = useState("");
  const seq = useRef(0);
  async function reload() {
    const n = ++seq.current;
    try {
      const list = await request<Claim[]>("/api/claims");
      if (n === seq.current) {
        set(list);
        fail("");
      }
    } catch (e) {
      if (n === seq.current) fail(describeError(e));
    }
  }
  useEffect(() => {
    reload();
    const t = setInterval(reload, 6000);
    return () => clearInterval(t);
  }, []);
  return (
    <>
      {error && <p className="error">{error}</p>}
      {viewer.role === "admin"
        ? <Finance rows={rows} reload={reload} exit={exit} />
        : <Driver rows={rows} viewer={viewer} reload={reload} exit={exit} />}
    </>
  );
}
