import {
  type DuplicateCandidate,
  expenseTypeLabels,
  type EventAction,
  type ExpenseType,
  hasControlCharacters,
  type NotificationItem,
  normalizeDate,
  type ReimbursementDraft,
  type ReimbursementEvent,
  type ReimbursementListResponse,
  type ReimbursementRecord,
  type ReimbursementStatus,
  reimbursementStatuses,
  expenseTypes,
  validateReimbursement,
  validationMessage,
} from "../backend/reimbursement.ts";
import { db, type Tx } from "./db.ts";
import { findOwnedAttachment } from "./files.ts";
import { HttpError, json, readJson } from "./http.ts";
import { currentUser, type LocalUser, requireUser } from "./session.ts";

const route = "/api/reimbursements";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const recordColumns = `
  r.id,
  r.driver_subject as "driverSubject",
  u.username as "driverUsername",
  u.display_name as "driverDisplayName",
  r.expense_type as "expenseType",
  r.amount::text as "amount",
  to_char(r.expense_date, 'YYYY-MM-DD') as "expenseDate",
  r.reimburser_name as "reimburserName",
  r.plate_number as "plateNumber",
  r.waybill_number as "waybillNumber",
  r.receipt_attachment_id as "receiptAttachmentId",
  a.filename as "receiptFilename",
  a.content_type as "receiptContentType",
  a.size as "receiptSize",
  r.status,
  r.rejection_reason as "rejectionReason",
  r.version,
  r.created_at as "createdAt",
  r.updated_at as "updatedAt",
  r.submitted_at as "submittedAt",
  r.reviewed_at as "reviewedAt",
  r.reviewed_by as "reviewedBy",
  r.paid_at as "paidAt",
  r.paid_by as "paidBy"
`;

const recordFrom = `
  from reimbursements r
  join local_users u on u.subject = r.driver_subject
  join local_attachments a on a.id = r.receipt_attachment_id
`;

interface RawRecord {
  id: string;
  driverSubject: string;
  driverUsername: string;
  driverDisplayName: string;
  expenseType: ExpenseType;
  amount: string;
  expenseDate: string;
  reimburserName: string;
  plateNumber: string;
  waybillNumber: string;
  receiptAttachmentId: string;
  receiptFilename: string;
  receiptContentType: string;
  receiptSize: number;
  status: ReimbursementStatus;
  rejectionReason: string | null;
  version: number;
  createdAt: Date | string;
  updatedAt: Date | string;
  submittedAt: Date | string;
  reviewedAt: Date | string | null;
  reviewedBy: string | null;
  paidAt: Date | string | null;
  paidBy: string | null;
}

