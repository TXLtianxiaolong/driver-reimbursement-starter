import { useState } from "react";
import { type Claim, type Fields, keys, kinds, labels, validate } from "../../backend/claim.ts";
import {
  attachmentUrl,
  ConflictError,
  describeError,
  postJson,
  recognizeImage,
  recognizeText,
  uploadAttachment,
} from "./api.ts";
import { analyze, mergeFields, prompt } from "./extract.ts";
import { billNumbers, normalizeNo } from "../../backend/duplicates.ts";
const blank: Fields = { kind: "", day: "", amount: "", waybill: "", plate: "", receipt: "" };
export function Editor(
  { claim, name, done, cancel, refresh, reopen }: {
    refresh: () => Promise<void>;
    reopen?: () => void;
    claim?: Claim;
    name: string;
    done: () => void;
    cancel: () => void;
  },
) {
  const [id] = useState(() => claim?.id ?? crypto.randomUUID());
  const [fields, set] = useState<Fields>(() =>
    claim ? Object.fromEntries(keys.map((k) => [k, claim[k]])) as Fields : blank
  );
  const [warnings, setWarnings] = useState<string[]>([]);
  const [extras, setExtras] = useState<string[]>(claim?.extraReceipts ?? []);
  async function supplement(files: File[]) {
    if (!files.length || busy) return;
    if (files.length + extras.length > 2) {
      fail("每单最多 3 张凭证，请减少补充图片数量");
      return;
    }
    wait("上传补充凭证…");
    fail("");
    warn(null);
    try {
      const ids = [];
      for (const file of files) ids.push((await uploadAttachment(file)).id);
      setExtras([...extras, ...ids]);
    } catch (e) {
      fail(describeError(e));
    } finally {
      wait("");
    }
  }
  const [split, setSplit] = useState(false);
  const [message, type] = useState("");
  const [log, chat] = useState<string[]>([]);
  const [busy, wait] = useState("");
  const [error, fail] = useState("");
  const [numbers, setNumbers] = useState({
    invoiceNo: claim?.invoiceNo ?? "",
    paymentNo: claim?.paymentNo ?? "",
  });
  const [duplicate, warn] = useState<string[] | null>(null);
  function change(delta: Partial<Fields>) {
    set({ ...fields, ...delta });
    warn(null);
    fail("");
  }
  async function send(file?: File) {
    if (busy || (!file && !message.trim())) return;
    wait(file ? "上传并识别票据…" : "正在整理费用…");
    fail("");
    try {
      const delta: Partial<Fields> = {};
      const msg = message.trim();
      const issues = [...warnings];
      const nextNumbers = file && fields.receipt
        ? { invoiceNo: "", paymentNo: "" }
        : { ...numbers };
      const addNumbers = (codes: typeof numbers) => {
        for (const k of ["invoiceNo", "paymentNo"] as const) {
          if (!nextNumbers[k]) nextNumbers[k] = codes[k];
          else if (codes[k] && normalizeNo(nextNumbers[k]) !== codes[k]) {
            issues.push(
              (k === "invoiceNo" ? "发票号码" : "支付流水号") + "与识别结果 " + codes[k] +
                " 不一致，请核对。",
            );
          }
        }
      };
      const add = (source: ReturnType<typeof analyze>, label: string) => {
        const diff = mergeFields({ ...fields, ...delta }, source.fields, label);
        Object.assign(delta, diff.delta);
        issues.push(...source.warnings, ...diff.warnings);
      };
      if (msg) {
        const local = analyze(msg, null);
        const recognizedText = local.multiple
          ? null
          : await recognizeText(msg, prompt).catch(() => null);
        const parsed = recognizedText ? analyze(msg, recognizedText) : local;
        if (parsed.multiple) {
          setSplit(true);
          warn(null);
          return;
        }
        add(parsed, "消息");
        addNumbers(billNumbers(msg, recognizedText));
      }
      if (file) {
        const photo = await uploadAttachment(file);
        delta.receipt = photo.id;
        const r = await recognizeImage(file, prompt).catch(() => null);
        const codes = billNumbers(typeof r?.text === "string" ? r.text : "", r);
        const recognized = analyze("", r);
        if (recognized.multiple) {
          issues.push("票据中有多项费用或金额，未自动填入。请核对本单对应的一笔费用。");
        } else {
          addNumbers(codes);
          add(recognized, "票据");
        }
      }
      setWarnings([...new Set(issues)]);
      setNumbers(nextNumbers);
      setSplit(false);
      const found = keys.filter((k) => k !== "receipt" && delta[k]).map((k) =>
        labels[k] + " " + delta[k]
      );
      const missing = keys.filter((k) => !(delta[k] || fields[k])).map((k) => labels[k]);
      chat([
        ...log,
        (file ? "已上传票据  " : "") + msg,
        (found.length
          ? "已填入" + found.join("、") + "。"
          : "未填入新字段，已保留手动填写的内容。") +
        (issues.length
          ? "请核对下方提示。"
          : missing.length
          ? "还缺" + missing.join("、") + "。"
          : "信息已齐，请核对后提交。"),
      ]);
      change(delta);
      type("");
    } catch (e) {
      fail(describeError(e));
    } finally {
      wait("");
    }
  }
  async function save(confirmDuplicate = false) {
    if (busy || reopen || split || warnings.length || message.trim()) return;
    const problem = validate(fields);
    if (problem) {
      fail(problem);
      return;
    }
    wait("正在保存…");
    fail("");
    try {
      const r = await postJson<{ duplicate?: boolean; reasons?: string[] }>("/api/claims", {
        ...fields,
        ...numbers,
        extraReceipts: extras,
        id,
        version: claim?.version ?? 0,
        action: "save",
        confirmDuplicate,
      });
      if (r.duplicate) warn(r.reasons ?? ["存在相似记录"]);
      else done();
    } catch (e) {
      if (e instanceof ConflictError) await refresh();
      fail(describeError(e));
    } finally {
      wait("");
    }
  }
  const missing = keys.filter((k) => !fields[k].trim()).map((k) => labels[k]);
  return (
    <fieldset disabled={!!busy}>
      <div className="row">
        <h2>{claim ? "修改报销单" : "新建报销"}</h2>
        <button type="button" onClick={cancel}>返回记录</button>
      </div>
      {claim?.status === "rejected" && <p className="error">退回原因 · {claim.history[0].reason}
      </p>}
      <section className="panel talk">
        <h3>报销助手</h3>
        <p className="bubble">告诉我一笔费用，发送票据照片，我会帮你填写下方表单。</p>
        {!log.length && <p className="example">例如：今天停车费 25 元，粤B12345，运单号 YD0123</p>}
        {log.map((s, i) => <p key={i} className={i % 2 ? "bubble" : "bubble mine"}>{s}</p>)}
        <div className="compose">
          <label className="file">
            ＋ 票据<input
              aria-label="发送票据"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) send(f);
                e.target.value = "";
              }}
            />
          </label>
          <input
            aria-label="费用消息"
            maxLength={1000}
            placeholder="输入费用信息"
            value={message}
            onChange={(e) => {
              type(e.target.value);
              setSplit(false);
              warn(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) send();
            }}
          />
          <button
            type="button"
            className="primary"
            disabled={!message.trim()}
            onClick={() => send()}
          >
            发送
          </button>
        </div>
        {split && (
          <p role="alert" className="error">
            检测到多笔费用或多个金额，请分开提交。请只保留一笔费用和对应金额后重新发送。本次未更新表单或上传新票据。
          </p>
        )}
        <small>
          每单 1 至 3 张发票、小票或支付截图。首张用于填写表单，支持 JPG、PNG、WebP，每张最大 10
          MB。
        </small>
        {busy && <p role="status">{busy}</p>}
      </section>
      <section className="panel form">
        <div className="row">
          <h3>核对报销信息</h3>
          <small>报销人 · {name}</small>
        </div>
        <div className="choices">
          {kinds.map((k) => (
            <button
              type="button"
              key={k}
              className={fields.kind === k ? "active" : ""}
              onClick={() => change({ kind: k })}
            >
              {k}
            </button>
          ))}
        </div>
        <div className="grid">
          {(["amount", "day", "plate", "waybill"] as const).map((k) => (
            <label key={k}>
              {labels[k]}
              {k === "amount" ? "（元）" : ""}
              <input
                type={k === "day" ? "date" : "text"}
                inputMode={k === "amount" ? "decimal" : "text"}
                value={fields[k]}
                placeholder={k === "amount" ? "0.00" : "请输入" + labels[k]}
                onChange={(e) => change({ [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <small>车牌与运单必须匹配模拟台账，例如粤B12345 与 YD0123。</small>
        {fields.receipt && (
          <div className="row">
            <a href={attachmentUrl(fields.receipt)} target="_blank" rel="noreferrer">
              <img className="thumb" alt="票据照片" src={attachmentUrl(fields.receipt)} />
            </a>
            <small>主凭证 · 再次发送可替换</small>
            <button
              type="button"
              onClick={() => {
                setNumbers({ invoiceNo: "", paymentNo: "" });
                change({ receipt: extras[0] ?? "" });
                setExtras(extras.slice(1));
              }}
            >
              移除
            </button>
          </div>
        )}
        {extras.map((id, i) => (
          <div key={id} className="row">
            <a href={attachmentUrl(id)} target="_blank" rel="noreferrer">
              <img className="thumb" alt={"补充凭证 " + (i + 1)} src={attachmentUrl(id)} />
            </a>
            <small>补充凭证 {i + 1}</small>
            <button
              type="button"
              onClick={() => {
                setExtras(extras.filter((x) => x !== id));
                warn(null);
                fail("");
              }}
            >
              移除
            </button>
          </div>
        ))}
        {fields.receipt && extras.length < 2 && (
          <label className="file">
            ＋ 补充凭证（还可加 {2 - extras.length} 张）
            <input
              aria-label="补充凭证"
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                supplement(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </label>
        )}
        <div className="grid">
          {(["invoiceNo", "paymentNo"] as const).map((k) => (
            <label key={k}>
              {k === "invoiceNo" ? "发票号码" : "支付流水号"}（选填）
              <input
                value={numbers[k]}
                maxLength={80}
                placeholder="可核对或补填"
                onChange={(e) => {
                  setNumbers({ ...numbers, [k]: e.target.value });
                  warn(null);
                  fail("");
                }}
              />
            </label>
          ))}
        </div>
        <small>如有号码，请填写 6 至 64 位字母或数字。换票后重新识别号码。</small>
        {missing.length > 0 && <small>还需填写 · {missing.join("、")}</small>}
        {warnings.length > 0 && (
          <div className="notice">
            <div role="alert">
              <b>请核对费用信息</b>
              {warnings.map((w) => <p key={w}>{w}</p>)}
            </div>
            <p>请对照原件修改上方表单，确认本单只包含一笔费用。</p>
            <button type="button" onClick={() => setWarnings([])}>已核对，使用表单内容</button>
          </div>
        )}
        {error && !reopen && <p className="error" role="alert">{error}</p>}
        {reopen
          ? (
            <div className="error" role="alert">
              <p>报销单已变更，本次修改未保存。打开最新版本将放弃当前编辑。</p>
              <button type="button" onClick={reopen}>查看最新版本</button>
            </div>
          )
          : duplicate
          ? (
            <div className="notice risk-note" role="alert">
              <b>疑似重复报销</b>
              <p>与你的其他报销单相比，{duplicate.join("、")}。请核对是否为同一笔费用。</p>
              <div className="row">
                <button type="button" onClick={() => warn(null)}>返回核对</button>
                <button
                  type="button"
                  className="primary"
                  disabled={!!message.trim() || !!warnings.length}
                  onClick={() => save(true)}
                >
                  仍然提交
                </button>
              </div>
            </div>
          )
          : (
            <button
              type="button"
              className="primary wide"
              disabled={!!missing.length || !!message.trim() || !!warnings.length}
              onClick={() => save()}
            >
              {split
                ? "请先拆分费用"
                : warnings.length
                ? "请先核对费用信息"
                : message.trim()
                ? "请先发送或清空消息"
                : claim?.status === "rejected"
                ? "重新提交"
                : claim
                ? "保存修改"
                : "确认提交"}
            </button>
          )}
      </section>
    </fieldset>
  );
}
