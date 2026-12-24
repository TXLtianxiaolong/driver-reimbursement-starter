import {
  detectDuplicateWarnings,
  nextStatusForReview,
  REIMBURSEMENT_CATEGORIES,
  type ReimbursementAction,
  type ReimbursementCategory,
  type ReimbursementStatus,
  type ReviewDecision,
  validateReimbursementInput,
} from "../backend/reimbursement_rules.ts";
import { db, type Tx } from "./db.ts";
import { type Attachment, findOwnedAttachment } from "./files.ts";
import { HttpError, json, readJson } from "./http.ts";
import { type LocalUser, requireAdmin, requireUser } from "./session.ts";

const baseRoute = "/api/reimbursements";
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export interface ReimbursementLogItem {
  id: string;
  actorName: string;
  action: ReimbursementAction;
  comment: string;
  createdAt: string;
}

export interface ReimbursementItem {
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
  logs: ReimbursementLogItem[];
  duplicateWarning: string | null;
}

interface ReimbursementRow {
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
  submittedAt: Date | string | null;
  reviewedAt: Date | string | null;
  paidAt: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

interface AttachmentRow extends Attachment {
  reimbursementId: string;
}

interface LogRow {
  id: string;
  reimbursementId: string;
  actorName: string;
  action: ReimbursementAction;
  comment: string;
  createdAt: Date | string;
}

function toIso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function parseInputOrThrow(raw: Record<string, unknown>) {
  try {
    return validateReimbursementInput(raw);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : "表单数据格式不正确。");
  }
}

async function assertOwnedAttachments(
  tx: Tx,
  subject: string,
  attachmentIds: readonly string[],
): Promise<void> {
  for (const id of attachmentIds) {
    const owned = await findOwnedAttachment(tx, subject, id);
    if (!owned) {
      throw new HttpError(400, "所选票据附件不存在或无权使用。");
    }
  }
}

async function replaceAttachments(
  tx: Tx,
  reimbursementId: string,
  attachmentIds: readonly string[],
): Promise<void> {
  await tx.query("delete from reimbursement_attachments where reimbursement_id = $1", [
    reimbursementId,
  ]);
  for (let index = 0; index < attachmentIds.length; index++) {
    await tx.query(
      `insert into reimbursement_attachments (reimbursement_id, attachment_id, sort_order)
       values ($1, $2, $3)`,
      [reimbursementId, attachmentIds[index], index],
    );
  }
}

async function writeLog(
  tx: Tx,
  reimbursementId: string,
  actor: LocalUser,
  action: ReimbursementAction,
  comment = "",
): Promise<void> {
  await tx.query(
    `insert into reimbursement_logs (id, reimbursement_id, actor_subject, actor_name, action, comment)
     values ($1, $2, $3, $4, $5, $6)`,
    [crypto.randomUUID(), reimbursementId, actor.subject, actor.displayName, action, comment],
  );
}

