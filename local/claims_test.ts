import { strict as assert } from "node:assert";
import { Buffer } from "node:buffer";
import sharp from "sharp";
import { type Claim } from "../backend/claim.ts";
import { db, type Tx } from "./db.ts";
import { analyze, extract, mergeFields } from "../frontend/src/extract.ts";
Deno.test("运单、车牌、日期和金额保持边界", () => {
  for (
    const message of [
      "今天运单号123 25元 停车费 粤B12345",
      "粤B12345 25元 停车费",
      "运单号123，25元 停车费",
      "运单号 YD00123　２５ 元 停车费",
      "2026年12月24日 25元 停车费",
      "停车费 25 元 运单号 123",
      "停车费 运单号123 25元",
    ]
  ) assert.equal(extract(message, null).amount, "25", message);
  assert.equal(extract("停车费 粤B12345 运单号123", null).amount, undefined);
  assert.equal(extract("今天运单号123 25元 停车费 粤B12345", null).waybill, "123");
  assert.equal(extract("停车费 -25元", null).amount, undefined);
  assert.equal(extract("金额12.345元", null).amount, undefined);
  assert.deepEqual(extract("运单号YD123.45 停车费25元", null), {
    waybill: "YD123.45",
    kind: "停车费",
    amount: "25",
  });
  assert.equal(analyze("停车费10，200元", null).multiple, true);
  assert.equal(analyze("停车 20 + 30元", null).multiple, true);
});
Deno.test("混合费用不拼单，多个金额或相同金额重复出现须拆分", () => {
  for (
    const msg of [
      "今天油费100元，停车费12元，粤B12345，运单号YD01",
      "停车费12元，油费100元",
      "停车费 20 元，停车费 20 元",
      "高速30元 充电20元",
      "油费100、停车费12",
      "今天停车费10元和15元",
      "两笔过路费共20元",
    ]
  ) {
    const r = analyze(msg, { kind: "停车费", amount: 100 });
    assert(r.multiple, msg);
    assert.deepEqual(r.fields, {});
  }
  assert(analyze("", { text: "停车费12元 油费100元" }).multiple);
  assert(analyze("", { multiple: true, amount: 50 }).multiple);
  assert.equal(analyze("停车费 实付 ￥25.00元", null).multiple, false);
});
Deno.test("不同来源数值冲突时提示并保留已有值，仅补全空字段", () => {
  const model = analyze("油费25元", { amount: 250 });
  assert.equal(model.fields.amount, "25");
  assert.equal(model.warnings.length, 1);
  const r = mergeFields({ amount: "25", kind: "停车费", plate: "粤B12345" }, {
    amount: "250",
    kind: "油费",
    plate: "粤b12345",
    waybill: "A1",
  }, "票据");
  assert.deepEqual(r.delta, { waybill: "A1" });
  assert.equal(r.warnings.length, 2);
  assert.equal(mergeFields({ amount: "25" }, { amount: "25.00" }, "票据").warnings.length, 0);
});
Deno.test("提取费用信息", () => {
  assert.deepEqual(extract("2026年12月24日停车费 25.30 元，粤B12345，运单号 YD0123", null), {
    kind: "停车费",
    amount: "25.30",
    day: "2026-12-24",
    plate: "粤B12345",
    waybill: "YD0123",
  });
});
Deno.test("本机 OCR 空格与小数点", () => {
  assert.deepEqual(extract("", { text: "停 车 费 25 · 30 元" }), {
    kind: "停车费",
    amount: "25.30",
  });
  assert.equal(extract("实付 ￥1,234.56 元", null).amount, "1234.56");
});
Deno.test("跨年日期与文本优先", () => {
  assert.equal(extract("昨天停车费", null, new Date(2026, 0, 1)).day, "2025-12-31");
  assert.equal(extract("停车费 25 元", { amount: 250 }).amount, "25");
});
const base = "http://127.0.0.1:8118";
// Pick a fresh expense date so earlier runs on the same mock waybill cannot trigger a business match.
async function fixtureDay(driver: ReturnType<typeof agent>) {
  const used = new Set((await driver.rows()).map((r) => r.day));
  for (let n = 1;; n++) {
    const date = new Date(Date.UTC(2010, 0, n)).toISOString().slice(0, 10);
    if (!used.has(date)) return date;
  }
}
function agent() {
  let cookie = "";
  async function send(path: string, data?: object) {
    const image = data instanceof Uint8Array;
    const res = await fetch(base + "/api/" + path, {
      method: data ? "POST" : "GET",
      headers: {
        origin: base,
        cookie,
        "content-type": image ? "image/png" : "application/json",
        "x-filename": "test.png",
      },
      body: image ? new Blob([data as Uint8Array<ArrayBuffer>]) : JSON.stringify(data),
    });
    if (res.headers.has("set-cookie")) cookie = res.headers.get("set-cookie")!.split(";")[0];
    const value = res.headers.get("content-type")?.includes("json")
      ? await res.json()
      : await res.bytes();
    return { status: res.status, value };
  }
  async function call(path: string, data?: object, status = 200) {
    const { status: actual, value } = await send(path, data);
    assert.equal(actual, status, path + " " + (value.error ?? ""));
    return value;
  }
  return {
    call,
    submit: (data: object) => send("claims", data),
    login: (username: string) => call("session/login", { username, password: username + "-local" }),
    post: (data: object, status = 200) => call("claims", data, status),
    rows: (): Promise<Claim[]> => call("claims"),
  };
}
Deno.test({
  name: "独立数据库：权限、票据变更、退回重提、付款、并发及重复提示",
  ignore: Deno.env.get("CLAIM_TEST") !== "1",
  async fn() {
    const a = agent(), b = agent(), f = agent();
    await a.call("claims", undefined, 401);
    await a.login("user");
    await b.login("user2");
    await f.login("admin");
    const upload = async (user: ReturnType<typeof agent>) => {
      const png = await sharp({
        create: {
          width: 80,
          height: 80,
          channels: 3,
          background: "#" + crypto.randomUUID().slice(0, 6),
        },
      }).png().toBuffer();
      return (await user.call("attachments", Buffer.from(png), 201)).id;
    };
    const first = await upload(a), second = await upload(a), other = await upload(b);
    await f.call("attachments/" + first, undefined, 404);
    const id = crypto.randomUUID();
    const form = {
      id,
      version: 0,
      kind: "油费",
      amount: "123.45",
      day: await fixtureDay(a),
      plate: "粤B12345",
      waybill: "YD0123",
      receipt: first,
      action: "save",
    };
    for (
      const bad of [
        { receipt: other },
        { plate: "" },
        { day: "2026-02-30" },
        { amount: "0" },
        { amount: "-1" },
        { amount: "1.125" },
        { waybill: "" },
        { kind: "保险费" },
      ]
    ) await a.post({ ...form, ...bad }, 400);
    await f.post(form, 403);
    await a.post(form);
    await a.post(form, 409);
    assert(!(await b.rows()).some((r) => r.id === id));
    await b.call("attachments/" + first, undefined, 404);
    await b.post({ ...form, version: 1 }, 404);
    await f.call("attachments/" + first);
    await b.post({ ...form, id: crypto.randomUUID(), receipt: other }).then((r) => assert(r.id));
    const detail = async () => (await a.rows()).find((r) => r.id === id)!;
    const decision = { id, action: "approve", version: 1 };
    await a.post(decision, 403);
    await a.post({ ...form, version: 1, receipt: second });
    await f.post(decision, 409);
    assert.equal((await f.rows()).find((r) => r.id === id)?.receipt, second);
    await f.post({ ...decision, version: 2, action: "reject", reason: " " }, 400);
    await f.post({ ...decision, version: 2, action: "reject", reason: "照片模糊" });
    assert.equal((await detail()).history[0].reason, "照片模糊");
    await f.post({ ...decision, version: 3 }, 409);
    assert.equal((await a.post({ ...form, version: 3 })).id, id);
    assert.equal((await detail()).history[0].action, "resubmit");
    await f.post({ ...decision, version: 4 });
    await a.post({ ...form, version: 4 }, 409);
    await a.post({ ...form, version: 5 }, 409);
    await f.post({ id, version: 5, action: "pay" }, 400);
    const payment = { id, version: 5, action: "pay", paidConfirmed: true, payoutRef: "BANK-" + id };
    for (const payoutRef of [" ", "A".repeat(65), undefined]) {
      await f.post({ ...payment, payoutRef }, 400);
    }
    await f.post({ ...payment, paidConfirmed: false }, 400);
    const otherFinance = agent();
    await otherFinance.login("admin");
    const attempts = await Promise.all([f.submit(payment), otherFinance.submit(payment)]);
    assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
    await f.post({ ...payment, version: 6 }, 409);
    const r = await detail();
    assert.equal(r.status, "paid");
    assert.equal(r.history.length, 6);
    assert.equal(r.history.filter((h) => h.action === "pay").length, 1);
    await b.post({ id, version: 6, action: "read" });
    assert.equal((await detail()).history.filter((e) => !e.seen).length, 3);
    await a.post({ id, version: 5, action: "read" });
    assert.deepEqual((await detail()).history.filter((e) => !e.seen).map((e) => e.action), ["pay"]);
    assert.deepEqual(r.history.filter((e) => !e.seen).map((e) => e.action), [
      "pay",
      "approve",
      "reject",
    ]);
    await a.post({ id, version: 6, action: "read" });
    assert((await detail()).history.every((e) => e.seen));
    const dup = { ...form, id: crypto.randomUUID() };
    assert((await a.post(dup)).duplicate);
    assert((await a.post({ ...dup, confirmDuplicate: "0" })).duplicate);
    assert.equal((await a.post({ ...dup, confirmDuplicate: true })).id, dup.id);
    const concurrent = { ...form, waybill: "123", receipt: await upload(a) };
    const both = await Promise.all(
      [1, 2].map(() => a.post({ ...concurrent, id: crypto.randomUUID() })),
    );
    assert.equal(both.filter((x) => x.duplicate).length, 1);
  },
});

