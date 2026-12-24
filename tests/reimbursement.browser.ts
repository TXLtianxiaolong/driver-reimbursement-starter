// End-to-end browser regression for manual and chat reimbursement flows.
// Uses real PostgreSQL (isolated random schema), a real local server process,
// real HTTP APIs and real generated receipt images. No business API mocks.
//
// Usage:
//   deno task build
//   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres?sslmode=disable \
//     deno run -A tests/reimbursement.browser.ts
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import sharp from "sharp";
import { db } from "../local/db.ts";

const baseDatabaseUrl = new URL(
  Deno.env.get("TEST_DATABASE_URL") ?? "postgres://postgres@127.0.0.1:5432/postgres?sslmode=disable",
);
const schema = "e2e_" + crypto.randomUUID().replaceAll("-", "");
const appUrl = new URL(baseDatabaseUrl.href);
appUrl.searchParams.set("options", `--search_path=${schema}`);
Deno.env.set("DATABASE_URL", appUrl.href);

const screenshotDir = Deno.env.get("E2E_SCREENSHOT_DIR") ??
  new URL("../test-results/stage56/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
await Deno.mkdir(screenshotDir, { recursive: true });

const uploadsDir = await Deno.makeTempDir({ prefix: "reimb-e2e-uploads-" });
const fixturesDir = await Deno.makeTempDir({ prefix: "reimb-e2e-fixtures-" });

const socket = Deno.listen({ hostname: "127.0.0.1", port: 0 });
const port = (socket.addr as Deno.NetAddr).port;
socket.close();
const origin = `http://127.0.0.1:${port}`;

const sql = (query: string, args: unknown[] = []) => db().query(query, args);
const pageErrors: string[] = [];
const llmRequests: string[] = [];
const savedScreenshots: string[] = [];

let serverProcess: Deno.ChildProcess | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

async function createReceipt(name: string, title: string, amount: string, extra: string, format: "png" | "jpeg") {
  const path = `${fixturesDir}/${name}`;
  const bars = Array.from({ length: 48 }, (_, index) =>
    `<rect x="${90 + index * 12}" y="980" width="${index % 3 === 0 ? 7 : 4}" height="90" fill="#111"/>`,
  ).join("");
  const svg = `<svg width="800" height="1200" xmlns="http://www.w3.org/2000/svg">
    <rect width="800" height="1200" fill="#ffffff"/>
    <rect x="40" y="40" width="720" height="1120" fill="none" stroke="#2b6b60" stroke-width="6"/>
    <text x="400" y="140" font-size="44" text-anchor="middle" font-family="sans-serif" fill="#123">${title}</text>
    <text x="400" y="220" font-size="30" text-anchor="middle" font-family="sans-serif" fill="#555">高速公路通行费电子小票</text>
    <line x1="90" y1="270" x2="710" y2="270" stroke="#999" stroke-width="2" stroke-dasharray="8 8"/>
    <text x="100" y="350" font-size="34" font-family="sans-serif" fill="#222">金额：${amount} 元</text>
    <text x="100" y="430" font-size="28" font-family="sans-serif" fill="#222">日期：2026-12-20</text>
    <text x="100" y="490" font-size="28" font-family="sans-serif" fill="#222">车牌：沪A12345</text>
    <text x="100" y="550" font-size="28" font-family="sans-serif" fill="#222">运单：SH0001</text>
    <text x="100" y="650" font-size="32" font-family="sans-serif" fill="#b4233a">${extra}</text>
    <rect x="100" y="700" width="600" height="180" fill="#eef6f4"/>
    <text x="400" y="800" font-size="30" text-anchor="middle" font-family="sans-serif" fill="#136759">已垫付 · 报销凭证</text>
    ${bars}
  </svg>`;
  const pipeline = sharp(Buffer.from(svg)).resize(800, 1200);
  if (format === "png") await pipeline.png().toFile(path);
  else await pipeline.jpeg({ quality: 90 }).toFile(path);
  return path;
}

// Only the external model is simulated. Exercise the real model client and both recognition routes.
let visionUnavailable=false;
const provider = Deno.serve({hostname:"127.0.0.1",port:0,onListen:()=>{}},async request=>{
  const {model,messages}=await request.json();
  if(visionUnavailable && model==="image")return new Response(null,{status:503});
  const common={expenseDate:"2026-12-20",plateNumber:"沪A12345",shipmentNumber:"SH0001"};
  const items=model==="image" ? [{...common,expenseType:"高速费",amount:"85.00"}]
    : [{...common,expenseType:"高速费",amount:80},{...common,expenseType:"油费",amount:300}];
  const content=JSON.stringify(messages).includes("无法识别")?{}:{items};
  return Response.json({choices:[{message:{content:JSON.stringify(content)}}]});
});

async function startServer() {
  serverProcess = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--allow-env",
      "--allow-read",
      "--allow-write",
      "--allow-net",
      "--allow-ffi",
      "local/server.ts",
    ],
    cwd: new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
    env: {
      APP_PORT: String(port),
      APP_UPLOAD_DIR: uploadsDir,
      APP_SEED_SECOND_USER: "1",
      DATABASE_URL: appUrl.href,
      LLM_API_KEY: "fixture",
      LLM_BASE_URL: "http://127.0.0.1:"+provider.addr.port+"/v1",
      LLM_TEXT_MODEL: "text",
      LLM_VISION_MODEL: "image",
    },
    stdout: "inherit",
    stderr: "inherit",
  }).spawn();
  for (let attempt = 0; attempt < 100; attempt++) {
    const response = await fetch(`${origin}/api/session`).catch(() => null);
    if (response) {
      await response.body?.cancel();
      return;
    }
    await wait(150);
  }
  throw new Error("测试服务启动超时");
}

