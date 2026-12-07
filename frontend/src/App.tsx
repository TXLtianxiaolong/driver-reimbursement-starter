import { useEffect, useState } from "react";
import { describeError, loadViewer, logout, onSessionExpired, type Viewer } from "./api.ts";
import { DriverChat } from "./DriverChat.tsx";
import { LocalLogin } from "./LocalLogin.tsx";
import { RecognitionCheck } from "./RecognitionCheck.tsx";
import { Records } from "./Records.tsx";

type Page = "chat" | "records" | "recognition";
const pageLabels: Record<Page, string> = {
  chat: "报销聊天",
  records: "我的报销",
  recognition: "识别验证",
};

export function App() {
  const [viewer, setViewer] = useState<Viewer | null | undefined>();
  const [selected, setSelected] = useState<Page | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const page = selected ?? (viewer?.canReview ? "records" : "chat");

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
      setSelected(null);
      setError("");
      setNotice("会话已过期，请重新登录。");
    }), []);

  async function signOut() {
    setSigningOut(true);
    setError("");
    try {
      await logout();
      setViewer(null);
      setSelected(null);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setSigningOut(false);
    }
  }

  const pages: Page[] = viewer?.canReview
    ? ["records", "recognition"]
    : ["chat", "records", "recognition"];

  return (
    <>
      <header className="app-header">
        <div className="shell header-content">
          <h1>司机垫付费用报销</h1>
          {viewer && (
            <div className="account">
              {viewer.displayName && <span>{viewer.displayName}</span>}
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
              <nav className="navigation" aria-label="应用入口">
                {pages.map((next) => (
                  <button
                    key={next}
                    type="button"
                    aria-current={page === next ? "page" : undefined}
                    onClick={() => setSelected(next)}
                  >
                    {next === "records" && viewer.canReview ? "财务后台" : pageLabels[next]}
                  </button>
                ))}
              </nav>
              {error && <p className="error" role="alert">{error}</p>}
              {page === "chat" && <DriverChat viewer={viewer} />}
              {page === "records" && <Records viewer={viewer} />}
              {page === "recognition" && <RecognitionCheck />}
            </>
          )}
      </main>
    </>
  );
}
