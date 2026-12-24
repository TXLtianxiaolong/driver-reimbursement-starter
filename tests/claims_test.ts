// 仅连接显式指定的本机测试服务，生成的验收单据保留以便复查。
const origin = Deno.env.get("CLAIMS_TEST_ORIGIN") ?? "";
Deno.test({
  name: "报销接口：提交、凭证权限、查重、审核、付款与重提",
  ignore: !origin,
  async fn() {
    if (!origin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error("需使用本机测试入口");
    function check(ok: unknown, what: string) {
      if (!ok) throw Error(what);
    }
    async function client(username: string) {
      let cookie = "";
      async function call(path: string, body?: unknown, expected: number | number[] = 200) {
        const file = body instanceof Uint8Array;
        const response = await fetch(origin + "/api/" + path, {
          headers: {
            origin,
            cookie,
            "content-type": file ? "image/png" : "application/json",
            "x-filename": "sample.png",
          },
          method: body === undefined ? "GET" : "POST",
          body: file ? new Uint8Array(body) : JSON.stringify(body),
        });
        const data = response.headers.get("content-type")?.includes("json")
          ? await response.json()
          : await response.bytes();
        if (!(Array.isArray(expected) ? expected : [expected]).includes(response.status)) {
          throw new Error(path + " " + response.status + " " + data.error);
        }
        if (response.headers.has("set-cookie")) {
          cookie = response.headers.get("set-cookie")!.split(";")[0];
        }
        return data;
      }
      if (username) await call("session/login", { username, password: username + "-local" });
      return call;
    }
    const driver = await client("user"),
      other = await client("user2"),
      finance = await client("admin"),
      anon = await client("");
    await anon("finance/claims", undefined, 401);
    await driver("finance/claims", undefined, 403);
    const png = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      ),
      (s) => s.charCodeAt(0),
    );
    const upload = async () => (await driver("attachments", png, 201)).id;
    const files = [await upload(), await upload()];
    const privateId = await upload();
    const key = () => crypto.randomUUID();
    const base = {
      claimant: "林师傅",
      spent: "2026-12-20",
      waybill: key(),
      files,
      category: "高速费",
      amount: "180",
      key: key(),
    };
    const no = {
      ...base,
      category: "停车费",
      amount: "20",
      noReceipt: true,
      missing: "路边停车只收现金",
      files: [],
      key: key(),
    };
    await other("claims", base, 400);
    await driver("claims", { ...no, missing: " " }, 400);
    const toll = await driver("claims", base, 201);
    const path = "claims/" + toll.id;
    check((await driver(path)).files.length === 2, "图片数");
    await other(path, undefined, 404);
    await other(path + "/attachments/" + files[0], undefined, 404);
    await finance("attachments/" + files[0], undefined, 404);
    await finance(path + "/attachments/" + privateId, undefined, 404);
    check((await finance(path + "/attachments/" + files[0])).length === png.length, "财务预览");
    await driver(path + "/approve", {}, 403);
    await finance(path + "/mark-paid", { confirmed: true }, 409);
    const parking = await driver("claims", no, 201);
    const fuel = await driver("claims", {
      ...base,
      category: "油费/电费",
      amount: "300",
      key: key(),
    }, 201);
    const reject = "claims/" + parking.id + "/reject";
    await finance(reject, { reason: " " }, 400);
    await finance(reject, { reason: "补充停车地点" });
    await other("claims", { ...no, source: parking.id, key: key() }, 404);
    const again = await driver("claims", {
      ...no,
      missing: "北门路边停车只收现金",
      source: parking.id,
      key: key(),
    }, 201);
    check((await driver("claims/" + again.id)).source === parking.id, "关联原单");
    for (const claim of [toll, fuel]) {
      const url = "claims/" + claim.id;
      await finance(url + "/approve", {});
      await finance(url + "/mark-paid", {}, 400);
      await finance(url + "/mark-paid", { confirmed: true });
      await finance(url + "/mark-paid", { confirmed: true }, 409);
      const item = await driver(url);
      check(item.events.length === 3 && item.status === "paid", "登记付款");
    }
    const selected = (await driver("claims")).filter((r: { waybill: string }) =>
      r.waybill === base.waybill
    );
    check(
      selected.length === 4 &&
        selected.filter((r: { status: string }) => r.status === "paid").reduce(
            (sum: number, r: { cents: string }) => sum + Number(r.cents),
            0,
          ) === 48000,
      "四单与480元",
    );
    check(
      (await driver("claims", { ...base, key: key(), amount: "180.00" }, 409)).duplicate ===
        toll.id,
      "已付查重",
    );
    check((await driver("claims", base)).id === toll.id, "同键重试");
    await driver("claims", { ...base, amount: "181" }, 409);
    await other("claims", no, 201);
    const free = { ...no, waybill: "", key: key() };
    const first = await driver("claims", free, 201);
    check((await driver("claims", free)).id === first.id, "无运单重试");
    await driver("claims", { ...free, key: key() }, 201);
    const race = { ...base, waybill: key() };
    const responses = await Promise.allSettled(
      [1, 2].map(() => driver("claims", { ...race, key: key() }, 201)),
    );
    const win = responses.find((r) => r.status === "fulfilled");
    check(
      win && responses.some((r) => r.status === "rejected" && String(r.reason).includes("409")),
      "并发查重",
    );
    if (!win) throw Error();
    const id = win.value.id;
    const actions = await Promise.allSettled(
      ["approve", "reject"].map((a) => finance("claims/" + id + "/" + a, { reason: "资料不清" })),
    );
    check(
      actions.some((r) => r.status === "fulfilled") &&
        actions.some((r) => r.status === "rejected" && String(r.reason).includes("409")),
      "并发审批",
    );
    check((await driver("claims/" + id)).events.length === 2, "审核一次");
    const trip = key();
    for (
      const category of ["高速费", "停车费", "油费/电费", "维修费", "住宿费", "餐费", "其他费用"]
    ) {
      await driver("claims", {
        ...no,
        category,
        purpose: "运输途中支出",
        waybill: trip,
        key: key(),
      }, 201);
    }
    const queue = await finance("finance/claims?status=pending");
    check(
      queue.filter((r: { waybill: string; missing: string }) =>
        r.waybill === trip && r.missing === no.missing
      ).length === 7,
      "七类独立无票单",
    );
    const concurrent = { ...free, key: key() };
    const results = await Promise.all([1, 2].map(() => driver("claims", concurrent, [200, 201])));
    // 响应顺序不固定，再次重试必须仍然命中原单。
    const retried = await driver("claims", concurrent);
    check(results.every((r) => r.id === retried.id), "并发重试返回同一单");
    const original = await driver("claims", { ...base, key: key(), waybill: key() }, 201);
    await finance("claims/" + original.id + "/reject", { reason: "金额需修正" });
    const revised = await driver("claims", {
      ...base,
      source: original.id,
      amount: "181",
      key: key(),
    }, 201);
    check(
      (await driver("claims/" + revised.id)).files[0] === files[0] &&
        (await driver("claims/" + original.id)).cents === "18000",
      "原票重提",
    );
  },
});
