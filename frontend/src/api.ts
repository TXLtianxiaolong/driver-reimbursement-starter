import type { RecognitionResult } from "../../backend/model.ts";
import type {
  DuplicateCandidate,
  NotificationItem,
  ReimbursementDraft,
  ReimbursementEvent,
  ReimbursementListResponse,
  ReimbursementRecord,
} from "../../backend/reimbursement.ts";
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

export interface DriverOption {
  subject: string;
  username: string;
  displayName: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data: Record<string, unknown> | null,
  ) {
    super(message);
  }
}

const expiredListeners = new Set<() => void>();

export function onSessionExpired(listener: () => void) {
  expiredListeners.add(listener);
  return () => {
    expiredListeners.delete(listener);
  };
}

export function describeError(cause: unknown): string {
  return cause instanceof Error ? cause.message : "操作失败，请重试。";
}

async function request<T>(path: string, init?: RequestInit, notifyOnUnauthorized = true) {
  const response = await fetch(path, init);
  if (response.status === 401 && notifyOnUnauthorized) {
    for (const listener of expiredListeners) listener();
    throw new ApiError("会话已过期，请重新登录。", 401, null);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new ApiError(
      data?.error || "操作失败，请重试。",
      response.status,
      data && typeof data === "object" ? data as Record<string, unknown> : null,
    );
  }
  return data as T;
}

function postJson<T>(path: string, data: object, notifyOnUnauthorized = true) {
  return request<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  }, notifyOnUnauthorized);
}

function patchJson<T>(path: string, data: object) {
  return request<T>(path, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function loadViewer(signal?: AbortSignal): Promise<Viewer | null> {
  const { user } = await request<{ user: Viewer | null }>("/api/session", { signal });
  return user;
}

export async function login(username: string, password: string): Promise<Viewer> {
  const { user } = await postJson<{ user: Viewer }>(
    "/api/session/login",
    { username, password },
    false,
  );
  return user;
}

export async function logout() {
  await postJson("/api/session/logout", {});
}

export async function recognizeText(message: string, instructions?: string) {
  const { result } = await postJson<{ result: RecognitionResult | null }>(
    "/api/recognition/text",
    { message, instructions },
  );
  return result;
}

export async function recognizeImage(file: Blob, instructions?: string) {
  const image = await prepareRecognitionImage(file);
  const { result } = await postJson<{ result: RecognitionResult | null }>(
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

export interface ReimbursementListParams {
  status?: string;
  driver?: string;
  expenseType?: string;
  from?: string;
  to?: string;
}

function queryString(params: ReimbursementListParams): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export function listReimbursements(params: ReimbursementListParams = {}) {
  return request<ReimbursementListResponse>(
    `/api/reimbursements${queryString(params)}`,
  );
}

export interface ReimbursementPayload extends ReimbursementDraft {
  allowDuplicate?: boolean;
}

export function createReimbursement(payload: ReimbursementPayload) {
  return request<
    {
      created: boolean;
      record?: ReimbursementRecord;
      duplicates?: DuplicateCandidate[];
    }
  >("/api/reimbursements", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function getReimbursement(id: string) {
  return request<{ record: ReimbursementRecord; events: ReimbursementEvent[] }>(
    `/api/reimbursements/${encodeURIComponent(id)}`,
  );
}

export function updateReimbursement(
  id: string,
  payload: ReimbursementDraft & { version: number },
) {
  return patchJson<{ record: ReimbursementRecord }>(
    `/api/reimbursements/${encodeURIComponent(id)}`,
    payload,
  );
}

export function resubmitReimbursement(
  id: string,
  payload: { version: number; allowDuplicate?: boolean },
) {
  return postJson<
    {
      resubmitted: boolean;
      record?: ReimbursementRecord;
      duplicates?: DuplicateCandidate[];
    }
  >(`/api/reimbursements/${encodeURIComponent(id)}/resubmit`, payload);
}

export function reviewReimbursement(
  id: string,
  payload: { version: number; decision: "approved" | "rejected"; reason?: string },
) {
  return postJson<{ record: ReimbursementRecord }>(
    `/api/reimbursements/${encodeURIComponent(id)}/review`,
    payload,
  );
}

export function payReimbursement(id: string, payload: { version: number }) {
  return postJson<{ record: ReimbursementRecord }>(
    `/api/reimbursements/${encodeURIComponent(id)}/pay`,
    payload,
  );
}

export function listDrivers() {
  return request<{ items: DriverOption[] }>("/api/reimbursements/drivers");
}

export function listNotifications() {
  return request<{ items: NotificationItem[]; unreadCount: number }>("/api/notifications");
}

export function markNotificationsRead(ids?: string[]) {
  return postJson<{ unreadCount: number }>(
    "/api/notifications/read",
    ids ? { ids } : {},
  );
}
