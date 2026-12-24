import { type FormEvent, useState } from "react";
import { Brand, Icon, Landscape } from "./Visuals.tsx";
import { describeError, login, type Viewer } from "./api.ts";

export function LocalLogin(
  { notice, onSignedIn }: { notice: string; onSignedIn: (viewer: Viewer) => void },
) {
  const [show, toggle] = useState(false);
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
    <div className="entrance">
      <div className="poster">
        <Landscape />
        <Brand />
      </div>
      <section className="login" aria-labelledby="login-heading">
        <Brand />
        <h2 id="login-heading">欢迎回来</h2>
        <p>登录后，继续处理你的报销单</p>
        {notice && <p role="status">{notice}</p>}
        <form onSubmit={signIn}>
          <label>
            用户名<span className="inputbox">
              <Icon name="user" />
              <input
                name="username"
                placeholder="请输入用户名"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                disabled={pending}
                required
              />
            </span>
          </label>
          <label>
            密码<span className="inputbox">
              <Icon name="lock" />
              <input
                type={show ? "text" : "password"}
                name="password"
                placeholder="请输入密码"
                autoComplete="current-password"
                disabled={pending}
                required
              />
              <button
                type="button"
                aria-label={show ? "隐藏密码" : "显示密码"}
                onClick={() => toggle(!show)}
              >
                <Icon name={show ? "hide" : "eye"} />
              </button>
            </span>
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" type="submit" disabled={pending}>
            {pending ? "登录中…" : "登录"}
          </button>
        </form>
      </section>
    </div>
  );
}