async function stopServer() {
  if (serverProcess) {
    serverProcess.kill("SIGTERM");
    await serverProcess.status;
    serverProcess = undefined;
  }
}

function watchPage(page: Page, label: string) {
  page.on("pageerror", (error) => pageErrors.push(`${label}: ${error.message}`));
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/recognition")) {
      llmRequests.push(request.url());
    }
  });
}

async function login(context: BrowserContext, username: string, password: string, expectedHeading: string) {
  const page = await context.newPage();
  watchPage(page, username);
  await page.goto(origin);
  await page.getByLabel("用户名").fill(username);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.getByRole("heading", { name: expectedHeading }).waitFor({ timeout: 20_000 });
  return page;
}

async function shot(page: Page, name: string, fullPage = true) {
  const path = `${screenshotDir}/${name}`;
  await page.screenshot({ path, fullPage });
  savedScreenshots.push(path);
  console.log(`  [截图] ${name}`);
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - globalThis.innerWidth);
  assert.ok(overflow <= 1, `${label} 出现横向滚动：超出 ${overflow}px`);
}

async function assertLoadedImages(scope: ReturnType<Page["locator"]>, expectedWidth?: number) {
  await scope.first().waitFor({ timeout: 15_000 });
  const count = await scope.count();
  assert.ok(count >= 1, "至少应有一张图片");
  for (let i = 0; i < count; i++) {
    const image = scope.nth(i);
    await image.evaluate((img: HTMLImageElement) =>
      img.complete ? Promise.resolve() : new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error("图片加载失败"));
      }),
    );
    const naturalWidth = await image.evaluate((img: HTMLImageElement) => img.naturalWidth);
    assert.ok(naturalWidth > 0, "图片 naturalWidth 必须大于 0");
    if (expectedWidth) assert.equal(naturalWidth, expectedWidth);
  }
}

async function uploadPhoto(page: Page, path: string, expectedCount: number) {
  await page.locator('input[name="photos"]').setInputFiles(path);
  await page.locator(".editable-photos .photo-card").nth(expectedCount - 1).waitFor({ timeout: 20_000 });
  assert.equal(await page.locator(".editable-photos .photo-card").count(), expectedCount);
  await page.getByText(`已选 ${expectedCount}/5 张`).waitFor();
}