function iso(value: Date | string): string {
  if (value instanceof Date) return value.toISOString();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function isoOrNull(value: Date | string | null): string | null {
  return value === null || value === undefined ? null : iso(value);
}

function toRecord(row: RawRecord): ReimbursementRecord {
  return {
    ...row,
    amount: String(row.amount),
    receiptSize: Number(row.receiptSize),
    version: Number(row.version),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    submittedAt: iso(row.submittedAt),
    reviewedAt: isoOrNull(row.reviewedAt),
    paidAt: isoOrNull(row.paidAt),
  };
}

async function findRecord(connection: Tx, id: string): Promise<ReimbursementRecord | null> {
  if (!uuid.test(id)) return null;
  const row = await connection.queryOne<RawRecord>(
    `select ${recordColumns} ${recordFrom} where r.id = $1`,
    [id],
  );
  return row ? toRecord(row) : null;
}

async function lockRecord(connection: Tx, id: string): Promise<ReimbursementRecord | null> {
  if (!uuid.test(id)) return null;
  const rows = await connection.query<RawRecord>(
    `select ${recordColumns} ${recordFrom} where r.id = $1 for update of r`,
    [id],
  );
  return rows[0] ? toRecord(rows[0]) : null;
}

async function findDuplicates(
  connection: Tx,
  driverSubject: string,
  value: Pick<
    ReimbursementDraft,
    "expenseType" | "amount" | "expenseDate" | "waybillNumber" | "plateNumber"
  >,
  excludeId: string | null,
): Promise<DuplicateCandidate[]> {
  const rows = await connection.query<
    Omit<DuplicateCandidate, "submittedAt"> & { submittedAt: Date | string }
  >(
    `select r.id,
            r.expense_type as "expenseType",
            r.amount::text as "amount",
            to_char(r.expense_date, 'YYYY-MM-DD') as "expenseDate",
            r.waybill_number as "waybillNumber",
            r.plate_number as "plateNumber",
            r.status,
            r.submitted_at as "submittedAt"
       from reimbursements r
      where r.driver_subject = $1
        and r.expense_type = $2
        and r.expense_date = $3::date
        and r.waybill_number = $4
        and r.amount = $5::numeric
        and ($6::uuid is null or r.id <> $6::uuid)
      order by r.submitted_at desc
      limit 5`,
    [
      driverSubject,
      value.expenseType,
      value.expenseDate,
      value.waybillNumber,
      value.amount,
      excludeId,
    ],
  );
  return rows.map((row) => ({
    ...row,
    amount: String(row.amount),
    submittedAt: iso(row.submittedAt),
  }));
}

function requireDriver(request: Request): LocalUser {
  const user = requireUser(request);
  if (user.role !== "user") throw new HttpError(403, "只有司机账号可以执行此操作。");
  return user;
}

function requireFinance(request: Request): LocalUser {
  const user = requireUser(request);
  if (user.role !== "admin") throw new HttpError(403, "当前账号没有财务权限。");
  return user;
}

function readVersion(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new HttpError(400, "缺少有效的报销单版本，请刷新后重试。");
  }
  return value;
}

function assertSafeText(value: unknown, message: string): void {
  if (hasControlCharacters(value)) throw new HttpError(400, message);
}

function readPositiveInt(
  value: string | null,
  fallback: number,
  maximum: number,
  label: string,
): number {
  if (!value) return fallback;
  if (!/^\d{1,9}$/.test(value)) throw new HttpError(400, `${label}参数无效。`);
  const parsed = Number(value);
  if (parsed < 1) throw new HttpError(400, `${label}参数无效。`);
  return Math.min(parsed, maximum);
}

async function lockDuplicateKey(
  connection: Tx,
  driverSubject: string,
  value: Pick<
    ReimbursementDraft,
    "expenseType" | "amount" | "expenseDate" | "waybillNumber"
  >,
): Promise<void> {
  const key = [
    driverSubject,
    value.expenseType,
    value.expenseDate,
    value.waybillNumber,
    value.amount,
  ].join("\u0001");
  await connection.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);
}

