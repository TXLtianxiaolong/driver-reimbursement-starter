import { db, type Tx } from "../local/db.ts";
import { HttpError, json, readJson } from "../local/http.ts";
import { type LocalUser, requireDriver, requireFinance, requireUser } from "../local/session.ts";
import { flushNotifications, queueNotification } from "./notifications.ts";
import {
  datePattern,
  type ExpenseInput,
  expenseTypes,
  parseExpenseItems,
  parseSingleExpense,
  parseSubmissionId,
  parseVersion,
  sameExpense,
  uuidPattern,
  validExpenseDate,
} from "./reimbursementInput.ts";

const statuses = new Set(["pending_review", "rejected", "pending_payment", "paid"]);
const activeStatuses = ["pending_review", "pending_payment", "paid"] as const;

type Status = typeof statuses extends Set<infer T> ? T : never;

export interface ReimbursementRecord {
  id: string;
  number: string;
  driver_subject: string;
  driver_name: string | null;
  plate_number: string;
  shipment_number: string | null;
  no_shipment: boolean;
  expense_type: string;
  amount: string;
  expense_date: string | Date;
  receipt_number: string | null;
  payment_method: string;
  payee_name: string;
  payee_account: string;
  status: "pending_review" | "rejected" | "pending_payment" | "paid";
  version: number;
  submitted_at: string;
  reviewed_at: string | null;
  approved_at: string | null;
  paid_at: string | null;
  payment_marked_at: string | null;
  payment_actor_subject: string | null;
  payment_reference: string | null;
  rejection_reason: string | null;
}

interface RelatedRecord {
  id: string;
  number: string;
  driver_subject: string;
  expense_type: string;
  amount: string;
  expense_date: string | Date;
  shipment_number: string | null;
  no_shipment: boolean;
  receipt_number: string | null;
  status: ReimbursementRecord["status"];
  submitted_at: string;
}

interface DuplicateWarning {
  itemIndex: number;
  matches: ReturnType<typeof relatedItem>[];
  batchItemIndexes: number[];
}

interface EventRecord {
  id: string;
  actor_subject: string;
  actor_name: string;
  action: string;
  version: number;
  reason: string | null;
  changes: Record<string, unknown>;
  created_at: string;
}

export async function findReimbursement(
  connection: Tx,
  id: string,
  user: LocalUser,
): Promise<ReimbursementRecord | null> {
  if (!uuidPattern.test(id)) return null;
  return await connection.queryOne<ReimbursementRecord>(
    `select r.*, u.display_name as driver_name
       from reimbursements r
       join local_users u on u.subject = r.driver_subject
      where r.id = $1 and ($2 = 'admin' or r.driver_subject = $3)`,
    [id, user.role, user.subject],
  );
}

export async function requireReimbursement(
  connection: Tx,
  id: string,
  user: LocalUser,
): Promise<ReimbursementRecord> {
  const reimbursement = await findReimbursement(connection, id, user);
  if (!reimbursement) throw new HttpError(404, "报销单不存在或无权查看。");
  return reimbursement;
}

function dateOnly(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10);
}

function listItem(record: ReimbursementRecord) {
  return {
    id: record.id,
    number: record.number,
    driverSubject: record.driver_subject,
    driverName: record.driver_name,
    plateNumber: record.plate_number,
    shipmentNumber: record.shipment_number,
    noShipment: record.no_shipment,
    expenseType: record.expense_type,
    amount: record.amount,
    expenseDate: dateOnly(record.expense_date),
    status: record.status,
    version: record.version,
    submittedAt: record.submitted_at,
    approvedAt: record.approved_at,
    paidAt: record.paid_at,
  };
}

function relatedItem(record: RelatedRecord) {
  return {
    id: record.id,
    number: record.number,
    expenseType: record.expense_type,
    amount: record.amount,
    expenseDate: dateOnly(record.expense_date),
    shipmentNumber: record.shipment_number,
    noShipment: record.no_shipment,
    receiptNumber: record.receipt_number,
    status: record.status,
    submittedAt: record.submitted_at,
  };
}

