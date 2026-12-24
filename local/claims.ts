import { validParkingTime } from "../details.ts";
import { extraFields, type Extras, requestedFields, type Supplement } from "../details.ts";
import { db } from "./db.ts";
import { requireUser } from "./session.ts";
import { findOwnedAttachment } from "./files.ts";
import { HttpError, json, readJson } from "./http.ts";

interface Row {
  details: Extras;
  supplement: Supplement | null;
  receipt: string;
  kind: string;
  id: string;
  owner_id: string;
  status: string;
  version: number;
}
export async function handleClaims(req: Request, path: string) {
  if (path !== "/api/claims") return null;
  const user = requireUser(req), owner = user.subject, admin = user.role === "admin";
  if (req.method === "GET") {
    return json(
      await db().query(
        `select c.*,u.display_name as driver,u.username,
 (select json_agg(json_build_object('action',e.action,'reason',e.reason,'time',e.happened,'unread',e.unread,'version',e.version,'by',a.username,'snapshot',e.snapshot) order by e.version desc) from claim_events e join local_users a on a.subject=e.actor where e.claim=c.id) as history
 from claims c join local_users u on u.subject=c.owner_id where $1::boolean or c.owner_id=$2 order by c.updated desc`,
        [admin, owner],
      ),
    );
  }
  if (req.method !== "POST") throw new HttpError(405, "请求方法错误");
  const input = await readJson(req, 32768);
  function field(key: string) {
    const v = input[key];
    return typeof v === "string" ? v.trim() : "";
  }
  const action = field("action"), id = field("id") || crypto.randomUUID();
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw new HttpError(400, "单号无效");
  const conflict = () => new HttpError(409, "报销单已更新，请关闭详情并重新打开，核对最新内容。");
  return await db().tx(async (tx) => {
    if (!admin) {
      await tx.query("select subject from local_users where subject=$1 for update", [owner]);
    }
    const old = await tx.queryOne<Row>("select * from claims where id=$1 for update", [id]);
    if ((old && !admin && old.owner_id !== owner) || (!old && field("id"))) {
      throw new HttpError(404, "找不到报销单");
    }
    if (action === "已读" && !admin && old) {
      if (
        !Number.isInteger(input.version) || Number(input.version) < 1 ||
        Number(input.version) > old.version
      ) throw conflict();
      await tx.query("update claim_events set unread=false where claim=$1 and version<=$2", [
        id,
        input.version,
      ]);
      return json({ id });
    }
    if (old && old.version !== input.version) throw conflict();
    let event = action, reason = "";
    if (!admin && action === "提交") {
      if (old && !["待审核", "审核未通过"].includes(old.status)) throw conflict();
      const kind = field("kind"),
        day = field("day"),
        raw = field("amount"),
        plate = field("plate").toUpperCase(),
        waybill = field("waybill").toUpperCase(),
        receipt = field("receipt");
      const missing = Object.entries({
        费用类型: kind,
        金额: raw,
        费用日期: day,
        车牌号: plate,
        运单号: waybill,
        票据照片: receipt,
      }).filter(([, v]) => !v).map(([label]) => label);
      if (missing.length) throw new HttpError(400, "还需补充：" + missing.join("、"));
      if (!["高速费", "停车费", "油费", "电费"].includes(kind)) {
        throw new HttpError(400, "请选择费用类型");
      }
      if (!/^\d{1,9}(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0) {
        throw new HttpError(400, "请填写正数金额，最多两位小数");
      }
      const amount = Number(raw).toFixed(2);
      if (
        !/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
        new Date(day).toISOString().slice(0, 10) !== day
      ) throw new HttpError(400, "请填写有效费用日期");
      if (!plate || !waybill || plate.length > 20 || waybill.length > 64) {
        throw new HttpError(400, "请检查车牌号和运单号");
      }
      if (!await findOwnedAttachment(tx, owner, receipt)) {
        throw new HttpError(400, "请上传本人的票据照片");
      }

      const details: Extras = {};
      const source = (input.details ?? old?.details ?? {}) as Record<string, unknown>;
      for (
        const [key, label, type] of [...extraFields(kind), ...requestedFields(old?.supplement), [
          "note",
          "补充说明",
          "note",
        ]]
      ) {
        const raw = source[key];
        if (raw == null || raw === "") continue;
        if (typeof raw !== "string") throw new HttpError(400, label + "格式错误");
        const v = raw.trim();
        if (!v) continue;
        if (v.length > (type === "note" ? 500 : 60)) throw new HttpError(400, label + "过长");
        if (
          type === "decimal" &&
          (!/^\d{1,9}(\.\d{1,4})?$/.test(v) || (key !== "fee" && Number(v) <= 0) ||
            (key === "fee" && (Number(v) > Number(amount) || (v.split(".")[1]?.length ?? 0) > 2)))
        ) {
          throw new HttpError(
            400,
            key === "fee"
              ? "服务费不能超过报销金额，最多两位小数"
              : "请检查" + label + "，应为正数",
          );
        }
        if (
          type === "datetime-local" &&
          (!validParkingTime(v) || v.startsWith("0001-"))
        ) throw new HttpError(400, label + "无效");
        details[key] = v;
      }
      if (details.start && details.end && details.end < details.start) {
        throw new HttpError(400, "出场时间不能早于入场时间");
      }
      const request = old?.supplement;
      if (request) {
        if (request.replace && old.status === "审核未通过" && receipt === old.receipt) {
          throw new HttpError(400, "请更换票据照片");
        }
        const missing = requestedFields(request).filter(([k]) => !details[k]);
        if (missing.length) {
          throw new HttpError(
            400,
            "请补充：" + missing.map((x) => x[1]).join("、"),
          );
        }
        const replies = input.answers;
        request.answers = request.questions.map((q, i) => {
          const a = Array.isArray(replies) ? replies[i] : undefined;
          if (typeof a !== "string" || !a.trim() || a.length > 500) {
            throw new HttpError(400, "请回答：" + q + "（最多500字）");
          }
          return a.trim();
        });
      }
      if (
        input.confirm !== true &&
        await tx.queryOne(
          "select id from claims where owner_id=$1 and id<>$2 and kind=$3 and day=$4 and amount=$5 and waybill=$6 limit 1",
          [owner, id, kind, day, amount, waybill],
        )
      ) return json({ duplicate: true });
      if (request) {
        await tx.query("update claims set supplement=$2 where id=$1", [
          id,
          JSON.stringify(request),
        ]);
      }
      const values = [id, kind, day, amount, plate, waybill, receipt, JSON.stringify(details)];
      if (old) {
        event = old.status === "待审核" ? "修改" : "重新提交";
        await tx.query(
          "update claims set kind=$2,day=$3,amount=$4,plate=$5,waybill=$6,receipt=$7,details=$8,status='待审核',version=version+1,updated=now() where id=$1",
          values,
        );
      } else {await tx.query(
          "insert into claims(id,kind,day,amount,plate,waybill,receipt,details,owner_id,status,version) values($1,$2,$3,$4,$5,$6,$7,$8,$9,'待审核',1)",
          [...values, owner],
        );}
    } else if (admin && old && ["审核通过", "审核未通过", "已付款", "补发要求"].includes(action)) {
      const resend = action === "补发要求";
      if (old.status !== (resend ? "审核未通过" : action === "已付款" ? "待付款" : "待审核")) {
        throw conflict();
      }
      if (action === "审核未通过" || resend) {
        const fields = input.fields ?? [], questions = input.questions ?? [];
        if (
          !Array.isArray(fields) || fields.length > 2 || fields.some((k) =>
            !extraFields(old.kind).some(([key]) => key === k)
          ) ||
          !Array.isArray(questions) || questions.length > 6 || questions.some((q) =>
            typeof q !== "string" || !q.trim() || q.length > 100
          )
        ) {
          throw new HttpError(400, "请检查补充要求，最多6个问题，每项1至100字");
        }
        const request: Supplement = {
          fields: [...new Set<string>(fields)],
          questions: [...new Set<string>(questions.map((q) => q.trim()))],
          answers: [],
          replace: input.replace === true,
        };
        await tx.query("update claims set supplement=$2 where id=$1", [
          id,
          JSON.stringify(request),
        ]);
        reason = field("reason");
        if (!reason || reason.length > 300) throw new HttpError(400, "请填写拒绝原因，最多300字");
      }
      await tx.query("update claims set status=$2,version=version+1,updated=now() where id=$1", [
        id,
        resend ? "审核未通过" : action === "审核通过" ? "待付款" : action,
      ]);
    } else throw new HttpError(403, "无权执行此操作");
    await tx.query(
      "insert into claim_events(claim,version,actor,action,reason,snapshot,unread) select id,version,$2,$3,$4,to_jsonb(c),$5 from claims c where id=$1",
      [id, owner, event, reason, admin],
    );
    return json({ id });
  });
}
