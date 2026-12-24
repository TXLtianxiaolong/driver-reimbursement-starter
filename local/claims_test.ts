import { makeHandler } from "./server.ts";
import { db } from "./db.ts";
import { extract } from "../frontend/src/extract.ts";
import { empty, missing, types } from "../shared.ts";
import sharp from "sharp";
function ok(b: unknown, label: string) {
  if (!b) throw Error(label);
}
Deno.test("多轮增量、运单前导零、类型与日期校验", () => {
  const d = {
    ...empty,
    kind: "停车费",
    amount: "35",
    plate: "沪A12345",
    date: "2026-12-22",
    files: ["test"],
  };
  const x = extract("运单号00821，金额改成36元", { date: "2026-12-24", kind: "高速费" }, d);
  ok(
    !x.fields.kind && !x.fields.date && x.fields.amount === "36" && x.fields.waybill === "00821",
    "只合并明确值",
  );
  ok(extract("00821", null, d).fields.waybill === "00821", "单项追问");
  ok(extract("加油50元，停车30元", null, d).multiple, "多笔");
  ok(!extract("运单号改为0003", null, d).fields.amount, "改运单不能改金额");
  for (const kind of types) ok(!missing({ ...d, kind, waybill: "001" }).length, "支持" + kind);
  ok(missing({ ...d, date: "2026-02-30" }).includes("date"), "无效日期");
});
Deno.test("会话隔离、重复、并发换票、退回、审核与线下付款", async () => {
  const dir = await Deno.makeTempDir();
  Deno.env.set("APP_UPLOAD_DIR", dir);
  Deno.env.set("EMBEDDED_DB", "memory://");
  Deno.env.set("APP_SEED_SECOND_USER", "1");
  Deno.env.set("APP_PORT", "18062");
  const handler = await makeHandler();
  const origin = "http://127.0.0.1:18062";
  async function call(
    cookie: string,
    path = "/api/claims",
    data?: object,
    status = 200,
    mime = "image/png",
  ) {
    const file = data instanceof Uint8Array;
    const r = await handler(
      new Request(origin + path, {
        headers: {
          cookie,
          origin,
          "content-type": file ? mime : "application/json",
          "x-filename": "demo.png",
        },
        method: data ? "POST" : "GET",
        body: file ? new Uint8Array(data) : data ? JSON.stringify(data) : undefined,
      }),
    );
    ok(r.status === status, path + " expected " + status + " got " + r.status);
    return r;
  }
  async function login(username: string) {
    return (await call("", "/api/session/login", { username, password: username + "-local" }))
      .headers.get("set-cookie")!.split(";")[0];
  }
  const post = async (cookie: string, action: string, other: object, status = 200) =>
    (await call(cookie, "/api/claims", { key: crypto.randomUUID(), action, ...other }, status))
      .json();
  try {
    await call("", undefined, undefined, 401);
    await call(
      "",
      "/driver/api/session/login",
      { username: "admin", password: "admin-local" },
      403,
    );
    await call("", "/finance/api/session/login", { username: "user", password: "user-local" }, 403);
    const cookies = [];
    for (const [scope, username] of [["driver", "user"], ["finance", "admin"]]) {
      const res = await call("", "/" + scope + "/api/session/login", {
        username,
        password: username + "-local",
      });
      const header = res.headers.get("set-cookie")!;
      ok(header.includes("Path=/" + scope + ";"), "独立会话路径");
      cookies.push(header.split(";")[0]);
    }
    const dual = cookies.join("; ");
    ok((await (await call(dual, "/driver/api/viewer")).json()).role === "user", "司机会话");
    ok((await (await call(dual, "/finance/api/viewer")).json()).role === "admin", "财务会话");
    await call(dual, "/driver/api/session/logout", {});
    await call(dual, "/driver/api/viewer", undefined, 401);
    await call(dual, "/finance/api/viewer");

    const u = await login("user"), v = await login("user2"), a = await login("admin");
    const bytes = await sharp({
      create: { width: 10, height: 8, channels: 3, background: "white" },
    }).png().toBuffer();
    for (const mime of ["", "application/octet-stream", "image/jpeg"]) {
      const receipt = await (await call(u, "/api/attachments", bytes, 201, mime)).json();
      ok(receipt.contentType === "image/png", "按图片实际内容保存");
      const preview = await call(u, "/api/attachments/" + receipt.id);
      ok(preview.headers.get("content-type") === "image/png", "图片回显");
      await preview.arrayBuffer();
    }
    await call(u, "/api/attachments", new Uint8Array([1, 2, 3]), 415);
    const photo = async () =>
      (await (await call(
        u,
        "/api/attachments",
        await sharp({ create: { width: 8, height: 8, channels: 3, background: "white" } }).png()
          .toBuffer(),
        201,
      )).json()).id;
    const f = await photo(), g = await photo();
    const preview = "/api/attachments/" + f;
    await call(a, preview, undefined, 404);
    const data = {
      kind: "停车费",
      date: "2026-12-24",
      amount: "36",
      waybill: "00821",
      plate: "沪A12345",
      files: [f],
    };
    for (const k of Object.keys(data)) {
      await post(u, "提交", { data: { ...data, [k]: undefined } }, 400);
    }
    await post(v, "提交", { data }, 403);
    const key = crypto.randomUUID();
    const [{ id }, retry] = await Promise.all([
      post(u, "提交", { data, key }),
      post(u, "提交", { data, key }),
    ]);
    ok(id === retry.id, "并发重试");
    ok(id === (await post(u, "提交", { data, key })).id, "幂等");
    ok((await post(u, "提交", { data })).duplicate, "重复提醒");
    ok((await (await call(v)).json()).length === 0, "跨账号列表");
    await call(v, preview, undefined, 404);
    ok((await (await call(a, preview)).arrayBuffer()).byteLength > 0, "财务凭证");
    await post(v, "保存修改", { id, version: 1, data }, 404);
    await post(u, "审核通过", { id, version: 1 }, 403);
    await post(a, "已付款", { id, version: 1 }, 409);
    await post(u, "保存修改", { id, version: 1, data: { ...data, files: [g] } });
    await post(a, "审核通过", { id, version: 1 }, 409);
    await post(a, "审核未通过", { id, version: 2, reason: " " }, 400);
    await post(a, "审核未通过", { id, version: 2, reason: "换票" });
    ok((await post(u, "提交", { data })).duplicate, "退回单参与查重");
    ok((await post(u, "重新提交", { id, version: 3, data })).id === id, "排除原单");
    await post(a, "审核通过", { id, version: 4 });
    ok((await post(u, "提交", { data })).duplicate, "待付款参与查重");
    await post(u, "保存修改", { id, version: 4, data }, 409);
    await post(a, "已付款", { id, version: 5 });
    await post(a, "已付款", { id, version: 5 }, 409);
    const [c] = await (await call(u)).json();
    ok(
      c.status === "已付款" && c.events.length === 6 && c.events[3].reason === "换票",
      "历史和通知",
    );
    ok((await post(u, "提交", { data })).duplicate, "已付款参与查重");
    ok((await post(u, "提交", { data, continue: true })).id !== id, "允许继续");
    ok((await post(u, "提交", { data: { ...data, amount: "37" } })).id, "改变金额");
    const vf = (await (await call(
      v,
      "/api/attachments",
      await sharp({ create: { width: 3, height: 3, channels: 3, background: "red" } }).png()
        .toBuffer(),
      201,
    )).json()).id;
    ok((await post(v, "提交", { data: { ...data, files: [vf] } })).id, "不同司机不查重");
    ok((await (await call(v)).json()).length === 1, "只见自己的记录");
    await db().tx(async (t) => {
      await t.query("update claims set version=100");
      throw Error("rollback");
    }).catch(() => {});
    ok(!(await db().queryOne("select 1 from claims where version=100")), "事务回滚");
  } finally {
    await db().close();
    await Deno.remove(dir, { recursive: true });
  }
});