async function hydrateItems(rows: readonly ReimbursementRow[]): Promise<ReimbursementItem[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [attachmentRows, logRows, allActiveRows] = await Promise.all([
    db().query<AttachmentRow>(
      `select ra.reimbursement_id as "reimbursementId",
              a.id, a.filename, a.content_type as "contentType", a.size
         from reimbursement_attachments ra
         join local_attachments a on a.id = ra.attachment_id
        where ra.reimbursement_id = any($1::uuid[])
        order by ra.sort_order asc, a.created_at asc`,
      [ids],
    ),
    db().query<LogRow>(
      `select id, reimbursement_id as "reimbursementId",
              actor_name as "actorName", action, comment, created_at as "createdAt"
         from reimbursement_logs
        where reimbursement_id = any($1::uuid[])
        order by created_at asc`,
      [ids],
    ),
    db().query<{
      id: string;
      ownerSubject: string;
      status: ReimbursementStatus;
      invoiceNo: string;
      expenseDate: string;
      amountCents: number;
    }>(
      `select id, owner_subject as "ownerSubject", status,
              invoice_no as "invoiceNo",
              to_char(expense_date, 'YYYY-MM-DD') as "expenseDate",
              amount_cents as "amountCents"
         from reimbursements
        where status <> 'draft'`,
    ),
  ]);

  const attachmentsById = new Map<string, Attachment[]>();
  for (const row of attachmentRows) {
    const list = attachmentsById.get(row.reimbursementId) ?? [];
    list.push({
      id: row.id,
      filename: row.filename,
      contentType: row.contentType,
      size: row.size,
    });
    attachmentsById.set(row.reimbursementId, list);
  }

  const logsById = new Map<string, ReimbursementLogItem[]>();
  for (const row of logRows) {
    const list = logsById.get(row.reimbursementId) ?? [];
    list.push({
      id: row.id,
      actorName: row.actorName,
      action: row.action,
      comment: row.comment,
      createdAt: toIso(row.createdAt) ?? "",
    });
    logsById.set(row.reimbursementId, list);
  }

  const warnings = detectDuplicateWarnings(allActiveRows);
  return rows.map((row) => ({
    id: row.id,
    ownerSubject: row.ownerSubject,
    ownerName: row.ownerName,
    ownerUsername: row.ownerUsername,
    category: row.category,
    amountCents: Number(row.amountCents),
    expenseDate: row.expenseDate,
    vehiclePlate: row.vehiclePlate,
    routeDesc: row.routeDesc,
    merchant: row.merchant,
    invoiceNo: row.invoiceNo,
    notes: row.notes,
    status: row.status,
    rejectReason: row.rejectReason,
    reviewerName: row.reviewerName,
    submittedAt: toIso(row.submittedAt),
    reviewedAt: toIso(row.reviewedAt),
    paidAt: toIso(row.paidAt),
    createdAt: toIso(row.createdAt) ?? "",
    updatedAt: toIso(row.updatedAt) ?? "",
    attachments: attachmentsById.get(row.id) ?? [],
    logs: logsById.get(row.id) ?? [],
    duplicateWarning: warnings.get(row.id) ?? null,
  }));
}

async function listReimbursements(user: LocalUser): Promise<Response> {
  const isAdmin = user.role === "admin";
  const rows = await db().query<ReimbursementRow>(
    `select r.id,
            r.owner_subject as "ownerSubject",
            u.display_name as "ownerName",
            u.username as "ownerUsername",
            r.category,
            r.amount_cents as "amountCents",
            to_char(r.expense_date, 'YYYY-MM-DD') as "expenseDate",
            r.vehicle_plate as "vehiclePlate",
            r.route_desc as "routeDesc",
            r.merchant,
            r.invoice_no as "invoiceNo",
            r.notes,
            r.status,
            r.reject_reason as "rejectReason",
            rev.display_name as "reviewerName",
            r.submitted_at as "submittedAt",
            r.reviewed_at as "reviewedAt",
            r.paid_at as "paidAt",
            r.created_at as "createdAt",
            r.updated_at as "updatedAt"
       from reimbursements r
       join local_users u on u.subject = r.owner_subject
       left join local_users rev on rev.subject = r.reviewer_subject
      where ${isAdmin ? "r.status <> 'draft'" : "r.owner_subject = $1"}
      order by
        case r.status
          when 'submitted' then 0
          when 'rejected' then 1
          when 'approved' then 2
          when 'draft' then 3
          else 4
        end asc,
        r.updated_at desc`,
    isAdmin ? [] : [user.subject],
  );

  const items = await hydrateItems(rows);

  const summary = {
    totalCount: items.length,
    totalCents: 0,
    draftCount: 0,
    draftCents: 0,
    submittedCount: 0,
    submittedCents: 0,
    approvedCount: 0,
    approvedCents: 0,
    rejectedCount: 0,
    rejectedCents: 0,
    paidCount: 0,
    paidCents: 0,
  };

  const categoryTotals = new Map<ReimbursementCategory, { amountCents: number; count: number }>();
  for (const cat of REIMBURSEMENT_CATEGORIES) {
    categoryTotals.set(cat, { amountCents: 0, count: 0 });
  }

  for (const item of items) {
    if (item.status !== "draft") {
      summary.totalCents += item.amountCents;
      const entry = categoryTotals.get(item.category);
      if (entry) {
        entry.amountCents += item.amountCents;
        entry.count += 1;
      }
    }
    if (item.status === "draft") {
      summary.draftCount += 1;
      summary.draftCents += item.amountCents;
    } else if (item.status === "submitted") {
      summary.submittedCount += 1;
      summary.submittedCents += item.amountCents;
    } else if (item.status === "approved") {
      summary.approvedCount += 1;
      summary.approvedCents += item.amountCents;
    } else if (item.status === "rejected") {
      summary.rejectedCount += 1;
      summary.rejectedCents += item.amountCents;
    } else if (item.status === "paid") {
      summary.paidCount += 1;
      summary.paidCents += item.amountCents;
    }
  }

  const categoryBreakdown = REIMBURSEMENT_CATEGORIES.map((category) => {
    const entry = categoryTotals.get(category)!;
    return { category, amountCents: entry.amountCents, count: entry.count };
  }).filter((item) => item.amountCents > 0);

  const drivers = isAdmin
    ? await db().query<{ subject: string; displayName: string; username: string }>(
      `select subject, display_name as "displayName", username
         from local_users
        where role = 'user'
        order by username asc`,
    )
    : [];

  return json({ items, summary, categoryBreakdown, drivers });
}

