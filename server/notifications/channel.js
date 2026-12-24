// D4 默认：复用公司现有聊天/IM 通道。真实渠道接入前用「站内通知」渠道：
// 发送成功 = outbox 记录置为 sent，司机在通知页可见（送达即通知页可见）。
//
// 接入真实公司 IM 渠道时，只需在本文件新增实现类（如 CompanyImChannel），
// 保持同样的接口约定，并在 server/index.js 的组装处替换实例，调用方无需改动：
//   async send(notification) -> { ok: true } 或 { ok: false, error: '失败原因' }
// notification 形如 { id, expenseId, driverId, type, payload }，payload.message 为已渲染文案。
// 抛异常同样视为发送失败，由 dispatcher 统一重试/告警（D13）。
export class InAppChannel {
  // 站内渠道恒成功：写入即送达，通知页按 status=sent 展示。
  async send(notification) {
    return { ok: true };
  }
}
