import { validParkingTime } from "../../details.ts";
import { RequestEditor, Requirements } from "./Supplement.tsx";
import { parseExpense } from "./expenseText.ts";
import { extraFields, type Extras, requestedFields, type Supplement } from "../../details.ts";
import { useEffect, useRef, useState as state } from "react";
import {
  attachmentUrl,
  describeError,
  loadViewer,
  logout,
  onSessionExpired,
  postJson,
  recognizeImage,
  recognizeText,
  request,
  uploadAttachment,
  type Viewer,
} from "./api.ts";
import { LocalLogin } from "./LocalLogin.tsx";
const url = "/api/claims",
  kinds = ["高速费", "停车费", "油费", "电费"],
  stages = ["待审核", "审核未通过", "待付款", "已付款"];
const fields = {
  kind: "费用类型",
  amount: "金额（元）",
  day: "费用日期",
  plate: "车牌号",
  waybill: "运单号",
  receipt: "票据照片",
};
type Key = keyof typeof fields;
const keys = Object.keys(fields) as Key[];
type Form = Record<Key, string> & { supplement?: Supplement | null; details?: Extras };
type Claim = Form & {
  id: string;
  version: number;
  status: string;
  driver: string;
  username: string;
  history: {
    version: number;
    action: string;
    reason: string;
    time: string;
    by: string;
    unread: boolean;
    snapshot: Form;
  }[];
};
const empty: Form = { kind: "", amount: "", day: "", plate: "", waybill: "", receipt: "" };
function Summary({ item }: { item: Form }) {
  const d = item.details;
  if (!d || !Object.keys(d).length) return null;
  return (
    <div
      style={{
        background: "#edf9f5",
        padding: 14,
        borderRadius: 12,
        marginTop: 12,
        whiteSpace: "pre-wrap",
      }}
    >
      <b>司机补充信息</b>
      {extraFields(item.kind).map(([key, label, type]) =>
        d[key] && (
          <p key={key}>{label}{type === "datetime-local" ? d[key].replace("T", " ") : d[key]}</p>
        )
      )}
      {d.note && <p>补充说明{d.note}</p>}
    </div>
  );
}
function Brand() {
  return (
    <strong className="brand">
      <svg width="34" height="34" viewBox="0 0 36 36">
        <rect width="36" height="36" rx="11" fill="#1ed4ad" />
        <path d="M7 27L15 9H19L13 27M18 27L22 17L26 27" fill="white" />
        <circle cx="26" cy="10" r="3" fill="#083e40" />
      </svg>途记
    </strong>
  );
}
function Road() {
  return (
    <svg viewBox="0 0 520 260" className="road" aria-hidden="true">
      <circle cx="375" cy="100" r="72" fill="#ffca75" />
      <path fill="#167475" d="M0 150L96 77L203 154L274 104L338 150L456 67L520 121V260H0" />
      <path fill="#239e8d" d="M0 170Q85 108 220 164T520 135V260H0" />
      <path fill="#143a47" d="M0 260L270 164H370L520 227V260" />
      <path stroke="#fff" strokeWidth="5" strokeDasharray="32 20" d="M85 260L300 164" />
      <g transform="translate(202 99)">
        <rect width="109" height="73" rx="6" fill="#ecfff7" />
        <path fill="#27dab0" d="M313 118H349L373 144V171H313Z" transform="translate(-202 -99)" />
        <path fill="#123e48" d="M120 25H144L159 44H120Z" />
        <path stroke="#1ec49c" strokeWidth="7" d="M27 28H83M22 42H63" />
        {[26, 139].map((x) => (
          <g key={x}>
            <circle cx={x} cy="73" r="16" fill="#091f30" />
            <circle cx={x} cy="73" r="7" fill="#98c3c2" />
          </g>
        ))}
      </g>
    </svg>
  );
}
export function App() {
  const [user, set] = state<Viewer | null>(), [notice, note] = state("");
  useEffect(() => {
    const c = new AbortController();
    loadViewer(c.signal).then(set).catch(() => {
      if (!c.signal.aborted) set(null);
    });
    const off = onSessionExpired(() => {
      set(null);
      note("登录已过期，请重新登录");
    });
    return () => {
      off();
      c.abort();
    };
  }, []);
  if (user === undefined) return <main>正在加载…</main>;
  if (!user) {
    return (
      <div className="gate">
        <section className="welcome">
          <Brand />
          <h1>
            一路垫付，<br />随手报销。
          </h1>
          <p>司机随手拍票，财务在线审核</p>
          <Road />
        </section>
        <LocalLogin notice={notice} onSignedIn={set} />
      </div>
    );
  }
  return (
    <Desk
      user={user}
      exit={() =>
        logout().then(() => {
          note("");
          set(null);
        }).catch((e) => alert(describeError(e)))}
    />
  );
}
function Badge({ s }: { s: string }) {
  return <span className={"badge b" + stages.indexOf(s)}>{s}</span>;
}
function Receipt({ id }: { id: string }) {
  return (
    <a target="_blank" rel="noreferrer" href={attachmentUrl(id)}>
      <img src={attachmentUrl(id)} alt="票据原图" />查看原图 ↗
    </a>
  );
}
function Desk({ user, exit }: { user: Viewer; exit: () => void }) {
  const admin = user.role === "admin";
  const [rows, put] = state<Claim[]>([]),
    [tab, go] = state(admin ? "待审核" : "新建报销"),
    [chosen, open] = state<Claim | null>(null),
    [err, error] = state(""),
    [hint, say] = state(""),
    [driver, d] = state(""),
    [kind, k] = state(""),
    [from, f] = state(""),
    [to, t] = state("");
  const seq = useRef(0);
  async function refresh() {
    const n = ++seq.current;
    try {
      const data = await request<Claim[]>(url);
      if (n === seq.current) {
        put(data);
        error("");
      }
    } catch (e) {
      if (n === seq.current) error(describeError(e));
    }
  }
  useEffect(() => {
    refresh();
    const i = setInterval(refresh, 10000);
    return () => clearInterval(i);
  }, []);
  function view(r: Claim) {
    open(r);
    if (!admin && r.history.some((h) => h.unread)) {
      postJson(url, { id: r.id, action: "已读", version: r.version }).then(refresh).catch((e) =>
        error(describeError(e))
      );
    }
  }
  const latest = chosen && rows.find((r) => r.id === chosen.id && r.version > chosen.version);
  const messages = rows.flatMap((r) =>
    r.history.filter((h) => ["审核通过", "审核未通过", "补发要求", "已付款"].includes(h.action))
      .map((h) => ({
        r,
        h,
      }))
  ).sort((a, b) => b.h.time.localeCompare(a.h.time));
  const count = messages.filter((x) => x.h.unread).length;
  const filtered = rows.filter((r) =>
    (!driver || driver === r.username) && (!kind || kind === r.kind) && (!from || r.day >= from) &&
    (!to || r.day <= to)
  );
  const list = admin
    ? filtered.filter((r) => r.status === tab)
    : rows.filter((r) => tab === "全部" || tab === r.status);
  function complete(msg: string) {
    open(null);
    say(msg);
    if (!admin) go("全部");
    refresh();
    setTimeout(() => say(""), 3500);
  }
  return (
    <div className={admin ? "finance" : "mobile"}>
      <header>
        <div>
          <Brand />
          <b>{admin ? "财务工作台" : "司机报销"}</b>
          <small>{user.displayName}</small>
          <button type="button" className="link" onClick={exit}>退出</button>
        </div>
      </header>
      <main>
        {err && <p className="error">{err}</p>}
        {hint && <p className="toast">{hint}</p>}
        {!admin && (
          <nav>
            {["新建报销", "全部", "消息"].map((s, i) => (
              <button
                type="button"
                key={s}
                className={(i === 1 ? ["全部", ...stages].includes(tab) : tab === s)
                  ? "active"
                  : ""}
                onClick={() => go(s)}
              >
                {i === 1 ? "我的记录" : s}
                {i === 2 && count > 0 && <em>{count}</em>}
              </button>
            ))}
          </nav>
        )}
        {!admin && (
          <div hidden={tab !== "新建报销"}>
            <Editor user={user} done={complete} />
          </div>
        )}
        {tab === "消息"
          ? (
            <>
              <h2>消息中心</h2>
              {!messages.length && <p className="box">审核和付款结果将在这里通知你。</p>}
              {messages.map(({ r, h }) => (
                <button
                  type="button"
                  className="row"
                  key={r.id + h.version}
                  onClick={() => view(r)}
                >
                  <b>
                    {h.unread && <em>新</em>}
                    {h.action} · {h.snapshot.kind} ¥{h.snapshot.amount}
                  </b>
                  <p>{h.reason || h.snapshot.waybill}</p>
                  {h.reason && <Requirements item={h.snapshot} />}
                  <small>{new Date(h.time).toLocaleString()}</small>
                </button>
              ))}
            </>
          )
          : tab !== "新建报销" && (
            <>
              {admin
                ? (
                  <>
                    <div className="split">
                      <h1>报销管理</h1>
                      <button type="button" onClick={refresh}>↻ 刷新列表</button>
                    </div>
                    <div className="stats">
                      {stages.map((s, i) => (
                        <button
                          type="button"
                          key={s}
                          className={s === tab ? "selected" : ""}
                          onClick={() => go(s)}
                        >
                          <Badge s={s} />
                          <strong>{filtered.filter((r) => r.status === s).length}</strong>
                          <small>0{i + 1}</small>
                        </button>
                      ))}
                    </div>
                    <div className="filters">
                      <select aria-label="司机" value={driver} onChange={(e) => d(e.target.value)}>
                        <option value="">全部司机</option>
                        {[...new Map(rows.map((r) => [r.username, r.driver]))].map(([u, n]) => (
                          <option key={u} value={u}>{n} · {u}</option>
                        ))}
                      </select>
                      <select
                        aria-label="费用类型"
                        value={kind}
                        onChange={(e) => k(e.target.value)}
                      >
                        <option value="">全部费用</option>
                        {kinds.map((s) => <option key={s}>{s}</option>)}
                      </select>费用日期<input
                        aria-label="开始日期"
                        type="date"
                        value={from}
                        onChange={(e) => f(e.target.value)}
                      />至<input
                        aria-label="结束日期"
                        type="date"
                        value={to}
                        onChange={(e) => t(e.target.value)}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          d("");
                          k("");
                          f("");
                          t("");
                        }}
                      >
                        重置
                      </button>
                    </div>
                  </>
                )
                : (
                  <div className="split">
                    <h2>我的记录</h2>
                    <select aria-label="处理状态" value={tab} onChange={(e) => go(e.target.value)}>
                      {["全部", ...stages].map((s) => <option key={s}>{s}</option>)}
                    </select>
                  </div>
                )}
              <section className={admin ? "box table" : ""}>
                <div className="split">
                  <b>{admin ? tab : "合计"} · {list.length} 笔</b>
                  <strong>
                    ¥ {(list.reduce((a, r) => a + Math.round(+r.amount * 100), 0) / 100).toFixed(2)}
                  </strong>
                </div>
                {admin && (
                  <div className="grid head">
                    {"司机 费用类型 金额 费用日期 车牌号 运单号 操作".split(" ").map((s) => (
                      <span key={s}>{s}</span>
                    ))}
                  </div>
                )}
                {list.map((r) => (
                  <button
                    type="button"
                    key={r.id}
                    className={admin ? "grid" : "row"}
                    onClick={() => view(r)}
                  >
                    {admin
                      ? (
                        <>
                          <span>
                            {r.driver}
                            <small>{r.username}</small>
                          </span>
                          <span>{r.kind}</span>
                          <b>¥{r.amount}</b>
                          <span>{r.day}</span>
                          <span>{r.plate}</span>
                          <span>{r.waybill}</span>
                          <strong>
                            {tab === "待审核"
                              ? "去审核"
                              : tab === "审核未通过"
                              ? "补发要求"
                              : tab === "待付款"
                              ? "核对付款"
                              : "详情"} ›
                          </strong>
                        </>
                      )
                      : (
                        <>
                          <div className="split">
                            <b>{r.kind}¥{r.amount}</b>
                            <Badge s={r.status} />
                          </div>
                          <small>{r.day} · {r.plate} · {r.waybill}</small>
                          {r.history[0].reason && <p className="error">{r.history[0].reason}</p>}
                        </>
                      )}
                  </button>
                ))}
                {!list.length && (
                  <div className="blank">
                    <svg width="56" height="62" viewBox="0 0 56 62">
                      <path
                        d="M8 4H48V54L38 49L28 54L18 49L8 54Z"
                        fill="#def4ee"
                        stroke="#47ab97"
                        strokeWidth="2"
                      />
                      <path d="M17 18H39M17 27H39M17 36H30" stroke="#47ab97" strokeWidth="3" />
                    </svg>
                    <p>暂无{admin ? tab : ""}报销单</p>
                  </div>
                )}
              </section>
            </>
          )}
      </main>
      {chosen && (
        <div className="shade">
          <aside role="dialog" aria-label="报销详情">
            <div className="split">
              <h2>{!admin && chosen.status === "审核未通过" ? "补充报销材料" : "报销详情"}</h2>
              <button
                type="button"
                onClick={() => {
                  open(null);
                  refresh();
                }}
              >
                关闭 ×
              </button>
            </div>
            {latest && (
              <div role="alert" className="warn">
                此单已更新，当前状态为{latest.status}。载入新版将清除未保存的修改。
                <button type="button" onClick={() => view(latest)}>载入最新报销单</button>
              </div>
            )}
            <fieldset disabled={!!latest}>
              <Editor key={chosen.version} user={user} row={chosen} done={complete} />
            </fieldset>
          </aside>
        </div>
      )}
    </div>
  );
}
function Editor({ user, row, done }: { user: Viewer; row?: Claim; done: (s: string) => void }) {
  const admin = user.role === "admin", edit = !admin && (!row || stages.indexOf(row.status) < 2);
  const [data, set] = state<Form>(row || empty),
    [busy, wait] = state(""),
    [reason, why] = state(row?.history[0].reason ?? ""),
    [draft, change] = state<Supplement>(
      (row?.status === "审核未通过" && row.supplement) ||
        { fields: [], questions: [], answers: [], replace: false },
    ),
    [answers, reply] = state<string[]>(row?.supplement?.answers ?? []),
    [err, error] = state(""),
    [msg, type] = state(""),
    [chat, push] = state<string[]>([]);
  const details = data.details ?? {};
  const updateExtra = (k: string, v: string) => set({ ...data, details: { ...details, [k]: v } });
  const required = requestedFields(row?.supplement);
  const needsPhoto = row?.status === "审核未通过" && row.supplement?.replace &&
    data.receipt === row.receipt;
  const [invalidTime, markTime] = state<Record<string, boolean>>({});
  const issues: Record<string, string> = {};
  for (const [key, label] of required) if (!details[key]?.trim()) issues[key] = "请填写" + label;
  if (data.kind === "停车费" || required.some(([k]) => k === "start" || k === "end")) {
    for (const [key, label] of [["start", "入场时间"], ["end", "出场时间"]]) {
      if (invalidTime[key] || (details[key] && !validParkingTime(details[key]))) {
        issues[key] = label + "的日期或时间无效，请检查年月日和时分";
      } else if (details[key] && details[key].startsWith("0001-")) {
        issues[key] = label + "的年份为 0001，请改为实际年份";
      }
    }
    if (
      !issues.start && !issues.end && details.start && details.end && details.end < details.start
    ) issues.end = "出场时间不能早于入场时间";
  }
  const incomplete = [
    ...Object.values(issues),
    ...(row?.supplement?.questions ?? []).filter((_, i) => !answers[i]?.trim()).map((q) =>
      "请回复「" + q + "」"
    ),
    ...(needsPhoto ? ["请更换票据照片"] : []),
  ];
  const picker = useRef<HTMLInputElement>(null);
  const [uploadError, showUploadError] = state("");
  async function replacePhoto(file: File) {
    if (!row || !edit || busy) return;
    error("");
    showUploadError("");
    wait("正在上传新图片…");
    try {
      const uploaded = await uploadAttachment(file);
      set((previous) => ({ ...previous, receipt: uploaded.id }));
    } catch (e) {
      showUploadError(describeError(e) + " 当前票据已保留，请重新选择。");
    } finally {
      wait("");
    }
  }
  const extras = edit
    ? (
      <fieldset disabled={!!busy} style={{ marginTop: 14 }}>
        <b>{data.kind}补充信息</b>
        <small>
          {required.length || row?.supplement?.questions.length
            ? "标有 * 的项目为财务要求，补齐后才能提交"
            : "选填"}
        </small>

        {row?.supplement?.questions.map((q, i) => (
          <label key={q}>
            * {q}
            <textarea
              maxLength={500}
              placeholder="填写回复"
              value={answers[i] ?? ""}
              onChange={(e) => {
                const next = [...answers];
                next[i] = e.target.value;
                reply(next);
              }}
            />
          </label>
        ))}
        <div className="pair">
          {[
            ...required,
            ...extraFields(data.kind).filter(([k]) => !required.some(([key]) => k === key)),
          ].map(([key, label, type]) => (
            <label key={key}>
              {required.some(([k]) => k === key) ? "* " : ""}
              {label}
              <input
                aria-invalid={!!issues[key]}
                onInput={type === "datetime-local"
                  ? (e) => {
                    const bad = e.currentTarget.validity.badInput;
                    markTime((prev) => ({ ...prev, [key]: bad }));
                  }
                  : undefined}
                onBlur={type === "datetime-local"
                  ? (e) => {
                    const bad = e.currentTarget.validity.badInput;
                    markTime((prev) => ({ ...prev, [key]: bad }));
                  }
                  : undefined}
                type={type === "decimal" ? "text" : type}
                inputMode={type === "decimal" ? "decimal" : undefined}
                placeholder="请输入"
                maxLength={60}
                value={details[key] ?? ""}
                onChange={(e) => updateExtra(key, e.target.value)}
              />
              {issues[key] && <small className="error">{issues[key]}</small>}
            </label>
          ))}
          <label>
            补充说明<textarea
              rows={3}
              style={{ margin: 0 }}
              maxLength={500}
              placeholder="可在此回复财务，说明费用明细或修改内容"
              value={details.note ?? ""}
              onChange={(e) => updateExtra("note", e.target.value)}
            />
          </label>
        </div>
      </fieldset>
    )
    : <Summary item={data} />;
  const returned = row?.status === "审核未通过" && edit;
  const missing = keys.filter((key) => !data[key].trim());
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [chat, busy]);
  async function identify(file?: File) {
    if (busy || (!file && !msg.trim())) return;
    const prompt =
      "提取单笔费用，kind仅限高速费、停车费、油费、电费，amount为实付元数，day为YYYY-MM-DD，plate车牌号，waybill运单号。缺失省略，不要推测。没有日期则禁止返回day。" +
      (file ? "" : "仅出现今天、昨天等相对日期时参考今天：" +
        new Date().toLocaleDateString("sv-SE"));
    error("");
    wait("正在识别…");
    try {
      if (file) {
        const a = await uploadAttachment(file);
        set((v) => ({ ...v, receipt: a.id }));
        push((v) => [...v, "已上传票据"]);
      } else {
        push((v) => [...v, msg]);
        type("");
      }
      const local = parseExpense(msg);
      let fallback = false;
      const res = file
        ? await recognizeImage(file, prompt)
        : await recognizeText(msg, prompt).catch((e) => {
          if (!Object.keys(local).length) throw e;
          fallback = true;
          return local;
        });
      if (!file && !res) fallback = true;
      const patch: Partial<Form> = {};
      const differences: string[] = [];
      for (const key of keys) {
        const val = res?.[key] ?? (file ? undefined : local[key]);
        if (
          key === "receipt" || !["string", "number"].includes(typeof val) || !String(val).trim() ||
          (key === "kind" && !kinds.includes(String(val)))
        ) continue;
        const value = String(val).trim();
        if (key === "day" && !/^\d{4}-\d\d-\d\d$/.test(value)) continue;
        if (data[key]) {
          if (data[key] !== value && !(key === "amount" && +data[key] === +value)) {
            differences.push(fields[key] + "识别为 " + value);
          }
          continue;
        }
        patch[key] = value;
      }
      set((v) => ({ ...v, ...patch }));
      push((v) => [
        ...v,
        (fallback ? "在线识别不可用，已尝试本地提取。" : "") + (Object.keys(patch).length
          ? "已填入" + Object.keys(patch).map((x) =>
            fields[x as Key]
          ).join("、") + "，请核对。"
          : "没有新增字段，请核对下方内容。") +
        (differences.length
          ? " 已保留原值：" + differences.join("，") + "，如需更改请手动修改。"
          : ""),
      ]);
    } catch (e) {
      push((v) => [...v, describeError(e) + " 可手动补录。"]);
    } finally {
      wait("");
    }
  }
  const paymentDialog = useRef<HTMLDialogElement>(null);
  async function save(action: string) {
    if (busy) return;
    if (["审核未通过", "补发要求"].includes(action) && !reason.trim()) {
      error("请填写拒绝原因");
      return;
    }
    wait("正在保存…");
    error("");
    try {
      const body = {
        details: data.details ?? {},
        ...Object.fromEntries(keys.map((x) => [x, data[x]])),
        id: row?.id,
        version: row?.version,
        action,
        reason,
        ...draft,
        answers,
      };
      const result = await postJson<{ duplicate?: boolean }>(url, body);
      if (result.duplicate) {
        if (
          !confirm("你已有费用类型、日期、运单号和金额相同的报销单，可能重复。仍要继续提交吗？")
        ) return;
        await postJson(url, { ...body, confirm: true });
      }
      set(empty);
      push([]);
      type("");
      done(action === "提交" ? "已提交财务审核" : action + "，已通知司机");
    } catch (e) {
      error(describeError(e));
    } finally {
      wait("");
    }
  }
  return (
    <>
      {row && (
        <>
          <Badge s={row.status} />
          <small>单号 {row.id.slice(0, 8).toUpperCase()}</small>
          {row.history[0].reason && <p className="error">退回原因 · {row.history[0].reason}</p>}
          {!edit && <Requirements item={row} />}
          {edit && (
            <section className="box">
              <div className="split">
                <h2>票据照片</h2>
                <button
                  type="button"
                  className="primary"
                  disabled={!!busy}
                  onClick={() => picker.current?.click()}
                >
                  更换图片
                </button>
                <input
                  type="file"
                  hidden
                  ref={picker}
                  aria-label="选择新票据照片"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={!!busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) replacePhoto(file);
                  }}
                />
              </div>
              {needsPhoto && <p className="warn">财务要求更换图片，请上传新的票据照片。</p>}
              <small>支持 JPG、PNG、WebP，单张不超过 10 MB</small>
              {busy && <p role="status">{busy}</p>}
              {uploadError && <p className="error" role="alert">{uploadError}</p>}
              {data.receipt !== row.receipt && (
                <div className="split">
                  <p role="status">新图片已上传，{returned ? "重新提交" : "保存修改"}后生效。</p>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => {
                      showUploadError("");
                      set((v) => ({ ...v, receipt: row.receipt }));
                    }}
                  >
                    恢复原图
                  </button>
                </div>
              )}
              <Receipt id={data.receipt} />
            </section>
          )}
          {returned && (
            <section className="box" style={{ paddingTop: 4 }}>
              {extras}
              <small>补充后请在下方点击“修改并重新提交”。</small>
            </section>
          )}
        </>
      )}
      {!row && edit && (
        <section className="box assist">
          <h2>✦　报销助手</h2>
          <p>每次报销一笔。可发送费用描述，再上传发票、收费小票或支付截图。</p>
          <div className="chat" ref={log}>
            {chat.map((m, i) => <p className={i % 2 ? "reply" : "sent"} key={i}>{m}</p>)}
            {busy && <p>{busy}</p>}
          </div>
          <form
            className="compose"
            onSubmit={(e) => {
              e.preventDefault();
              identify();
            }}
          >
            <input
              aria-label="费用描述"
              maxLength={1000}
              disabled={!!busy}
              placeholder="例如：今天停车费35元 运单号YD123"
              value={msg}
              onChange={(e) => type(e.target.value)}
            />
            <button type="submit" className="primary" disabled={!!busy || !msg.trim()}>发送</button>
          </form>
          <label className="upload">
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <path d="M3 6H8L10 3H14L16 6H21V20H3Z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
            {data.receipt ? "更换票据" : "拍照或上传票据"}
            <input
              hidden
              disabled={!!busy}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) identify(file);
                e.target.value = "";
              }}
            />
          </label>
          <small>文字与照片将发送至百炼识别 · 单张不超过 10 MB</small>
        </section>
      )}
      <section className="box">
        <div className="split">
          <h2>{edit ? "核对报销单" : "费用信息"}</h2>
          <small>{row?.driver || user.displayName} {row?.username}</small>
        </div>
        <fieldset disabled={!!busy}>
          <div className="pair">
            {keys.slice(0, -1).map((key) => (
              <label key={key}>
                {fields[key]}
                {!edit ? <b>{data[key]}</b> : key === "kind"
                  ? (
                    <select
                      value={data.kind}
                      onChange={(e) => set({ ...data, kind: e.target.value })}
                    >
                      <option value="">请选择</option>
                      {kinds.map((s) => <option key={s}>{s}</option>)}
                    </select>
                  )
                  : (
                    <input
                      type={key === "day" ? "date" : "text"}
                      inputMode={key === "amount" ? "decimal" : "text"}
                      placeholder={key === "amount" ? "0.00" : "请输入"}
                      value={data[key]}
                      onChange={(e) => set({ ...data, [key]: e.target.value })}
                    />
                  )}
              </label>
            ))}
          </div>
          {!returned && extras}
          {(!row || !edit) && data.receipt && <Receipt id={data.receipt} />}
          {edit && incomplete.length > 0 && (
            <p className="warn" role="status">暂不能提交：{incomplete.join("；")}</p>
          )}
          {edit && missing.length > 0 && (
            <p className="warn">还需补充：{missing.map((x) => fields[x]).join("、")}</p>
          )}
          {admin && row && ["待审核", "审核未通过"].includes(row.status) && (
            <>
              <h2>{row.status === "待审核" ? "退回并要求补充" : "修改并补发要求"}</h2>
              {row.status === "审核未通过" && <small>本次清单将替换上次要求，历史记录保留。</small>}
              <label>
                退回原因 *<textarea
                  maxLength={300}
                  placeholder="例如：小票模糊，请补充停车时段"
                  value={reason}
                  onChange={(e) => why(e.target.value)}
                />
              </label>
              <RequestEditor kind={row.kind} value={draft} onChange={change} />
              {row.status === "审核未通过" && (
                <button
                  type="button"
                  className="primary wide"
                  onClick={() => save("补发要求")}
                >
                  发送更新给司机
                </button>
              )}
            </>
          )}
          {err && <p className="error">{err}</p>}
          {edit && (
            <button
              type="button"
              className="primary wide"
              disabled={!!missing.length || incomplete.length > 0}
              onClick={() => save("提交")}
            >
              {row ? row.status === "待审核" ? "保存修改" : "修改并重新提交" : "确认提交"}
            </button>
          )}
          {admin && row?.status === "待审核" && (
            <div className="pair">
              <button type="button" className="danger" onClick={() => save("审核未通过")}>
                退回并发送
              </button>
              <button
                type="button"
                className="primary"
                disabled={!!(reason.trim() || draft.fields.length || draft.replace ||
                  draft.questions.length)}
                onClick={() => save("审核通过")}
              >
                审核通过
              </button>
            </div>
          )}
          {admin && row?.status === "待付款" && (
            <>
              <p>请在线下核对收款人和转账结果后再操作。</p>
              <button
                type="button"
                className="primary wide"
                onClick={() => paymentDialog.current?.showModal()}
              >
                标记已付款
              </button>
              <dialog
                className="payment-confirm"
                ref={paymentDialog}
                aria-labelledby="payment-title"
                aria-describedby="payment-help"
              >
                <h2 id="payment-title">确认标记已付款？</h2>
                <div className="pay-amount">
                  <span>线下付款金额</span>
                  <strong>¥{row.amount}</strong>
                </div>
                <dl>
                  <dt>报销人</dt>
                  <dd>{row.driver}（{row.username}）</dd>
                  <dt>费用类型</dt>
                  <dd>{row.kind}</dd>
                  <dt>运单号</dt>
                  <dd>{row.waybill}</dd>
                </dl>
                <p id="payment-help">
                  请确认已核对收款人，且线下转账成功。确认后将更新付款状态并通知司机，系统不会发起转账。
                </p>
                <footer>
                  <button type="button" onClick={() => paymentDialog.current?.close()}>取消</button>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      paymentDialog.current?.close();
                      save("已付款");
                    }}
                  >
                    确认标记已付款
                  </button>
                </footer>
              </dialog>
            </>
          )}
        </fieldset>
      </section>
      {row && (
        <section className="box">
          <h2>处理记录</h2>
          {row.history.map((h) => (
            <details key={h.version}>
              <summary>
                {h.action} · {h.by}
                <small>{new Date(h.time).toLocaleString()}</small>
              </summary>
              <p>{h.reason}</p>
              <Requirements item={h.snapshot} />
              <p>
                {h.snapshot.kind} ¥{h.snapshot.amount} · {h.snapshot.day} · {h.snapshot.plate} ·
                {" "}
                {h.snapshot.waybill}
              </p>
              <Summary item={h.snapshot} />
              <Receipt id={h.snapshot.receipt} />
            </details>
          ))}
        </section>
      )}
    </>
  );
}
