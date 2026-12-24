import { useEffect, useRef, useState } from "react";
import {
  type Attachment,
  attachmentUrl,
  describeError,
  type DuplicateWarning,
  type FieldErrorDetail,
  fieldErrorsOf,
  getPaymentDefault,
  isApiCode,
  type PaymentDefault,
  recognizeImage,
  recognizeText,
  submitReimbursements,
  type SubmittedReimbursement,
  uploadAttachment,
} from "./api.ts";
import {
  emptyExpenseForm,
  ExpenseForm,
  type ExpenseFormValue,
  toExpenseItem,
} from "./ExpenseForm.tsx";
import { type Conflict, instructions, labels, recognizeExpenses } from "./expenseRecognition.ts";
import { DuplicateNotice, groupFieldErrors, statusLabel } from "./ReimbursementShared.tsx";

type Card = {
  id: string;
  value: ExpenseFormValue;
  conflicts: Conflict[];
  checked: boolean;
  ownPayment: boolean;
};
const paymentKeys = ["paymentMethod", "payeeName", "payeeAccount"] as const;

export function ExpenseChat() {
  const [defaults, setDefaults] = useState<PaymentDefault | null>();
  const [cards, setCards] = useState<Card[]>([]);
  const [photos, setPhotos] = useState<Attachment[]>([]);
  const [messages, setMessages] = useState<{ text: string; photo?: Attachment; reply: string }[]>(
    [],
  );
  const [text, setText] = useState("");
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState("");
  const [sendError, setSendError] = useState("");
  const [error, setError] = useState("");
  const [issues, setIssues] = useState<FieldErrorDetail[]>([]);
  const [duplicates, setDuplicates] = useState<DuplicateWarning[]>();
  const [submitted, setSubmitted] = useState<SubmittedReimbursement[]>();
  const [uploading, setUploading] = useState(false);
  const [retry, setRetry] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const chooser = useRef<HTMLInputElement>(null);
  useEffect(() => {
    getPaymentDefault().then((r) => setDefaults(r.default), () => setDefaults(null));
  }, []);
  const locked = !!busy || uploading || retry;
  function change(next: Card[]) {
    setCards(next);
    setDuplicates(undefined);
    setIssues([]);
    setError("");
  }
  function append(items: ReturnType<typeof recognizeExpenses>, photo?: Attachment) {
    const base = emptyExpenseForm(defaults ?? cards[0]?.value);
    const imageIndex = items.findIndex((item) => item.fromImage);
    const target = imageIndex < 0 ? 0 : imageIndex;
    if (!items.length) items.push({ fields: {}, conflicts: [], fromImage: false });
    const added = items.map(({ fields, conflicts }, i) => ({
      id: crypto.randomUUID(),
      value: {
        ...base,
        expenseDate: "",
        ...fields,
        attachments: photo && i === target ? [photo] : [],
      },
      conflicts,
      checked: false,
      ownPayment: false,
    }));
    change([...cards, ...added]);
    if (photo) setPhotos((old) => [...old, photo]);
  }
  async function send() {
    if (locked || (!text.trim() && !file)) return;
    setBusy("正在识别费用…");
    setSendError("");
    try {
      const photo = file ? await uploadAttachment(file) : undefined;
      const prompt = instructions();
      const [words, image] = await Promise.all([
        text.trim() ? recognizeText(text, prompt).catch(() => null) : null,
        file ? recognizeImage(file, prompt).catch(() => null) : null,
      ]);
      const items = recognizeExpenses(words, image);
      const partial = text.trim() && file && (!words || !image);
      const reply = items.length
        ? `${partial ? "部分识别失败。" : ""}已整理 ${items.length} 笔费用，请核对每张卡片和票据。`
        : "未识别出费用，请手动补填。";
      append(items, photo);
      setMessages((old) => [...old, { text, photo, reply }]);
      setFile(undefined);
      setText("");
      if (chooser.current) chooser.current.value = "";
    } catch (e) {
      setSendError(describeError(e));
    } finally {
      setBusy("");
    }
  }
  function update(index: number, value: ExpenseFormValue) {
    const changed = paymentKeys.some((k) => cards[index].value[k] !== value[k]);
    change(cards.map((card, i) => {
      if (i === index) {
        return { ...card, value, checked: false, ownPayment: card.ownPayment || changed };
      }
      if (defaults || index !== 0 || !changed || card.ownPayment) return card;
      const next = { ...card.value };
      for (const k of paymentKeys) next[k] = value[k];
      return { ...card, value: next, checked: false };
    }));
  }
  async function submit(confirmDuplicates = false) {
    setBusy("正在提交…");
    setError("");
    setIssues([]);
    setDuplicates(undefined);
    try {
      const result = await submitReimbursements({
        submissionId: key,
        items: cards.map((c) => toExpenseItem(c.value)),
        confirmDuplicates,
      });
      setSubmitted(result.reimbursements);
      globalThis.scrollTo(0, 0);
    } catch (e) {
      if (isApiCode(e, "duplicate_expenses")) {
        setDuplicates(e.details.duplicates as DuplicateWarning[]);
        setRetry(false);
      } else {
        const fields = fieldErrorsOf(e);
        setIssues(fields);
        if (fields.length) {
          setRetry(false);
          const index = fields[0].itemIndex!;
          setError("请补齐第 " + (index + 1) + " 笔的标记字段。");
          requestAnimationFrame(() =>
            document.querySelector(".check-card .field-error")?.scrollIntoView({ block: "center" })
          );
        } else {
          setRetry(true);
          setError(describeError(e) + " 请重试原批次或返回查看报销记录。");
        }
      }
    } finally {
      setBusy("");
    }
  }
  if (defaults === undefined) return <p role="status">正在准备报销单…</p>;
  if (submitted) {
    return (
      <section className="panel">
        <h2>报销提交成功</h2>
        <ul className="submitted-list">
          {submitted.map((r) => (
            <li className="submitted-item" key={r.id}>
              <a href={"#/bills/" + r.id}>{r.number}</a> {r.expenseType} · {r.amount} 元 ·{" "}
              {statusLabel(r.status)}
            </li>
          ))}
        </ul>
        <a href="#/">返回我的报销</a>
      </section>
    );
  }
  const pool = new Map(
    [...photos, ...cards.flatMap((c) => c.value.attachments)].map((p) => [p.id, p]),
  );
  const count = cards.filter((c) => c.checked).length;
  return (
    <div className="driver-workspace chat">
      <a href="#/">← 返回我的报销</a>
      <h2>聊天报销</h2>
      <section className="panel conversation">
        <p className="reply">发一张票据或说说垫付了哪些费用。每次发送都会新增核对卡片。</p>
        {messages.map((m, i) => (
          <div key={i}>
            <div className="bubble">
              {m.text}
              {m.photo && <img src={attachmentUrl(m.photo.id)} alt={m.photo.filename} />}
            </div>
            <p className="reply">{m.reply}</p>
          </div>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            aria-label="费用说明"
            maxLength={1000}
            placeholder="例如：今天过路费85，加油300"
            value={text}
            disabled={locked}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="chat-actions">
            <input
              hidden
              ref={chooser}
              type="file"
              aria-label="聊天票据"
              accept="image/jpeg,image/png,image/webp"
              disabled={locked}
              onChange={(e) => setFile(e.target.files?.[0])}
            />
            <button type="button" disabled={locked} onClick={() => chooser.current?.click()}>
              {file ? "更换票据" : "＋ 添加票据"}
            </button>
            <button type="submit" className="primary" disabled={locked || (!text.trim() && !file)}>
              发送
            </button>
          </div>
          {file && (
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                setFile(undefined);
                chooser.current!.value = "";
              }}
            >
              移除 {file.name}
            </button>
          )}
        </form>
        {busy && <p role="status">{busy}</p>}
        {sendError && <p role="alert" className="error">{sendError}</p>}
      </section>
      {!!cards.length && (
        <p className="muted">
          核对后勾选每笔费用，共用照片需逐张选择。
          {defaults
            ? "已带入默认收款信息，修改仅对本笔生效。"
            : "首笔收款信息会带入其他未单独修改的卡片。"}
        </p>
      )}
      {cards.length > 1 && (
        <nav className="card-jumps" aria-label="跳转到费用卡片">
          {cards.map((c, i) => (
            <button
              type="button"
              key={c.id}
              onClick={() => document.getElementById(c.id)?.scrollIntoView()}
            >
              {c.checked ? "✓ " : ""}
              {i + 1} · {c.value.expenseType || "待填"} {c.value.amount}
            </button>
          ))}
          <button
            type="button"
            onClick={() => document.getElementById("batch-actions")?.scrollIntoView()}
          >
            提交区 ↓
          </button>
        </nav>
      )}
      {cards.map((card, i) => {
        const value = card.value;
        const available = [...pool.values()].filter((p) =>
          !value.attachments.some((a) => a.id === p.id)
        );
        const unresolved = card.conflicts.some((c) =>
          !value[c.field] && !(c.field === "shipmentNumber" && value.noShipment)
        );
        return (
          <section
            id={card.id}
            key={card.id}
            className="panel check-card"
            aria-label={"第" + (i + 1) + "笔费用"}
          >
            <div className="record-card-head">
              <strong>
                第 {i + 1} 笔 · {value.expenseType || "待填写"}{" "}
                {value.amount && value.amount + " 元"}
              </strong>
              <button
                type="button"
                disabled={locked}
                onClick={() => change(cards.filter((c) => c !== card))}
              >
                删除本笔
              </button>
            </div>
            {card.conflicts.map((c) => (
              <div key={c.field} className="source-conflict">
                <b>{labels[c.field]}不一致</b>，请选择或手动填写
                <div className="button-row">
                  {[c.text, c.image].map((v, k) => (
                    <button
                      type="button"
                      key={k}
                      disabled={locked}
                      aria-pressed={value[c.field] === v}
                      onClick={() =>
                        update(i, {
                          ...value,
                          [c.field]: v,
                          ...(c.field === "shipmentNumber" ? { noShipment: false } : {}),
                        })}
                    >
                      {k ? "照片" : "文字"} · {v}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {available.length > 0 && (
              <div className="reuse">
                <strong>选用已有票据</strong>
                {available.map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    disabled={locked || value.attachments.length >= 5}
                    onClick={() => update(i, { ...value, attachments: [...value.attachments, p] })}
                  >
                    <img src={attachmentUrl(p.id)} alt="" />使用 {p.filename}
                  </button>
                ))}
              </div>
            )}
            <ExpenseForm
              idPrefix={card.id}
              value={value}
              fieldErrors={groupFieldErrors(issues.filter((f) => f.itemIndex === i))}
              disabled={locked}
              onUploading={setUploading}
              onUploadError={setError}
              onChange={(next) => update(i, next)}
            />
            <label className="checkbox-label">
              <input
                type="checkbox"
                disabled={locked || unresolved}
                checked={card.checked}
                onChange={() =>
                  change(cards.map((c) => c === card ? { ...c, checked: !c.checked } : c))}
              />
              {unresolved ? "请先处理图文冲突" : "已核对第 " + (i + 1) + " 笔费用"}
            </label>
          </section>
        );
      })}
      {error && <p role="alert" className="error">{error}</p>}
      {duplicates && (
        <DuplicateNotice
          duplicates={duplicates}
          pending={locked}
          onConfirm={() => void submit(true)}
          onAbandon={() => setDuplicates(undefined)}
        />
      )}
      <div className="button-row">
        <button type="button" id="batch-actions" disabled={locked} onClick={() => append([])}>
          手动增加一笔
        </button>
        {!!cards.length && (
          <button
            type="button"
            className="primary"
            disabled={!!busy || uploading || count !== cards.length || !!text.trim() || !!file ||
              !!duplicates}
            onClick={() => void submit()}
          >
            {retry ? "重试原批次" : `确认提交（${count}/${cards.length}）`}
          </button>
        )}
      </div>
    </div>
  );
}