async function fetchOneItem(id: string, user: LocalUser): Promise<ReimbursementItem | null> {
  const isAdmin = user.role === "admin";
  const rows = await db().query<ReimbursementRow>(
    `select r.id,
            r.owner_subject as "ownerSubject",
            u.display_name as "ownerName",
            u.username as "ownerUsername",
            r.category,
            r.amount_cents as "amountCents",
            to_char(r.expense_date, 'YYYY-MM-DD') as "expenseDate",
            r.vehicle_plate as "vehiclePlate",
            r.route_desc as "routeDesc",
            r.merchant,
            r.invoice_no as "invoiceNo",
            r.notes,
            r.status,
            r.reject_reason as "rejectReason",
            rev.display_name as "reviewerName",
            r.submitted_at as "submittedAt",
            r.reviewed_at as "reviewedAt",
            r.paid_at as "paidAt",
            r.created_at as "createdAt",
            r.updated_at as "updatedAt"
       from reimbursements r
       join local_users u on u.subject = r.owner_subject
       left join local_users rev on rev.subject = r.reviewer_subject
      where r.id = $1 and ${isAdmin ? "r.status <> 'draft'" : "r.owner_subject = $2"}`,
    isAdmin ? [id] : [id, user.subject],
  );
  const items = await hydrateItems(rows);
  return items[0] ?? null;
}

async function createReimbursement(request: Request, user: LocalUser): Promise<Response> {
  if (user.role !== "user") {
    throw new HttpError(403, "管理员账号用于财务审核，请使用司机账号提交报销单。");
  }
  const input = parseInputOrThrow(await readJson(request, 16_384));
  const id = crypto.randomUUID();
  const status: ReimbursementStatus = input.submit ? "submitted" : "draft";

  await db().tx(async (tx) => {
    await assertOwnedAttachments(tx, user.subject, input.attachmentIds);
    await tx.query(
      `insert into reimbursements (
        id, owner_subject, category, amount_cents, expense_date,
        vehicle_plate, route_desc, merchant, invoice_no, notes,
        status, submitted_at
      ) values ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10, $11, ${
        input.submit ? "now()" : "null"
      })`,
      [
        id,
        user.subject,
        input.category,
        input.amountCents,
        input.expenseDate,
        input.vehiclePlate,
        input.routeDesc,
        input.merchant,
        input.invoiceNo,
        input.notes,
        status,
      ],
    );
    await replaceAttachments(tx, id, input.attachmentIds);
    await writeLog(
      tx,
      id,
      user,
      input.submit ? "submit" : "create_draft",
      input.submit ? "新建并提交报销单" : "保存报销单草稿",
    );
  });

  const item = await fetchOneItem(id, user);
  return json({ item }, 201);
}

