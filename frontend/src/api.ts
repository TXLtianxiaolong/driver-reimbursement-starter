import type { RecognitionResult } from "../../backend/model.ts";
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

export class ApiError extends Error {
  constructor(readonly status: number, readonly details: Record<string, unknown>) {
    super(typeof details.error === "string" ? details.error : "操作失败，请重试。");
  }
}

async function request<T>(path: string, init?: RequestInit, notifyOnUnauthorized = true) {
  const response = await fetch(path, init);
  if (response.status === 401 && notifyOnUnauthorized) {
    for (const listener of expiredListeners) listener();
    throw new Error("会话已过期，请重新登录。");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new ApiError(response.status, data ?? {});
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

export type ExpenseType = "高速费" | "停车费" | "油费" | "电费";
export type PaymentMethod = "银行" | "微信" | "支付宝";
export type ReimbursementStatus = "pending_review" | "rejected" | "pending_payment" | "paid";

export const expenseTypeOptions: ExpenseType[] = ["高速费", "停车费", "油费", "电费"];
export const paymentMethodOptions: PaymentMethod[] = ["银行", "微信", "支付宝"];

export interface ExpenseItemPayload {
  plateNumber: string;
  shipmentNumber: string | null;
  noShipment: boolean;
  expenseType: string;
  amount: string;
  expenseDate: string;
  receiptNumber: string | null;
  paymentMethod: string;
  payeeName: string;
  payeeAccount: string;
  attachmentIds: string[];
}

export interface FieldErrorDetail {
  itemIndex?: number;
  field: string;
  message: string;
}

export interface ReimbursementListItem {
  id: string;
  number: string;
  driverSubject: string;
  driverName: string | null;
  plateNumber: string;
  shipmentNumber: string | null;
  noShipment: boolean;
  expenseType: string;
  amount: string;
  expenseDate: string;
  status: ReimbursementStatus;
  version: number;
  submittedAt: string;
  approvedAt: string | null;
  paidAt: string | null;
}

export interface ReimbursementAttachment extends Attachment {
  sharedReimbursements?: ReimbursementListItem[];
  activeDeclaredAmount?: string;
}

export interface ReimbursementEventItem {
  id: string;
  actorName: string;
  action: string;
  version: number;
  reason: string | null;
  changes: Record<string, unknown>;
  createdAt: string;
}

export interface RelatedReimbursement {
  id: string;
  number: string;
  expenseType: string;
  amount: string;
  expenseDate: string;
  shipmentNumber: string | null;
  noShipment: boolean;
  receiptNumber: string | null;
  status: ReimbursementStatus;
  submittedAt: string;
  sameReceiptNumber?: boolean;
}

export interface ReimbursementDetail extends ReimbursementListItem {
  rejectionReason: string | null;
  receiptNumber: string | null;
  paymentMethod?: string;
  payeeName?: string;
  payeeAccount?: string;
  reviewedAt: string | null;
  paymentMarkedAt: string | null;
  paymentActorSubject: string | null;
  paymentReference: string | null;
  attachments: ReimbursementAttachment[];
  events: ReimbursementEventItem[];
  duplicates?: RelatedReimbursement[];
  receiptMatches?: RelatedReimbursement[];
}

export interface SubmittedReimbursement {
  id: string;
  number: string;
  amount: string;
  expenseType: string;
  status: ReimbursementStatus;
  version: number;
}

export interface DuplicateWarning {
  itemIndex: number;
  matches: RelatedReimbursement[];
  batchItemIndexes: number[];
}

export interface PaymentDefault {
  paymentMethod: string;
  payeeName: string;
  payeeAccount: string;
}

export interface DriverNotification {
  id: string;
  reimbursementId: string;
  number: string;
  version: number;
  eventType: "approved" | "rejected" | "paid";
  message: string;
  createdAt: string;
  sentAt: string | null;
}

export function isApiCode(cause: unknown, code: string): cause is ApiError {
  return cause instanceof ApiError && cause.details.code === code;
}

export function fieldErrorsOf(cause: unknown): FieldErrorDetail[] {
  if (!(cause instanceof ApiError) || !Array.isArray(cause.details.fields)) return [];
  return cause.details.fields.filter(
    (item): item is FieldErrorDetail =>
      Boolean(item) && typeof item === "object" &&
      typeof (item as FieldErrorDetail).field === "string" &&
      typeof (item as FieldErrorDetail).message === "string",
  );
}

export function listDrivers(): Promise<{drivers: {subject:string;displayName:string}[]}> {
  return request("/api/drivers");
}

export function listReimbursements(status?: string, filters: {driverSubject?:string;expenseType?:string;expenseDate?:string}={}): Promise<{
  reimbursements: ReimbursementListItem[];
}> {
  const query = new URLSearchParams();
  for (const [key,value] of Object.entries({status,...filters})) if(value) query.set(key,value);
  return request(`/api/reimbursements${query.size ? "?"+query : ""}`);
}

export function getReimbursement(id: string): Promise<{ reimbursement: ReimbursementDetail }> {
  return request(`/api/reimbursements/${encodeURIComponent(id)}`);
}

export function submitReimbursements(input: {
  submissionId: string;
  items: ExpenseItemPayload[];
  confirmDuplicates?: boolean;
}): Promise<{ reimbursements: SubmittedReimbursement[]; reused: boolean }> {
  return postJson("/api/reimbursements", input);
}

export function saveReimbursement(
  id: string,
  input: { version: number; item: ExpenseItemPayload; confirmDuplicates?: boolean },
): Promise<{ reimbursement: ReimbursementDetail }> {
  return request(`/api/reimbursements/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function resubmitReimbursement(
  id: string,
  input: { version: number; confirmDuplicates?: boolean },
): Promise<{ reimbursement: ReimbursementDetail }> {
  return postJson(`/api/reimbursements/${encodeURIComponent(id)}/resubmit`, input);
}

export function reviewReimbursement(
  id: string,
  input: { version: number; decision: "approve" | "reject"; reason?: string },
): Promise<{ reimbursement: ReimbursementDetail }> {
  return postJson(`/api/reimbursements/${encodeURIComponent(id)}/review`, input);
}

export function payReimbursement(
  id: string,
  input: { version: number; paidAt?: string; paymentReference?: string },
): Promise<{ reimbursement: ReimbursementDetail; idempotent: boolean }> {
  return postJson(`/api/reimbursements/${encodeURIComponent(id)}/payment`, input);
}

export function getPaymentDefault(): Promise<{ default: PaymentDefault | null }> {
  return request("/api/payment-default");
}

export function listNotifications(): Promise<{ notifications: DriverNotification[] }> {
  return request("/api/notifications");
}
