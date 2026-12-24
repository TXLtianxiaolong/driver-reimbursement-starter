// deno run -A --env-file=.env.local local/verify_claims.ts
import { Client } from "@db/postgres";
import { db } from "./db.ts";
const name = "verify_" + crypto.randomUUID().replaceAll("-", "");
const dir = await Deno.makeTempDir();
const database = new URL(Deno.env.get("DATABASE_URL")!);
database.pathname = "/" + name;
const port = String(20000 + Math.floor(Math.random() * 20000));
const origin = "http://127.0.0.1:" + port;
function check(ok: unknown, label: string) {
  if (!ok) throw Error(label);
}
async function api(
  cookie: string,
  path = "/api/claims",
  body?: unknown,
  expected: number | number[] = 200,
) {
  const image = body instanceof Uint8Array;
  const response = await fetch(origin + path, {
    method: body ? "POST" : "GET",
    headers: {
      cookie,
      origin,
      "content-type": image ? "image/png" : "application/json",
      "x-filename": "receipt.png",
    },
    body: image ? new Blob([new Uint8Array(body)]) : JSON.stringify(body),
  });
  const data = await response.text();
  if (Array.isArray(expected)) {
    check(expected.includes(response.status), "并发请求异常");
    return response.status;
  }
  check(response.status === expected, path + " expected " + expected + " got " + response.status);
  if (path.endsWith("login")) return response.headers.get("set-cookie")!.split(";")[0];
  return data.startsWith("{") || data.startsWith("[") ? JSON.parse(data) : null;
}
async function verify() {
  const login = (username: string) =>
    api("", "/api/session/login", { username, password: username + "-local" });
  const driver = await login("user"), other = await login("user2"), admin = await login("admin");
  const post = (cookie: string, body: unknown, status = 200) =>
    api(cookie, "/api/claims", body, status);
  await api("", "/api/claims", undefined, 401);
  const upload = (who = driver) =>
    api(
      who,
      "/api/attachments",
      Uint8Array.from(
        atob(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        ),
        (c) => c.charCodeAt(0),
      ),
      201,
    );
  const receipt = (await upload()).id;
  const claim = {
    action: "提交",
    kind: "停车费",
    day: "2026-12-01",
    amount: "20",
    waybill: "AB123",
    plate: "京A12345",
    receipt,
  };
  const file = "/api/attachments/" + receipt;
  await api(admin, file, undefined, 404);
  await post(other, claim, 400);
  for (const key of ["kind", "amount", "day", "plate", "waybill", "receipt"]) {
    await post(driver, { ...claim, [key]: " " }, 400);
  }
  await post(driver, { ...claim, kind: "餐费" }, 400);
  await post(driver, { ...claim, day: "2026-02-30" }, 400);
  await post(driver, { action: "提交" }, 400);
  const { id } = await post(driver, claim);
  check(id, "未生成单号");
  await api(admin, file);
  await api(other, file, undefined, 404);
  check((await api(other)).length === 0, "跨司机可见");
  await post(other, { ...claim, id, version: 1 }, 404);
  check((await post(driver, claim)).duplicate, "应提示重复");
  check((await api(driver)).length === 1, "取消后新增");
  const edit = { ...claim, id, version: 1, receipt: (await upload()).id };
  check((await post(driver, edit)).id === id, "原单换票");
  const approve = { id, version: 1, action: "审核通过" };
  await post(admin, approve, 409);
  await post(admin, { id, version: 2, action: "已付款" }, 409);
  await post(driver, { ...approve, version: 2 }, 403);
  const reject = { id, version: 2, action: "审核未通过" };
  await post(admin, { ...reject, reason: " " }, 400);
  await post(admin, { ...reject, reason: "模糊" });
  check((await post(driver, claim)).duplicate, "退回状态查重");
  await post(admin, { id, version: 3, action: "已付款" }, 409);
  const [returned] = await api(driver);
  check(returned.history[0].reason === "模糊" && returned.history[0].unread, "退回通知");
  check((await post(driver, { ...edit, receipt, version: 3 })).id === id, "原单重提");
  // 只在随机测试库注入通知记录写入失败，确认状态和事件同事务回滚。
  const client = new Client(database.href);
  await client.connect();
  try {
    await client.queryArray(
      "alter table claim_events add constraint test_notification_failure check (not unread) not valid",
    );
    await post(admin, { ...approve, version: 4 }, 500);
    const [unchanged] = await api(driver);
    check(
      unchanged.version === 4 && unchanged.status === "待审核" && unchanged.history.length === 4,
      "通知失败未回滚",
    );
    await client.queryArray("alter table claim_events drop constraint test_notification_failure");
  } finally {
    await client.end();
  }
  await post(admin, { ...approve, version: 4 });
  check((await post(driver, claim)).duplicate, "待付款查重");
  await post(driver, { ...edit, version: 4 }, 409);
  check((await api(driver))[0].status === "待付款", "审核后未待付款");
  const pay = { id, version: 5, action: "已付款" };
  const results = await Promise.all([1, 2].map(() => api(admin, "/api/claims", pay, [200, 409])));
  check(results.sort().join(",") === "200,409", "并发付款必须恰好成功一次");
  const [paid] = await api(driver);
  check(
    paid.status === "已付款" && paid.history.length === 6 &&
      paid.history.filter((h: { unread: boolean }) => h.unread).length === 3,
    "付款或通知异常",
  );
  check((await post(driver, claim)).duplicate, "已付款查重");
  await post(admin, { ...pay, version: 6 }, 409);
  await post(driver, { id, version: 6, action: "已读" });
  check(!(await api(driver))[0].history[0].unread, "已读失败");
  check((await post(driver, { ...claim, confirm: true })).id !== id, "允许继续");
  check((await api(admin)).length === 2, "财务列表");
  const second = (await api(admin)).find((x: { id: string }) => x.id !== id);
  const request = { id: second.id, version: 1, action: "审核未通过", reason: "缺少明细" };
  await post(admin, request);
  const update = {
    ...request,
    action: "补发要求",
    version: 2,
    fields: ["start"],
    questions: ["停车地点"],
    replace: true,
  };
  await post(driver, update, 403);
  await post(admin, { ...update, fields: ["charge"] }, 400);
  await post(admin, update);
  await post(admin, update, 409);
  const returnedAgain = (await api(driver)).find((x: { id: string }) => x.id === second.id);
  check(
    returnedAgain.history[0].unread && returnedAgain.supplement.questions[0] === "停车地点",
    "补发通知",
  );
  const reply = {
    ...claim,
    id: second.id,
    version: 3,
    details: { start: "2026-12-01T12:00" },
    answers: ["北门"],
    receipt: edit.receipt,
  };
  for (const start of ["2026-02-31T12:03", "0001-02-18T02:01", "2026-12-18T25:11"]) {
    await post(driver, { ...reply, details: { start } }, 400);
  }
  await post(driver, { ...reply, receipt }, 400);
  await post(driver, { ...reply, details: {}, fields: [] }, 400);
  await post(driver, { ...reply, answers: [" "] }, 400);
  check((await post(driver, reply)).duplicate, "补齐后查重");
  await post(driver, { ...reply, confirm: true });
  const reviewed = (await api(admin)).find((x: { id: string }) => x.id === second.id);
  check(
    reviewed.status === "待审核" && reviewed.supplement.answers[0] === "北门" &&
      reviewed.history[1].snapshot.supplement.questions[0] === "停车地点",
    "回复及历史",
  );
  const own = (await upload(other)).id;
  check((await post(other, { ...claim, receipt: own })).id, "不同司机可提交相同四项");
  for (
    const changed of [{ kind: "油费" }, { amount: "20.01" }, { day: "2026-12-02" }, {
      waybill: "AB124",
    }]
  ) {
    check((await post(other, { ...claim, receipt: own, ...changed })).id, "单项变化误报重复");
  }
  check(
    (await api(other)).length === 5 && (await api(driver)).length === 2 &&
      (await api(admin)).length === 7,
    "财务跨司机记录",
  );
  console.log("四态查重、异司机、单项变化、通知失败回滚及重试通过");
  console.log("补发要求、强制换票、必填校验和回复通过");
  console.log("报销流程、权限、版本、通知及重复付款检查通过");
}
try {
  await db().query("create database " + name);
  try {
    const child = new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", "local/server.ts"],
      env: {
        DATABASE_URL: database.href,
        APP_PORT: port,
        APP_UPLOAD_DIR: dir,
        APP_SEED_SECOND_USER: "1",
        LLM_API_KEY: "",
      },
      stdout: "piped",
    }).spawn();
    try {
      const first = await child.stdout.getReader().read();
      check(!first.done, "测试服务启动失败");
      await verify();
      if (Deno.args.includes("--ui")) {
        const result = await new Deno.Command("node", {
          args: ["local/acceptance.cjs", origin],
          env: { CLAIMS_TEST_ORIGIN: origin },
          stdout: "inherit",
          stderr: "inherit",
        }).output();
        check(result.success, "浏览器回归失败");
      }
    } finally {
      try {
        child.kill();
      } catch { /* 已退出 */ }
      await child.status;
    }
  } finally {
    await db().query("drop database " + name + " with (force)");
  }
} finally {
  await db().close();
  await Deno.remove(dir, { recursive: true });
}
