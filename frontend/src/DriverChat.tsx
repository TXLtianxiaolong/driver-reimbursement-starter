import type { Viewer } from "./api.ts";

export function DriverChat({ viewer }: { viewer: Viewer }) {
  // TODO: 实现聊天、草稿、票据绑定和确认提交。识别及附件调用可复用 api.ts。
  return (
    <section className="panel" aria-labelledby="chat-heading">
      <h2 id="chat-heading">报销聊天</h2>
      <p className="muted">
        {viewer.displayName ? `${viewer.displayName}，` : ""}请在这里实现司机填写和提交报销的流程。
      </p>
    </section>
  );
}