async function listReimbursements(request: Request, user: LocalUser): Promise<Response> {
  const url = new URL(request.url);
  const statusFilter = url.searchParams.get("status")?.trim() ?? "";
  const driverFilter = url.searchParams.get("driver")?.trim() ?? "";
  const expenseTypeFilter = url.searchParams.get("expenseType")?.trim() ?? "";
  const fromRaw = url.searchParams.get("from")?.trim() ?? "";
  const toRaw = url.searchParams.get("to")?.trim() ?? "";
  const page = readPositiveInt(url.searchParams.get("page")?.trim() ?? null, 1, 1_000_000, "页码");
  const pageSize = readPositiveInt(
    url.searchParams.get("pageSize")?.trim() ?? null,
    500,
    10_000,
    "每页条数",
  );

  for (const [value, label] of [
    [statusFilter, "报销单状态筛选无效。"],
    [driverFilter, "司机筛选无效。"],
    [expenseTypeFilter, "费用类型筛选无效。"],
    [fromRaw, "开始日期格式不正确。"],
    [toRaw, "结束日期格式不正确。"],
  ] as const) {
    assertSafeText(value, label);
  }

  if (
    statusFilter && statusFilter !== "all" &&
    !reimbursementStatuses.includes(statusFilter as ReimbursementStatus)
  ) throw new HttpError(400, "报销单状态筛选无效。");
  if (
    expenseTypeFilter && !expenseTypes.some((type) => type.value === expenseTypeFilter)
  ) throw new HttpError(400, "费用类型筛选无效。");

  const from = fromRaw ? normalizeDate(fromRaw) : null;
  const to = toRaw ? normalizeDate(toRaw) : null;
  if (fromRaw && !from) throw new HttpError(400, "开始日期格式不正确。");
  if (toRaw && !to) throw new HttpError(400, "结束日期格式不正确。");
  if (from && to && from > to) throw new HttpError(400, "开始日期不能晚于结束日期。");

  const baseConditions: string[] = [];
  const baseParams: unknown[] = [];
  const addBase = (condition: (placeholder: string) => string, value: unknown) => {
    baseParams.push(value);
    baseConditions.push(condition(`$${baseParams.length}`));
  };

  if (user.role === "admin") {
    if (driverFilter) {
      addBase((p) => `(u.username = ${p} or r.driver_subject = ${p})`, driverFilter);
    }
  } else {
    addBase((p) => `r.driver_subject = ${p}`, user.subject);
  }
  if (expenseTypeFilter) addBase((p) => `r.expense_type = ${p}`, expenseTypeFilter);
  if (from) addBase((p) => `r.expense_date >= ${p}::date`, from);
  if (to) addBase((p) => `r.expense_date <= ${p}::date`, to);

  const baseWhere = baseConditions.length ? `where ${baseConditions.join(" and ")}` : "";

  const countsRows = await db().query<{ status: ReimbursementStatus; count: number }>(
    `select r.status, count(*)::int as count
       from reimbursements r
       join local_users u on u.subject = r.driver_subject
       ${baseWhere}
      group by r.status`,
    baseParams,
  );
  const counts = Object.fromEntries(
    reimbursementStatuses.map((status) => [status, 0]),
  ) as Record<ReimbursementStatus, number>;
  for (const row of countsRows) counts[row.status] = Number(row.count);

  const listConditions = [...baseConditions];
  const listParams = [...baseParams];
  if (statusFilter && statusFilter !== "all") {
    listParams.push(statusFilter);
    listConditions.push(`r.status = $${listParams.length}`);
  }
  const listWhere = listConditions.length ? `where ${listConditions.join(" and ")}` : "";
  const totalRow = await db().queryOne<{ count: number }>(
    `select count(*)::int as count from reimbursements r
       join local_users u on u.subject = r.driver_subject
       ${listWhere}`,
    listParams,
  );
  const offset = (page - 1) * pageSize;
  const rows = await db().query<RawRecord>(
    `select ${recordColumns} ${recordFrom} ${listWhere}
      order by r.submitted_at desc, r.created_at desc
      limit ${pageSize} offset ${offset}`,
    listParams,
  );

  const response: ReimbursementListResponse = {
    items: rows.map(toRecord),
    counts,
    total: Number(totalRow?.count ?? 0),
    page,
    pageSize,
  };
  return json(response);
}