function detail(record: ReimbursementRecord, user: LocalUser) {
  const includePayment = user.role === "user" ||
    ["pending_review", "pending_payment"].includes(record.status);
  return {
    ...listItem(record),
    rejectionReason: record.rejection_reason,
    receiptNumber: record.receipt_number,
    ...(includePayment
      ? {
        paymentMethod: record.payment_method,
        payeeName: record.payee_name,
        payeeAccount: record.payee_account,
      }
      : {}),
    reviewedAt: record.reviewed_at,
    paymentMarkedAt: record.payment_marked_at,
    paymentActorSubject: record.payment_actor_subject,
    paymentReference: record.payment_reference,
  };
}

function submissionItem(record: ReimbursementRecord) {
  return {
    id: record.id,
    number: record.number,
    amount: record.amount,
    expenseType: record.expense_type,
    status: record.status,
    version: record.version,
  };
}

function versionConflict(record: ReimbursementRecord): never {
  throw new HttpError(409, "报销单状态或版本已变化，请重新查看最新内容。", {
    code: "version_conflict",
    current: {
      status: record.status,
      version: record.version,
      rejectionReason: record.rejection_reason,
    },
  });
}

function confirmDuplicates(input: Record<string, unknown>): boolean {
  if (
    input.confirmDuplicates !== undefined && typeof input.confirmDuplicates !== "boolean"
  ) {
    throw new HttpError(400, "confirmDuplicates 应为布尔值。");
  }
  return input.confirmDuplicates === true;
}

function duplicateResponse(duplicates: DuplicateWarning[]): Response {
  return json({
    error: "发现疑似重复费用。确认继续后才能保存或提交，放弃不会产生变更。",
    code: "duplicate_expenses",
    duplicates,
  }, 409);
}

async function findDuplicateMatches(
  connection: Tx,
  item: ExpenseInput,
  driverSubject: string,
  excludeId?: string,
): Promise<RelatedRecord[]> {
  return await connection.query<RelatedRecord>(
    `select r.id, r.number, r.driver_subject, r.expense_type, r.amount, r.expense_date,
            r.shipment_number, r.no_shipment, r.receipt_number, r.status, r.submitted_at
       from reimbursements r
      where r.driver_subject = $1
        and r.expense_type = $2
        and r.expense_date = $3::date
        and r.amount = $4::numeric(18, 2)
        and r.status = any($5::text[])
        and ($6::uuid is null or r.id <> $6::uuid)
        and (
          r.shipment_number is null or $7::text is null or r.shipment_number = $7::text
        )
      order by r.submitted_at, r.number`,
    [
      driverSubject,
      item.expenseType,
      item.expenseDate,
      item.amount,
      activeStatuses,
      excludeId ?? null,
      item.shipmentNumber,
    ],
  );
}

async function duplicateWarnings(
  connection: Tx,
  items: ExpenseInput[],
  driverSubject: string,
  excludeIds: (string | undefined)[] = [],
): Promise<DuplicateWarning[]> {
  const warnings: DuplicateWarning[] = [];
  for (const [index, item] of items.entries()) {
    const matches = await findDuplicateMatches(
      connection,
      item,
      driverSubject,
      excludeIds[index],
    );
    const batchItemIndexes = items.flatMap((other, otherIndex) =>
      otherIndex !== index && sameExpense(item, other) ? [otherIndex] : []
    );
    if (matches.length || batchItemIndexes.length) {
      warnings.push({ itemIndex: index, matches: matches.map(relatedItem), batchItemIndexes });
    }
  }
  return warnings;
}

async function validateAttachmentOwnership(
  connection: Tx,
  items: ExpenseInput[],
  driverSubject: string,
): Promise<void> {
  const ids = [...new Set(items.flatMap((item) => item.attachmentIds))];
  const attachments = await connection.query<{ id: string; owner_subject: string }>(
    "select id, owner_subject from local_attachments where id = any($1::uuid[])",
    [ids],
  );
  const owners = new Map(
    attachments.map((attachment) => [attachment.id, attachment.owner_subject]),
  );
  if (ids.some((id) => owners.get(id) !== driverSubject)) {
    throw new HttpError(403, "票据照片不存在或无权绑定，请重新选择本人上传的照片。");
  }
}

