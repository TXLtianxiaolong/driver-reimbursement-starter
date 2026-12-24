export const expenseTypes = ["高速费", "停车费", "油费", "电费"] as const;
export const claimStatuses = {
  pending: "待审核",
  rejected: "审核未通过",
  approved: "待付款",
  paid: "已付款",
} as const;

export type ClaimStatus = keyof typeof claimStatuses;
export interface ClaimFields {
  expenseType: string;
  amount: string;
  expenseDate: string;
  claimant: string;
  plate: string;
  waybill: string;
  attachmentId: string;
}

export interface Claim extends ClaimFields {
  id: string;
  driver: string;
  status: ClaimStatus;
  rejectionReason: string | null;
  version: number;
}

export interface ClaimEvent {
  id: string;
  claimId: string;
  status: ClaimStatus;
  reason: string | null;
  createdAt: string;
}
