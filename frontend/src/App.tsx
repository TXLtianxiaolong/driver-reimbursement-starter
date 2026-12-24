import { useCallback, useEffect, useState } from "react";
import { describeError, loadViewer, logout, onSessionExpired, type Viewer } from "./api.ts";
import { DriverWorkspace } from "./DriverWorkspace.tsx";
import { FinanceWorkspace } from "./FinanceWorkspace.tsx";
import { TruckIcon } from "./icons.tsx";
import { LocalLogin } from "./LocalLogin.tsx";
import { RecognitionCheck } from "./RecognitionCheck.tsx";

type ActiveTab = "workspace" | "ai_lab";

export function App() {
  const [viewer, setViewer] = useState<Viewer | null | undefined>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [tab, setTab] = useState<ActiveTab>("workspace");
  const [toasts, setToasts] = useState<{ id: number; message: string }[]>([]);

  const notify = useCallback((message: string) => {
    const id = Date.now() + Math.random();
    setToasts((previous) => [...previous.slice(-2), { id, message }]);
    setTimeout(() => {
      setToasts((previous) => previous.filter((item) => item.id !== id));
    }, 3400);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadViewer(controller.signal).then(
      (initialViewer) => {
        if (!controller.signal.aborted) setViewer(initialViewer);
      },
      (cause) => {
        if (!controller.signal.aborted) setError(describeError(cause));
      },
    );
    return () => controller.abort();
  }, [attempt]);

  useEffect(() =>
    onSessionExpired(() => {
      setViewer(null);
      setError("");
      setNotice("会话已过期，请重新登录。");
    }), []);

  async function signOut() {
    setSigningOut(true);
    setError("");
    try {
      await logout();
      setViewer(null);
      setTab("workspace");
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setSigningOut(false);
    }
  }

  const displayName = viewer?.displayName || (viewer?.role === "admin" ? "财务管理员" : "运输司机");
  const avatarChar = displayName.slice(0, 1);

  if (viewer === null) {
    return (
      <>
        <main className="login-viewport">
          <LocalLogin
            notice={notice}
            onSignedIn={(signedInViewer) => {
              setNotice("");
              setError("");
              setTab("workspace");
              setViewer(signedInViewer);
            }}
          />
        </main>
        {toasts.length > 0 && (
          <div className="toast-stack" aria-live="polite">
            {toasts.map((item) => (
              <div className="toast" key={item.id}>{item.message}</div>
            ))}
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <header className="app-header">
        <div className="shell header-content">
          <div className="header-left">
            <div className="brand">
              <div className="brand-mark">
                <TruckIcon size={18} />
              </div>
              <div className="brand-title">
                <h1>智运报销</h1>
                {viewer && (
                  <>
                    <span className="brand-divider" aria-hidden="true">/</span>
                    <span className="role-pill">
                      {viewer.role === "admin" ? "财务审核端" : "司机申报端"}
                    </span>
                  </>
                )}
              </div>
            </div>

            {viewer && (
              <nav className="header-nav" aria-label="主导航">
                <button
                  type="button"
                  className={`nav-tab ${tab === "workspace" ? "active" : ""}`}
                  onClick={() => setTab("workspace")}
                >
                  {viewer.role === "admin" ? "财务审核台" : "我的报销单"}
                </button>
                <button
                  type="button"
                  className={`nav-tab ${tab === "ai_lab" ? "active" : ""}`}
                  onClick={() => setTab("ai_lab")}
                >
                  AI 识别调试
                </button>
              </nav>
            )}
          </div>

          {viewer && (
            <div className="account">
              <div className="account-user">
                <span className="avatar" aria-hidden="true">{avatarChar}</span>
                <span>{displayName}</span>
              </div>
              <button
                type="button"
                className="ghost-light"
                disabled={signingOut}
                onClick={signOut}
              >
                {signingOut ? "退出中…" : "切换账号"}
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="shell main-content">
        {viewer === undefined
          ? (
            <section className="panel" style={{ maxWidth: 420, margin: "32px auto", textAlign: "center" }}>
              {error
                ? (
                  <>
                    <p className="error" role="alert" style={{ marginBottom: 14 }}>{error}</p>
                    <button
                      className="btn primary"
                      type="button"
                      onClick={() => {
                        setError("");
                        setAttempt((previous) => previous + 1);
                      }}
                    >
                      重新加载
                    </button>
                  </>
                )
                : <p role="status" className="muted">正在连接本地工作台…</p>}
            </section>
          )
          : (
            <>
              {error && <p className="error" role="alert" style={{ marginBottom: 16 }}>{error}</p>}
              {tab === "ai_lab"
                ? <RecognitionCheck />
                : viewer.role === "admin"
                ? <FinanceWorkspace key={viewer.subject} onNotify={notify} />
                : <DriverWorkspace key={viewer.subject} displayName={displayName} onNotify={notify} />}
            </>
          )}
      </main>

      {toasts.length > 0 && (
        <div className="toast-stack" aria-live="polite">
          {toasts.map((item) => (
            <div className="toast" key={item.id}>{item.message}</div>
          ))}
        </div>
      )}
    </>
  );
}
