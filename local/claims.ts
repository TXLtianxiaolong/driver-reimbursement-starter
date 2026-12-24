import { claimStatuses, expenseTypes } from "../shared/claims.ts";
import { db, type Tx } from "./db.ts";
import { findOwnedAttachment } from "./files.ts";
import { HttpError, json, readJson } from "./http.ts";
import { requireAdmin, requireUser } from "./session.ts";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const fields = [
  ["expenseType", "费用类型", 8],
  ["amount", "金额", 13],
  ["expenseDate", "费用日期", 10],
  ["claimant", "报销人", 80],
  ["plate", "车牌号", 32],
  ["waybill", "运单号", 100],
  ["attachmentId", "票据照片", 36],
] as const;
const selection = `select c.id, u.display_name as driver, c.expense_type as "expenseType",
  c.amount::text, to_char(c.expense_date, 'YYYY-MM-DD') as "expenseDate", c.claimant,
  c.plate, c.waybill, c.attachment_id as "attachmentId", c.status,
  c.rejection_reason as "rejectionReason", c.version
  from reimbursement_claims c join local_users u on u.subject = c.owner_subject`;

function validDate(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validateFields(body: Record<string, unknown>) {
  const values = fields.map(([name, label, max]) => {
    const value = typeof body[name] === "string" ? body[name].trim() : "";
    if (value.length > max || value.includes("\0")) {
      throw new HttpError(400, `${label}格式不正确。`);
    }
    return value;
  });
  const missing = fields.filter((_, index) => !values[index]).map(([, label]) => label);
  if (missing.length) throw new HttpError(400, `请补齐${missing.join("、")}。`);
  const [type, amount, date, , , , attachment] = values;
  if (!expenseTypes.some((item) => item === type)) throw new HttpError(400, "请选择费用类型。");
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
    throw new HttpError(400, "金额须大于零，最多两位小数。");
  }
  if (!validDate(date)) throw new HttpError(400, "费用日期无效。");
  if (!uuid.test(attachment)) throw new HttpError(400, "请选择有效的票据照片。");
  return values;
}

function requireVersion(version: unknown, actual: number) {
  if (version !== actual) throw new HttpError(409, "报销单已更新，请查看最新内容后再操作。");
}

function addEvent(tx: Tx, id: string, actor: string, status: string, reason: string | null = null) {
  return tx.query(
    "insert into reimbursement_events(claim_id, actor_subject, status, reason) values ($1,$2,$3,$4)",
    [id, actor, status, reason],
  );
}