async function insertEvent(
  connection: Tx,
  reimbursement: ReimbursementRecord,
  actorSubject: string,
  action: "submitted" | "updated" | "resubmitted" | "approved" | "rejected" | "paid",
  changes: Record<string, unknown>,
  reason?: string,
): Promise<void> {
  await connection.query(
    `insert into reimbursement_events
       (reimbursement_id, actor_subject, action, version, reason, changes)
     values ($1, $2, $3, $4, $5, $6::jsonb)`,
    [
      reimbursement.id,
      actorSubject,
      action,
      reimbursement.version,
      reason ?? null,
      JSON.stringify(changes),
    ],
  );
}

async function submissionRecords(
  connection: Tx,
  batchId: string,
  driverSubject: string,
): Promise<ReimbursementRecord[]> {
  return await connection.query<ReimbursementRecord>(
    `select r.*, u.display_name as driver_name
       from reimbursement_submission_items si
       join reimbursements r on r.id = si.reimbursement_id
       join local_users u on u.subject = r.driver_subject
      where si.submission_id = $1 and r.driver_subject = $2
      order by si.position`,
    [batchId, driverSubject],
  );
}

async function existingSubmission(
  connection: Tx,
  driverSubject: string,
  submissionId: string,
): Promise<ReimbursementRecord[] | null> {
  const batch = await connection.queryOne<{ id: string }>(
    `select id from reimbursement_submissions
      where driver_subject = $1 and submission_id = $2`,
    [driverSubject, submissionId],
  );
  return batch ? await submissionRecords(connection, batch.id, driverSubject) : null;
}

// Serialize changes to one driver's duplicate candidates. The next statement
// sees the previous writer's commit under PostgreSQL READ COMMITTED.
function driverWrite<T>(subject: string, write: (tx: Tx) => Promise<T>) {
  return db().tx(async (tx) => {
    await tx.query("select subject from local_users where subject = $1 for no key update", [
      subject,
    ]);
    return await write(tx);
  });
}

async function submit(request: Request, user: LocalUser): Promise<Response> {
  const input = await readJson(request, 1_000_000);
  const submissionId = parseSubmissionId(input.submissionId);
  const previous = await existingSubmission(db(), user.subject, submissionId);
  if (previous) {
    return json({ reimbursements: previous.map(submissionItem), reused: true });
  }
  const items = parseExpenseItems(input.items);
  const confirmed = confirmDuplicates(input);
  const result = await driverWrite(user.subject, async (tx) => {
    const batch = await tx.queryOne<{ id: string }>(
      `insert into reimbursement_submissions (driver_subject, submission_id)
       values ($1, $2)
       on conflict (driver_subject, submission_id) do nothing
       returning id`,
      [user.subject, submissionId],
    );
    if (!batch) {
      const records = await existingSubmission(tx, user.subject, submissionId);
      if (!records) throw new Error("提交批次并发读取失败");
      return { records, reused: true };
    }

    await validateAttachmentOwnership(tx, items, user.subject);
    const duplicates = await duplicateWarnings(tx, items, user.subject);
    if (duplicates.length && !confirmed) {
      await tx.query("delete from reimbursement_submissions where id = $1", [batch.id]);
      return { duplicates };
    }

    const records: ReimbursementRecord[] = [];
    for (const [position, item] of items.entries()) {
      const record = await tx.queryOne<ReimbursementRecord>(
        `insert into reimbursements (
           number, driver_subject, plate_number, shipment_number, no_shipment,
           expense_type, amount, expense_date, receipt_number,
           payment_method, payee_name, payee_account
         ) values (
           'BX' || lpad(nextval('reimbursement_number_seq')::text, 8, '0'),
           $1, $2, $3, $4, $5, $6::numeric(18, 2), $7::date, $8, $9, $10, $11
         )
         returning *, null::text as driver_name`,
        [
          user.subject,
          item.plateNumber,
          item.shipmentNumber,
          item.noShipment,
          item.expenseType,
          item.amount,
          item.expenseDate,
          item.receiptNumber,
          item.paymentMethod,
          item.payeeName,
          item.payeeAccount,
        ],
      );
      if (!record) throw new Error("报销单创建失败");
      for (const attachmentId of item.attachmentIds) {
        await tx.query(
          `insert into reimbursement_attachments (reimbursement_id, attachment_id)
           values ($1, $2)`,
          [record.id, attachmentId],
        );
      }
      await tx.query(
        `insert into reimbursement_submission_items (submission_id, reimbursement_id, position)
         values ($1, $2, $3)`,
        [batch.id, record.id, position],
      );
      await insertEvent(tx, record, user.subject, "submitted", {
        expenseType: item.expenseType,
        amount: item.amount,
        expenseDate: item.expenseDate,
        plateNumber: item.plateNumber,
        shipmentNumber: item.shipmentNumber,
        noShipment: item.noShipment,
        receiptNumber: item.receiptNumber,
        attachmentIds: item.attachmentIds,
        paymentInfoProvided: true,
      });
      records.push(record);
    }
    await tx.query(
      `insert into driver_payment_defaults
         (driver_subject, payment_method, payee_name, payee_account)
       values ($1, $2, $3, $4)
       on conflict (driver_subject) do nothing`,
      [user.subject, items[0].paymentMethod, items[0].payeeName, items[0].payeeAccount],
    );
    return { records, reused: false };
  });
  if ("duplicates" in result && result.duplicates) return duplicateResponse(result.duplicates);
  return json(
    { reimbursements: result.records.map(submissionItem), reused: result.reused },
    result.reused ? 200 : 201,
  );
}

