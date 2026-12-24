import { db, type Tx } from "../local/db.ts";
import { findOwnedAttachment, preview } from "../local/files.ts";
import { HttpError, json, readJson } from "../local/http.ts";
import { type LocalUser, requireUser } from "../local/session.ts";
import { field, InvalidClaim, normalize, states, type Status, uuid } from "./claimRules.ts";

const columns = `id, claimant, category, cents::text, to_char(spent,'YYYY-MM-DD') spent,
  plate,waybill,purpose,missing,status,source_id as source,created_at as created,
  (select display_name from local_users where subject=owner_subject) as submitter`;
const hidden = () => new HttpError(404, "未找到报销单或凭证");
async function event(
  tx: Tx,
  id: string,
  actor: string,
  previous: Status | null,
  status: Status,
  reason = "",
) {
  await tx.query(
    "insert into claim_events(claim_id,actor,previous,status,reason) values($1,$2,$3,$4,$5)",
    [id, actor, previous, status, reason],
  );
}

async function submit(body: Record<string, unknown>, owner: string) {
  const c = normalize(body);
  const key = field(body.key, "提交标识", true);
  if (!uuid.test(key)) throw new InvalidClaim("无效的提交标识");
  const digest = Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(c))),
    ),
  ).join("-");
  return db().tx(async (tx) => {
    // 同一账号的请求顺序检查，跨账号无需等待。
    await tx.query("select pg_advisory_xact_lock(4848,hashtext($1))", [owner]);
    const replay = await tx.queryOne<{ id: string; digest: string }>(
      "select id,digest from claims where owner_subject=$1 and request_key=$2",
      [owner, key],
    );
    if (replay) {
      if (replay.digest !== digest) throw new HttpError(409, "提交标识已使用，请刷新后核对记录");
      return json({ id: replay.id });
    }
    if (
      c.source &&
      !await tx.queryOne(
        "select id from claims where id=$1 and owner_subject=$2 and status='rejected'",
        [c.source, owner],
      )
    ) throw hidden();
    for (const file of c.files) {
      if (!await findOwnedAttachment(tx, owner, file)) {
        throw new InvalidClaim("凭证不可用，请重新上传");
      }
    }
    const id = crypto.randomUUID();
    const inserted = await tx.queryOne(
      `insert into claims(id,owner_subject,request_key,digest,source_id,claimant,category,cents,spent,plate,waybill,purpose,missing)
   values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict do nothing returning id`,
      [
        id,
        owner,
        key,
        digest,
        c.source,
        c.claimant,
        c.category,
        c.cents,
        c.spent,
        c.plate,
        c.waybill,
        c.purpose,
        c.missing,
      ],
    );
    if (!inserted) {
      const match = await tx.queryOne<{ id: string }>(
        `select id from claims where owner_subject=$1 and waybill=$2 and spent=$3 and category=$4 and cents=$5 and status<>'rejected'`,
        [owner, c.waybill, c.spent, c.category, c.cents],
      );
      return json({
        error: "同一运单已有相同日期、类型和金额的申请，请核对记录。",
        duplicate: match?.id,
      }, 409);
    }
    for (const [i, file] of c.files.entries()) {
      await tx.query("insert into claim_attachments(claim_id,file_id,position) values($1,$2,$3)", [
        id,
        file,
        i,
      ]);
    }
    await event(tx, id, owner, null, "pending");
    return json({ id }, 201);
  });
}
async function decide(id: string, action: string, actor: string, b: Record<string, unknown>) {
  const previous = action === "mark-paid" ? "approved" : "pending";
  const status = action === "mark-paid" ? "paid" : action === "approve" ? "approved" : "rejected";
  const reason = status === "rejected" ? field(b.reason, "拒绝原因", true, 500) : "";
  if (status === "paid" && b.confirmed !== true) throw new InvalidClaim("请确认已实际打款");
  await db().tx(async (tx) => {
    const result = await tx.queryOne(
      "update claims set status=$1 where id=$2 and status=$3 returning id",
      [status, id, previous],
    );
    if (!result) {
      if (!await tx.queryOne("select id from claims where id=$1", [id])) throw hidden();
      throw new HttpError(409, "单据状态已变化，请刷新后查看");
    }
    await event(tx, id, actor, previous, status, reason);
  });
  return json({ id, status });
}
async function detail(user: LocalUser, id: string, file?: string) {
  const claim = await db().queryOne<{ owner: string; status: Status }>(
    `select ${columns},owner_subject as owner from claims where id=$1 and (owner_subject=$2 or $3::boolean)`,
    [id, user.subject, user.role === "admin"],
  );
  if (!claim) throw hidden();
  const files = (await db().query<{ file_id: string }>(
    "select file_id from claim_attachments where claim_id=$1 order by position",
    [id],
  )).map((r) => r.file_id);
  if (file) {
    if (!files.includes(file)) throw hidden();
    return preview(file, claim.owner);
  }
  const events = await db().query(
    `select e.status,e.reason,e.created_at as time,u.display_name as actor from claim_events e join local_users u on u.subject=e.actor where claim_id=$1 order by e.created_at`,
    [id],
  );
  const { owner: _owner, ...fields } = claim;
  return json({
    ...fields,
    files,
    events,
    status: events.at(-1)?.status ?? claim.status,
  });
}
export async function handleClaims(request: Request, path: string) {
  const route =
    /^\/api\/(finance\/)?claims(?:\/([^/]+)(?:\/(approve|reject|mark-paid|attachments\/([^/]+)))?)?$/
      .exec(path);
  if (!route) return null;
  const [, finance, id, action, file] = route;
  const user = requireUser(request);
  const post = request.method === "POST";
  const decision = !!action && !file;
  const driverOnly = !finance && !id;
  if (((finance || decision) && user.role !== "admin") || (driverOnly && user.role !== "user")) {
    throw new HttpError(403, "无此操作权限");
  }
  if (finance && id || id && !uuid.test(id) || file && !uuid.test(file)) throw hidden();
  const allowed = post ? driverOnly || decision : request.method === "GET" && !decision;
  if (!allowed) {
    throw new HttpError(405, "请求方法错误");
  }
  try {
    if (post) {
      const body = await readJson(request, 65536);
      return id ? await decide(id, action, user.subject, body) : await submit(body, user.subject);
    }
    if (id) return await detail(user, id, file);
    const status = new URL(request.url).searchParams.get("status");
    if (status && !Object.hasOwn(states, status)) throw new InvalidClaim("无效状态");
    const rows = await db().query(
      `select ${columns} from claims where (${
        finance ? "true" : "owner_subject=$2"
      }) and ($1::text is null or status=$1) order by created_at desc`,
      finance ? [status || null] : [status || null, user.subject],
    );
    return json(rows);
  } catch (e) {
    if (e instanceof InvalidClaim) throw new HttpError(400, e.message);
    throw e;
  }
}