Deno.test({
  name: "票据查重：不同业务字段、跨司机隔离、号码匹配和换票解除关联",
  ignore: Deno.env.get("CLAIM_TEST") !== "1",
  async fn() {
    const a = agent(), b = agent(), finance = agent();
    await a.login("user");
    await b.login("user2");
    await finance.login("admin");
    const image = () =>
      sharp({
        create: {
          width: 90,
          height: 90,
          channels: 3,
          background: "#" + crypto.randomUUID().slice(0, 6),
        },
      }).png().toBuffer();
    const file = await image();
    const upload = async (u: ReturnType<typeof agent>, png: Buffer) =>
      (await u.call("attachments", png, 201)).id;
    const id = crypto.randomUUID();
    const first = {
      id,
      action: "save",
      version: 0,
      kind: "停车费",
      day: await fixtureDay(a),
      plate: "粤B12345",
      waybill: "YD0123",
      amount: "25",
      receipt: await upload(a, file),
      invoiceNo: "ab-" + id,
      paymentNo: "TX-" + id,
    };
    assert.equal((await a.post(first)).id, id);
    const second = {
      ...first,
      id: crypto.randomUUID(),
      waybill: "123",
      amount: "42",
      kind: "高速费",
      receipt: await upload(a, file),
      invoiceNo: "",
      paymentNo: "",
    };
    assert.deepEqual((await a.post(second)).reasons, ["票据图片相同"]);
    const clean = await upload(a, await image());
    assert.deepEqual((await a.post({ ...second, receipt: clean, invoiceNo: "AB" + id })).reasons, [
      "发票号码相同",
    ]);
    assert.deepEqual((await a.post({ ...second, receipt: clean, paymentNo: "tx" + id })).reasons, [
      "支付流水号相同",
    ]);
    const other = {
      ...second,
      id: crypto.randomUUID(),
      receipt: await upload(b, file),
      invoiceNo: first.invoiceNo,
    };
    assert.equal((await b.post(other)).id, other.id);
    const risk = async () => (await finance.rows()).find((r) => r.id === id)!.risks!;
    assert.deepEqual((await risk()).map((r) => r.id), [other.id]);
    assert.deepEqual((await risk())[0].reasons.sort(), ["发票号码相同", "票据图片相同"].sort());
    const driverRow = (await b.rows()).find((r) => r.id === other.id)!;
    for (const field of ["risks", "digest", "similar", "scannedInvoice"]) {
      assert(!(field in driverRow));
    }
    await b.call("attachments/" + first.receipt, undefined, 404);
    await b.post({ ...other, version: 1, invoiceNo: "", receipt: await upload(b, await image()) });
    assert.deepEqual(await risk(), []);
    assert.equal((await a.post({ ...second, confirmDuplicate: true })).id, second.id);
    assert.deepEqual((await risk())[0].reasons, ["票据图片相同"]);
  },
});

