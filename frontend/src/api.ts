import type { RecognitionResult } from "../../backend/model.ts";
import { prepareRecognitionImage } from "./recognitionImage.ts";
import type { Claim, ClaimEvent, ClaimFields } from "../../shared/claims.ts";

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
    throw new Error("会话已过期，请重新登录。");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new Error(data?.error || "操作失败，请重试。");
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

export async function loadClaims(filters: URLSearchParams, signal?: AbortSignal) {
  const { claims } = await request<{ claims: Claim[] }>(`/api/claims?${filters}`, { signal });
  return claims;
}

export async function loadClaimEvents(signal?: AbortSignal) {
  const { events } = await request<{ events: ClaimEvent[] }>("/api/claim-notifications", {
    signal,
  });
  return events;
}

export function saveClaim(
  id: string,
  fields: ClaimFields,
  version: number | null,
  allowDuplicate: boolean,
) {
  return request<{ saved?: true; duplicate?: true }>(`/api/claims/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...fields, version, allowDuplicate }),
  });
}

export function decideClaim(claim: Claim, action: "approve" | "reject" | "pay", reason: string) {
  return postJson(`/api/claims/${claim.id}/decision`, { version: claim.version, action, reason });
}
