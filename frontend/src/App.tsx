import { useEffect, useState } from "react";
import { describeError, loadViewer, logout, onSessionExpired, type Viewer } from "./api.ts";
import { DriverHome } from "./DriverHome.tsx";
import { FinanceWorkbench } from "./FinanceWorkbench.tsx";
import { LocalLogin } from "./LocalLogin.tsx";

export function App() {
  const [viewer, setViewer] = useState<Viewer | null | undefined>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [signingOut, setSigningOut] = useState(false);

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
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <>
      <header className="app-header">
        <div className="shell header-content">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">报</span>
            <div className="brand-text">
              <h1>{viewer ? (viewer.role === "admin" ? "财务审核工作台" : "司机报销") : "司机垫付费用报销"}</h1>
              <span>DRIVER EXPENSE · 垫付费用报销系统</span>
            </div>
          </div>
          {viewer && (
            <div className="account">
              {viewer.displayName && (
                <span className="account-chip">
                  <i className="account-dot" aria-hidden="true" />
                  {viewer.displayName}（{viewer.role === "admin" ? "财务" : "司机"}）
                </span>
              )}
              <button type="button" disabled={signingOut} onClick={signOut}>
                {signingOut ? "正在退出…" : "退出登录"}
              </button>
            </div>
          )}
        </div>
      </header>
      <main className="shell main-content">
        {viewer === undefined
          ? (
            <section className="panel login">
              {error
                ? (
                  <>
                    <p className="error" role="alert">{error}</p>
                    <button
                      className="primary"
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
                : <p role="status">正在加载…</p>}
            </section>
          )
          : viewer === null
          ? (
            <LocalLogin
              notice={notice}
              onSignedIn={(signedInViewer) => {
                setNotice("");
                setError("");
                setViewer(signedInViewer);
              }}
            />
          )
          : (
            <>
              {error && <p className="error" role="alert">{error}</p>}
              {viewer.role === "admin" ? <FinanceWorkbench /> : <DriverHome viewer={viewer} />}
            </>
          )}
      </main>
    </>
  );
}
