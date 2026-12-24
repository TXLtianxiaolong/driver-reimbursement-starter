// Run against a dedicated local PostgreSQL database (see README).
import assert from "node:assert/strict";
import { db } from "../local/db.ts";
import { setTimeout as wait } from "node:timers/promises";

const url = new URL(Deno.env.get("TEST_DATABASE_URL"));
const schema = "test_" + crypto.randomUUID().replaceAll("-", "");
url.searchParams.set("options", "--search_path=" + schema);
Deno.env.set("DATABASE_URL", url.href);
const sql = (query, args) => db().query(query, args);
const uploads = await Deno.makeTempDir();
const socket = Deno.listen({ hostname: "127.0.0.1", port: 0 });
const port = String(socket.addr.port);
socket.close();
const origin = "http://127.0.0.1:" + port;
const base = "/api/reimbursements";
const cookies = new Map();
let server;
async function start() {
  server = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--allow-env",
      "--allow-read",
      "--allow-write",
      "--allow-net",
      "--allow-ffi",
      "local/server.ts",
    ],
    env: { APP_PORT: port, APP_UPLOAD_DIR: uploads, APP_SEED_SECOND_USER: "1" },
  }).spawn();
  for (let i = 0; i < 100; i++) {
    const r = await fetch(origin + "/api/session").catch(() => null);
    if (r) {
      await r.body.cancel();
      return;
    }
    await wait(100);
  }
  throw Error("服务启动超时");
}
async function stop() {
  if (server) {
    server.kill();
    await server.status;
    server = undefined;
  }
}
async function request(user, path, body, method = body ? "POST" : "GET") {
  const image = body instanceof Uint8Array;
  const r = await fetch(origin + path, {
    method,
    headers: {
      origin,
      cookie: cookies.get(user) ?? "",
      ...(image
        ? { "content-type": "image/png", "x-filename": "test.png" }
        : { "content-type": "application/json" }),
    },
    body: image ? body : JSON.stringify(body),
  });
  const cookie = r.headers.get("set-cookie");
  if (cookie) cookies.set(user, cookie.split(";")[0]);
  if (r.headers.get("content-type") === "image/png") {
    await r.body.cancel();
    return { status: r.status };
  }
  return { status: r.status, ...await r.json() };
}
async function run() {
  await start();
  assert.equal((await request("", base)).status, 401);
  for (const username of ["user", "user2", "admin"]) {
    assert.equal(
      (await request(username, "/api/session/login", { username, password: username + "-local" }))
        .status,
      200,
    );
  }
  const image = Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    ),
    (c) => c.charCodeAt(0),
  );
  const { id } = await request("user", "/api/attachments", image);
  assert.ok(id);
  const photo = "/api/attachments/" + id;
  assert.equal((await request("admin", photo)).status, 404);
  const item = {
    plateNumber: "沪A12345",
    shipmentNumber: "001",
    expenseType: "油费",
    amount: "85",
    expenseDate: "2024-12-31",
    paymentMethod: "银行",
    payeeName: "司机",
    payeeAccount: "TEST-123",
    attachmentIds: [id],
  };
  const submit = (submissionId, items = [item], confirmDuplicates = false) =>
    request("user", base, { submissionId, items, confirmDuplicates });
  await sql(`create function delay_insert() returns trigger language plpgsql as $$
    begin if NEW.amount=66 then raise exception 'rollback test'; end if;
    perform pg_sleep(0.15); return NEW; end $$;
    create trigger delay_insert before insert on reimbursements for each row execute function delay_insert()`);
  assert.equal((await submit("fail", [item, { ...item, amount: 66 }])).status, 500);
  for (
    const table of [
      "reimbursements",
      "reimbursement_submissions",
      "reimbursement_submission_items",
      "reimbursement_events",
      "reimbursement_attachments",
      "driver_payment_defaults",
    ]
  ) {
    assert.equal((await sql("select 1 from " + table)).length, 0);
  }
  const race = await Promise.all([submit("a"), submit("b")]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
  const index = race.findIndex((r) => r.status === 201);
  assert.equal(race[1 - index].code, "duplicate_expenses");
  const first = race[index].reimbursements[0];
  assert.equal((await submit(["a", "b"][index])).reimbursements[0].number, first.number);
  const retry = () => submit(["b", "a"][index], [item], true);
  const confirmed = await Promise.all([retry(), retry()]);
  assert.deepEqual(confirmed.map((r) => r.status).sort(), [200, 201]);
  assert.equal(confirmed[0].reimbursements[0].id, confirmed[1].reimbursements[0].id);
  const path = base + "/" + first.id;
  assert.equal((await request("admin", photo)).status, 200);
  assert.equal((await request("user2", photo)).status, 404);
  assert.equal((await request("user2", path)).status, 404);
  const detail = (await request("admin", path)).reimbursement;
  assert.equal(detail.attachments[0].activeDeclaredAmount, "170.00");
  assert.equal(detail.attachments[0].sharedReimbursements.length, 1);
  const review = (version, decision) =>
    request("admin", path + "/review", { version, decision, reason: "核对 " + item.payeeAccount });
  assert.equal((await review(1, "reject")).status, 200);
  assert.equal(
    (await request("user", path, { version: 1, item }, "PATCH")).code,
    "version_conflict",
  );
  for (const [who, route] of [["user", "/api/notifications"], ["admin", base]]) {
    const result = await request(who, route);
    assert.equal(result.status, 200);
    assert.ok(!JSON.stringify(result).includes(item.payeeAccount));
  }
  assert.equal(
    (await request("user", path + "/resubmit", { version: 2, confirmDuplicates: true })).status,
    200,
  );
  await sql(`create function fail_delivery() returns trigger language plpgsql as $$
    begin if NEW.event_type='approved' and NEW.status='sent' then
      raise exception 'delivery test'; end if; return NEW; end $$;
    create trigger fail_delivery before update on reimbursement_notifications
    for each row execute function fail_delivery()`);
  const approvals = await Promise.all([review(3, "approve"), review(3, "approve")]);
  assert.deepEqual(approvals.map((r) => r.status).sort(), [200, 409]);
  assert.equal(approvals.find((r) => r.status === 200).reimbursement.events.at(-1).reason, null);
  assert.equal(
    (await sql("select status from reimbursement_notifications where event_type='approved'"))[0]
      .status,
    "failed",
  );
  const pay = (paidAt) => request("admin", path + "/payment", { version: 4, paidAt });
  for (const time of ["2099-12-24T10:00:00Z", "2020-01-01T00:00:00Z"]) {
    const result = await pay(time);
    assert.equal(result.status, 400);
    assert.equal(result.fields[0].field, "paidAt");
  }
  assert.equal((await request("admin", path)).reimbursement.status, "pending_payment");
  await sql("update reimbursements set approved_at='2024-12-31T00:00:00Z' where id=$1", [first.id]);
  const time = "2025-01-01T06:00:00+08:00";
  const paid = await pay(time);
  assert.equal(paid.reimbursement.paidAt, new Date(time).toISOString());
  assert.equal(paid.reimbursement.events.at(-1).changes.paidAt, paid.reimbursement.paidAt);
  assert.equal((await pay(time)).idempotent, true);
  await stop();
  // Reproduce pre-0007 records, then exercise migration and retry on startup.
  await sql(`drop trigger fail_delivery on reimbursement_notifications;
    update reimbursement_notifications set next_attempt_at=now() where event_type='approved';
    update reimbursement_events set reason='核对 TEST-123' where action='rejected';
    update reimbursement_notifications set message='原因：核对 TEST-123' where event_type='rejected';
    update reimbursement_events set changes=jsonb_set(changes,'{paidAt}','"2025-12-31T22:00:00.000Z"')
      where action='paid';
    delete from classroom_migrations where name='0007_reimbursement_history.sql'`);
  await start();
  assert.equal(
    (await sql("select 1 from reimbursement_notifications where status<>'sent'")).length,
    0,
  );
  const messages = (await request("user", "/api/notifications")).notifications;
  assert.deepEqual(messages.map((m) => m.eventType), ["paid", "approved", "rejected"]);
  assert.equal(messages[2].message, "原因：核对 *");
  assert.equal(
    (await request("admin", path)).reimbursement.events.at(-1).changes.paidAt,
    new Date(time).toISOString(),
  );
}
try {
  await sql("create schema " + schema);
  try {
    assert.equal((await sql("select current_schema() as name"))[0].name, schema);
    await run();
    console.log("报销 API 集成测试通过");
  } finally {
    await stop();
    await sql("drop schema " + schema + " cascade");
  }
} finally {
  await db().close();
  await Deno.remove(uploads, { recursive: true });
}