async function fillPaymentForm(
  page: Page,
  fields: {
    expenseType: string;
    amount: string;
    expenseDate: string;
    plateNumber: string;
    shipmentNumber?: string;
    noShipment?: boolean;
    paymentMethod?: string;
    payeeName: string;
    payeeAccount: string;
  },
) {
  await page.locator('select[name="expenseType"]').selectOption(fields.expenseType);
  await page.locator('input[name="amount"]').fill(fields.amount);
  await page.locator('input[name="expenseDate"]').fill(fields.expenseDate);
  await page.locator('input[name="plateNumber"]').fill(fields.plateNumber);
  if (fields.noShipment) {
    if (!await page.locator('input[name="noShipment"]').isChecked()) {
      await page.locator('input[name="noShipment"]').check();
    }
  } else {
    if (await page.locator('input[name="noShipment"]').isChecked()) {
      await page.locator('input[name="noShipment"]').uncheck();
    }
    await page.locator('input[name="shipmentNumber"]').fill(fields.shipmentNumber ?? "");
  }
  if (fields.paymentMethod) {
    await page.locator('select[name="paymentMethod"]').selectOption(fields.paymentMethod);
  }
  await page.locator('input[name="payeeName"]').fill(fields.payeeName);
  await page.locator('input[name="payeeAccount"]').fill(fields.payeeAccount);
}

