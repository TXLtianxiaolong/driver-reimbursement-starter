import { type FormEvent, useState } from "react";
import { describeError, login, type Viewer } from "./api.ts";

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
    <div className="sign-in-layout">
      <div className="sign-in-intro">
        <p>费用报销工作台</p>
        <span>提交垫付费用、跟踪审核状态和付款进度。</span>
      </div>
      <section className="panel login sign-in-form" aria-labelledby="login-heading">
        <h2 id="login-heading">登录工作台</h2>
        <p className="muted">请使用你的报销账号登录。</p>
        {notice && <p className="notice" role="status">{notice}</p>}
        <form className="form" onSubmit={signIn}>
          <label>
            用户名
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
      </section>
    </div>
  );
}
