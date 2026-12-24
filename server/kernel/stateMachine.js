import { ApiError } from './errors.js';

// D12：draft 为提交前草稿态；四种正式状态见需求文档 §6。
export const STATUS = {
  DRAFT: 'draft',
  PENDING_REVIEW: 'pending_review',
  REJECTED: 'rejected',
  PENDING_PAYMENT: 'pending_payment',
  PAID: 'paid',
};

export const STATUS_LABELS = {
  draft: '草稿',
  pending_review: '待审核',
  rejected: '审核未通过',
  pending_payment: '待付款',
  paid: '已付款',
};

export const EXPENSE_TYPES = ['高速费', '停车费', '油费', '电费'];

const TRANSITIONS = {
  draft: ['pending_review'],
  pending_review: ['pending_payment', 'rejected'],
  rejected: ['pending_review'],
  pending_payment: ['paid'],
  paid: [],
};

// 全部流转由服务端校验；非法流转抛 409。
export function assertTransition(from, to) {
  if (!(TRANSITIONS[from] || []).includes(to)) {
    throw new ApiError(409, 'INVALID_TRANSITION',
      `当前状态为「${STATUS_LABELS[from] || from}」，不允许该操作`);
  }
}

export function canTransition(from, to) {
  return (TRANSITIONS[from] || []).includes(to);
}