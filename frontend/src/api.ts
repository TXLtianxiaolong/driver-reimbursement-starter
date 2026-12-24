import type { RecognitionResult } from "../../backend/model.ts";
import { prepareRecognitionImage } from "./recognitionImage.ts";

export type { RecognitionResult };
export const portal = globalThis.location?.pathname.match(/^\/(driver|finance)\/?$/)?.[1] ?? "";
const prefix = portal ? "/" + portal : "";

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

export async function request<T>(path: string, init?: RequestInit, notifyOnUnauthorized = true) {
  const response = await fetch(prefix + path, init);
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

export function postJson<T>(path: string, data: object, notifyOnUnauthorized = true) {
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
    signal: AbortSignal.timeout(45000),
  });
}

export function attachmentUrl(id: string): string {
  return prefix + `/api/attachments/${encodeURIComponent(id)}`;
}
