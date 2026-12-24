import type { ReimbursementStatus } from "../../backend/reimbursement.ts";

export function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString("zh-CN", { hour12: false });
}

export function formatAmount(amount: string): string {
  const value = Number(amount);
  return Number.isFinite(value) ? `¥${value.toFixed(2)}` : `¥${amount}`;
}

export function statusBadgeClass(status: ReimbursementStatus): string {
  return `badge badge-${status}`;
}
