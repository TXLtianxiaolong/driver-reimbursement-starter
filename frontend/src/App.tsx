import { useEffect, useState } from "react";
import { describeError, loadViewer, logout, onSessionExpired, type Viewer } from "./api.ts";
import { DriverReimbursement } from "./DriverReimbursement.tsx";
import { FinanceReimbursement } from "./FinanceReimbursement.tsx";
import { LocalLogin } from "./LocalLogin.tsx";
import { RecognitionCheck } from "./RecognitionCheck.tsx";

export function App() {
  const [viewer, setViewer] = useState<Viewer | null | undefined>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [showTools, setShowTools] = useState(false);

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
      globalThis.location.hash = "";
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <>
      <header className="app-header">
        <div className={`shell header-content ${viewer?.role === "admin" ? "wide-shell" : ""}`}>
          <h1>{viewer?.role === "admin" ? "报销审核台（财务）" : "司机费用报销"}</h1>
          {viewer && (
            <div className="account">
              <span>{viewer.displayName ?? viewer.subject}（{viewer.role === "admin" ? "财务" : "司机"}）</span>
              <button type="button" disabled={signingOut} onClick={signOut}>
                {signingOut ? "正在退出…" : "退出登录"}
              </button>
            </div>
          )}
        </div>
      </header>
      <main className={`shell main-content ${viewer?.role === "admin" ? "wide-shell" : "driver-shell"}`}>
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
                globalThis.location.hash = "";
                setViewer(signedInViewer);
              }}
            />
          )
          : (
            <>
              {error && <p className="error" role="alert">{error}</p>}
              {viewer.role === "admin" ? <FinanceReimbursement /> : <DriverReimbursement viewer={viewer} />}
              <div className="starter-tools">
                <button type="button" onClick={() => setShowTools((open) => !open)}>
                  {showTools ? "收起识别验证工具" : "识别验证（开发工具）"}
                </button>
                {showTools && <RecognitionCheck />}
              </div>
            </>
          )}
      </main>
    </>
  );
}
