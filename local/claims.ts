import { type Draft, empty, labels, missing, states } from "../shared.ts";
import { requireUser } from "./session.ts";
import { HttpError, json, readJson } from "./http.ts";
import { db } from "./db.ts";
import { findOwnedAttachment } from "./files.ts";
function check(ok: unknown, msg: string, status = 400): asserts ok {
  if (!ok) throw new HttpError(status, msg);
}
function parse(raw: unknown) {
  const d = structuredClone(empty);
  check(raw && typeof raw === "object", "请先补充报销信息");
  const values = raw as Record<string, unknown>;
  for (const k of Object.keys(d) as (keyof Draft)[]) {
    const v = values[k];
    if (k === "files") {
      check(Array.isArray(v) && v.every((id) => typeof id === "string"), "请上传凭证");
      d.files = [...new Set<string>(v)];
    } else if (typeof v === "string") d[k] = v.trim();
  }
  const need = missing(d);
  check(!need.length, "请补充或检查" + need.map((k) => labels[k]).join("、"));
  d.amount = Number(d.amount).toFixed(2);
  return d;
}
type Row = { owner: string; version: number; status: string; data: Draft };
export async function claims(req: Request, path: string) {
  if (path !== "/api/claims") return null;
  const user = requireUser(req), admin = user.role === "admin", who = user.subject;
  if (req.method === "GET") {
    return json(
      await db().query(
        `select c.id,c.owner,u.display_name as name,c.status,c.version,c.data,
 (select jsonb_agg(jsonb_build_object('action',e.action,'reason',e.reason,'at',e.created,'actor',a.display_name,'snapshot',e.snapshot) order by e.version desc)
 from claim_events e join local_users a on a.subject=e.actor where e.claim=c.id) as events
 from claims c join local_users u on u.subject=c.owner where ($1::boolean or c.owner=$2) order by c.modified desc`,
        [admin, who],
      ),
    );
  }
  check(req.method === "POST", "请求方法错误", 405);
  const b = await readJson(req, 32000);
  const action = String(b.action),
    create = action === "提交",
    id = create
      ? "BX" + crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()
      : String(b.id);
  check(
    (admin ? ["审核通过", "审核未通过", "已付款"] : ["提交", "保存修改", "重新提交"]).includes(
      action,
    ),
    "没有操作权限",
    403,
  );
  check(
    typeof b.key === "string" && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(b.key),
    "缺少请求标识",
  );
  const reason = action === "审核未通过" && typeof b.reason === "string" ? b.reason.trim() : "";
  if (action === "审核未通过") check(reason && reason.length <= 500, "请填写拒绝原因（最多500字）");
  const [pending, rejected, due, paid] = states;
  return await db().tx(async (tx) => {
    await tx.query("select subject from local_users where subject=$1 for update", [who]);
    const prior = await tx.queryOne<{ claim: string }>(
      "select claim from claim_events where actor=$1 and request_id=$2",
      [who, b.key],
    );
    if (prior) return json({ id: prior.claim });
    const old = create
      ? null
      : await tx.queryOne<Row>("select * from claims where id=$1 for update", [id]);
    if (!create) {
      check(old && (admin || old.owner === who), "找不到该单据", 404);
      const expected = action === paid ? due : action === "重新提交" ? rejected : pending;
      check(
        old.version === b.version && old.status === expected,
        "单据已更新，请重新打开核对最新状态和凭证。",
        409,
      );
    }
    const data = admin ? old!.data : parse(b.data);
    if (!admin) {
      for (const f of data.files) {
        check(await findOwnedAttachment(tx, who, f), "凭证不存在或无权使用", 403);
      }
      if (
        action !== "保存修改" && b.continue !== true &&
        await tx.queryOne(
          `select id from claims where owner=$1 and id<>$2 and data->>'kind'=$3 and data->>'date'=$4 and data->>'waybill'=$5 and data->>'amount'=$6`,
          [who, id, data.kind, data.date, data.waybill, data.amount],
        )
      ) return json({ duplicate: true });
    }
    const status = !admin ? pending : action === "审核通过" ? due : action;
    const version = (old?.version ?? 0) + 1, payload = JSON.stringify(data);
    if (create) {
      await tx.query("insert into claims(id,owner,status,version,data) values($1,$2,$3,$4,$5)", [
        id,
        who,
        status,
        version,
        payload,
      ]);
    } else {await tx.query(
        "update claims set status=$2, version=$3,data=$4,modified=now() where id=$1",
        [id, status, version, payload],
      );}
    await tx.query(
      "insert into claim_events(claim,version,actor,action,reason,snapshot,request_id) values($1,$2,$3,$4,$5,$6,$7)",
      [id, version, who, action, reason, payload, b.key],
    );
    return json({ id });
  });
}