function expenseFromRecord(record: ReimbursementRecord, attachmentIds: string[]): ExpenseInput {
  return {
    plateNumber: record.plate_number,
    shipmentNumber: record.shipment_number,
    noShipment: record.no_shipment,
    expenseType: record.expense_type as ExpenseInput["expenseType"],
    amount: record.amount,
    expenseDate: dateOnly(record.expense_date),
    receiptNumber: record.receipt_number,
    paymentMethod: record.payment_method as ExpenseInput["paymentMethod"],
    payeeName: record.payee_name,
    payeeAccount: record.payee_account,
    attachmentIds,
  };
}

async function currentAttachmentIds(connection: Tx, id: string): Promise<string[]> {
  const rows = await connection.query<{ attachment_id: string }>(
    `select attachment_id from reimbursement_attachments
      where reimbursement_id = $1 order by attachment_id`,
    [id],
  );
  return rows.map((row) => row.attachment_id);
}

function updateChanges(
  previous: ReimbursementRecord,
  item: ExpenseInput,
  previousAttachments: string[],
): Record<string, unknown> {
  const fields = {
    plateNumber: previous.plate_number,
    shipmentNumber: previous.shipment_number,
    noShipment: previous.no_shipment,
    expenseType: previous.expense_type,
    amount: previous.amount,
    expenseDate: dateOnly(previous.expense_date),
    receiptNumber: previous.receipt_number,
  } as const;
  const changes: Record<string, unknown> = {};
  for (const [field, before] of Object.entries(fields)) {
    const after = item[field as keyof typeof fields];
    if (before !== after) changes[field] = { from: before, to: after };
  }
  if (
    previous.payment_method !== item.paymentMethod || previous.payee_name !== item.payeeName ||
    previous.payee_account !== item.payeeAccount
  ) {
    changes.paymentInfoChanged = true;
  }
  const beforeIds = [...previousAttachments].sort();
  const afterIds = [...item.attachmentIds].sort();
  if (JSON.stringify(beforeIds) !== JSON.stringify(afterIds)) {
    changes.attachmentIds = { from: beforeIds, to: afterIds };
  }
  return changes;
}

