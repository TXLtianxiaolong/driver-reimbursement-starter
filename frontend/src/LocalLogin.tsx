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
    <section className="panel login" aria-labelledby="login-heading">
      <div className="login-hero">
        <span className="hero-mark" aria-hidden="true">报</span>
        <h2 id="login-heading">欢迎使用报销助手</h2>
        <p>登录后发送费用描述或票据照片，自动整理报销单，财务在线审核。</p>
      </div>
      <div className="login-form">
        {notice && <p className="notice" role="status">{notice}</p>}
        <form className="form" onSubmit={signIn}>
          <label>
            用户名
            <input
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="请输入账号"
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
              placeholder="请输入密码"
              disabled={pending}
              required
            />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" type="submit" disabled={pending}>
            {pending ? "正在登录…" : "登录"}
          </button>
        </form>
        <p className="login-foot">司机提交与查询 · 财务审核与付款</p>
      </div>
    </section>
  );
}