type TestUser = ReturnType<typeof agent>;
async function receiptFor(user: TestUser, color = crypto.randomUUID().slice(0, 6)) {
  const png = await sharp({
    create: { width: 64, height: 64, channels: 3, background: "#" + color },
  }).png().toBuffer();
  return (await user.call("attachments", png, 201)).id as string;
}
async function newForm(driver: TestUser, receipt: string) {
  const id = crypto.randomUUID();
  return {
    id,
    receipt,
    action: "save",
    version: 0,
    kind: "油费",
    day: await fixtureDay(driver),
    amount: "27.50",
    waybill: "YD0123",
    plate: "粤B12345",
  };
}
async function findRow(user: TestUser, id: string) {
  const row = (await user.rows()).find((r) => r.id === id);
  assert(row, "没有找到测试单据");
  return row;
}

Deno.test({
  name: "6.5 凭证数量、归属、补充图查重、换票留痕和模拟台账阻断",
  ignore: Deno.env.get("CLAIM_RACE_TEST") !== "1",
  async fn() {
    assert.equal(new URL(Deno.env.get("DATABASE_URL") ?? "").pathname, "/qa_claims");
    const a = agent(), b = agent(), f = agent();
    await Promise.all([a.login("user"), b.login("user2"), f.login("admin")]);
    const form = await newForm(a, await receiptFor(a));
    const color = crypto.randomUUID().slice(0, 6);
    const second = await receiptFor(a, color),
      third = await receiptFor(a),
      foreign = await receiptFor(b);
    const three = { ...form, extraReceipts: [second, third] };
    for (
      const bad of [
        { receipt: "" },
        { extraReceipts: [foreign] },
        { extraReceipts: [second, third, foreign] },
        { extraReceipts: [form.receipt] },
        { extraReceipts: "bad" },
      ]
    ) {
      await a.post({ ...form, ...bad, confirmDuplicate: true }, 400);
    }
    await a.call("attachments", Buffer.from("not an image"), 415);
    assert.match((await a.post({ ...three, waybill: "NOT-IN-BOOK" }, 400)).error, /没有该运单/);
    assert.match(
      (await a.post({ ...three, plate: "粤B99999", confirmDuplicate: true }, 400)).error,
      /不匹配/,
    );
    assert(!(await a.rows()).some((r) => r.id === form.id));
    await f.call("attachments/" + third, undefined, 404);
    assert.equal((await a.post({ ...three, waybill: " yd0123 ", plate: "粤b12345" })).id, form.id);
    const cross = { ...await newForm(b, foreign), extraReceipts: [await receiptFor(b, color)] };
    assert.equal((await b.post(cross)).id, cross.id);
    assert(!(await findRow(b, cross.id)).risks);
    const more = { ...await newForm(a, await receiptFor(a)), extraReceipts: [third] };
    assert.deepEqual((await a.post(more)).reasons, ["票据图片相同"]);
    assert.equal((await a.post({ ...more, confirmDuplicate: true })).id, more.id);
    const row = await findRow(f, form.id);
    assert.deepEqual(row.extraReceipts, [second, third]);
    assert.deepEqual(row.risks?.find((r) => r.id === cross.id)?.reasons, ["票据图片相同"]);
    assert(row.risks?.some((r) => r.id === more.id));
    await a.post({ ...form, version: 1 }, 409);
    try {
      await db().tx(async (tx) => {
        assert(await tx.queryOne("select id from claims where id=$1", [form.id]));
        assert(
          await tx.queryOne("select waybill from mock_dispatch where waybill=$1 for update", [
            form.waybill,
          ]),
        );
        const unavailable = await a.post({ ...three, version: 1, confirmDuplicate: true }, 503);
        assert.match(unavailable.error, /无法查询/);
      });
    } finally {
      await db().close();
    }
    assert.equal((await findRow(a, form.id)).version, 1);
    await a.post({ ...form, version: 1, extraReceipts: [] });
    const changed = await findRow(f, form.id);
    assert(!changed.risks?.some((r) => r.id === more.id));
    assert.deepEqual(changed.history[1].snapshot.extraReceipts, [second, third]);
    await f.call("attachments/" + second);
    await b.call("attachments/" + second, undefined, 404);
  },
});