async function createReimbursement(request: Request, user: LocalUser): Promise<Response> {
  const body = await readJson(request, 16_384);
  const validation = validateReimbursement(body);
  if (!validation.ok) throw new HttpError(400, validationMessage(validation));
  const value = validation.value;
  const allowDuplicate = body.allowDuplicate === true;

  const outcome = await db().tx(async (tx) => {
    await lockDuplicateKey(tx, user.subject, value);
    const attachment = await findOwnedAttachment(tx, user.subject, value.receiptAttachmentId);
    if (!attachment) throw new HttpError(400, "票据照片无效，请重新上传。");
    const duplicates = await findDuplicates(tx, user.subject, value, null);
    if (duplicates.length > 0 && !allowDuplicate) {
      return { created: false as const, duplicates };
    }
    const id = crypto.randomUUID();
    await tx.query(
      `insert into reimbursements
        (id, driver_subject, expense_type, amount, expense_date, reimburser_name,
         plate_number, waybill_number, receipt_attachment_id)
       values ($1, $2, $3, $4::numeric, $5::date, $6, $7, $8, $9)`,
      [
        id,
        user.subject,
        value.expenseType,
        value.amount,
        value.expenseDate,
        value.reimburserName,
        value.plateNumber,
        value.waybillNumber,
        value.receiptAttachmentId,
      ],
    );
    await tx.query(
      `insert into reimbursement_events (reimbursement_id, action, actor_subject)
       values ($1, 'submitted', $2)`,
      [id, user.subject],
    );
    return { created: true as const, record: (await findRecord(tx, id))! };
  });

  if (!outcome.created) return json(outcome, 200);
  return json(outcome, 201);
}

async function loadDetail(connection: Tx, id: string): Promise<Response> {
  const record = await findRecord(connection, id);
  if (!record) throw new HttpError(404, "报销单不存在。");
  const rows = await connection.query<{
    id: string;
    action: EventAction;
    actorSubject: string;
    actorDisplayName: string;
    reason: string | null;
    createdAt: Date | string;
  }>(
    `select e.id::text as id,
            e.action,
            e.actor_subject as "actorSubject",
            u.display_name as "actorDisplayName",
            e.reason,
            e.created_at as "createdAt"
       from reimbursement_events e
       join local_users u on u.subject = e.actor_subject
      where e.reimbursement_id = $1
      order by e.id asc`,
    [id],
  );
  const events: ReimbursementEvent[] = rows.map((row) => ({
    ...row,
    createdAt: iso(row.createdAt),
  }));
  return json({ record, events });
}

async function getDetail(pathId: string, user: LocalUser): Promise<Response> {
  const record = await findRecord(db(), pathId);
  if (!record) throw new HttpError(404, "报销单不存在。");
  if (user.role !== "admin" && record.driverSubject !== user.subject) {
    throw new HttpError(404, "报销单不存在。");
  }
  return await loadDetail(db(), pathId);
}

async function editReimbursement(
  request: Request,
  pathId: string,
  user: LocalUser,
): Promise<Response> {
  if (!uuid.test(pathId)) throw new HttpError(404, "报销单不存在。");
  const body = await readJson(request, 16_384);
  const version = readVersion(body.version);
  const validation = validateReimbursement(body);
  if (!validation.ok) throw new HttpError(400, validationMessage(validation));
  const value = validation.value;

  const outcome = await db().tx(async (tx) => {
    const current = await lockRecord(tx, pathId);
    if (!current || current.driverSubject !== user.subject) {
      throw new HttpError(404, "报销单不存在。");
    }
    if (current.status !== "pending_review" && current.status !== "rejected") {
      return {
        ok: false as const,
        error: "财务已审核，无法修改，请查看最新状态。",
        record: current,
      };
    }
    if (current.version !== version) {
      return {
        ok: false as const,
        error: "报销单已更新，请刷新查看最新状态后重试。",
        record: current,
      };
    }
    const attachment = await findOwnedAttachment(tx, user.subject, value.receiptAttachmentId);
    if (!attachment) throw new HttpError(400, "票据照片无效，请重新上传。");
    await tx.query(
      `update reimbursements
          set expense_type = $2,
              amount = $3::numeric,
              expense_date = $4::date,
              reimburser_name = $5,
              plate_number = $6,
              waybill_number = $7,
              receipt_attachment_id = $8,
              version = version + 1,
              updated_at = now()
        where id = $1`,
      [
        pathId,
        value.expenseType,
        value.amount,
        value.expenseDate,
        value.reimburserName,
        value.plateNumber,
        value.waybillNumber,
        value.receiptAttachmentId,
      ],
    );
    await tx.query(
      `insert into reimbursement_events (reimbursement_id, action, actor_subject)
       values ($1, 'edited', $2)`,
      [pathId, user.subject],
    );
    return { ok: true as const, record: (await findRecord(tx, pathId))! };
  });

  if (!outcome.ok) return json({ error: outcome.error, record: outcome.record }, 409);
  return json({ record: outcome.record });
}

