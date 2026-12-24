import type { RecognitionResult } from "../../backend/model.ts";
import type {
  ReimbursementAction,
  ReimbursementCategory,
  ReimbursementStatus,
  ReviewDecision,
} from "../../backend/reimbursement_rules.ts";
import { prepareRecognitionImage } from "./recognitionImage.ts";

export type { RecognitionResult };

export interface Viewer {
  subject: string;
  displayName: string | null;
  role: "user" | "admin";
}

export interface Attachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
}

export interface ReimbursementLog {
  id: string;
  actorName: string;
  action: ReimbursementAction;
  comment: string;
  createdAt: string;
}

export interface ReimbursementRecord {
  id: string;
  ownerSubject: string;
  ownerName: string;
  ownerUsername: string;
  category: ReimbursementCategory;
  amountCents: number;
  expenseDate: string;
  vehiclePlate: string;
  routeDesc: string;
  merchant: string;
  invoiceNo: string;
  notes: string;
  status: ReimbursementStatus;
  rejectReason: string;
  reviewerName: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
  attachments: Attachment[];
  logs: ReimbursementLog[];
  duplicateWarning: string | null;
}

export interface ReimbursementSummary {
  totalCount: number;
  totalCents: number;
  draftCount: number;
  draftCents: number;
  submittedCount: number;
  submittedCents: number;
  approvedCount: number;
  approvedCents: number;
  rejectedCount: number;
  rejectedCents: number;
  paidCount: number;
  paidCents: number;
}

export interface CategoryBreakdownItem {
  category: ReimbursementCategory;
  amountCents: number;
  count: number;
}

export interface DriverOption {
  subject: string;
  displayName: string;
  username: string;
}

export interface ReimbursementListResponse {
  items: ReimbursementRecord[];
  summary: ReimbursementSummary;
  categoryBreakdown: CategoryBreakdownItem[];
  drivers: DriverOption[];
}

export interface ReimbursementFormPayload {
  category: ReimbursementCategory;
  amount: string;
  expenseDate: string;
  vehiclePlate: string;
  routeDesc: string;
  merchant: string;
  invoiceNo: string;
  notes: string;
  attachmentIds: string[];
  submit: boolean;
}

const expiredListeners = new Set<() => void>();

export function onSessionExpired(listener: () => void) {
  expiredListeners.add(listener);
  return () => {
    expiredListeners.delete(listener);
  };
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function isConflictOrNotFound(cause: unknown): boolean {
  return cause instanceof ApiError && (cause.status === 404 || cause.status === 409);
}

export function describeError(cause: unknown): string {
  return cause instanceof Error ? cause.message : "操作失败，请重试。";
}

async function request<T>(path: string, init?: RequestInit, notifyOnUnauthorized = true) {
  const response = await fetch(path, init);
  if (response.status === 401 && notifyOnUnauthorized) {
    for (const listener of expiredListeners) listener();
    throw new ApiError(401, "会话已过期，请重新登录。");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new ApiError(response.status, data?.error || "操作失败，请重试。");
  }
  return data as T;
}

function sendJson<T>(
  method: "POST" | "PATCH",
  path: string,
  data: object,
  notifyOnUnauthorized = true,
) {
  return request<T>(path, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  }, notifyOnUnauthorized);
}

export async function loadViewer(signal?: AbortSignal): Promise<Viewer | null> {
  const { user } = await request<{ user: Viewer | null }>("/api/session", { signal });
  return user;
}

export async function login(username: string, password: string): Promise<Viewer> {
  const { user } = await sendJson<{ user: Viewer }>(
    "POST",
    "/api/session/login",
    { username, password },
    false,
  );
  return user;
}

export async function logout() {
  await sendJson("POST", "/api/session/logout", {});
}

export async function recognizeText(message: string, instructions?: string) {
  const { result } = await sendJson<{ result: RecognitionResult | null }>(
    "POST",
    "/api/recognition/text",
    { message, instructions },
  );
  return result;
}

export async function recognizeImage(file: Blob, instructions?: string) {
  const image = await prepareRecognitionImage(file);
  const { result } = await sendJson<{ result: RecognitionResult | null }>(
    "POST",
    "/api/recognition/image",
    { ...image, instructions },
  );
  return result;
}

export function uploadAttachment(file: File) {
  return request<Attachment>("/api/attachments", {
    method: "POST",
    headers: {
      "content-type": file.type,
      "x-filename": encodeURIComponent(file.name),
    },
    body: file,
  });
}

export function attachmentUrl(id: string): string {
  return `/api/attachments/${encodeURIComponent(id)}`;
}

export function listReimbursements(signal?: AbortSignal) {
  return request<ReimbursementListResponse>("/api/reimbursements", { signal });
}

export async function createReimbursement(payload: ReimbursementFormPayload) {
  const { item } = await sendJson<{ item: ReimbursementRecord }>(
    "POST",
    "/api/reimbursements",
    payload,
  );
  return item;
}

export async function updateReimbursement(id: string, payload: ReimbursementFormPayload) {
  const { item } = await sendJson<{ item: ReimbursementRecord }>(
    "PATCH",
    `/api/reimbursements/${encodeURIComponent(id)}`,
    payload,
  );
  return item;
}

export async function deleteReimbursement(id: string) {
  await request<{ deleted: boolean }>(`/api/reimbursements/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function withdrawReimbursement(id: string) {
  const { item } = await sendJson<{ item: ReimbursementRecord }>(
    "POST",
    `/api/reimbursements/${encodeURIComponent(id)}/withdraw`,
    {},
  );
  return item;
}

export async function reviewReimbursement(id: string, decision: ReviewDecision, reason?: string) {
  const { item } = await sendJson<{ item: ReimbursementRecord }>(
    "POST",
    `/api/reimbursements/${encodeURIComponent(id)}/review`,
    { decision, reason },
  );
  return item;
}
