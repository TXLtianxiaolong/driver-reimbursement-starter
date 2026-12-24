// Requires the isolated 8118 server. The two pages have separate cookie stores.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
const base = "http://127.0.0.1:8118";
const browser = await chromium.launch({ channel: "msedge" });
const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
async function login(username) {
  const p = await browser.newPage({
    viewport: { width: username === "user" ? 390 : 1280, height: 860 },
  });
  p.setDefaultTimeout(8000);
  await p.goto(base);
  await p.fill("[name=username]", username);
  await p.fill("[name=password]", username + "-local");
  await click(p, "登录");
  await p.locator(".tabs").waitFor();
  return p;
}
async function submit(p, name, expected) {
  const res = p.waitForResponse((r) =>
    r.url() === base + "/api/claims" && r.request().method() === "POST"
  );
  await click(p, name);
  assert.equal((await res).status(), expected);
}
async function checkFilters(page, row) {
  const selects = page.locator(".filters select");
  const date = page.locator('.filters input[type="date"]');
  const item = page.locator(`button.columns[data-claim="${row.id}"]`);
  await selects.nth(0).selectOption(row.owner);
  await selects.nth(1).selectOption(row.kind);
  await date.fill(row.day);
  await selects.nth(2).selectOption("submitted");
  assert.notEqual(row.submittedDay, row.day);
  await item.waitFor({ state: "detached" });
  await date.fill(row.submittedDay);
  await item.waitFor();
  assert((await item.innerText()).includes(row.submittedDay));
  await selects.nth(2).selectOption("expense");
  await date.fill(row.day);
  await item.waitFor();
  const rows = await (await page.request.get(base + "/api/claims")).json();
  const matches = rows.filter((r) =>
    r.owner === row.owner && r.kind === row.kind && r.day === row.day && r.status === "approved"
  );
  assert.equal(await page.locator("button.columns").count(), matches.length);
  await date.fill("2001-02-03");
  await item.waitFor({ state: "detached" });
  await date.fill(row.day);
  await selects.nth(1).selectOption("停车费");
  assert.equal(await item.count(), 0);
  await selects.nth(1).selectOption(row.kind);
  await selects.nth(0).selectOption({ label: "第二位测试用户" });
  assert.equal(await item.count(), 0);
  await click(page, "重置");
  await item.waitFor();
  console.log("司机、类型、日期组合筛选及重置通过");
}
async function checkPayable(page, risksOnly = false) {
  const rows = await (await page.request.get(base + "/api/claims")).json();
  const due = rows.filter((r) => r.status === "approved" && (!risksOnly || r.risks?.length));
  const cents = due.reduce((sum, r) => sum + Number(r.amount.replace(".", "")), 0);
  const total = (cents / 100).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  await page.locator(".payable-summary strong").filter({ hasText: "合计 ¥" + total }).waitFor();
  assert.equal(await page.locator(".tabs .active b").innerText(), String(due.length));
  assert.equal(await page.locator("button.columns").count(), due.length);
  assert.equal(await page.locator(".payable-summary strong").innerText(), "合计 ¥" + total);
}
try {
  const [driver, finance] = await Promise.all([login("user"), login("admin")]);
  for (const driverFirst of [true, false]) {
    const id = crypto.randomUUID(), waybill = "YD0123";
    const used = new Set(
      (await (await driver.request.get(base + "/api/claims")).json()).map((r) => r.day),
    );
    let n = 1, day;
    do {
      day = new Date(Date.UTC(2005, 0, n++)).toISOString().slice(0, 10);
    } while (used.has(day));
    const png = async () =>
      Buffer.from(
        await driver.evaluate((color) => {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 64;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 64, 64);
          return canvas.toDataURL().split(",")[1];
        }, "#" + crypto.randomUUID().slice(0, 6)),
        "base64",
      );
    const receipt = await driver.request.post(base + "/api/attachments", {
      headers: { origin: base, "content-type": "image/png", "x-filename": "A.png" },
      data: await png(),
    });
    assert(receipt.ok());
    const ticketA = (await receipt.json()).id;
    const res = await driver.request.post(base + "/api/claims", {
      headers: { origin: base },
      data: {
        id,
        version: 0,
        action: "save",
        receipt: ticketA,
        day,
        kind: "油费",
        amount: "27.50",
        plate: "粤B12345",
        waybill,
      },
    });
    assert.equal((await res.json()).id, id);
    await Promise.all([driver.reload(), finance.reload()]);
    await driver.locator(`button.item[data-claim="${id}"]`).click();
    await click(driver, "修改报销单");
    await driver.locator(".grid input").first().fill("39.25");
    await driver.getByLabel("发送票据").setInputFiles({
      name: "B.png",
      mimeType: "image/png",
      buffer: await png(),
    });
    await driver.locator(`fieldset:not([disabled]) .thumb[src]:not([src$="${ticketA}"])`).waitFor();
    const ticketB = await driver.locator(".thumb").getAttribute("src");
    assert(!ticketB.endsWith(ticketA));
    await finance.locator(`button.columns[data-claim="${id}"]`).click();
    assert((await finance.getByAltText("票据原件").getAttribute("src")).endsWith(ticketA));
    if (driverFirst) {
      await finance.locator("textarea").fill("仅适用旧票据");
      await submit(driver, "保存修改", 200);
      await submit(finance, "审核通过", 409);
      await click(finance, "查看最新版本");
      assert.equal(await finance.getByAltText("票据原件").getAttribute("src"), ticketB);
      assert.equal(await finance.locator("textarea").inputValue(), "");
      await submit(finance, "审核通过", 200);
    } else {
      await submit(finance, "审核通过", 200);
      await submit(driver, "保存修改", 409);
      await click(driver, "查看最新版本");
      assert((await driver.getByAltText("票据原件").getAttribute("src")).endsWith(ticketA));
      assert.equal(await driver.locator(".badge").innerText(), "待付款");
      assert.equal(await driver.getByText("修改报销单").count(), 0);
    }
    const rows = await (await driver.request.get(base + "/api/claims")).json();
    const row = rows.find((r) => r.id === id);
    assert.equal(row.status, "approved");
    assert.equal(row.amount, driverFirst ? "39.25" : "27.50");
    assert.equal(row.history.length, driverFirst ? 3 : 2);
    await finance.locator(".tabs button").filter({ hasText: "待付款" }).click();
    await checkPayable(finance);
    await checkFilters(finance, row);
    await finance.locator(".risk-switch").click();
    await checkPayable(finance, true);
    await finance.locator(".risk-switch").click();
    await finance.locator(`button.columns[data-claim="${id}"]`).click();
    assert(await finance.getByText("标记已付款", { exact: true }).isDisabled());
    await finance.getByLabel("付款回执编号").fill("REF-" + id);
    await finance.getByRole("checkbox").check();
    const modal = finance.getByRole("dialog");
    for (const cancel of ["取消", "Escape", "确认"]) {
      await click(finance, "标记已付款");
      await modal.waitFor();
      const info = await modal.innerText();
      assert(info.includes("REF-" + id));
      assert(info.includes(waybill) && info.includes(row.name) && info.includes(row.amount));
      assert(await modal.getByText("取消").evaluate((el) => el === document.activeElement));
      if (cancel === "取消") await click(finance, "取消");
      else if (cancel === "Escape") await finance.keyboard.press("Escape");
      else {
        if (!driverFirst) {
          const other = await finance.request.post(base + "/api/claims", {
            headers: { origin: base },
            data: {
              id,
              version: row.version,
              action: "pay",
              paidConfirmed: true,
              payoutRef: "REF-" + id,
            },
          });
          assert(other.ok());
        }
        await submit(finance, "确认登记已付款", driverFirst ? 200 : 409);
        if (!driverFirst) await click(finance, "查看最新版本");
      }
      const saved = (await (await driver.request.get(base + "/api/claims")).json()).find((r) =>
        r.id === id
      );
      assert.equal(saved.status, cancel === "确认" ? "paid" : "approved");
      if (cancel === "确认") assert.equal(saved.history[0].payoutRef, "REF-" + id);
      assert.equal(
        saved.history.filter((h) => h.action === "pay").length,
        cancel === "确认" ? 1 : 0,
      );
    }
    if (!driverFirst) await click(finance, "返回列表");
    await checkPayable(finance);
    await driver.reload();
    await driver.getByRole("button", { name: /^消息/ }).click();
    const messages = driver.locator(`button.item[data-claim="${id}"]`);
    await messages.filter({ hasText: "已付款" }).waitFor();
    assert.equal(await messages.count(), 2);
    assert.equal(await messages.filter({ hasText: "审核通过" }).count(), 1);
    await messages.filter({ hasText: "已付款" }).click();
    await driver.locator(".history summary").first().click();
    await driver.getByText("付款回执编号 · REF-" + id, { exact: true }).waitFor();
    console.log("8.6 司机消息中通过、付款各一条，付款回执可追溯");
    console.log("待付款合计、筛选和登记后扣减通过");
    console.log("取消、Esc、" + (driverFirst ? "确认登记" : "旧版本重复登记拦截") + " 通过");
    console.log(
      driverFirst
        ? "换票先保存，财务重新查看票据 B 后通过"
        : "财务先通过，司机重新查看已审核票据 A",
      "通过",
    );
  }
} finally {
  await browser.close();
}