async function resubmitReimbursement(
  request: Request,
  pathId: string,
  user: LocalUser,
): Promise<Response> {
  if (!uuid.test(pathId)) throw new HttpError(404, "报销单不存在。");
  const body = await readJson(request, 4_096);
  const version = readVersion(body.version);
  const allowDuplicate = body.allowDuplicate === true;

  const outcome = await db().tx(async (tx) => {
    const current = await lockRecord(tx, pathId);
    if (!current || current.driverSubject !== user.subject) {
      throw new HttpError(404, "报销单不存在。");
    }
    if (current.status !== "rejected") {
      return {
        kind: "conflict" as const,
        error: "当前报销单不是审核未通过状态，无法重新提交。",
        record: current,
      };
    }
    if (current.version !== version) {
      return {
        kind: "conflict" as const,
        error: "报销单已更新，请刷新查看最新状态后重试。",
        record: current,
      };
    }
    const validation = validateReimbursement(current);
    if (!validation.ok) throw new HttpError(400, validationMessage(validation));
    const attachment = await findOwnedAttachment(
      tx,
      user.subject,
      current.receiptAttachmentId,
    );
    if (!attachment) throw new HttpError(400, "票据照片无效，请重新上传。");
    await lockDuplicateKey(tx, user.subject, validation.value);
    const duplicates = await findDuplicates(tx, user.subject, validation.value, current.id);
    if (duplicates.length > 0 && !allowDuplicate) {
      return { kind: "duplicate" as const, duplicates };
    }
    await tx.query(
      `update reimbursements
          set status = 'pending_review',
              rejection_reason = null,
              version = version + 1,
              updated_at = now(),
              submitted_at = now()
        where id = $1`,
      [pathId],
    );
    await tx.query(
      `insert into reimbursement_events (reimbursement_id, action, actor_subject)
       values ($1, 'resubmitted', $2)`,
      [pathId, user.subject],
    );
    return { kind: "ok" as const, record: (await findRecord(tx, pathId))! };
  });

  if (outcome.kind === "conflict") {
    return json({ error: outcome.error, record: outcome.record }, 409);
  }
  if (outcome.kind === "duplicate") {
    return json({ resubmitted: false, duplicates: outcome.duplicates }, 200);
  }
  return json({ resubmitted: true, record: outcome.record }, 200);
}

