import { Icon } from "./Work.tsx";
import { type FormEvent, useState } from "react";
import { describeError, login, portal, type Viewer } from "./api.ts";

export function LocalLogin(
  { notice, onSignedIn }: { notice: string; onSignedIn: (viewer: Viewer) => void },
) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    setPending(true);
    setError("");
    try {
      const viewer = await login(
        String(fields.get("username") ?? "").trim(),
        String(fields.get("password") ?? ""),
      );
      form.reset();
      onSignedIn(viewer);
    } catch (cause) {
      const password = form.elements.namedItem("password") as HTMLInputElement;
      password.value = "";
      setError(describeError(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel login" aria-labelledby="login-heading">
      <div className="cover">
        <span className="logo">
          <Icon n="brand" />
        </span>
        <b>行程账本</b>
        <h2 id="login-heading">{portal === "finance" ? "财务工作台" : "司机费用报销"}</h2>
        <p>{portal === "finance" ? "审核凭证，登记付款" : "拍照填单，随时查进度"}</p>
      </div>
      {notice && <p className="notice" role="status">{notice}</p>}
      <form className="form" onSubmit={signIn}>
        <label>
          公司账号
          <input
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            disabled={pending}
            required
          />
        </label>
        <label>
          密码
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            disabled={pending}
            required
          />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={pending}>
          {pending ? "正在登录…" : "登录"}
        </button>
      </form>
      <small>本地演示账号</small>
      <div className="row">
        {(portal === "finance" ? ["admin"] : portal === "driver" ? ["user"] : ["user", "admin"])
          .map((u) => (
            <button
              type="button"
              key={u}
              disabled={pending}
              onClick={async () => {
                setPending(true);
                try {
                  onSignedIn(await login(u, u + "-local"));
                } catch (e) {
                  setError(describeError(e));
                } finally {
                  setPending(false);
                }
              }}
            >
              {u === "admin" ? "财务工作台" : "司机报销"} →
            </button>
          ))}
      </div>
    </section>
  );
}