async function updateReimbursement(
  request: Request,
  user: LocalUser,
  id: string,
): Promise<Response> {
  if (user.role !== "user") {
    throw new HttpError(403, "仅报销单提交人可以编辑单据。");
  }
  const input = parseInputOrThrow(await readJson(request, 16_384));

  await db().tx(async (tx) => {
    const existing = await tx.queryOne<{ ownerSubject: string; status: ReimbursementStatus }>(
      `select owner_subject as "ownerSubject", status
         from reimbursements
        where id = $1
        for update`,
      [id],
    );
    if (!existing || existing.ownerSubject !== user.subject) {
      throw new HttpError(404, "报销单不存在或无权操作。");
    }
    if (existing.status !== "draft" && existing.status !== "rejected") {
      throw new HttpError(409, "仅草稿或已驳回的报销单可以修改。");
    }
    await assertOwnedAttachments(tx, user.subject, input.attachmentIds);

    const nextStatus: ReimbursementStatus = input.submit ? "submitted" : existing.status;
    await tx.query(
      `update reimbursements
          set category = $2,
              amount_cents = $3,
              expense_date = $4::date,
              vehicle_plate = $5,
              route_desc = $6,
              merchant = $7,
              invoice_no = $8,
              notes = $9,
              status = $10,
              reject_reason = ${input.submit ? "''" : "reject_reason"},
              reviewer_subject = ${input.submit ? "null" : "reviewer_subject"},
              reviewed_at = ${input.submit ? "null" : "reviewed_at"},
              submitted_at = ${input.submit ? "now()" : "submitted_at"},
              updated_at = now()
        where id = $1`,
      [
        id,
        input.category,
        input.amountCents,
        input.expenseDate,
        input.vehiclePlate,
        input.routeDesc,
        input.merchant,
        input.invoiceNo,
        input.notes,
        nextStatus,
      ],
    );
    await replaceAttachments(tx, id, input.attachmentIds);
    const comment = input.submit
      ? (existing.status === "rejected" ? "修改驳回单据并重新提交" : "提交草稿进入审核")
      : "更新单据内容";
    await writeLog(tx, id, user, input.submit ? "submit" : "update", comment);
  });

  const item = await fetchOneItem(id, user);
  return json({ item });
}

async function deleteReimbursement(user: LocalUser, id: string): Promise<Response> {
  if (user.role !== "user") {
    throw new HttpError(403, "仅报销单提交人可以删除草稿。");
  }
  await db().tx(async (tx) => {
    const existing = await tx.queryOne<{ ownerSubject: string; status: ReimbursementStatus }>(
      `select owner_subject as "ownerSubject", status
         from reimbursements
        where id = $1
        for update`,
      [id],
    );
    if (!existing || existing.ownerSubject !== user.subject) {
      throw new HttpError(404, "报销单不存在或无权操作。");
    }
    if (existing.status !== "draft") {
      throw new HttpError(409, "仅草稿状态的报销单可以删除。");
    }
    await tx.query("delete from reimbursements where id = $1", [id]);
  });
  return json({ deleted: true });
}

async function withdrawReimbursement(user: LocalUser, id: string): Promise<Response> {
  if (user.role !== "user") {
    throw new HttpError(403, "仅报销单提交人可以撤回单据。");
  }
  await db().tx(async (tx) => {
    const existing = await tx.queryOne<{ ownerSubject: string; status: ReimbursementStatus }>(
      `select owner_subject as "ownerSubject", status
         from reimbursements
        where id = $1
        for update`,
      [id],
    );
    if (!existing || existing.ownerSubject !== user.subject) {
      throw new HttpError(404, "报销单不存在或无权操作。");
    }
    if (existing.status !== "submitted") {
      throw new HttpError(409, "仅待审核状态的报销单可以撤回。");
    }
    await tx.query(
      `update reimbursements
          set status = 'draft', updated_at = now()
        where id = $1`,
      [id],
    );
    await writeLog(tx, id, user, "withdraw", "司机主动撤回至草稿以便修改");
  });
  const item = await fetchOneItem(id, user);
  return json({ item });
}

