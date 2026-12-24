import { extraFields, type Extras, requestedFields, type Supplement } from "../../details.ts";
export function Requirements(
  { item }: { item: { supplement?: Supplement | null; details?: Extras } },
) {
  const s = item.supplement;
  if (!s) return null;
  return (
    <>
      {requestedFields(s).map(([k, l]) => <p key={k}>{l} · {item.details?.[k] || "待补充"}</p>)}
      {s.replace && <p>要求更换票据照片</p>}
      {s.questions.map((q, i) => <p key={q}>{q} · {s.answers[i] || "待回复"}</p>)}
    </>
  );
}
export function RequestEditor(
  { kind, value, onChange }: { kind: string; value: Supplement; onChange: (s: Supplement) => void },
) {
  const { fields, questions, replace } = value;
  return (
    <section
      style={{
        display: "grid",
        gap: 12,
        padding: 14,
        background: "#eef8f5",
        borderRadius: 12,
        marginBottom: 16,
      }}
    >
      <small>勾选司机必须补齐的内容，或新建问题。发送后司机会收到站内消息。</small>
      {[...extraFields(kind), ["replace", "更换票据照片"]].map(([k, l]) => (
        <label
          style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 10 }}
          key={k}
        >
          <input
            style={{ width: 18, height: 18, margin: 0, accentColor: "#087a65" }}
            type="checkbox"
            checked={k === "replace" ? replace : fields.includes(k)}
            onChange={(e) =>
              onChange(
                k === "replace" ? { ...value, replace: e.target.checked } : {
                  ...value,
                  fields: e.target.checked ? [...fields, k] : fields.filter((x) => x !== k),
                },
              )}
          />
          {l}
        </label>
      ))}
      {questions.map((q, i) => (
        <div key={i} className="split">
          <input
            style={{ minWidth: 0, flex: 1 }}
            aria-label={"补充问题" + (i + 1)}
            placeholder="例如：请填写停车地点"
            maxLength={100}
            value={q}
            onChange={(e) =>
              onChange({
                ...value,
                questions: questions.map((v, j) => i === j ? e.target.value : v),
              })}
          />
          <button
            type="button"
            onClick={() => onChange({ ...value, questions: questions.filter((_, j) => j !== i) })}
          >
            删除
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={questions.length >= 6}
        onClick={() => onChange({ ...value, questions: [...questions, ""] })}
      >
        ＋ 新建补充要求
      </button>
    </section>
  );
}
