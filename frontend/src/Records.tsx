import type { Viewer } from "./api.ts";

export function Records({ viewer }: { viewer: Viewer }) {
  // TODO: 实现司机记录和财务后台，并在服务端校验身份和操作权限。
  return (
    <section className="panel" aria-labelledby="records-heading">
      <h2 id="records-heading">{viewer.canReview ? "财务后台" : "我的报销"}</h2>
      <p className="muted">
        {viewer.canReview
          ? "请在这里实现财务查看、审核和登记付款。"
          : "请在这里展示当前司机的报销记录。"}
      </p>
    </section>
  );
}