async function save(
  request: Request,
  user: LocalUser,
  id: string,
): Promise<Response> {
  const input = await readJson(request, 200_000);
  const version = parseVersion(input.version);
  const item = parseSingleExpense(input.item);
  const confirmed = confirmDuplicates(input);
  const result = await driverWrite(user.subject, async (tx) => {
    const previous = await requireReimbursement(tx, id, user);
    if (
      previous.version !== version || !["pending_review", "rejected"].includes(previous.status)
    ) versionConflict(previous);
    await validateAttachmentOwnership(tx, [item], user.subject);
    const duplicates = await duplicateWarnings(tx, [item], user.subject, [id]);
    if (duplicates.length && !confirmed) return { duplicates };
    const previousAttachments = await currentAttachmentIds(tx, id);
    const changes = updateChanges(previous, item, previousAttachments);
    const updated = await tx.queryOne<ReimbursementRecord>(
      `update reimbursements
          set plate_number = $4, shipment_number = $5, no_shipment = $6,
              expense_type = $7, amount = $8::numeric(18, 2), expense_date = $9::date,
              receipt_number = $10, payment_method = $11, payee_name = $12,
              payee_account = $13, version = version + 1
        where id = $1 and driver_subject = $2
          and status in ('pending_review', 'rejected') and version = $3
        returning *, null::text as driver_name`,
      [
        id,
        user.subject,
        version,
        item.plateNumber,
        item.shipmentNumber,
        item.noShipment,
        item.expenseType,
        item.amount,
        item.expenseDate,
        item.receiptNumber,
        item.paymentMethod,
        item.payeeName,
        item.payeeAccount,
      ],
    );
    if (!updated) {
      const latest = await requireReimbursement(tx, id, user);
      versionConflict(latest);
    }
    await tx.query("delete from reimbursement_attachments where reimbursement_id = $1", [id]);
    for (const attachmentId of item.attachmentIds) {
      await tx.query(
        `insert into reimbursement_attachments (reimbursement_id, attachment_id)
         values ($1, $2)`,
        [id, attachmentId],
      );
    }
    await insertEvent(tx, updated, user.subject, "updated", changes);
    return { id: updated.id };
  });
  if ("duplicates" in result && result.duplicates) return duplicateResponse(result.duplicates);
  return json({ reimbursement: await loadDetail(result.id, user) });
}

async function resubmit(
  request: Request,
  user: LocalUser,
  id: string,
): Promise<Response> {
  const input = await readJson(request, 16_384);
  const version = parseVersion(input.version);
  const confirmed = confirmDuplicates(input);
  const result = await driverWrite(user.subject, async (tx) => {
    const previous = await requireReimbursement(tx, id, user);
    if (previous.version !== version || previous.status !== "rejected") versionConflict(previous);
    const attachmentIds = await currentAttachmentIds(tx, id);
    const item = expenseFromRecord(previous, attachmentIds);
    const duplicates = await duplicateWarnings(tx, [item], user.subject, [id]);
    if (duplicates.length && !confirmed) return { duplicates };
    const updated = await tx.queryOne<ReimbursementRecord>(
      `update reimbursements
          set status = 'pending_review', version = version + 1, submitted_at = now(),
              reviewed_at = null, approved_at = null, rejection_reason = null
        where id = $1 and driver_subject = $2 and status = 'rejected' and version = $3
        returning *, null::text as driver_name`,
      [id, user.subject, version],
    );
    if (!updated) {
      const latest = await requireReimbursement(tx, id, user);
      versionConflict(latest);
    }
    await insertEvent(tx, updated, user.subject, "resubmitted", {
      fromStatus: "rejected",
      toStatus: "pending_review",
    });
    return { id: updated.id };
  });
  if ("duplicates" in result && result.duplicates) return duplicateResponse(result.duplicates);
  return json({ reimbursement: await loadDetail(result.id, user) });
}

function rejectionReason(value: unknown, account: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, "审核不通过时必须填写原因。");
  }
  if (value.length > 1000) {
    throw new HttpError(400, "拒绝原因最多 1000 个字符。");
  }
  return value.trim().replaceAll(account, "*");
}

async function review(
  request: Request,
  user: LocalUser,
  id: string,
): Promise<Response> {
  const input = await readJson(request, 16_384);
  const version = parseVersion(input.version);
  if (input.decision !== "approve" && input.decision !== "reject") {
    throw new HttpError(400, "审核决定应为通过或不通过。");
  }
  const approved = input.decision === "approve";
  const updated = await db().tx(async (tx) => {
    const previous = await requireReimbursement(tx, id, user);
    if (previous.version !== version || previous.status !== "pending_review") {
      versionConflict(previous);
    }
    const reason = approved ? null : rejectionReason(input.reason, previous.payee_account);
    const record = await tx.queryOne<ReimbursementRecord>(
      `update reimbursements
          set status = $3, version = version + 1, reviewed_at = now(),
              approved_at = case when $3 = 'pending_payment' then now() else null end,
              rejection_reason = $4
        where id = $1 and status = 'pending_review' and version = $2
        returning *, null::text as driver_name`,
      [
        id,
        version,
        approved ? "pending_payment" : "rejected",
        reason,
      ],
    );
    if (!record) {
      const latest = await requireReimbursement(tx, id, user);
      versionConflict(latest);
    }
    await insertEvent(
      tx,
      record,
      user.subject,
      approved ? "approved" : "rejected",
      { fromStatus: "pending_review", toStatus: record.status },
      reason ?? undefined,
    );
    await queueNotification(tx, record, approved ? "approved" : "rejected", reason ?? undefined);
    return record;
  });
  await flushNotifications();
  return json({ reimbursement: await loadDetail(updated.id, user) });
}

