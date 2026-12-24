// Run only through local/verify_claims.ts --ui against the disposable database.
assertTestOrigin();
function assertTestOrigin() {
  if (
    !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(process.argv[2]) ||
    process.env.CLAIMS_TEST_ORIGIN !== process.argv[2]
  ) throw Error("请使用 verify_claims.ts --ui");
}
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const png = {
  name: "test.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  ),
};
const button = (p, name) => p.getByRole("button", { name, exact: true });
const row = (p) => p.getByRole("button", { name: /UI999/ });
const dialog = (p) => p.getByRole("dialog");
async function main() {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const login = async (name, width) => {
      const p = await browser.newPage({ viewport: { width, height: 850 } });
      p.setDefaultTimeout(4500);
      await p.goto(process.argv[2]);
      await p.locator('[name="username"]').fill(name);
      await p.locator('[name="password"]').fill(name + "-local");
      await button(p, "登录").click();
      await button(p, "退出").waitFor();
      return p;
    };
    const driver = await login("user", 375), finance = await login("admin", 1440);
    const f = dialog(finance), d = dialog(driver);
    const grid = finance.locator("button.grid");
    await grid.first().waitFor();
    await finance.getByLabel("司机", { exact: true }).selectOption("user2");
    await finance.getByLabel("费用类型", { exact: true }).selectOption("油费");
    const start = finance.getByLabel("开始日期"), end = finance.getByLabel("结束日期");
    await start.fill("2026-12-01");
    await end.fill("2026-12-01");
    assert.equal(await grid.count(), 1);
    assert.match(await grid.innerText(), /油费/);
    await start.fill("2026-12-02");
    await end.fill("2026-12-03");
    assert.equal(await grid.count(), 0);
    await start.fill("2026-11-01");
    await end.fill("2026-11-30");
    assert.equal(await grid.count(), 0);
    await finance.reload();
    console.log("PASS 财务组合筛选与日期上下界");
    const submit = button(driver, "确认提交");
    await driver.getByLabel("费用描述").fill("2026年12月18日 停车费24元 车牌沪A12345 运单号UI999");
    await button(driver, "发送").click();
    await driver.getByText(/已填入/).waitFor();
    assert(await submit.isDisabled());
    await driver.getByLabel(/金额/).fill("25");
    await driver.locator("input[type=file]").setInputFiles(png);
    await driver.getByText("已上传票据").waitFor();
    await submit.click();
    await row(driver).click();
    await d.getByLabel(/金额/).fill("26");
    await d.locator("input[type=file]").setInputFiles(png);
    await d.getByText("恢复原图").waitFor();
    await button(d, "保存修改").click();
    await d.waitFor({ state: "hidden" });
    await finance.reload();
    await row(finance).click();
    await button(f, "退回并发送").click();
    await f.getByText("请填写拒绝原因").waitFor();
    await f.getByLabel(/退回原因/).fill("缺少停车时段");
    for (const label of ["入场时间", "出场时间", "更换票据照片"]) await f.getByLabel(label).check();
    await button(f, "＋ 新建补充要求").click();
    await f.getByLabel("补充问题1").fill("停车地点");
    await button(f, "退回并发送").click();
    await f.waitFor({ state: "hidden" });
    const stage = async (s) => {
      await finance.reload();
      await finance.locator(".stats button").filter({ hasText: s }).click();
      await row(finance).waitFor();
    };
    await stage("审核未通过");
    await driver.reload();
    await driver.getByRole("button", { name: /消息/ }).click();
    await driver.getByRole("button", { name: /缺少停车时段/ }).click();
    assert.equal(await d.getByText(/报销助手/).count(), 0);
    const resend = button(d, "修改并重新提交");
    assert(await resend.isDisabled());
    await d.getByPlaceholder("填写回复").fill("北门");
    await d.locator("input[type=file]").setInputFiles(png);
    await d.getByText("恢复原图").waitFor();
    const times = d.locator("input[type=datetime-local]");
    await times.first().fill("0001-02-18T02:01");
    await d.getByRole("status").filter({ hasText: /0001/ }).waitFor();
    await times.first().fill("2026-12-18T09:00");
    await times.last().fill("2026-12-18T08:00");
    assert(await resend.isDisabled());
    await times.last().fill("2026-12-18T12:03");
    await resend.click();
    await d.waitFor({ state: "hidden" });
    console.log("PASS 手机录入、修改、退回、换票、日期纠错、原单重提");
    await stage("待审核");
    await row(finance).click();
    await f.getByText(/停车地点 · 北门/).first().waitFor();
    await button(f, "审核通过").click();
    await f.waitFor({ state: "hidden" });
    await stage("待付款");
    await row(finance).click();
    const payment = finance.getByRole("dialog", { name: "确认标记已付款？" });
    await button(f, "标记已付款").click();
    await payment.waitFor();
    assert.match(await payment.innerText(), /¥26\.00/);
    assert.match(await payment.innerText(), /UI999/);
    await button(payment, "取消").click();
    await payment.waitFor({ state: "hidden" });
    await button(f, "标记已付款").click();
    await finance.keyboard.press("Escape");
    await payment.waitFor({ state: "hidden" });
    await button(f, "标记已付款").click();
    await button(payment, "确认标记已付款").click();
    await f.waitFor({ state: "hidden" });
    await stage("已付款");
    await driver.reload();
    await driver.getByRole("button", { name: /消息/ }).click();
    for (const state of ["审核通过", "已付款"]) {
      await driver.getByRole("button", { name: new RegExp(state + ".*UI999") }).waitFor();
    }
    await button(driver, "我的记录").click();
    await row(driver).click();
    assert.equal(await button(d, "更换图片").count(), 0);
    await button(d, "关闭 ×").click();
    await button(driver, "新建报销").click();
    await driver.getByLabel("费用描述").fill("2026年12月18日 停车费26元 车牌沪A12345 运单号UI999");
    await button(driver, "发送").click();
    await driver.getByText(/已填入/).waitFor();
    await driver.locator("input[type=file]").setInputFiles(png);
    await driver.getByText("已上传票据").waitFor();
    for (const proceed of [false, true]) {
      const handled = driver.waitForEvent("dialog").then(async (alert) => {
        assert.match(alert.message(), /重复/);
        if (proceed) await alert.accept();
        else await alert.dismiss();
      });
      await submit.click();
      await handled;
      if (!proceed) await submit.waitFor();
    }
    await row(driver).nth(1).waitFor();
    assert.equal(await row(driver).count(), 2);
    console.log("PASS 重复取消与继续");
    console.log("PASS 审核、四态列表、付款登记、站内通知、只读详情");
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