// Hold only our fixture row. Verify that both HTTP transactions are waiting
// behind this transaction before releasing the row, without relying on sleeps for ordering.
async function waitForQueue(tx: Tx, count: number) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    await tx.query("select pg_stat_clear_snapshot()");
    const row = await tx.queryOne<{ n: number }>(`with recursive waiting(pid) as (
    select pg_backend_pid()
    union
    select a.pid from pg_stat_activity a join waiting w on w.pid=any(pg_blocking_pids(a.pid))
    where a.datname=current_database()
  ) select (count(*)-1)::int as n from waiting`);
    if (row && row.n >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("等待队列不足 " + count + " 个请求，请检查 8118 与测试进程是否使用相同数据库");
}

Deno.test({
  name: "6.3 双会话竞争：换票与通过、拒绝在同一版本排队，先写入者胜出",
  ignore: Deno.env.get("CLAIM_RACE_TEST") !== "1",
  async fn() {
    assert.equal(new URL(Deno.env.get("DATABASE_URL") ?? "").pathname, "/qa_claims");
    const driver = agent(), finance = agent();
    await Promise.all([driver.login("user"), finance.login("admin")]);
    try {
      for (const action of ["approve", "reject"]) {
        for (const editFirst of [true, false]) {
          const original = await newForm(driver, await receiptFor(driver));
          const { id } = original;
          assert.equal((await driver.post(original)).id, id);
          const ticketB = await receiptFor(driver);
          const [seenDriver, seenFinance] = await Promise.all([
            findRow(driver, id),
            findRow(finance, id),
          ]);
          assert.equal(seenDriver.version, 1);
          assert.equal(seenFinance.version, 1);
          const edit = {
            ...original,
            receipt: ticketB,
            amount: "39.25",
            version: seenDriver.version,
          };
          const decision = { id, action, version: seenFinance.version, reason: "测试退回" };
          const save = () => driver.submit(edit), review = () => finance.submit(decision);
          const ordered = editFirst ? [save, review] : [review, save];
          const pending: ReturnType<typeof save>[] = [];
          try {
            await db().tx(async (tx) => {
              const locked = await tx.queryOne("select id from claims where id=$1 for update", [
                id,
              ]);
              assert(locked, "测试服务与锁控制器必须连接同一个测试库");
              for (const issue of ordered) {
                const request = issue();
                pending.push(request);
                await Promise.race([
                  waitForQueue(tx, pending.length),
                  request.then((r) => {
                    throw new Error("请求未等待行锁 HTTP " + r.status);
                  }),
                ]);
              }
            });
          } finally {
            await Promise.allSettled(pending);
          }
          const [first, second] = await Promise.all(pending);
          assert.equal(first.status, 200);
          assert.equal(first.value.id, id);
          assert.equal(second.status, 409);
          assert.match(second.value.error, /最新|变更/);
          const winner = editFirst ? "edit" : action;
          for (const user of [driver, finance]) {
            const row = await findRow(user, id);
            assert.equal(row.version, 2);
            assert.equal(
              row.status,
              editFirst ? "pending" : action === "approve" ? "approved" : "rejected",
            );
            assert.equal(row.amount, editFirst ? "39.25" : "27.50");
            assert.equal(row.receipt, editFirst ? ticketB : original.receipt);
            assert.deepEqual(
              row.history.map((e) => [e.version, e.action, e.snapshot.receipt, e.snapshot.amount]),
              [
                [2, winner, row.receipt, row.amount],
                [1, "submit", original.receipt, original.amount],
              ],
            );
            assert.equal(row.history[0].reason, winner === "reject" ? "测试退回" : "");
            assert.equal(row.history.filter((e) => !e.seen).length, editFirst ? 0 : 1);
          }
          await driver.post(edit, 409);
          await finance.post(decision, 409);
          assert.equal((await findRow(driver, id)).history.length, 2);
          if (editFirst) {
            assert.equal((await finance.post({ ...decision, version: 2 })).id, id);
            const latest = await findRow(driver, id);
            assert.equal(latest.version, 3);
            assert.equal(latest.history[0].snapshot.receipt, ticketB);
            assert.equal(latest.history[0].action, action);
          }
          console.log(
            action,
            editFirst ? "司机先换票" : "财务先审核",
            "→",
            first.status,
            second.status,
          );
        }
      }
    } finally {
      await db().close();
    }
  },
});