function paymentTime(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 64) {
    throw new HttpError(400, "实际付款时间格式无效。");
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, "实际付款时间格式无效。");
  return date.toISOString();
}

function paymentReference(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 128) {
    throw new HttpError(400, "付款流水号或凭据参考最多 128 个字符。");
  }
  return value.trim() || null;
}

async function pay(
  request: Request,
  user: LocalUser,
  id: string,
): Promise<Response> {
  const input = await readJson(request, 16_384);
  const version = parseVersion(input.version);
  const paidAt = paymentTime(input.paidAt);
  const reference = paymentReference(input.paymentReference);
  const result = await db().tx(async (tx) => {
    const previous = await requireReimbursement(tx, id, user);
    if (previous.status === "paid") return { record: previous, idempotent: true };
    if (previous.version !== version || previous.status !== "pending_payment") {
      versionConflict(previous);
    }
    const record = await tx.queryOne<ReimbursementRecord>(
      `update reimbursements
          set status = 'paid', version = version + 1,
              paid_at = coalesce($4::timestamptz, now()), payment_marked_at = now(),
              payment_actor_subject = $3, payment_reference = $5, rejection_reason = null
        where id = $1 and status = 'pending_payment' and version = $2
          and ($4::timestamptz is null or $4::timestamptz between approved_at and now())
        returning *, null::text as driver_name`,
      [id, version, user.subject, paidAt, reference],
    );
    if (!record) {
      const latest = await requireReimbursement(tx, id, user);
      if (latest.status === "paid") return { record: latest, idempotent: true };
      if (latest.status === "pending_payment" && latest.version === version) {
        const message = "实际付款时间不能早于审核通过时间或晚于当前时间。";
        throw new HttpError(400, message, { fields: [{ field: "paidAt", message }] });
      }
      versionConflict(latest);
    }
    await insertEvent(tx, record, user.subject, "paid", {
      fromStatus: "pending_payment",
      toStatus: "paid",
      paidAt: record.paid_at,
      paymentReference: reference,
    });
    await queueNotification(tx, record, "paid");
    return { record, idempotent: false };
  });
  await flushNotifications();
  return json({
    reimbursement: await loadDetail(result.record.id, user),
    idempotent: result.idempotent,
  });
}

async function findReceiptMatches(
  connection: Tx,
  record: ReimbursementRecord,
): Promise<RelatedRecord[]> {
  if (!record.receipt_number) return [];
  return await connection.query<RelatedRecord>(
    `select r.id, r.number, r.driver_subject, r.expense_type, r.amount, r.expense_date,
            r.shipment_number, r.no_shipment, r.receipt_number, r.status, r.submitted_at
       from reimbursements r
      where r.driver_subject = $1 and r.receipt_number = $2 and r.id <> $3
        and r.status = any($4::text[])
      order by r.submitted_at, r.number`,
    [record.driver_subject, record.receipt_number, record.id, activeStatuses],
  );
}

async function loadDetail(id: string, user: LocalUser) {
  return await db().tx(async (tx) => {
    await tx.query("set transaction isolation level repeatable read, read only");
    return await readDetail(tx, id, user);
  });
}

