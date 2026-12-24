// Run only against the dedicated QA service described in README.md.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { chromium } from "playwright-core";
const base = "http://127.0.0.1:8118";
const browser = await chromium.launch({ channel: "msedge" });
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(6000);
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  const records = async () => {
    const res = await p.request.get(base + "/api/claims");
    assert(res.ok());
    return res.json();
  };
  const message = p.getByLabel("费用消息");
  const amount = p.locator(".grid input").first();
  const send = async (text) => {
    await message.fill(text);
    await click("发送");
    await p.locator("fieldset:not([disabled])").waitFor();
  };
  const receipt = () =>
    p.getByLabel("发送票据").setInputFiles({
      name: "qa.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    });
  // Use a deterministic OCR response. Upload, session, duplicate checks and writes use real endpoints.
  await p.route(
    "**/api/recognition/image",
    (route) => route.fulfill({ json: { result: { amount: "25.00", kind: "停车费" } } }),
  );
  await p.route("**/api/recognition/text", (route) => route.fulfill({ json: { result: null } }));
  await p.goto(base);
  await p.locator("[name=username]").fill("user");
  await p.locator("[name=password]").fill("user-local");
  await click("登录");
  const start = () => p.getByRole("button", { name: /新建报销/ }).click();
  await start();
  const initial = (await records()).length;
  const mixed = "今天油费100元，停车费12元，粤B12345，运单号YD01";
  await send(mixed);
  await p.getByText(/请分开提交/).waitFor();
  assert.equal(await message.inputValue(), mixed);
  assert.equal(await amount.inputValue(), "");
  assert.equal(await p.locator(".choices .active").count(), 0);
  assert(await p.locator(".wide").isDisabled());
  assert.equal((await records()).length, initial);
  await send("今天运单号123 25元 停车费 粤B12345");
  assert.equal(await amount.inputValue(), "25");
  assert.equal(await p.locator(".grid input").nth(3).inputValue(), "123");
  assert(await p.locator(".wide").isDisabled());
  await receipt();
  await p.locator(".thumb").waitFor();
  await click("确认提交");
  await p.locator(".notice").waitFor();
  if (await p.getByText("仍然提交").isVisible()) await click("仍然提交");
  await p.getByText(/报销单已保存/).waitFor();
  const rows = await records();
  assert.equal(rows.length, initial + 1);
  assert.equal(rows[0].amount, "25.00");
  assert.equal(rows[0].waybill, "123");
  assert.equal(rows[0].kind, "停车费");
  await start();
  await send("今天运单号123 25元 停车费 粤B12345");
  await amount.fill("26");
  await receipt();
  await p.getByText(/金额不一致/).waitFor();
  assert.equal(await amount.inputValue(), "26");
  assert(await p.locator(".wide").isDisabled());
  await amount.fill("25");
  await click("已核对，使用表单内容");
  const supplement = p.getByLabel("补充凭证", { exact: true });
  const photos = await Promise.all(["#105a54", "#3d456a"].map(async (color) => ({
    name: color.slice(1) + ".png",
    mimeType: "image/png",
    buffer: Buffer.from(
      await p.evaluate((fill) => {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = fill;
        ctx.fillRect(0, 0, 300, 150);
        return canvas.toDataURL().split(",")[1];
      }, color),
      "base64",
    ),
  })));
  await supplement.setInputFiles([...photos, photos[0]]);
  await p.getByText(/每单最多 3 张/).waitFor();
  await supplement.setInputFiles(photos);
  await p.getByAltText("补充凭证 2").waitFor();
  assert.equal(await p.locator(".thumb").count(), 3);
  const plate = p.locator(".grid input").nth(2);
  await plate.fill("粤B99999");
  await click("确认提交");
  await p.getByText(/不匹配/).waitFor();
  assert.equal((await records()).length, initial + 1);
  await plate.fill("粤B12345");
  await click("确认提交");
  await click("返回核对");
  assert.equal((await records()).length, initial + 1);
  assert.equal(await amount.inputValue(), "25");
  await click("确认提交");
  await click("仍然提交");
  await p.getByText(/报销单已保存/).waitFor();
  const final = await records();
  assert.equal(final.length, initial + 2);
  assert.equal(final[0].amount, "25.00");
  const target = final[0];
  assert.equal(target.extraReceipts.length, 2);
  const finance = await browser.newPage();
  finance.setDefaultTimeout(8000);
  await finance.goto(base);
  await finance.fill("[name=username]", "admin");
  await finance.fill("[name=password]", "admin-local");
  await finance.getByRole("button", { name: "登录" }).click();
  await finance.locator(".tabs").waitFor();
  await finance.locator(`button.columns[data-claim="${target.id}"]`).click();
  await finance.locator(".form").getByText(target.id, { exact: true }).waitFor();
  await finance.getByRole("button", { name: "审核通过", exact: true }).evaluate((el) =>
    el.scrollIntoView()
  );
  await finance.waitForFunction(() =>
    document.querySelectorAll(".split img.receipt").length === 3 &&
    [...document.querySelectorAll(".split img.receipt")].every((el) => el.naturalWidth > 0)
  );
  const reject = finance.getByRole("button", { name: "审核不通过", exact: true });
  await reject.click();
  await finance.getByText("请填写拒绝原因", { exact: true }).waitFor();
  const reason = "请补正金额 " + target.id.slice(0, 10);
  await finance.locator("textarea").fill(reason);
  await reject.click();
  await finance.getByText(/已通知司机/).waitFor();
  await p.reload();
  await p.getByRole("button", { name: /^消息/ }).click();
  await p.locator("button.item").filter({ hasText: reason }).click();
  await click("修改并重提");
  assert.equal(await p.locator(".thumb").count(), 3);
  await p.getByRole("button", { name: "移除", exact: true }).last().click();
  await amount.fill("25.50");
  await click("重新提交");
  await p.getByText("仍然提交").click();
  await p.getByText(/报销单已保存/).waitFor();
  const updated = await records();
  assert.equal(updated.length, initial + 2);
  const row = updated.find((r) => r.id === target.id);
  assert.equal(row.amount, "25.50");
  assert.equal(row.status, "pending");
  assert.equal(row.extraReceipts.length, 1);
  assert.deepEqual(row.history[1].snapshot.extraReceipts, target.extraReceipts);
  console.log("8.1/8.2 三张凭证、超限阻断、台账校验、原件预览及换票历史通过");
  assert.deepEqual(row.history.map((h) => h.action), ["resubmit", "reject", "submit"]);
  console.log("8.5 拒绝原因必填、司机收到原因、原单修改重提通过");
  console.log("通过：多笔拦截、修正重发、缺项阻断、25元入库、冲突确认、查重返回与继续提交");
} finally {
  await browser.close();
}
