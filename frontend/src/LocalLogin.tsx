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
      <div className="welcome">
        <div>
          <h2>司机垫付报销</h2>
          <p>随手传票据，随时查进度。</p>
        </div>
        <svg preserveAspectRatio="xMidYMid slice" viewBox="0 0 440 268" aria-hidden="true">
          <circle cx="332" cy="79" r="48" fill="#f9cd79" />
          <path fill="#216268" d="M0 143 68 88 105 116 179 57 300 153 380 97 440 122V268H0" />
          <path fill="#318780" d="M0 140Q100 89 210 160T440 126V268H0" />
          <path fill="#092c39" d="M0 207 440 172V268H0" />
          <path stroke="#e6f6eb" strokeWidth="4" strokeDasharray="44 24" d="M0 252 440 205" />
          <g transform="translate(68 68) rotate(-5 130 78)">
            <rect x="0" y="4" width="194" height="108" rx="9" fill="#e8f6eb" />
            <path d="M20 85 65 39h35L55 85zm48 0 45-46h18L86 85Z" fill="#09927a" />
            <path fill="#66e0b4" d="M200 28h42q8 0 14 10l25 44v40h-81Z" />
            <path fill="#103c49" d="M211 40h31l21 37h-52Z" />
            <rect x="0" y="112" width="283" height="12" rx="5" fill="#789c9b" />
            <rect x="267" y="91" width="15" height="11" rx="3" fill="#ffd278" />
            {[42, 155, 237].map((x) => (
              <g key={x}>
                <circle cx={x} cy="124" r="21" fill="#0b2735" />
                <circle cx={x} cy="124" r="10" fill="#accec7" />
                <circle cx={x} cy="124" r="4" fill="#366064" />
              </g>
            ))}
          </g>
        </svg>
      </div>
      <div className="loginBox">
        <h2 id="login-heading">账号登录</h2>
        <small>使用已有账号进入司机端或财务工作台</small>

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
      </div>
    </section>
  );
}