async function reviewReimbursement(
  request: Request,
  admin: LocalUser,
  id: string,
): Promise<Response> {
  const input = await readJson(request, 4096);
  const decision = input.decision;
  if (decision !== "approve" && decision !== "reject" && decision !== "mark_paid") {
    throw new HttpError(400, "无效的审批动作。");
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length > 300) throw new HttpError(400, "审批意见最多 300 个字符。");
  if (decision === "reject" && !reason) {
    throw new HttpError(400, "驳回报销单时请填写驳回原因。");
  }

  await db().tx(async (tx) => {
    const existing = await tx.queryOne<{ status: ReimbursementStatus }>(
      `select status from reimbursements where id = $1 for update`,
      [id],
    );
    if (!existing || existing.status === "draft") {
      throw new HttpError(404, "报销单不存在或尚未提交。");
    }
    const nextStatus = nextStatusForReview(existing.status, decision as ReviewDecision);
    if (!nextStatus) {
      throw new HttpError(409, "当前报销单状态不支持该审批操作，请刷新后重试。");
    }

    if (decision === "approve") {
      await tx.query(
        `update reimbursements
            set status = 'approved',
                reject_reason = '',
                reviewer_subject = $2,
                reviewed_at = now(),
                updated_at = now()
          where id = $1`,
        [id, admin.subject],
      );
      await writeLog(tx, id, admin, "approve", reason || "财务审核通过，待安排打款");
    } else if (decision === "reject") {
      await tx.query(
        `update reimbursements
            set status = 'rejected',
                reject_reason = $3,
                reviewer_subject = $2,
                reviewed_at = now(),
                updated_at = now()
          where id = $1`,
        [id, admin.subject, reason],
      );
      await writeLog(tx, id, admin, "reject", reason);
    } else {
      await tx.query(
        `update reimbursements
            set status = 'paid',
                reviewer_subject = coalesce(reviewer_subject, $2),
                paid_at = now(),
                updated_at = now()
          where id = $1`,
        [id, admin.subject],
      );
      await writeLog(tx, id, admin, "mark_paid", reason || "财务已确认打款结算");
    }
  });

  const item = await fetchOneItem(id, admin);
  return json({ item });
}

export async function handleReimbursements(
  request: Request,
  path: string,
): Promise<Response | null> {
  if (path !== baseRoute && !path.startsWith(`${baseRoute}/`)) return null;
  const user = requireUser(request);

  if (path === baseRoute) {
    if (request.method === "GET") return await listReimbursements(user);
    if (request.method === "POST") return await createReimbursement(request, user);
    return json({ error: "请求方法不支持。" }, 405, { allow: "GET, POST" });
  }

  const segments = path.slice(baseRoute.length + 1).split("/");
  const [id, action] = segments;
  if (!id || !uuidPattern.test(id) || segments.length > 2) {
    throw new HttpError(404, "报销单不存在。");
  }

  if (segments.length === 1) {
    if (request.method === "GET") {
      const item = await fetchOneItem(id, user);
      if (!item) throw new HttpError(404, "报销单不存在或无权查看。");
      return json({ item });
    }
    if (request.method === "PATCH") return await updateReimbursement(request, user, id);
    if (request.method === "DELETE") return await deleteReimbursement(user, id);
    return json({ error: "请求方法不支持。" }, 405, { allow: "GET, PATCH, DELETE" });
  }

  if (request.method !== "POST") {
    return json({ error: "请使用 POST 提交操作。" }, 405, { allow: "POST" });
  }
  if (action === "withdraw") return await withdrawReimbursement(user, id);
  if (action === "review") return await reviewReimbursement(request, requireAdmin(request), id);
  throw new HttpError(404, "接口不存在。");
}