async function readDetail(tx: Tx, id: string, user: LocalUser) {
  const record = await requireReimbursement(tx, id, user);
  const attachments = await tx.query<{
    id: string;
    filename: string;
    contentType: string;
    size: number;
  }>(
    `select a.id, a.filename, a.content_type as "contentType", a.size
       from reimbursement_attachments ra
       join local_attachments a on a.id = ra.attachment_id
      where ra.reimbursement_id = $1
      order by ra.created_at, a.id`,
    [id],
  );
  const related = await tx.query<ReimbursementRecord & { attachment_id: string; total: string }>(
    `select ra.attachment_id, r.*, u.display_name as driver_name,
              coalesce(sum(r.amount) filter (where r.status = any($2::text[]))
                over (partition by ra.attachment_id), 0.00)::text as total
         from reimbursement_attachments ra
         join reimbursements r on r.id = ra.reimbursement_id
         join local_users u on u.subject = r.driver_subject
        where ra.attachment_id = any($1::uuid[])
        order by r.number`,
    [attachments.map((a) => a.id), activeStatuses],
  );
  const attachmentDetails = attachments.map((attachment) => {
    const shared = related.filter((row) => row.attachment_id === attachment.id);
    return {
      ...attachment,
      sharedReimbursements: shared.filter((row) => row.id !== record.id).map(listItem),
      activeDeclaredAmount: shared[0].total,
    };
  });
  const events = await tx.query<EventRecord>(
    `select e.id::text as id, e.actor_subject, u.display_name as actor_name, e.action, e.version,
            e.reason, e.changes, e.created_at
       from reimbursement_events e
       join local_users u on u.subject = e.actor_subject
      where e.reimbursement_id = $1
      order by e.id`,
    [id],
  );
  const base = detail(record, user);
  if (user.role !== "admin") {
    return {
      ...base,
      attachments: attachmentDetails,
      events: events.map((event) => ({
        id: event.id,
        actorName: event.actor_name,
        action: event.action,
        version: event.version,
        reason: event.reason,
        changes: event.changes,
        createdAt: event.created_at,
      })),
    };
  }
  const attachmentIds = attachments.map((attachment) => attachment.id);
  const duplicates = await findDuplicateMatches(
    tx,
    expenseFromRecord(record, attachmentIds),
    record.driver_subject,
    record.id,
  );
  const receiptMatches = await findReceiptMatches(tx, record);
  return {
    ...base,
    attachments: attachmentDetails,
    events: events.map((event) => ({
      id: event.id,
      actorName: event.actor_name,
      action: event.action,
      version: event.version,
      reason: event.reason,
      changes: event.changes,
      createdAt: event.created_at,
    })),
    duplicates: duplicates.map((match) => ({
      ...relatedItem(match),
      sameReceiptNumber: Boolean(
        record.receipt_number && match.receipt_number === record.receipt_number,
      ),
    })),
    receiptMatches: receiptMatches.map(relatedItem),
  };
}

async function list(request: Request, user: LocalUser): Promise<Response> {
  const url = new URL(request.url);
  const conditions = ["($1 = 'admin' or r.driver_subject = $2)"];
  const params: unknown[] = [user.role, user.subject];
  const status = url.searchParams.get("status");
  const expenseType = url.searchParams.get("expenseType");
  const expenseDate = url.searchParams.get("expenseDate");
  const driverSubject = url.searchParams.get("driverSubject");
  if (status) {
    if (!statuses.has(status as Status)) throw new HttpError(400, "报销单分类无效。");
    params.push(status);
    conditions.push(`r.status = $${params.length}`);
  }
  if (expenseType) {
    if (!expenseTypes.includes(expenseType as typeof expenseTypes[number])) {
      throw new HttpError(400, "费用类型无效。");
    }
    params.push(expenseType);
    conditions.push(`r.expense_type = $${params.length}`);
  }
  if (expenseDate) {
    if (!datePattern.test(expenseDate) || !validExpenseDate(expenseDate)) {
      throw new HttpError(400, "费用日期格式应为 YYYY-MM-DD。");
    }
    params.push(expenseDate);
    conditions.push(`r.expense_date = $${params.length}::date`);
  }
  if (driverSubject) {
    if (user.role !== "admin") throw new HttpError(403, "司机只能查看本人记录。");
    params.push(driverSubject);
    conditions.push(`r.driver_subject = $${params.length}`);
  }
  const order = status === "pending_payment"
    ? "r.approved_at asc, r.number asc"
    : "r.submitted_at desc, r.number desc";
  const records = await db().query<ReimbursementRecord>(
    `select r.*, u.display_name as driver_name
       from reimbursements r
       join local_users u on u.subject = r.driver_subject
      where ${conditions.join(" and ")}
      order by ${order}`,
    params,
  );
  return json({ reimbursements: records.map(listItem) });
}