async function reviewReimbursement(
  request: Request,
  pathId: string,
  user: LocalUser,
): Promise<Response> {
  if (!uuid.test(pathId)) throw new HttpError(404, "报销单不存在。");
  const body = await readJson(request, 4_096);
  const version = readVersion(body.version);
  const decision = body.decision;
  if (decision !== "approved" && decision !== "rejected") {
    throw new HttpError(400, "请选择审核通过或审核不通过。");
  }
  assertSafeText(body.reason, "拒绝原因不能包含控制字符。");
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (decision === "rejected") {
    if (!reason) throw new HttpError(400, "审核不通过时必须填写拒绝原因。");
    if (reason.length > 500) throw new HttpError(400, "拒绝原因最多 500 个字符。");
  }

  const outcome = await db().tx(async (tx) => {
    const current = await lockRecord(tx, pathId);
    if (!current) throw new HttpError(404, "报销单不存在。");
    if (current.status !== "pending_review") {
      return {
        ok: false as const,
        error: "该报销单已处理，请刷新查看最新状态。",
        record: current,
      };
    }
    if (current.version !== version) {
      return {
        ok: false as const,
        error: "司机已修改报销单，请刷新查看最新内容后再审核。",
        record: current,
      };
    }
    await tx.query(
      `update reimbursements
          set status = $2,
              rejection_reason = $3,
              reviewed_at = now(),
              reviewed_by = $4,
              version = version + 1,
              updated_at = now()
        where id = $1`,
      [pathId, decision, decision === "rejected" ? reason : null, user.subject],
    );
    await tx.query(
      `insert into reimbursement_events (reimbursement_id, action, actor_subject, reason)
       values ($1, $2, $3, $4)`,
      [pathId, decision, user.subject, decision === "rejected" ? reason : null],
    );
    const label = expenseTypeLabels[current.expenseType];
    const message = decision === "approved"
      ? `您的${label}报销单（${current.expenseDate}，¥${current.amount}）已审核通过，等待付款。`
      : `您的${label}报销单（${current.expenseDate}，¥${current.amount}）审核未通过，原因：${reason}`;
    await tx.query(
      `insert into reimbursement_notifications (id, recipient_subject, reimbursement_id, kind, message)
       values ($1, $2, $3, $4, $5)`,
      [crypto.randomUUID(), current.driverSubject, pathId, decision, message],
    );
    return { ok: true as const, record: (await findRecord(tx, pathId))! };
  });

  if (!outcome.ok) return json({ error: outcome.error, record: outcome.record }, 409);
  return json({ record: outcome.record });
}

async function payReimbursement(
  request: Request,
  pathId: string,
  user: LocalUser,
): Promise<Response> {
  if (!uuid.test(pathId)) throw new HttpError(404, "报销单不存在。");
  const body = await readJson(request, 4_096);
  const version = readVersion(body.version);

  const outcome = await db().tx(async (tx) => {
    const current = await lockRecord(tx, pathId);
    if (!current) throw new HttpError(404, "报销单不存在。");
    if (current.status !== "approved") {
      return {
        ok: false as const,
        error: "当前状态不是待付款，无法标记已付款。",
        record: current,
      };
    }
    if (current.version !== version) {
      return {
        ok: false as const,
        error: "报销单已更新，请刷新查看最新状态。",
        record: current,
      };
    }
    await tx.query(
      `update reimbursements
          set status = 'paid',
              paid_at = now(),
              paid_by = $2,
              version = version + 1,
              updated_at = now()
        where id = $1`,
      [pathId, user.subject],
    );
    await tx.query(
      `insert into reimbursement_events (reimbursement_id, action, actor_subject)
       values ($1, 'paid', $2)`,
      [pathId, user.subject],
    );
    const label = expenseTypeLabels[current.expenseType];
    const message =
      `您的${label}报销单（${current.expenseDate}，¥${current.amount}）已付款。`;
    await tx.query(
      `insert into reimbursement_notifications (id, recipient_subject, reimbursement_id, kind, message)
       values ($1, $2, $3, 'paid', $4)`,
      [crypto.randomUUID(), current.driverSubject, pathId, message],
    );
    return { ok: true as const, record: (await findRecord(tx, pathId))! };
  });

  if (!outcome.ok) return json({ error: outcome.error, record: outcome.record }, 409);
  return json({ record: outcome.record });
}

async function listDrivers(): Promise<Response> {
  const rows = await db().query<
    { subject: string; username: string; displayName: string }
  >(
    `select subject, username, display_name as "displayName"
       from local_users
      where role = 'user'
      order by username`,
  );
  return json({ items: rows });
}

