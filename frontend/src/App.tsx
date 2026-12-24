import { useEffect, useState } from "react";
import { describeError, loadViewer, logout, onSessionExpired, type Viewer } from "./api.ts";
import { LocalLogin } from "./LocalLogin.tsx";
import { Brand, Icon } from "./Visuals.tsx";
import { Claims } from "./Claims.tsx";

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
      {viewer && (
        <header className="app-header">
          <div className="shell header-content">
            <Brand />
            {viewer && (
              <div className="account">
                <span className="avatar">{viewer.displayName?.slice(0, 1) || "行"}</span>
                <span>
                  {viewer.displayName}
                  <small>{viewer.role === "admin" ? "财务" : "司机"}</small>
                </span>
                <button
                  type="button"
                  aria-label="退出登录"
                  title="退出登录"
                  disabled={signingOut}
                  onClick={signOut}
                >
                  <Icon name="exit" />
                  <span>{signingOut ? "退出中" : "退出登录"}</span>
                </button>
              </div>
            )}
          </div>
        </header>
      )}
      <main className={viewer ? "shell main-content" : "guest"}>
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
              <Claims key={viewer.subject} viewer={viewer} />
            </>
          )}
      </main>
    </>
  );
}