async function checkDuplicates(request: Request, user: LocalUser): Promise<Response> {
  const input = await readJson(request, 1_000_000);
  const items = parseExpenseItems(input.items);
  let excludeId: string | undefined;
  if (input.excludeId !== undefined && input.excludeId !== null) {
    if (typeof input.excludeId !== "string" || !uuidPattern.test(input.excludeId)) {
      throw new HttpError(400, "排除的报销单标识无效。");
    }
    await requireReimbursement(db(), input.excludeId, user);
    excludeId = input.excludeId;
  }
  await validateAttachmentOwnership(db(), items, user.subject);
  const duplicates = await duplicateWarnings(
    db(),
    items,
    user.subject,
    items.map(() => excludeId),
  );
  return json({ duplicates });
}

async function paymentDefault(user: LocalUser): Promise<Response> {
  const record = await db().queryOne(
    `select payment_method as "paymentMethod", payee_name as "payeeName",
            payee_account as "payeeAccount"
       from driver_payment_defaults where driver_subject = $1`,
    [user.subject],
  );
  return json({ default: record });
}

async function notifications(user: LocalUser): Promise<Response> {
  await flushNotifications();
  const records = await db().query(
    `select n.id::text as id, r.id as "reimbursementId", r.number, n.version,
            n.event_type as "eventType", n.message, n.created_at as "createdAt", n.sent_at as "sentAt"
       from reimbursement_notifications n
       join reimbursements r on r.id = n.reimbursement_id
      where n.recipient_subject = $1 and n.status = 'sent'
      order by n.created_at desc, n.id desc`,
    [user.subject],
  );
  return json({ notifications: records });
}

export async function handleReimbursements(
  request: Request,
  path: string,
): Promise<Response | null> {
  if (path === "/api/reimbursements") {
    if (request.method === "GET") return await list(request, requireUser(request));
    if (request.method === "POST") return await submit(request, requireDriver(request));
    throw new HttpError(405, "请使用 GET 查询或 POST 提交报销单。");
  }
  if (path === "/api/reimbursements/duplicates") {
    if (request.method !== "POST") throw new HttpError(405, "请使用 POST 检查重复费用。");
    return await checkDuplicates(request, requireDriver(request));
  }
  if (path === "/api/payment-default") {
    if (request.method !== "GET") throw new HttpError(405, "请使用 GET 查询默认收款信息。");
    return await paymentDefault(requireDriver(request));
  }
  if (path === "/api/notifications") {
    if (request.method !== "GET") throw new HttpError(405, "请使用 GET 查询通知。");
    return await notifications(requireDriver(request));
  }
  if (path === "/api/drivers") {
    if (request.method !== "GET") throw new HttpError(405, "请使用 GET 查询司机。");
    requireFinance(request);
    const drivers = await db().query(
      `select subject, display_name as "displayName" from local_users
        where role = 'user' order by display_name, subject`,
    );
    return json({ drivers });
  }
  const match = /^\/api\/reimbursements\/([^/]+)(?:\/(resubmit|review|payment))?$/.exec(path);
  if (!match) return null;
  const [, id, operation] = match;
  if (operation === "review") {
    if (request.method !== "POST") throw new HttpError(405, "请使用 POST 提交审核。");
    return await review(request, requireFinance(request), id);
  }
  if (operation === "payment") {
    if (request.method !== "POST") throw new HttpError(405, "请使用 POST 标记付款。");
    return await pay(request, requireFinance(request), id);
  }
  if (operation === "resubmit") {
    if (request.method !== "POST") throw new HttpError(405, "请使用 POST 重新提交。");
    return await resubmit(request, requireDriver(request), id);
  }
  if (request.method === "GET") {
    return json({ reimbursement: await loadDetail(id, requireUser(request)) });
  }
  if (request.method === "PATCH") return await save(request, requireDriver(request), id);
  throw new HttpError(405, "请使用 GET 查询或 PATCH 保存报销单。");
}
