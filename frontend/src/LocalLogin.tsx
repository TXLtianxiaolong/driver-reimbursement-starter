import { type FormEvent, useState } from "react";
import { describeError, login, type Viewer } from "./api.ts";
import { AlertIcon, CheckCircleIcon, EyeIcon, EyeOffIcon, TruckIcon } from "./icons.tsx";

const demoAccounts = [
  {
    label: "司机 1",
    roleName: "司机申报端",
    username: "user",
    password: "user-local",
    detail: "沪A88291 · 干线车队",
  },
  {
    label: "司机 2",
    roleName: "司机申报端",
    username: "user2",
    password: "user2-local",
    detail: "苏E55102 · 集港车队",
  },
  {
    label: "财务端",
    roleName: "财务审核端",
    username: "admin",
    password: "admin-local",
    detail: "全车队审单与打款",
  },
];

export function LocalLogin(
  { notice, onSignedIn }: { notice: string; onSignedIn: (viewer: Viewer) => void },
) {
  const [username, setUsername] = useState("user");
  const [password, setPassword] = useState("user-local");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const activeDemo = demoAccounts.find((item) => item.username === username.trim());

  async function submitCredentials(nextUsername: string, nextPassword: string) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const viewer = await login(nextUsername.trim(), nextPassword);
      onSignedIn(viewer);
    } catch (cause) {
      setPassword("");
      setError(describeError(cause));
    } finally {
      setPending(false);
    }
  }

  function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitCredentials(username, password);
  }

  return (
    <section className="login-split" aria-labelledby="login-heading">
      <div className="login-visual-col">
        <figure className="login-visual-frame">
          <img
            src="/assets/login-hero.webp"
            alt="清晨薄雾中的冷杉林高架高速公路与现代白色干线重卡"
            className="login-visual-img"
          />
          <div className="login-visual-scrim" aria-hidden="true" />
          <figcaption className="login-visual-caption">
            <h1 className="login-visual-title">拍票即录单，审批一屏直达</h1>
            <p className="login-visual-desc">
              面向干线与城配车队的报销协同工作台。从在途传票到财务打款，每一笔费用全程清晰可追溯。
            </p>
            <div className="login-visual-meta">
              <span>票据自动识单</span>
              <span className="login-meta-dot" aria-hidden="true" />
              <span>双端实时联动</span>
              <span className="login-meta-dot" aria-hidden="true" />
              <span>重复票据核验</span>
            </div>
          </figcaption>
        </figure>
      </div>

      <div className="login-panel">
        <header className="login-panel-brand">
          <span className="login-logo-mark" aria-hidden="true">
            <TruckIcon size={18} />
          </span>
          <span className="login-logo-text">智运报销</span>
        </header>

        <div className="login-panel-body">
          <div className="login-panel-head">
            <h2 id="login-heading">欢迎登录</h2>
            <p>输入工作台账号，进入司机申报或财务审核。</p>
          </div>

          {notice && (
            <p className="notice login-alert" role="status">
              <CheckCircleIcon size={16} />
              <span>{notice}</span>
            </p>
          )}

          <form className="login-form" onSubmit={signIn}>
            <div className="login-field">
              <label className="login-label" htmlFor="login-username">用户名</label>
              <input
                id="login-username"
                name="username"
                className="login-input"
                placeholder="请输入用户名"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                disabled={pending}
                required
              />
            </div>

            <div className="login-field">
              <label className="login-label" htmlFor="login-password">密码</label>
              <div className="login-password-wrap">
                <input
                  id="login-password"
                  name="password"
                  className="login-input has-toggle"
                  type={showPassword ? "text" : "password"}
                  placeholder="请输入密码"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={pending}
                  required
                />
                <button
                  type="button"
                  className="login-eye-btn"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "隐藏密码" : "显示密码"}
                  disabled={pending}
                >
                  {showPassword ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                </button>
              </div>
            </div>

            {error && (
              <p className="error login-alert" role="alert">
                <AlertIcon size={16} />
                <span>{error}</span>
              </p>
            )}

            <button className="login-primary-btn" type="submit" disabled={pending}>
              {pending
                ? (
                  <>
                    <span className="login-spinner" aria-hidden="true" />
                    <span>正在进入工作台…</span>
                  </>
                )
                : "登录进入"}
            </button>
          </form>

          <div className="demo-switcher">
            <div className="demo-switcher-label">快捷演示账号</div>
            <div className="demo-segment" role="group" aria-label="快捷演示角色切换">
              {demoAccounts.map((item) => {
                const isSelected = username.trim() === item.username;
                return (
                  <button
                    key={item.username}
                    type="button"
                    className={`demo-segment-btn ${isSelected ? "is-active" : ""}`}
                    aria-pressed={isSelected}
                    disabled={pending}
                    onClick={() => {
                      setUsername(item.username);
                      setPassword(item.password);
                      setError("");
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            <p className="demo-switcher-info">
              {activeDemo
                ? (
                  <>
                    <span className="demo-info-account num">{activeDemo.username}</span>
                    <span className="demo-info-sep">·</span>
                    <span>{activeDemo.detail}（{activeDemo.roleName}）</span>
                  </>
                )
                : "已输入自定义账号，点选上方角色可快速切换体验"}
            </p>
          </div>
        </div>

        <footer className="login-panel-footer">
          智运报销 · 运输车队双端财务协同系统
        </footer>
      </div>
    </section>
  );
}
