import { useEffect, useState } from "react";
import { describeError, loadViewer, logout, onSessionExpired, type Viewer } from "./api.ts";
import { LocalLogin } from "./LocalLogin.tsx";
import { Work } from "./Work.tsx";

export function App() {
  const [viewer, setViewer] = useState<Viewer | null | undefined>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [, setSigningOut] = useState(false);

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
              <Work viewer={viewer} exit={signOut} />
            </>
          )}
      </main>
    </>
  );
}