async function run() {
  const build = new Deno.Command(Deno.execPath(), {
    args: ["task", "build"],
    cwd: new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
    stdout: "inherit",
    stderr: "inherit",
  }).spawn();
  assert.equal((await build.status).code, 0, "前端构建失败");

  const tollA1 = await createReceipt("toll-a1.jpg", "高速通行费票据", "85.00", "原始小票 A1", "jpeg");
  const tollA2 = await createReceipt("toll-a2.jpg", "高速通行费票据", "85.00", "另一张小票 A2", "jpeg");
  const tollA3 = await createReceipt("toll-a3-clear.jpg", "高速通行费票据", "85.00", "重拍清晰版 A3", "jpeg");
  const parkingA = await createReceipt("parking-a.jpg", "停车场收费小票", "40.00", "停车缴费凭证", "jpeg");
  const fuelB1 = await createReceipt("fuel-b1.png", "加油站发票", "300.00", "司机B加油发票", "png");
  const parkingB = await createReceipt("parking-b.jpg", "道路停车票据", "15.00", "无运单停车费", "jpeg");

  await startServer();
  browser = await chromium.launch({ headless: true });

  const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
  const driverAContext = await browser.newContext(mobile);
  const driverBContext = await browser.newContext(mobile);
  const financeContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });

  console.log("1. 司机A/B 与 财务 分别登录独立会话");
  const driverA = await login(driverAContext, "user", "user-local", "我的报销");
  const driverB = await login(driverBContext, "user2", "user2-local", "我的报销");
  const finance = await login(financeContext, "admin", "admin-local", "财务报销审核");

  console.log("2. 必填缺失返回服务端字段错误且不落库；运单互斥；上传与预览；正常提交");
  await driverA.getByRole("button", { name: "新建报销" }).click();
  await driverA.getByRole("heading", { name: "手动填写报销单" }).waitFor();
  await driverA.getByRole("button", { name: "确认提交" }).click();
  for (const field of ["expenseType", "amount", "plateNumber", "shipmentNumber", "attachmentIds", "payeeName", "payeeAccount", "paymentMethod"]) {
    await driverA.locator(`[data-field="${field}"] .field-error`).waitFor({ timeout: 10_000 });
  }
  assert.equal(Number((await sql("select count(*)::int as count from reimbursements"))[0].count), 0);
  await shot(driverA, "01-driver-missing-fields-mobile.png");
  await assertNoHorizontalOverflow(driverA, "司机新建表单（缺项错误）");

  await fillPaymentForm(driverA, {
    expenseType: "高速费",
    amount: "85",
    expenseDate: "2026-12-20",
    plateNumber: "沪A12345",
    shipmentNumber: "SH0001",
    paymentMethod: "银行",
    payeeName: "张三",
    payeeAccount: "6222020200112233",
  });
  // 勾选不关联运单清空并禁用运单号，缺照片时不再报运单错误
  await driverA.locator('input[name="noShipment"]').check();
  assert.equal(await driverA.locator('input[name="shipmentNumber"]').inputValue(), "");
  assert.ok(await driverA.locator('input[name="shipmentNumber"]').isDisabled());
  await driverA.getByRole("button", { name: "确认提交" }).click();
  await driverA.locator('[data-field="attachmentIds"] .field-error').waitFor();
  assert.equal(await driverA.locator('[data-field="shipmentNumber"] .field-error').count(), 0);
  await driverA.locator('input[name="noShipment"]').uncheck();
  await driverA.locator('input[name="shipmentNumber"]').fill("SH0001");

  await uploadPhoto(driverA, tollA1, 1);
  await driverA.getByRole("button", { name: /预览已上传票据/ }).click();
  const driverLightbox = driverA.getByRole("dialog", { name: "票据大图预览" });
  await driverLightbox.waitFor();
  await assertLoadedImages(driverLightbox.locator("img"), 800);
  await shot(driverA, "02-driver-photo-preview-mobile.png", false);
  await driverLightbox.getByRole("button", { name: "关闭预览" }).click();

  await driverA.getByRole("button", { name: "确认提交" }).click();
  await driverA.getByRole("heading", { name: "报销提交成功" }).waitFor();
  const bill1Number = (await driverA.locator(".submitted-item .bill-number").first().textContent())!.trim();
  assert.match(bill1Number, /^BX\d{8}$/);
  const bill1Row = (await sql("select id::text as id from reimbursements where number = $1", [bill1Number]))[0] as { id: string };
  const bill1Id = bill1Row.id;
  await shot(driverA, "03-driver-submit-success-mobile.png");
  await assertNoHorizontalOverflow(driverA, "司机提交成功页");

  console.log("3. 再次新建自动带出默认收款信息；疑似重复先放弃再继续；放弃不产生任何变更");
  await driverA.getByRole("button", { name: "再提交一笔" }).click();
  await driverA.getByRole("heading", { name: "手动填写报销单" }).waitFor();
  assert.equal(await driverA.locator('select[name="paymentMethod"]').inputValue(), "银行");
  assert.equal(await driverA.locator('input[name="payeeName"]').inputValue(), "张三");
  assert.equal(await driverA.locator('input[name="payeeAccount"]').inputValue(), "6222020200112233");
  await shot(driverA, "04-driver-default-prefill-mobile.png");

  await fillPaymentForm(driverA, {
    expenseType: "高速费",
    amount: "85.00",
    expenseDate: "2026-12-20",
    plateNumber: "沪A12345",
    shipmentNumber: "SH0001",
    payeeName: "张三",
    payeeAccount: "6222020200112233",
  });
  await uploadPhoto(driverA, tollA2, 1);
  await driverA.getByRole("button", { name: "确认提交" }).click();
  const duplicateBox = driverA.locator(".duplicate-box");
  await duplicateBox.waitFor();
  await duplicateBox.getByText(bill1Number).waitFor();
  await shot(driverA, "05-driver-duplicate-warning-mobile.png");
  await duplicateBox.getByRole("button", { name: "放弃提交" }).click();
  await driverA.locator(".duplicate-box").waitFor({ state: "detached" });
  assert.equal(await driverA.locator('input[name="amount"]').inputValue(), "85.00");
  assert.equal(Number((await sql("select count(*)::int as count from reimbursements"))[0].count), 1);

  await driverA.getByRole("button", { name: "确认提交" }).click();
  await driverA.locator(".duplicate-box").waitFor();
  await driverA.locator(".duplicate-box").getByRole("button", { name: "继续提交" }).click();
  await driverA.getByRole("heading", { name: "报销提交成功" }).waitFor();
  const bill2Number = (await driverA.locator(".submitted-item .bill-number").first().textContent())!.trim();
  assert.notEqual(bill2Number, bill1Number);
  const bill2Id = ((await sql("select id::text as id from reimbursements where number = $1", [bill2Number]))[0] as { id: string }).id;

  console.log("4. 提交幂等：服务端已落库但响应丢失后重试，复用原单不重复创建");
  await driverA.getByRole("button", { name: "再提交一笔" }).click();
  await fillPaymentForm(driverA, {
    expenseType: "停车费",
    amount: "40",
    expenseDate: "2026-12-21",
    plateNumber: "沪A12345",
    shipmentNumber: "SH0009",
    payeeName: "张三",
    payeeAccount: "6222020200112233",
  });
  await uploadPhoto(driverA, parkingA, 1);
  let dropFirstSubmit = true;
  await driverA.route("**/api/reimbursements", async (route) => {
    if (dropFirstSubmit && route.request().method() === "POST") {
      dropFirstSubmit = false;
      const response = await route.fetch();
      assert.equal(response.status(), 201, "第一次请求应在服务端真实创建成功");
      await route.abort("failed");
      return;
    }
    await route.continue();
  });
  await driverA.getByRole("button", { name: "确认提交" }).click();
  await driverA.locator('p.error[role="alert"]').waitFor();
  await driverA.unroute("**/api/reimbursements");
  await driverA.getByRole("button", { name: "确认提交" }).click();
  await driverA.getByRole("heading", { name: "该提交已受理" }).waitFor();
  const parkingCount = Number((await sql("select count(*)::int as count from reimbursements where amount = 40.00"))[0].count);
  assert.equal(parkingCount, 1, "幂等重试后只能存在一张 40 元停车费单据");

  console.log("5. 跨账号隔离：司机B 看不到司机A 的单据、附件和默认收款信息");
  await driverB.reload();
  await driverB.getByText("暂无报销记录。").waitFor();
  assert.equal(await driverB.getByText(bill1Number).count(), 0);
  await driverB.goto(`${origin}/#/bills/${bill1Id}`);
  await driverB.getByText("报销单不存在或无权查看。").waitFor();
  const bDefault = await driverB.evaluate(async () => {
    const r = await fetch("/api/payment-default");
    return await r.json();
  });
  assert.equal(bDefault.default, null);
  const bill1AttachmentId = (await sql("select attachment_id::text as id from reimbursement_attachments where reimbursement_id = $1 limit 1", [bill1Id]))[0].attachment_id as string;
  const bAttachmentStatus = await driverB.evaluate(async (id) => (await fetch(`/api/attachments/${id}`)).status, bill1AttachmentId);
  assert.equal(bAttachmentStatus, 404);
  const bReviewStatus = await driverA.evaluate(async (id) => {
    const r = await fetch(`/api/reimbursements/${id}/review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: 1, decision: "approve" }),
    });
    return r.status;
  }, bill1Id);
  assert.equal(bReviewStatus, 403);

  // 司机B 自己提交一笔正常油费，验证不同司机同额不互报及财务跨司机可见
  await driverB.goto(`${origin}/#/new`);
  await driverB.getByRole("heading", { name: "手动填写报销单" }).waitFor();
  await fillPaymentForm(driverB, {
    expenseType: "油费",
    amount: "300",
    expenseDate: "2026-12-22",
    plateNumber: "沪B66666",
    shipmentNumber: "SH0002",
    paymentMethod: "微信",
    payeeName: "李四",
    payeeAccount: "wx-Lisi-8899",
  });
  await uploadPhoto(driverB, fuelB1, 1);
  await driverB.getByRole("button", { name: "确认提交" }).click();
  await driverB.getByRole("heading", { name: "报销提交成功" }).waitFor();
  const bill3Number = (await driverB.locator(".submitted-item .bill-number").first().textContent())!.trim();

  console.log("6. 财务列表不泄露完整账号；详情查看原图、核对收款；司机先改导致审核 409，刷新后通过审核");
  await finance.getByRole("button", { name: "刷新列表" }).click();
  const row1 = finance.locator(`tr[data-bill-id="${bill1Id}"]`);
  await row1.waitFor();
  await finance.locator(`tr[data-bill-id="${bill2Id}"]`).waitFor();
  await finance.locator("tr", { hasText: bill3Number }).waitFor();
  const financeListText = (await finance.locator(".finance-list-panel").textContent()) ?? "";
  assert.ok(!financeListText.includes("6222020200112233"), "财务列表不得展示完整收款账号");
  assert.ok(!financeListText.includes("wx-Lisi-8899"));
  await shot(finance, "06-finance-list-desktop.png");

  await row1.getByRole("link", { name: "查看处理" }).click();
  await finance.getByRole("heading", { name: /报销单 BX/ }).waitFor();
  const payeeInfo = finance.locator('[data-testid="payee-info"]');
  await payeeInfo.getByText("6222020200112233").waitFor();
  await payeeInfo.getByText("张三").first().waitFor();
  await assertLoadedImages(finance.locator('.receipt-panel .photo-preview-button img'));
  await finance.locator('section[aria-label="票据照片"] .photo-preview-button').first().click();
  const financeLightbox = finance.getByRole("dialog", { name: "票据大图预览" });
  await financeLightbox.waitFor();
  await assertLoadedImages(financeLightbox.locator("img"), 800);
  await shot(finance, "07-finance-receipt-lightbox-desktop.png", false);
  await financeLightbox.getByRole("button", { name: "关闭预览" }).click();

  // 司机A 在财务打开旧页后修改金额 85 -> 90 并保存
  await driverA.goto(`${origin}/#/bills/${bill1Id}/edit`);
  await driverA.getByRole("heading", { name: /修改报销单/ }).waitFor();
  await driverA.locator('input[name="amount"]').fill("90");
  await driverA.getByRole("button", { name: "保存修改" }).click();
  await driverA.getByText(/修改已保存（当前仍为「待审核」，版本 v2）/).waitFor();

  await finance.getByRole("button", { name: "审核通过" }).click();
  const financeConflict = finance.locator(".conflict-box");
  await financeConflict.waitFor();
  await financeConflict.getByText(/版本 v2/).waitFor();
  await shot(finance, "08-finance-version-conflict-desktop.png");
  await financeConflict.getByRole("button", { name: "加载最新内容" }).click();
  await finance.locator(".conflict-box").waitFor({ state: "detached" });
  await finance.locator('section[aria-label="报销内容"]').getByText("90.00 元").waitFor();
  assert.ok(await finance.getByRole("button", { name: "审核通过" }).isVisible());

  await finance.getByRole("button", { name: "审核通过" }).click();
  await finance.getByText("已审核通过，单据进入「待付款」。").waitFor();
  await finance.getByRole("button", { name: "标记已付款" }).waitFor();
  assert.equal(await finance.getByRole("button", { name: "审核不通过" }).count(), 0);
  await shot(finance, "09-finance-pending-payment-desktop.png");

  console.log("7. 财务标记已付款（记录流水参考、只记一条通知）；司机刷新与重新登录后查看结果和通知");
  await finance.locator('input[name="paymentReference"]').fill("PAY20261224-STAGE4-01");
  await finance.getByRole("button", { name: "标记已付款" }).click();
  await finance.getByText("已标记为「已付款」并通知司机。").waitFor();
  await finance.locator('section[aria-label="付款记录"]').getByText("PAY20261224-STAGE4-01").waitFor();
  assert.equal(await finance.getByRole("button", { name: "标记已付款" }).count(), 0);
  assert.equal(Number((await sql("select count(*)::int as count from reimbursement_notifications where reimbursement_id = $1 and event_type = 'paid'", [bill1Id]))[0].count), 1);
  await shot(finance, "10-finance-paid-desktop.png");

  await driverA.goto(`${origin}/#/bills/${bill1Id}`);
  await driverA.reload();
  await driverA.getByText("PAY20261224-STAGE4-01").waitFor();
  assert.equal(await driverA.locator(".status-badge").textContent(), "已付款");
  await driverA.getByRole("button", { name: "修改报销单" }).count().then((n) => assert.equal(n, 0));
  await shot(driverA, "11-driver-paid-detail-mobile.png");
  await assertNoHorizontalOverflow(driverA, "司机已付款详情页");

  // 退出后重新登录，验证记录与持久化通知仍在
  await driverA.getByRole("button", { name: "退出登录" }).click();
  await driverA.getByRole("heading", { name: "登录" }).waitFor();
  await driverA.getByLabel("用户名").fill("user");
  await driverA.getByLabel("密码").fill("user-local");
  await driverA.getByRole("button", { name: "登录", exact: true }).click();
  await driverA.getByRole("heading", { name: "我的报销" }).waitFor();
  const paidNotice = driverA.locator(".notification-list li", { hasText: `${bill1Number}` }).filter({ hasText: "已付款" });
  await paidNotice.waitFor();
  assert.ok(!(await driverA.locator(".notification-panel").textContent())?.includes("6222020200112233"));
  await paidNotice.getByRole("link", { name: "查看单据" }).click();
  await driverA.getByText("PAY20261224-STAGE4-01").waitFor();
  await shot(driverA, "12-driver-after-relogin-notifications-mobile.png");

  console.log("8. 驳回必填原因 + 财务先驳回司机旧页保存 409 + 换票原单重提（排除自身不误报）");
  await finance.getByRole("link", { name: "← 返回财务列表" }).click();
  await finance.getByRole("tab", { name: "待审核" }).click();
  await finance.locator(`tr[data-bill-id="${bill2Id}"]`).getByRole("link", { name: "查看处理" }).click();
  await finance.getByRole("button", { name: "审核不通过" }).click();
  await finance.getByText("审核不通过时必须填写原因。").waitFor();
  await shot(finance, "13-finance-reject-reason-required-desktop.png");

  // 司机A 在财务驳回前打开 bill2 编辑页（旧版本 v1），并留下未保存修改
  await driverA.goto(`${origin}/#/bills/${bill2Id}/edit`);
  await driverA.getByRole("heading", { name: /修改报销单/ }).waitFor();
  await driverA.locator('input[name="plateNumber"]').fill("沪A00000");

  await finance.locator('textarea[name="rejectReason"]').fill("票据模糊，请重新上传清晰小票");
  await finance.getByRole("button", { name: "审核不通过" }).click();
  await finance.locator('section[aria-label="驳回信息"]').getByText("票据模糊，请重新上传清晰小票").waitFor();
  await shot(finance, "14-finance-rejected-desktop.png");

  await driverA.getByRole("button", { name: "保存修改" }).click();
  const driverConflict = driverA.locator(".conflict-box");
  await driverConflict.waitFor();
  await driverConflict.getByText("票据模糊，请重新上传清晰小票").waitFor();
  await shot(driverA, "15-driver-stale-save-conflict-mobile.png");
  await driverConflict.getByRole("button", { name: "加载最新内容" }).click();
  await driverA.locator(".reject-banner").getByText("票据模糊，请重新上传清晰小票").waitFor();
  assert.equal(await driverA.locator('input[name="plateNumber"]').inputValue(), "沪A12345");

  // 只换票据照片，不改费用要素；重提应排除自身、不弹重复提醒
  await driverA.getByRole("button", { name: /移除照片/ }).click();
  assert.equal(await driverA.locator(".editable-photos .photo-card").count(), 0);
  await uploadPhoto(driverA, tollA3, 1);
  await driverA.getByRole("button", { name: "确认重新提交" }).click();
  await driverA.waitForURL(`${origin}/#/bills/${bill2Id}`);
  await driverA.locator(".status-badge.status-pending_review").waitFor();
  assert.equal(await driverA.locator(".duplicate-box").count(), 0);
  assert.equal(await driverA.locator("h2.mono").textContent(), bill2Number);
  await shot(driverA, "16-driver-resubmitted-mobile.png");

  console.log("9. 显式不关联运单提交并在双端正确展示；跨司机查看他人单据被拒");
  await driverB.goto(`${origin}/#/`);
  await driverB.getByRole("button", { name: "新建报销" }).click();
  await driverB.getByRole("heading", { name: "手动填写报销单" }).waitFor();
  await fillPaymentForm(driverB, {
    expenseType: "停车费",
    amount: "15",
    expenseDate: "2026-12-23",
    plateNumber: "沪B66666",
    noShipment: true,
    paymentMethod: "微信",
    payeeName: "李四",
    payeeAccount: "wx-Lisi-8899",
  });
  await uploadPhoto(driverB, parkingB, 1);
  await driverB.getByRole("button", { name: "确认提交" }).click();
  await driverB.getByRole("heading", { name: "报销提交成功" }).waitFor();
  await driverB.getByRole("link", { name: "查看报销单详情" }).click();
  await driverB.getByText("不关联运单", { exact: true }).first().waitFor();

  await finance.getByRole("link", { name: "← 返回财务列表" }).click();
  await finance.getByRole("tab", { name: "待审核" }).click();
  const noShipmentNumber = ((await sql("select number from reimbursements where no_shipment = true limit 1"))[0] as { number: string }).number;
  const noShipmentRow = finance.locator("tr", { hasText: noShipmentNumber });
  await noShipmentRow.getByRole("link", { name: "查看处理" }).click();
  await finance.locator('section[aria-label="报销内容"]').getByText("不关联运单", { exact: true }).waitFor();
  await shot(finance, "17-finance-no-shipment-review-desktop.png");

  await driverB.goto(`${origin}/#/bills/${bill2Id}`);
  await driverB.getByText("报销单不存在或无权查看。").waitFor();

  assert.deepEqual(pageErrors, [], "浏览器运行期间不应有未捕获异常");
  assert.deepEqual(llmRequests, [], "阶段 4 流程不得调用 LLM 识别接口");

  console.log("10. 聊天图文冲突、逐项确认、共享照片、整批提交");
  driverA.setDefaultTimeout(6000);
  finance.setDefaultTimeout(6000);
  await driverA.goto(origin+"/#/");
  await driverA.getByRole("button",{name:"聊天报销"}).click();
  const send = driverA.getByRole("button",{name:"发送",exact:true});
  await driverA.getByLabel("费用说明").fill("过路费80，加油300");
  await driverA.getByLabel("聊天票据").setInputFiles(tollA1);
  await send.click();
  const cards=driverA.locator(".check-card");
  const first=cards.nth(0), second=cards.nth(1);
  await second.waitFor();
  assert.equal(await first.locator('[name="amount"]').inputValue(),"");
  assert.equal(await second.locator('[name="amount"]').inputValue(),"300");
  assert.equal(await second.locator(".photo-card").count(),0);
  await assertNoHorizontalOverflow(driverA,"聊天核对卡片");
  await shot(driverA,"18-driver-chat.png");
  await first.getByRole("button",{name:"照片 · 85.00"}).click();
  const originalAccount=await second.locator('[name="payeeAccount"]').inputValue();
  await first.locator('[name="payeeAccount"]').fill("ONE-CARD-ONLY");
  assert.equal(await second.locator('[name="payeeAccount"]').inputValue(),originalAccount);
  await first.locator('[name="payeeAccount"]').fill(originalAccount);
  await second.locator('[name="amount"]').fill("301");
  await driverA.getByLabel("费用说明").fill("无法识别");
  await send.click();
  await cards.nth(2).waitFor();
  await driverA.getByText(/未识别出费用/).waitFor();
  await cards.nth(2).getByText("删除本笔").click();
  assert.equal(await second.locator('[name="amount"]').inputValue(),"301");
  await first.getByText("已核对第 1 笔费用").click();
  await second.getByText("已核对第 2 笔费用").click();
  const batchButton=driverA.getByRole("button",{name:/确认提交（2\/2）/});
  await batchButton.click();
  await second.locator(".field-error").waitFor();
  await second.locator(".reuse button").click();
  await second.getByText("已核对第 2 笔费用").click();
  await batchButton.click();
  await driverA.locator(".duplicate-box").getByText("继续提交").click();
  await driverA.locator(".submitted-item").nth(1).waitFor();
  const oilNumber=await driverA.locator(".submitted-item a").nth(1).innerText();
  await driverA.locator(".submitted-item a").nth(1).click();
  await driverA.locator(".timeline").getByText("提交报销").waitFor();
  console.log("11. 财务组合筛选、关联单据、有效合计");
  await finance.goto(origin+"/#/");
  await finance.locator(".finance-filters select").first().selectOption({label:"测试用户"});
  await finance.locator(".finance-filters select").last().selectOption("油费");
  await finance.locator(".finance-filters input").fill("2026-12-20");
  await finance.getByRole("link",{name:oilNumber}).waitFor();
  assert.equal(await finance.locator("tbody tr").count(),1);
  await finance.getByRole("link",{name:oilNumber}).click();
  await finance.getByText("386.00 元",{exact:true}).waitFor();
  await shot(finance,"19-finance-shared.png");
  await finance.locator(".review-warning a").first().click();
  await finance.getByText("疑似重复，请核对").waitFor();
  console.log("12. 识别服务不可用时保留照片，支持手动增删卡片");
  visionUnavailable=true;
  await driverA.goto(origin+"/#/chat");
  await driverA.getByLabel("聊天票据").setInputFiles(parkingA);
  await send.click();
  await driverA.getByText(/未识别出费用/).waitFor();
  await assertLoadedImages(first.locator(".photo-card img"));
  await first.locator('[name="amount"]').fill("40");
  await driverA.getByText("手动增加一笔").click();
  await second.getByText("删除本笔").click();
  assert.equal(await first.locator('[name="amount"]').inputValue(),"40");
  assert.equal(llmRequests.length,4);
  assert.deepEqual(pageErrors,[]);
  console.log(`\n阶段 4–6 浏览器端到端回归全部通过！共保存 ${savedScreenshots.length} 张截图至 ${screenshotDir}`);
}

try {
  await sql(`create schema "${schema}"`);
  try {
    await run();
  } finally {
    await stopServer();
    if (browser) await browser.close();
    await sql(`drop schema "${schema}" cascade`).catch(() => {});
  }
} finally {
  await provider.shutdown();
  await db().close();
  await Deno.remove(uploadsDir, { recursive: true }).catch(() => {});
  await Deno.remove(fixturesDir, { recursive: true }).catch(() => {});
}