export async function handleClaims(request: Request, url: URL): Promise<Response | null> {
  const path = url.pathname;
  if (!path.startsWith("/api/claims") && path !== "/api/claim-notifications") return null;
  const user = requireUser(request);
  if (request.method === "GET" && path === "/api/claim-notifications") {
    if (user.role !== "user") throw new HttpError(403, "仅司机可查看本人通知。");
    const events = await db().query(
      `select e.id, e.claim_id as "claimId", e.status, e.reason,
        e.created_at as "createdAt" from reimbursement_events e
      join reimbursement_claims c on c.id = e.claim_id
      where c.owner_subject = $1 and e.status <> 'pending'
      order by e.created_at desc, e.id desc`,
      [user.subject],
    );
    return json({ events });
  }

  if (request.method === "GET" && path === "/api/claims") {
    const status = url.searchParams.get("status") || null;
    const type = url.searchParams.get("expenseType") || null;
    const driver = url.searchParams.get("driver")?.trim() || null;
    const from = url.searchParams.get("from") || null;
    const to = url.searchParams.get("to") || null;
    if (
      (status && !Object.hasOwn(claimStatuses, status)) ||
      (type && !expenseTypes.some((item) => item === type)) ||
      (driver && (driver.length > 80 || driver.includes("\0"))) ||
      (from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)
    ) {
      throw new HttpError(400, "请检查筛选条件和日期范围。");
    }
    const claims = await db().query(
      `${selection}
      where ($1::text is null or c.owner_subject = $1)
      and ($2::text is null or c.status = $2)
      and ($3::text is null or c.expense_type = $3)
      and ($4::text is null or strpos(u.display_name, $4) > 0 or strpos(u.username, $4) > 0)
      and ($5::date is null or c.expense_date >= $5)
      and ($6::date is null or c.expense_date <= $6)
      order by c.updated_at desc, c.id desc`,
      [user.role === "admin" ? null : user.subject, status, type, driver, from, to],
    );
    return json({ claims });
  }

  const match = /^\/api\/claims\/([0-9a-f-]+)(\/decision)?$/.exec(path);
  if (!match || !uuid.test(match[1])) throw new HttpError(404, "接口不存在。");
  const [, id, decision] = match;
  if (request.method !== (decision ? "POST" : "PUT")) {
    throw new HttpError(405, "请求方法不支持。");
  }
  const input = await readJson(request, 8192);
  if (decision) {
    requireAdmin(request);
    const { action } = input;
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (action !== "approve" && action !== "reject" && action !== "pay") {
      throw new HttpError(400, "处理方式无效。");
    }
    if (action === "reject" && (!reason || reason.length > 500 || reason.includes("\0"))) {
      throw new HttpError(400, "请填写 1 到 500 个字符的拒绝原因。");
    }
    const status = action === "reject" ? "rejected" : action === "approve" ? "approved" : "paid";
    await db().tx(async (tx) => {
      const current = await tx.queryOne<{ status: string; version: number }>(
        "select status, version from reimbursement_claims where id=$1 for update",
        [id],
      );
      if (!current) throw new HttpError(404, "报销单不存在。");
      requireVersion(input.version, current.version);
      if (current.status !== (action === "pay" ? "approved" : "pending")) {
        throw new HttpError(409, "此状态下无法执行该操作。");
      }
      const rejection = status === "rejected" ? reason : null;
      await tx.query(
        `update reimbursement_claims set status=$2, rejection_reason=$3,
        version=version+1, updated_at=now() where id=$1`,
        [id, status, rejection],
      );
      await addEvent(tx, id, user.subject, status, rejection);
    });
    return json({ saved: true });
  }

  if (user.role !== "user") throw new HttpError(403, "仅司机可提交报销。");
  const values = validateFields(input);
  const result = await db().tx(async (tx) => {
    // Serialize saves by driver so simultaneous submissions see earlier duplicates.
    await tx.query("select subject from local_users where subject=$1 for update", [user.subject]);
    const current = await tx.queryOne<{ owner_subject: string; version: number; status: string }>(
      "select owner_subject, version, status from reimbursement_claims where id=$1 for update",
      [id],
    );
    if (current) {
      if (current.owner_subject !== user.subject) throw new HttpError(404, "报销单不存在。");
      if (input.version === null) return { saved: true };
      requireVersion(input.version, current.version);
      if (current.status !== "pending" && current.status !== "rejected") {
        throw new HttpError(409, "财务已通过审核，无法修改。");
      }
    } else if (input.version !== null) {
      throw new HttpError(404, "报销单不存在。");
    }
    if (!await findOwnedAttachment(tx, user.subject, values[6])) {
      throw new HttpError(400, "票据照片不存在或不属于当前账号。");
    }
    const duplicate = await tx.queryOne(
      `select id from reimbursement_claims
      where owner_subject=$1 and id<>$2 and expense_type=$3 and amount=$4
      and expense_date=$5 and waybill=$6 limit 1`,
      [user.subject, id, values[0], values[1], values[2], values[5]],
    );
    if (duplicate && input.allowDuplicate !== true) return { duplicate: true };
    if (current) {
      await tx.query(
        `update reimbursement_claims set expense_type=$2, amount=$3, expense_date=$4,
        claimant=$5, plate=$6, waybill=$7, attachment_id=$8, status='pending',
        rejection_reason=null, version=version+1, updated_at=now() where id=$1`,
        [id, ...values],
      );
    } else {
      await tx.query(
        `insert into reimbursement_claims
        (id, expense_type, amount, expense_date, claimant, plate, waybill, attachment_id, owner_subject)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, ...values, user.subject],
      );
    }
    await addEvent(tx, id, user.subject, "pending");
    return { saved: true };
  });
  return json(result);
}