Deno.test({
  name: "6.3 四状态查重：本人拒绝单不参与，重提后恢复，跨司机票据仅财务可见",
  ignore: Deno.env.get("CLAIM_TEST") !== "1",
  async fn() {
    const a = agent(), b = agent(), f = agent();
    await Promise.all([a.login("user"), b.login("user2"), f.login("admin")]);
    const color = crypto.randomUUID().slice(0, 6);
    const original = {
      ...await newForm(a, await receiptFor(a, color)),
      invoiceNo: "FP" + crypto.randomUUID(),
      paymentNo: "TX" + crypto.randomUUID(),
    };
    const id = original.id;
    assert.equal((await a.post(original)).id, id);
    const cross = { ...original, id: crypto.randomUUID(), receipt: await receiptFor(b, color) };
    assert.equal((await b.post(cross)).id, cross.id);
    const business = {
      ...original,
      id: crypto.randomUUID(),
      invoiceNo: "",
      paymentNo: "",
      receipt: await receiptFor(a),
    };
    const same = { ...original, id: crypto.randomUUID() };
    const inspect = async (status: Claim["status"]) => {
      const row = await findRow(f, id);
      assert.equal(row.status, status);
      const related = row.risks?.find((r) => r.id === cross.id);
      assert(related);
      assert.deepEqual(
        related.reasons.sort(),
        ["票据图片相同", "发票号码相同", "支付流水号相同"].sort(),
      );
      const driverRows = await a.rows();
      assert(!driverRows.some((r) => r.id === cross.id || r.risks));
      if (status !== "rejected") {
        assert.deepEqual((await a.post(business)).reasons, ["类型、日期、运单号及金额相同"]);
        assert.deepEqual(
          (await a.post(same)).reasons.sort(),
          ["类型、日期、运单号及金额相同", "票据图片相同", "发票号码相同", "支付流水号相同"].sort(),
        );
        assert(!(await a.rows()).some((r) => r.id === same.id || r.id === business.id));
      }
    };
    await inspect("pending");
    assert.equal((await a.post({ ...original, version: 1 })).id, id);
    await f.post({ id, version: 2, action: "reject", reason: "需要补正" });
    await inspect("rejected");
    assert.equal((await a.post(same)).id, same.id);
    assert(!(await findRow(f, id)).risks?.some((r) => r.id === same.id));
    assert(!(await findRow(f, same.id)).risks?.some((r) => r.id === id));
    const retry = { ...original, version: 3 };
    assert((await a.post(retry)).duplicate);
    assert.equal((await findRow(a, id)).version, 3);
    await f.post({ id: same.id, version: 1, action: "reject", reason: "测试退回" });
    assert.equal((await a.post(retry)).id, id);
    same.id = crypto.randomUUID();
    await inspect("pending");
    await f.post({ id, version: 4, action: "approve" });
    await inspect("approved");
    await f.post({ id, version: 5, action: "pay", paidConfirmed: true, payoutRef: id });
    await inspect("paid");
  },
});

