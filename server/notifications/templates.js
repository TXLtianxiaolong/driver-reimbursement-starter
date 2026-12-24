// 通知文案模板（任务 9.2/9.3/9.4）。payload 金额单位为元，输出保留两位小数。
// 文案严格按 docs/开发约定.md 的 API 契约，修改需同步契约。

function fmtAmount(amount) {
  return Number(amount).toFixed(2);
}

const TEMPLATES = {
  // 9.2 审核通过通知
  review_approved: (p) =>
    `您的报销单 ${p.code}（${p.type} ${fmtAmount(p.amount)} 元）已审核通过，等待付款。`,
  // 9.3 审核未通过通知：必须包含财务填写的拒绝原因原文
  review_rejected: (p) =>
    `您的报销单 ${p.code} 审核未通过：${p.reason}。请修改后重新提交。`,
  // 9.4 已付款通知
  paid: (p) =>
    `您的报销单 ${p.code}（${fmtAmount(p.amount)} 元）已付款。`,
};

// 渲染通知文案；未知类型时退回 payload.message（兼容未来扩展），再退回空串。
export function renderMessage(type, payload = {}) {
  const tpl = TEMPLATES[type];
  if (tpl) return tpl(payload);
  return payload.message ?? '';
}

export const NOTIFICATION_TYPE_LABELS = {
  review_approved: '审核通过',
  review_rejected: '审核未通过',
  paid: '已付款',
};