export async function handleReimbursements(
  request: Request,
  path: string,
): Promise<Response | null> {
  if (path !== route && !path.startsWith(`${route}/`)) return null;
  const user = requireUser(request);
  const rest = path.slice(route.length).split("/").filter(Boolean);

  if (rest.length === 0) {
    if (request.method === "GET") return await listReimbursements(request, user);
    if (request.method === "POST") {
      return await createReimbursement(request, requireDriver(request));
    }
    return json({ error: "请求方法不支持。" }, 405);
  }

  if (rest.length === 1 && rest[0] === "drivers") {
    if (request.method !== "GET") return json({ error: "请使用 GET 请求。" }, 405);
    requireFinance(request);
    return await listDrivers();
  }

  if (rest.length === 1) {
    const id = rest[0];
    if (!uuid.test(id)) throw new HttpError(404, "报销单不存在。");
    if (request.method === "GET") return await getDetail(id, user);
    if (request.method === "PATCH") {
      return await editReimbursement(request, id, requireDriver(request));
    }
    return json({ error: "请求方法不支持。" }, 405);
  }

  if (rest.length === 2) {
    const [id, action] = rest;
    if (!uuid.test(id) || !["resubmit", "review", "pay"].includes(action)) {
      return json({ error: "接口不存在。" }, 404);
    }
    if (request.method !== "POST") return json({ error: "请使用 POST 提交。" }, 405);
    if (action === "resubmit") return await resubmitReimbursement(request, id, requireDriver(request));
    if (action === "review") return await reviewReimbursement(request, id, requireFinance(request));
    if (action === "pay") return await payReimbursement(request, id, requireFinance(request));
  }

  return json({ error: "接口不存在。" }, 404);
}

interface RawNotification {
  id: string;
  reimbursementId: string;
  kind: "approved" | "rejected" | "paid";
  message: string;
  readAt: Date | string | null;
  createdAt: Date | string;
}

export async function handleNotifications(
  request: Request,
  path: string,
): Promise<Response | null> {
  if (path !== "/api/notifications" && path !== "/api/notifications/read") return null;
  const user = currentUser(request);
  if (!user) throw new HttpError(401, "请先登录。");

  if (path === "/api/notifications") {
    if (request.method !== "GET") return json({ error: "请使用 GET 请求。" }, 405);
    const rows = await db().query<RawNotification>(
      `select id,
              reimbursement_id as "reimbursementId",
              kind,
              message,
              read_at as "readAt",
              created_at as "createdAt"
         from reimbursement_notifications
        where recipient_subject = $1
        order by created_at desc, id desc
        limit 100`,
      [user.subject],
    );
    const items: NotificationItem[] = rows.map((row) => ({
      id: row.id,
      reimbursementId: row.reimbursementId,
      kind: row.kind,
      message: row.message,
      readAt: isoOrNull(row.readAt),
      createdAt: iso(row.createdAt),
    }));
    const unread = await db().queryOne<{ count: number }>(
      `select count(*)::int as count
         from reimbursement_notifications
        where recipient_subject = $1 and read_at is null`,
      [user.subject],
    );
    return json({ items, unreadCount: unread?.count ?? 0 });
  }

  if (request.method !== "POST") return json({ error: "请使用 POST 提交。" }, 405);
  const body = await readJson(request, 4_096);
  let ids: string[] | null = null;
  if (body.ids !== undefined) {
    if (
      !Array.isArray(body.ids) || body.ids.length > 100 ||
      body.ids.some((id) => typeof id !== "string" || !uuid.test(id))
    ) throw new HttpError(400, "通知编号无效。");
    ids = body.ids as string[];
  }
  await db().query(
    `update reimbursement_notifications
        set read_at = now()
      where recipient_subject = $1
        and read_at is null
        and ($2::uuid[] is null or id = any($2::uuid[]))`,
    [user.subject, ids],
  );
  const unread = await db().queryOne<{ count: number }>(
    `select count(*)::int as count
       from reimbursement_notifications
      where recipient_subject = $1 and read_at is null`,
    [user.subject],
  );
  return json({ unreadCount: unread?.count ?? 0 });
}