Deno.test({
  name: "6.4 站内通知失败保留业务结果，自动补发一次，回执与换票历史隔离",
  ignore: Deno.env.get("CLAIM_RACE_TEST") !== "1",
  async fn() {
    const url = new URL(Deno.env.get("DATABASE_URL") ?? "");
    assert.equal(url.pathname, "/qa_claims");
    const driver = agent(), finance = agent(), other = agent();
    await Promise.all([driver.login("user"), finance.login("admin"), other.login("user2")]);
    const form = await newForm(driver, await receiptFor(driver));
    const { id } = form;
    assert.equal((await driver.post(form)).id, id);
    // A unique fixture and NOT VALID limit the fault to writes on this new test claim.
    const constraint = "test_notification_" + id.replaceAll("-", "");
    async function verify(action: string, version: number) {
      const request = {
        id,
        action,
        version,
        paidConfirmed: true,
        payoutRef: "  REF-" + id + "  ",
        reason: "测试退回",
      };
      await db().query(`alter table claim_inbox add constraint ${constraint}
        check (claim <> '${id}' or version <> ${version + 1}) not valid`);
      try {
        assert.equal((await finance.post(request)).delivered, false);
        const saved = await findRow(driver, id);
        assert.equal(
          saved.status,
          action === "pay" ? "paid" : action === "approve" ? "approved" : "rejected",
        );
        assert.equal(saved.history[0].delivered, false);
        assert.equal(saved.history[0].payoutRef, action === "pay" ? "REF-" + id : null);
        await driver.post({ id, version: saved.version, action: "read" });
      } finally {
        await db().query(`alter table claim_inbox drop constraint ${constraint}`);
      }
      await finance.post(request, 409);
      const deadline = Date.now() + 12000;
      while (!(await findRow(driver, id)).history[0].delivered) {
        assert(Date.now() < deadline, "补发超时");
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      const after = await findRow(driver, id);
      assert.equal(after.version, version + 1);
      assert.equal(after.history.filter((e) => e.action === action && !e.seen).length, 1);
    }
    try {
      assert(await db().queryOne("select id from claims where id=$1", [id]));
      await verify("reject", 1);
      const replacement = await receiptFor(driver);
      await driver.post({ ...form, version: 2, receipt: replacement });
      await verify("approve", 3);
      await verify("pay", 4);
      for (const viewer of [driver, finance]) {
        const row = await findRow(viewer, id);
        assert.equal(row.status, "paid");
        assert.equal(row.history[0].payoutRef, "REF-" + id);
        assert(row.history.slice(0, 2).every((h) => h.delivered));
        assert.deepEqual(row.history.map((h) => h.action), [
          "pay",
          "approve",
          "resubmit",
          "reject",
          "submit",
        ]);
        assert.equal(row.history[3].reason, "测试退回");
        assert.deepEqual(row.history.map((h) => h.snapshot.receipt), [
          replacement,
          replacement,
          replacement,
          form.receipt,
          form.receipt,
        ]);
        for (const receipt of [form.receipt, replacement]) {
          await viewer.call("attachments/" + receipt);
        }
      }
      assert(!(await other.rows()).some((row) => row.id === id));
      for (const receipt of [form.receipt, replacement]) {
        await other.call("attachments/" + receipt, undefined, 404);
      }
    } finally {
      await db().close();
    }
  },
});
