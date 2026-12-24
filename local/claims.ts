import { db, type Tx } from "./db.ts";
import { findOwnedAttachment } from "./files.ts";
import { HttpError, json, readJson } from "./http.ts";
import { type LocalUser, requireUser } from "./session.ts";
import { type Fields, keys, type Status, validate } from "../backend/claim.ts";
import { type Evidence, findRisks, normalizeNo } from "../backend/duplicates.ts";
import { ensureIndexed, evidenceColumns } from "./receipt-checks.ts";

const validId = (x: unknown): x is string =>
  typeof x === "string" && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(x);
const stale = "报销单已变更，请关闭并重新打开最新记录，核对后再操作。";
async function list(user: LocalUser) {
  const finance = user.role === "admin";
  const rows = await db().query<Evidence & { extraReceipts: string[]; additional: Evidence[] }>(
    `select c.id,c.owner,u.display_name as name,c.kind,(c.cents/100.0)::numeric(12,2)::text as amount,
 c.invoice_no as "invoiceNo", c.payment_no as "paymentNo", ${finance ? evidenceColumns + "," : ""}
 to_char(c.day,'YYYY-MM-DD') as day,c.plate,c.waybill,c.receipt,c.status,c.version,to_json(c.extra_receipts) as "extraReceipts",
 ${
      finance
        ? `(select coalesce(json_agg(x),'[]') from (select rc.receipt,${evidenceColumns} from receipt_checks rc where rc.receipt=any(c.extra_receipts)) x) as additional,`
        : ""
    }
 (select to_char(happened at time zone 'Asia/Shanghai','YYYY-MM-DD') from claim_events where claim=c.id and version=1) as "submittedDay",
 (select json_agg(json_build_object('version',e.version,'time',e.happened,'actor',a.display_name,
 'payoutRef',e.payout_ref,'delivered',i.claim is not null,
 'action',e.action,'reason',e.reason,'snapshot',e.snapshot,'seen',e.seen) order by e.version desc)
 from claim_events e join local_users a on a.subject=e.actor left join claim_inbox i on i.claim=e.claim and i.version=e.version where e.claim=c.id) as history
 from claims c join local_users u on u.subject=c.owner ${
      finance ? "left join receipt_checks rc on rc.receipt=c.receipt" : ""
    }
 where $1::boolean or c.owner=$2 order by c.updated desc,c.id`,
    [user.role === "admin", user.subject],
  );
  if (!finance) return json(rows);
  const risks = findRisks(
    rows.flatMap((row) => [row, ...row.additional.map((extra) => ({ ...row, ...extra }))]),
  );
  return json(
    rows.map(({ digest, similar: _similar, additional, ...row }) => ({
      ...row,
      indexMissing: !digest || additional.length !== row.extraReceipts.length,
      risks: risks(row.id),
    })),
  );
}
function numberField(value: unknown) {
  if (value === undefined || value === "") return "";
  const normalized = typeof value === "string" ? normalizeNo(value) : "";
  if (!/^[A-Z0-9]{6,64}$/.test(normalized)) {
    throw new HttpError(400, "票据号码须为 6 到 64 位字母或数字，可含空格与短横线");
  }
  return normalized;
}
function receiptIds(b: Record<string, unknown>) {
  const extras = b.extraReceipts === undefined ? [] : b.extraReceipts;
  if (
    !Array.isArray(extras) || extras.length > 2 || !validId(b.receipt) || !extras.every(validId)
  ) {
    throw new HttpError(400, "每单请上传 1 至 3 张有效凭证");
  }
  const ids = [b.receipt, ...extras] as string[];
  if (new Set(ids).size !== ids.length) throw new HttpError(400, "同一附件请勿重复添加");
  return ids;
}
interface Row {
  hasExtras: boolean;
  owner: string;
  status: Status;
  version: number;
}
async function change(tx: Tx, user: LocalUser, b: Record<string, unknown>) {
  const driver = user.role === "user";
  const subject = user.subject;
  const { id, action } = b;
  if (!validId(id)) throw new HttpError(400, "单号无效");
  if (action === "read" && driver) {
    await tx.query(
      "update claim_events e set seen=true from claims c,claim_inbox i where i.claim=e.claim and i.version=e.version and c.id=e.claim and c.owner=$1 and c.id=$2 and e.version<=$3 and not seen",
      [subject, id, Number.isSafeInteger(b.version) ? b.version : 0],
    );
    return json({ ok: true });
  }
  if (
    driver ? action !== "save" : !(action === "approve" || action === "reject" || action === "pay")
  ) throw new HttpError(403, "没有操作权限");
  if (driver) {
    // Serialize duplicate checks even when there is no matching row yet.
    await tx.query("select subject from local_users where subject=$1 for update", [subject]);
  }
  const old = await tx.queryOne<Row>(
    'select owner,status,version,cardinality(extra_receipts)>0 as "hasExtras" from claims where id=$1 for update',
    [id],
  );
  if (old && driver && old.owner !== subject) throw new HttpError(404, "找不到报销单");
  if ((old?.version ?? 0) !== b.version) throw new HttpError(409, stale);
  let event: string, reason = "";
  let payoutRef: string | null = null;
  if (driver) {
    if (old?.hasExtras && b.extraReceipts === undefined) {
      throw new HttpError(409, "该单有补充凭证，请刷新页面后重新核对");
    }
    if (old && old.status !== "pending" && old.status !== "rejected") {
      throw new HttpError(409, stale);
    }
    const f = Object.fromEntries(
      keys.map((k) => [k, typeof b[k] === "string" ? b[k].trim() : ""]),
    ) as Fields;
    f.plate = f.plate.toUpperCase();
    f.waybill = f.waybill.toUpperCase();
    const error = validate(f);
    if (error) throw new HttpError(400, error);
    await tx.query("set local lock_timeout='2s'");
    const dispatch = await tx.queryOne<{ plate: string }>(
      "select plate from mock_dispatch where waybill=$1 for share",
      [f.waybill],
    ).catch(() => {
      throw new HttpError(503, "模拟台账暂时无法查询，本单未提交，请稍后重试");
    });
    await tx.query("set local lock_timeout=default");
    if (!dispatch) throw new HttpError(400, "模拟台账中没有该运单，请核对运单号");
    if (dispatch.plate !== f.plate) {
      throw new HttpError(400, "车牌与运单在模拟台账中不匹配，请核对");
    }
    const ids = receiptIds(b);
    for (const receipt of ids) {
      if (!await findOwnedAttachment(tx, subject, receipt)) {
        throw new HttpError(400, "请上传本人的有效票据");
      }
    }
    const [yuan, fraction = ""] = f.amount.split(".");
    const cents = Number(yuan) * 100 + Number(fraction.padEnd(2, "0"));
    const invoiceNo = numberField(b.invoiceNo), paymentNo = numberField(b.paymentNo);
    const evidence = await tx.query<
      Pick<Evidence, "receipt" | "digest" | "scannedInvoice" | "scannedPayment" | "similar">
    >(
      `select rc.receipt,${evidenceColumns} from receipt_checks rc where rc.receipt=any($1::uuid[])`,
      [ids],
    );
    if (evidence.length !== ids.length) throw new HttpError(503, "票据查重未完成，请重新提交");
    if (b.confirmDuplicate !== true) {
      const others = await tx.query<Evidence>(
        `select c.id,c.owner,c.status,c.kind,to_char(c.day,'YYYY-MM-DD') as day,c.waybill,
       (c.cents/100.0)::text as amount,p.receipt,c.invoice_no as "invoiceNo",c.payment_no as "paymentNo",
       rc.digest,rc.invoice_no as "scannedInvoice",rc.payment_no as "scannedPayment",null as similar
       from claims c cross join lateral unnest(array_prepend(c.receipt,c.extra_receipts)) p(receipt) left join receipt_checks rc on rc.receipt=p.receipt where c.owner=$1 and c.id<>$2 and c.status<>'rejected'`,
        [subject, id],
      );
      const matches = evidence.flatMap((photo) =>
        findRisks(others, {
          ...f,
          ...photo,
          status: "pending",
          id,
          owner: subject,
          invoiceNo,
          paymentNo,
        })(id)
      );
      if (matches.length) {
        return json({
          duplicate: true,
          reasons: [...new Set(matches.flatMap((m) => m.reasons))],
        });
      }
    }
    event = !old ? "submit" : old.status === "rejected" ? "resubmit" : "edit";
    const args = [
      id,
      subject,
      f.kind,
      cents,
      f.day,
      f.plate,
      f.waybill,
      f.receipt,
      invoiceNo,
      paymentNo,
      ids.slice(1),
    ];
    if (old) {
      await tx.query(
        `update claims set kind=$3,cents=$4,day=$5,plate=$6,waybill=$7,receipt=$8,invoice_no=$9,payment_no=$10,
 extra_receipts=$11,status='pending',version=version+1,updated=clock_timestamp() where id=$1 and owner=$2`,
        args,
      );
    } else {
      await tx.query(
        "insert into claims(id,owner,kind,cents,day,plate,waybill,receipt,invoice_no,payment_no,extra_receipts) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        args,
      );
    }
  } else {
    if (!old || old.status !== (action === "pay" ? "approved" : "pending")) {
      throw new HttpError(409, stale);
    }
    if (action === "reject") {
      reason = typeof b.reason === "string" ? b.reason.trim() : "";
      if (!reason || reason.length > 500 || reason.includes("\0")) {
        throw new HttpError(400, "请填写拒绝原因（1 至 500 字）");
      }
    }
    if (action === "pay" && b.paidConfirmed !== true) {
      throw new HttpError(400, "请先确认线下付款已完成");
    }
    if (action === "pay") {
      payoutRef = typeof b.payoutRef === "string" ? b.payoutRef.trim() : "";
      if (!payoutRef || payoutRef.length > 64 || /[\p{Cc}]/u.test(payoutRef)) {
        throw new HttpError(400, "请填写付款回执编号（1 至 64 字）");
      }
    }
    event = String(action);
    const next = action === "approve" ? "approved" : action === "reject" ? "rejected" : "paid";
    await tx.query(
      "update claims set status=$1,version=version+1,updated=clock_timestamp() where id=$2",
      [next, id],
    );
  }
  try {
    const written = await tx.queryOne(
      `insert into claim_events(claim,version,actor,action,reason,seen,payout_ref,snapshot)
 select id,version,$2,$3,$4,$5,$6,jsonb_build_object('amount',(cents/100.0)::numeric(12,2)::text,'kind',kind,'day',day,
 'plate',plate,'waybill',waybill,'receipt',receipt,'extraReceipts',extra_receipts,'invoiceNo',invoice_no,'paymentNo',payment_no) from claims where id=$1 returning version`,
      [id, subject, event, reason, driver, payoutRef],
    );
    if (!written) throw new Error("未保存处理记录");
  } catch (error) {
    if (driver) throw error;
    throw new HttpError(
      503,
      action === "pay"
        ? "处理记录保存失败，付款登记未生效。请核对线下回执后仅重试登记，切勿重复转账。"
        : "处理记录保存失败，审核结果未生效。请核对单据后重试。",
    );
  }
  return json({ id });
}
async function deliver(claim: string, version: number) {
  try {
    await db().query(
      "insert into claim_inbox(claim,version) values($1,$2) on conflict do nothing",
      [claim, version],
    );
    return true;
  } catch {
    console.warn("站内通知暂未送达，将自动补发");
    return false;
  }
}
let retrying = false;
export async function retryInbox() {
  if (retrying) return;
  retrying = true;
  try {
    const missing = await db().query<{ claim: string; version: number }>(
      `select e.claim,e.version from claim_events e
      where e.action in ('approve','reject','pay') and not exists
      (select 1 from claim_inbox i where i.claim=e.claim and i.version=e.version) order by e.happened`,
    );
    for (const row of missing) await deliver(row.claim, row.version);
  } catch {
    console.warn("扫描待补发通知失败，下轮重试");
  } finally {
    retrying = false;
  }
}
export async function handleClaims(request: Request, path: string) {
  if (path !== "/api/claims") return null;
  const user = requireUser(request);
  if (request.method === "GET") return await list(user);
  if (request.method !== "POST") throw new HttpError(405, "请求方法不支持");
  const data = await readJson(request, 16384);
  if (user.role === "user" && data.action === "save") {
    for (const receipt of receiptIds(data)) {
      const attachment = await findOwnedAttachment(db(), user.subject, receipt);
      if (attachment) await ensureIndexed(attachment);
    }
  }
  const result = await db().tx((tx) => change(tx, user, data));
  if (user.role !== "admin") return result;
  const delivered = await deliver(String(data.id), Number(data.version) + 1);
  return json({ id: data.id, delivered });
}
