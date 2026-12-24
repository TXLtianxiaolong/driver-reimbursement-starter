import { Buffer } from "node:buffer";
import { join } from "node:path";

interface ReceiptSpec {
  filename: string;
  format: "png" | "jpeg" | "webp";
  title: string;
  subtitle: string;
  invoiceNo: string;
  plate: string;
  date: string;
  amount: string;
  accent: string;
  detailLine: string;
  blurry?: boolean;
}

interface BaselineSummary {
  totalCount: number;
  totalCents: number;
  draftCount: number;
  draftCents: number;
  submittedCount: number;
  submittedCents: number;
  rejectedCount: number;
  rejectedCents: number;
  approvedCount: number;
  approvedCents: number;
  paidCount: number;
  paidCents: number;
}

interface BaselineCategory {
  category: string;
  amountCents: number;
  count: number;
  percent: number;
}

interface TestDataFile {
  expected_baseline_statistics: {
    user: BaselineSummary;
    user2: BaselineSummary;
    admin: BaselineSummary & { categoryBreakdown: BaselineCategory[] };
  };
  baseline_demo_records: {
    code: string;
    ownerUsername: string;
    category: string;
    amountCents: number;
    invoiceNo: string;
    status: string;
    hasReceipt: boolean;
    expectedDuplicateWarning: string | null;
  }[];
  accounts: {
    invalid: { caseId: string; username: string; password: string; expectedStatus: number }[];
  };
}

interface ReimbursementListItem {
  id: string;
  ownerUsername: string;
  category: string;
  amountCents: number;
  expenseDate: string;
  vehiclePlate: string;
  routeDesc: string;
  merchant: string;
  invoiceNo: string;
  notes: string;
  status: string;
  rejectReason: string;
  reviewerName: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  paidAt: string | null;
  attachments: { id: string; filename: string }[];
  logs: { id: string; actorName: string; action: string; comment: string; createdAt: string }[];
  duplicateWarning: string | null;
}

interface ListPayload {
  items: ReimbursementListItem[];
  summary: BaselineSummary;
  categoryBreakdown: { category: string; amountCents: number; count: number }[];
}

const receiptSpecs: ReceiptSpec[] = [
  {
    filename: "01_sinopec_fuel.png",
    format: "png",
    title: "SINOPEC FUEL RECEIPT",
    subtitle: "G2 Kunshan Service Area · 0# Diesel 69.5L",
    invoiceNo: "INV2026122488",
    plate: "沪A88291",
    date: "2026-12-24",
    amount: "512.40",
    accent: "#136759",
    detailLine: "Cold-Chain Trunk Diesel Refuel",
  },
  {
    filename: "02_highway_toll.jpg",
    format: "jpeg",
    title: "EXPRESSWAY TOLL E-TICKET",
    subtitle: "Jiangsu Expressway ETC · Truck Class 2",
    invoiceNo: "ETC2026122499",
    plate: "苏E55102",
    date: "2026-12-24",
    amount: "215.00",
    accent: "#2c5f7c",
    detailLine: "Suzhou Industrial Park to Nanjing",
  },
  {
    filename: "03_truck_service.webp",
    format: "webp",
    title: "COMMERCIAL TRUCK SERVICE",
    subtitle: "Anchi Fleet Maintenance Center",
    invoiceNo: "SRV2026122477",
    plate: "沪A88291",
    date: "2026-12-23",
    amount: "960.00",
    accent: "#35536b",
    detailLine: "Brake Pad & Air Filter Replacement",
  },
  {
    filename: "04_blurry_receipt.png",
    format: "png",
    title: "HIGHWAY TOLL SLIP (GLARE)",
    subtitle: "Low Contrast Sample For Reject Flow",
    invoiceNo: "ETC2026122390",
    plate: "沪A88291",
    date: "2026-12-23",
    amount: "185.00",
    accent: "#7b8d93",
    detailLine: "Glare Over Amount Area",
    blurry: true,
  },
  {
    filename: "05_duplicate_invoice.png",
    format: "png",
    title: "DUPLICATE INVOICE TEST",
    subtitle: "Matches Seed Record B-01 Invoice No.",
    invoiceNo: "INV2026122401",
    plate: "苏E55102",
    date: "2026-12-24",
    amount: "428.50",
    accent: "#a65d17",
    detailLine: "Duplicate Warning Trigger Sample",
  },
];

const STATUS_ORDER: Record<string, number> = {
  submitted: 0,
  rejected: 1,
  approved: 2,
  draft: 3,
  paid: 4,
};

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function renderReceiptBytes(spec: ReceiptSpec): Promise<Uint8Array> {
  const glareOverlay = spec.blurry
    ? `<rect x="64" y="190" width="480" height="105" rx="12" fill="#ffffff" opacity="0.72"/>`
    : "";
  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="640" height="820" viewBox="0 0 640 820">
  <rect width="640" height="820" fill="#eef3f4"/>
  <rect x="36" y="32" width="568" height="756" rx="18" fill="#ffffff" stroke="#d4dfe2" stroke-width="2"/>
  <rect x="36" y="32" width="568" height="122" rx="18" fill="${spec.accent}"/>
  <rect x="36" y="130" width="568" height="24" fill="${spec.accent}"/>
  <text x="72" y="88" font-family="Arial, sans-serif" font-size="27" font-weight="700" fill="#ffffff">${
    escapeXml(spec.title)
  }</text>
  <text x="72" y="122" font-family="Arial, sans-serif" font-size="15" fill="#d9ece8">${
    escapeXml(spec.subtitle)
  }</text>

  <text x="72" y="210" font-family="Arial, sans-serif" font-size="15" fill="#637880">TOTAL AMOUNT (CNY)</text>
  <text x="72" y="264" font-family="Arial, sans-serif" font-size="48" font-weight="700" fill="#112b32">CNY ${
    escapeXml(spec.amount)
  }</text>
  ${glareOverlay}
  <line x1="72" y1="296" x2="568" y2="296" stroke="#d9e4e7" stroke-width="2" stroke-dasharray="6 6"/>

  <text x="72" y="352" font-family="Arial, sans-serif" font-size="15" fill="#637880">INVOICE NO.</text>
  <text x="250" y="352" font-family="Consolas, monospace" font-size="18" font-weight="700" fill="#142a34">${
    escapeXml(spec.invoiceNo)
  }</text>

  <text x="72" y="406" font-family="Arial, sans-serif" font-size="15" fill="#637880">DATE</text>
  <text x="250" y="406" font-family="Consolas, monospace" font-size="18" fill="#142a34">${
    escapeXml(spec.date)
  }</text>

  <text x="72" y="460" font-family="Arial, sans-serif" font-size="15" fill="#637880">VEHICLE PLATE</text>
  <text x="250" y="460" font-family="Consolas, monospace" font-size="18" font-weight="700" fill="#142a34">${
    escapeXml(spec.plate)
  }</text>

  <text x="72" y="514" font-family="Arial, sans-serif" font-size="15" fill="#637880">DESCRIPTION</text>
  <text x="250" y="514" font-family="Arial, sans-serif" font-size="16" fill="#142a34">${
    escapeXml(spec.detailLine)
  }</text>

  <line x1="72" y1="564" x2="568" y2="564" stroke="#d9e4e7" stroke-width="2" stroke-dasharray="6 6"/>

  <g transform="translate(430, 610) rotate(-14)">
    <circle cx="52" cy="52" r="46" fill="none" stroke="#c83e4d" stroke-width="3.5" opacity="0.72"/>
    <circle cx="52" cy="52" r="36" fill="none" stroke="#c83e4d" stroke-width="1.5" opacity="0.6"/>
    <text x="52" y="48" text-anchor="middle" font-family="Arial, sans-serif" font-size="12" font-weight="700" fill="#c83e4d" opacity="0.82">QA SAMPLE</text>
    <text x="52" y="66" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" fill="#c83e4d" opacity="0.82">E-RECEIPT</text>
  </g>
</svg>`.trim();

  const { default: sharp } = await import("sharp");
  let pipeline = sharp(Buffer.from(svg));
  if (spec.blurry) pipeline = pipeline.blur(2.4);
  if (spec.format === "jpeg") return new Uint8Array(await pipeline.jpeg({ quality: 88 }).toBuffer());
  if (spec.format === "webp") return new Uint8Array(await pipeline.webp({ quality: 88 }).toBuffer());
  return new Uint8Array(await pipeline.png().toBuffer());
}

async function generateReceipts(outputDir: string): Promise<void> {
  await Deno.mkdir(outputDir, { recursive: true });
  let validPngSample: Uint8Array | null = null;

  for (const spec of receiptSpecs) {
    const bytes = await renderReceiptBytes(spec);
    if (spec.filename === "01_sinopec_fuel.png") validPngSample = bytes;
    const outPath = join(outputDir, spec.filename);
    await Deno.writeFile(outPath, bytes);
    console.log(`[生成] ${outPath} (${bytes.byteLength} bytes)`);
  }

  if (validPngSample) {
    const truncated = validPngSample.slice(0, Math.min(256, validPngSample.byteLength));
    const corruptedPath = join(outputDir, "06_corrupted_truncated.png");
    await Deno.writeFile(corruptedPath, truncated);
    console.log(`[生成] ${corruptedPath} (${truncated.byteLength} bytes, 截断损坏PNG)`);
  }

  const fakePath = join(outputDir, "07_fake_image_txt.png");
  await Deno.writeTextFile(fakePath, "This is plain text pretending to be a PNG receipt.\n");
  console.log(`[生成] ${fakePath} (伪装PNG文本文件)`);
}

class ApiClient {
  private cookie = "";
  private lastSetCookie = "";
  constructor(private readonly origin: string) {}

  getCookie(): string {
    return this.cookie;
  }

  setCookieRaw(cookie: string): void {
    this.cookie = cookie;
  }

  getLastSetCookie(): string {
    return this.lastSetCookie;
  }

  async request(
    method: string,
    path: string,
    options: {
      body?: unknown;
      rawBody?: Uint8Array;
      headers?: Record<string, string>;
      omitOrigin?: boolean;
      overrideOrigin?: string;
    } = {},
  ): Promise<{
    status: number;
    headers: Headers;
    json: Record<string, unknown> | null;
    bytes: Uint8Array;
  }> {
    const headers = new Headers(options.headers ?? {});
    if (this.cookie) headers.set("cookie", this.cookie);
    if (!["GET", "HEAD"].includes(method) && !options.omitOrigin) {
      headers.set("origin", options.overrideOrigin ?? this.origin);
    }

    let body: BodyInit | undefined;
    if (options.rawBody) {
      body = new Uint8Array(options.rawBody);
    } else if (options.body !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(options.body);
    }

    const res = await fetch(`${this.origin}${path}`, { method, headers, body });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) {
      this.lastSetCookie = setCookie;
      const pair = setCookie.split(";")[0]?.trim() ?? "";
      this.cookie = pair.endsWith("=") ? "" : pair;
    }

    const bytes = new Uint8Array(await res.arrayBuffer());
    let parsed: Record<string, unknown> | null = null;
    try {
      const text = new TextDecoder().decode(bytes);
      const raw = JSON.parse(text);
      if (raw && typeof raw === "object") parsed = raw as Record<string, unknown>;
    } catch {
      parsed = null;
    }
    return { status: res.status, headers: res.headers, json: parsed, bytes };
  }

  async login(
    username: string,
    password: string,
  ): Promise<{ user: { subject: string; displayName: string; role: string }; setCookie: string }> {
    const res = await this.request("POST", "/api/session/login", {
      body: { username, password },
    });
    if (res.status !== 200 || !res.json?.user) {
      throw new Error(`登录 ${username} 失败: HTTP ${res.status} ${JSON.stringify(res.json)}`);
    }
    return {
      user: res.json.user as { subject: string; displayName: string; role: string },
      setCookie: this.lastSetCookie,
    };
  }

  async logout(): Promise<void> {
    if (!this.cookie) return;
    await this.request("POST", "/api/session/logout", { body: {} });
    this.cookie = "";
  }
}

class RunnerReport {
  passed = 0;
  skipped: string[] = [];

  assertEq<T>(actual: T, expected: T, label: string): void {
    if (actual !== expected) {
      throw new Error(`断言失败 [${label}]: 期望 ${String(expected)}，实际 ${String(actual)}`);
    }
    this.passed += 1;
    console.log(`  [PASS] ${label}`);
  }

  assertTrue(condition: boolean, label: string, detail?: string): void {
    if (!condition) {
      throw new Error(`断言失败 [${label}]${detail ? `: ${detail}` : ""}`);
    }
    this.passed += 1;
    console.log(`  [PASS] ${label}`);
  }

  skip(reason: string): void {
    this.skipped.push(reason);
    console.log(`  [SKIP] ${reason}`);
  }
}

async function loadTestData(): Promise<TestDataFile> {
  const path = new URL("./reimbursement_test_data.json", import.meta.url);
  return JSON.parse(await Deno.readTextFile(path)) as TestDataFile;
}

function assertStatusOrdering(
  items: readonly ReimbursementListItem[],
  label: string,
  report: RunnerReport,
): void {
  let prevRank = -1;
  for (const item of items) {
    const rank = STATUS_ORDER[item.status] ?? 99;
    if (rank < prevRank) {
      throw new Error(
        `断言失败 [${label}]: 状态排序异常，${item.status} 出现在更高优先级之后`,
      );
    }
    prevRank = rank;
  }
  report.assertTrue(true, label);
}

function assertSummaryMatch(
  actual: BaselineSummary,
  expected: BaselineSummary,
  account: string,
  report: RunnerReport,
): void {
  const keys: (keyof BaselineSummary)[] = [
    "totalCount",
    "totalCents",
    "draftCount",
    "draftCents",
    "submittedCount",
    "submittedCents",
    "rejectedCount",
    "rejectedCents",
    "approvedCount",
    "approvedCents",
    "paidCount",
    "paidCents",
  ];
  for (const key of keys) {
    if (actual[key] !== expected[key]) {
      throw new Error(
        `基准统计不匹配 [${account}.${key}]: 期望 ${expected[key]}，实际 ${actual[key]}`,
      );
    }
  }
  report.assertTrue(
    true,
    `${account} 基准统计精确一致 (单数=${actual.totalCount}, 非草稿总分=${actual.totalCents})`,
  );
}

interface BaselineCheckResult {
  matched: boolean;
  reasons: string[];
  hasSecondUser: boolean;
  userItems: ReimbursementListItem[];
  user2Items: ReimbursementListItem[];
  adminItems: ReimbursementListItem[];
}

async function runReadOnlyBaselineCheck(
  origin: string,
  testData: TestDataFile,
  report: RunnerReport,
  strict: boolean,
  credentials?: { userPass?: string; user2Pass?: string; adminPass?: string },
): Promise<BaselineCheckResult> {
  console.log("\n[BASE] 只读基准核对（TC-DRV-01 / TC-FIN-01，写入前无副作用）");
  const driver1 = new ApiClient(origin);
  const driver2 = new ApiClient(origin);
  const admin = new ApiClient(origin);

  const reasons: string[] = [];
  let hasSecondUser = true;
  let userItems: ReimbursementListItem[] = [];
  let user2Items: ReimbursementListItem[] = [];
  let adminItems: ReimbursementListItem[] = [];

  try {
    const u1 = await driver1.login("user", credentials?.userPass ?? "user-local");
    report.assertEq(u1.user.role, "user", "user 登录返回角色 user");
    report.assertTrue(
      u1.setCookie.includes("HttpOnly") && u1.setCookie.includes("SameSite=Strict"),
      "user 会话 Cookie 包含 HttpOnly 与 SameSite=Strict",
    );

    const adm = await admin.login("admin", credentials?.adminPass ?? "admin-local");
    report.assertEq(adm.user.role, "admin", "admin 登录返回角色 admin");
    report.assertTrue(
      adm.setCookie.includes("HttpOnly") && adm.setCookie.includes("SameSite=Strict"),
      "admin 会话 Cookie 包含 HttpOnly 与 SameSite=Strict",
    );

    try {
      const u2 = await driver2.login("user2", credentials?.user2Pass ?? "user2-local");
      report.assertEq(u2.user.role, "user", "user2 登录返回角色 user");
    } catch (error) {
      hasSecondUser = false;
      const msg = error instanceof Error ? error.message : String(error);
      reasons.push(`第二司机 user2 登录失败或未启用 (${msg})`);
      if (strict) {
        throw new Error(`完整验收前置条件失败：${reasons.join("；")}`);
      }
    }

    const userRes = await driver1.request("GET", "/api/reimbursements");
    report.assertEq(userRes.status, 200, "user 查询列表返回 200");
    const userPayload = userRes.json as unknown as ListPayload;
    userItems = userPayload.items;

    const adminRes = await admin.request("GET", "/api/reimbursements");
    report.assertEq(adminRes.status, 200, "admin 查询列表返回 200");
    const adminPayload = adminRes.json as unknown as ListPayload;
    adminItems = adminPayload.items;

    let user2Payload: ListPayload | null = null;
    if (hasSecondUser) {
      const user2Res = await driver2.request("GET", "/api/reimbursements");
      report.assertEq(user2Res.status, 200, "user2 查询列表返回 200");
      user2Payload = user2Res.json as unknown as ListPayload;
      user2Items = user2Payload.items;
    }

    // 检查状态排序（无论是否基准态都应满足五态排序）
    assertStatusOrdering(userItems, "user 列表按五态优先级排序 (submitted→rejected→approved→draft→paid)", report);
    assertStatusOrdering(adminItems, "admin 列表按非草稿状态优先级排序", report);
    if (hasSecondUser) {
      assertStatusOrdering(user2Items, "user2 列表按状态优先级排序", report);
    }

    // 校验统计基准与 7 单 6 票据
    const expected = testData.expected_baseline_statistics;
    try {
      assertSummaryMatch(userPayload.summary, expected.user, "user", report);
      if (user2Payload) {
        assertSummaryMatch(user2Payload.summary, expected.user2, "user2", report);
      } else {
        throw new Error("缺少 user2，无法核对双司机基准");
      }
      assertSummaryMatch(adminPayload.summary, expected.admin, "admin", report);

      const totalRecords = userItems.length + user2Items.length;
      const totalAttachments = [...userItems, ...user2Items].reduce(
        (sum, item) => sum + item.attachments.length,
        0,
      );
      if (totalRecords !== 7) {
        throw new Error(`基准总单数不匹配: 期望 7，实际 ${totalRecords}`);
      }
      if (totalAttachments !== 6) {
        throw new Error(`基准总票据数不匹配: 期望 6，实际 ${totalAttachments}`);
      }
      report.assertTrue(true, "双司机总计 7 单、6 张票据");

      // 校验财务各分类金额、笔数及两位小数占比（且无草稿停车费）
      const actualCats = new Map(
        adminPayload.categoryBreakdown.map((c) => [c.category, c]),
      );
      if (actualCats.size !== expected.admin.categoryBreakdown.length) {
        throw new Error(
          `财务费用分类数量不匹配: 期望 ${expected.admin.categoryBreakdown.length}，实际 ${actualCats.size}`,
        );
      }
      for (const expCat of expected.admin.categoryBreakdown) {
        const act = actualCats.get(expCat.category);
        if (!act || act.amountCents !== expCat.amountCents || act.count !== expCat.count) {
          throw new Error(
            `分类 ${expCat.category} 不匹配: 期望 ${expCat.amountCents}/${expCat.count}，实际 ${
              act ? `${act.amountCents}/${act.count}` : "缺失"
            }`,
          );
        }
        const pct = Number(((act.amountCents / adminPayload.summary.totalCents) * 100).toFixed(2));
        if (pct !== expCat.percent) {
          throw new Error(`分类 ${expCat.category} 占比不匹配: 期望 ${expCat.percent}%，实际 ${pct}%`);
        }
      }
      report.assertTrue(
        !actualCats.has("parking") && !actualCats.has("other"),
        "财务费用构成不含零金额及仅草稿类别 (parking/other)",
      );
      report.assertTrue(
        true,
        "财务分类金额与两位小数占比精确一致 (44.09% / 28.85% / 15.85% / 11.20%)",
      );

      // 校验 B-01 / B-06 跨司机同发票号重复预警
      const b01 = userItems.find((i) => i.invoiceNo === "INV2026122401");
      const b06 = user2Items.find((i) => i.invoiceNo === "INV2026122401");
      if (!b01 || !b06) {
        throw new Error("基准单 B-01 或 B-06 缺失");
      }
      report.assertEq(
        b01.duplicateWarning,
        "疑似重复：存在相同发票号（INV2026122401）的报销记录",
        "B-01 命中跨司机同发票号预警",
      );
      report.assertEq(
        b06.duplicateWarning,
        "疑似重复：存在相同发票号（INV2026122401）的报销记录",
        "B-06 命中跨司机同发票号预警",
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      reasons.push(msg);
      if (strict) {
        throw new Error(`完整验收基准校验未通过（未执行任何业务写入）：${msg}`);
      }
    }

    return {
      matched: reasons.length === 0,
      reasons,
      hasSecondUser,
      userItems,
      user2Items,
      adminItems,
    };
  } finally {
    await driver1.logout().catch(() => {});
    await driver2.logout().catch(() => {});
    await admin.logout().catch(() => {});
  }
}

async function runApiSuite(
  origin: string,
  mode: "full" | "smoke",
  keepData: boolean,
  credentials?: { userPass?: string; user2Pass?: string; adminPass?: string },
): Promise<void> {
  const modeLabel = mode === "full" ? "完整验收 (--full-acceptance)" : "普通冒烟 (--smoke-api)";
  console.log(`\n=== 开始后端 API ${modeLabel} (${origin}) ===`);
  const testData = await loadTestData();
  const report = new RunnerReport();

  // 步骤 0：写入前只读基准核对（完整验收不通过则在此直接抛错，不写入任何数据）
  const baseline = await runReadOnlyBaselineCheck(
    origin,
    testData,
    report,
    mode === "full",
    credentials,
  );
  if (!baseline.matched) {
    report.skip(`基准态严格断言（原因：${baseline.reasons.join("；")}）`);
  }

  const anon = new ApiClient(origin);
  const driver1 = new ApiClient(origin);
  const driver2 = new ApiClient(origin);
  const admin = new ApiClient(origin);

  const receiptsDir = join(Deno.cwd(), "testdata", "receipts");
  const readReceiptOrRender = async (index: number, filename: string): Promise<Uint8Array> => {
    try {
      return await Deno.readFile(join(receiptsDir, filename));
    } catch {
      return await renderReceiptBytes(receiptSpecs[index]);
    }
  };

  // =========================================================================
  // 第 2 组：会话、角色、CSRF 与私有附件 (TC-AUTH-01~06, TC-SEC-01~05)
  // =========================================================================
  console.log("\n[M1] 会话、错误登录、退出失效、未登录与 Origin 防护 (TC-AUTH-01~06)");
  for (const inv of testData.accounts.invalid) {
    const res = await anon.request("POST", "/api/session/login", {
      body: { username: inv.username, password: inv.password },
    });
    report.assertEq(res.status, inv.expectedStatus, `${inv.caseId} 错误登录返回 401`);
  }

  // 未登录同源访问列表、上传、文本识别、图片识别均返回 401
  report.assertEq(
    (await anon.request("GET", "/api/reimbursements")).status,
    401,
    "TC-AUTH-04 未登录 GET /api/reimbursements 返回 401",
  );
  const pngBytes = await readReceiptOrRender(0, "01_sinopec_fuel.png");
  report.assertEq(
    (await anon.request("POST", "/api/attachments", {
      rawBody: pngBytes,
      headers: { "content-type": "image/png", "x-filename": "unauth.png" },
    })).status,
    401,
    "TC-AUTH-04 未登录 POST /api/attachments 返回 401",
  );
  report.assertEq(
    (await anon.request("POST", "/api/recognition/text", {
      body: { message: "加油100元" },
    })).status,
    401,
    "TC-AUTH-04 未登录 POST /api/recognition/text 返回 401",
  );
  report.assertEq(
    (await anon.request("POST", "/api/recognition/image", {
      body: { contentType: "image/png", imageBase64: "iVBORw0KGgoAAAANSUhEUg==" },
    })).status,
    401,
    "TC-AUTH-04 未登录 POST /api/recognition/image 返回 401",
  );

  // 退出后旧会话失效 (TC-AUTH-06)
  const tempSession = new ApiClient(origin);
  await tempSession.login("user", credentials?.userPass ?? "user-local");
  const oldCookie = tempSession.getCookie();
  await tempSession.logout();
  report.assertTrue(
    tempSession.getLastSetCookie().includes("Max-Age=0"),
    "TC-AUTH-06 退出响应清除会话 Cookie (Max-Age=0)",
  );
  tempSession.setCookieRaw(oldCookie);
  report.assertEq(
    (await tempSession.request("GET", "/api/reimbursements")).status,
    401,
    "TC-AUTH-06 退出后重放旧会话 Cookie 返回 401",
  );
  tempSession.setCookieRaw("");

  // 登录测试会话
  await driver1.login("user", credentials?.userPass ?? "user-local");
  await admin.login("admin", credentials?.adminPass ?? "admin-local");
  let hasSecondUser = baseline.hasSecondUser;
  if (hasSecondUser) {
    try {
      await driver2.login("user2", credentials?.user2Pass ?? "user2-local");
    } catch {
      hasSecondUser = false;
    }
  }
  if (!hasSecondUser) {
    report.skip("user2 双向隔离与跨司机校验（user2 未启用）");
  }

  // TC-AUTH-05: 缺失 Origin 与伪造 Origin 写入返回 403 且无新增记录
  const countBeforeOrigin =
    ((await driver1.request("GET", "/api/reimbursements")).json as unknown as ListPayload).items
      .length;
  report.assertEq(
    (await driver1.request("POST", "/api/reimbursements", {
      body: { category: "fuel", amount: "10.00", expenseDate: "2026-12-24", submit: false },
      omitOrigin: true,
    })).status,
    403,
    "TC-AUTH-05 缺失 Origin 写报销单返回 403",
  );
  report.assertEq(
    (await driver1.request("POST", "/api/reimbursements", {
      body: { category: "fuel", amount: "10.00", expenseDate: "2026-12-24", submit: false },
      overrideOrigin: "https://evil.example",
    })).status,
    403,
    "TC-AUTH-05 错误 Origin 写报销单返回 403",
  );
  report.assertEq(
    (await driver1.request("POST", "/api/attachments", {
      rawBody: pngBytes,
      headers: { "content-type": "image/png", "x-filename": "csrf.png" },
      omitOrigin: true,
    })).status,
    403,
    "TC-AUTH-05 缺失 Origin 上传附件返回 403",
  );
  const countAfterOrigin =
    ((await driver1.request("GET", "/api/reimbursements")).json as unknown as ListPayload).items
      .length;
  report.assertEq(countAfterOrigin, countBeforeOrigin, "TC-AUTH-05 异常 Origin 写入未新增记录");

  // =========================================================================
  // TC-SEC-05: 三种合法格式、损坏文件、伪装文件、PDF、10MiB 上限、6 与 7 张关联
  // =========================================================================
  console.log("\n[M6-A] 附件格式、大小与数量上限校验 (TC-SEC-05)");
  const jpgBytes = await readReceiptOrRender(1, "02_highway_toll.jpg");
  const webpBytes = await readReceiptOrRender(2, "03_truck_service.webp");
  let corruptedBytes: Uint8Array;
  let fakeBytes: Uint8Array;
  try {
    corruptedBytes = await Deno.readFile(join(receiptsDir, "06_corrupted_truncated.png"));
    fakeBytes = await Deno.readFile(join(receiptsDir, "07_fake_image_txt.png"));
  } catch {
    corruptedBytes = pngBytes.slice(0, 256);
    fakeBytes = new TextEncoder().encode("This is plain text pretending to be a PNG receipt.\n");
  }

  const upPng = await driver1.request("POST", "/api/attachments", {
    rawBody: pngBytes,
    headers: { "content-type": "image/png", "x-filename": encodeURIComponent("01_sinopec_fuel.png") },
  });
  report.assertEq(upPng.status, 201, "合法 PNG 上传返回 201");
  const attPngId = String(upPng.json?.id);

  const upJpg = await driver1.request("POST", "/api/attachments", {
    rawBody: jpgBytes,
    headers: { "content-type": "image/jpeg", "x-filename": encodeURIComponent("02_highway_toll.jpg") },
  });
  report.assertEq(upJpg.status, 201, "合法 JPEG 上传返回 201");
  const attJpgId = String(upJpg.json?.id);

  const upWebp = await driver1.request("POST", "/api/attachments", {
    rawBody: webpBytes,
    headers: { "content-type": "image/webp", "x-filename": encodeURIComponent("03_truck_service.webp") },
  });
  report.assertEq(upWebp.status, 201, "合法 WebP 上传返回 201");
  const attWebpId = String(upWebp.json?.id);

  report.assertEq(
    (await driver1.request("POST", "/api/attachments", {
      rawBody: corruptedBytes,
      headers: { "content-type": "image/png", "x-filename": "06_corrupted_truncated.png" },
    })).status,
    415,
    "截断损坏 PNG 返回 415",
  );
  report.assertEq(
    (await driver1.request("POST", "/api/attachments", {
      rawBody: fakeBytes,
      headers: { "content-type": "image/png", "x-filename": "07_fake_image_txt.png" },
    })).status,
    415,
    "伪装文本 PNG 返回 415",
  );
  report.assertEq(
    (await driver1.request("POST", "/api/attachments", {
      rawBody: new TextEncoder().encode("%PDF-1.4\n%fake pdf"),
      headers: { "content-type": "application/pdf", "x-filename": "receipt.pdf" },
    })).status,
    415,
    "PDF 文件上传返回 415",
  );
  const oversized = new Uint8Array(10 * 1024 * 1024 + 1);
  oversized.set(pngBytes.slice(0, 16), 0);
  const overRes = await driver1.request("POST", "/api/attachments", {
    rawBody: oversized,
    headers: { "content-type": "image/png", "x-filename": "oversized.png" },
  });
  report.assertTrue(
    overRes.status === 413 || overRes.status === 400,
    `超过 10 MiB 图片返回 413 或 400 (实际 ${overRes.status})`,
  );

  // 关联 6 张成功与 7 张返回 400
  const extraAttIds: string[] = [attPngId, attJpgId, attWebpId];
  for (let i = 0; i < 4; i++) {
    const up = await driver1.request("POST", "/api/attachments", {
      rawBody: pngBytes,
      headers: { "content-type": "image/png", "x-filename": `extra_${i}.png` },
    });
    report.assertEq(up.status, 201, `准备第 ${i + 4} 张附件返回 201`);
    extraAttIds.push(String(up.json?.id));
  }
  const sixAttDraft = await driver1.request("POST", "/api/reimbursements", {
    body: {
      category: "maintenance",
      amount: "680.00",
      expenseDate: "2026-12-24",
      attachmentIds: extraAttIds.slice(0, 6),
      submit: false,
    },
  });
  report.assertEq(sixAttDraft.status, 201, "单笔关联 6 张附件成功返回 201");
  const sixDraftId = String((sixAttDraft.json?.item as ReimbursementListItem).id);
  const sevenAttPatch = await driver1.request("PATCH", `/api/reimbursements/${sixDraftId}`, {
    body: {
      category: "maintenance",
      amount: "680.00",
      expenseDate: "2026-12-24",
      attachmentIds: extraAttIds.slice(0, 7),
      submit: false,
    },
  });
  report.assertEq(sevenAttPatch.status, 400, "单笔关联 7 张附件返回 400");
  const sixAfterSeven = (await driver1.request("GET", `/api/reimbursements/${sixDraftId}`))
    .json?.item as ReimbursementListItem;
  report.assertEq(sixAfterSeven.attachments.length, 6, "关联 7 张失败后原单仍保持 6 张附件不变");
  await driver1.request("DELETE", `/api/reimbursements/${sixDraftId}`);

  // =========================================================================
  // TC-SEC-01~04: 跨账号双向隔离、跨角色写入 403、独占票据草稿→提交→撤回 (404→200→404)
  // =========================================================================
  console.log("\n[M6-B] 双向权限隔离与独占票据可见性 (TC-SEC-01~04)");
  const exclusiveUp = await driver1.request("POST", "/api/attachments", {
    rawBody: pngBytes,
    headers: { "content-type": "image/png", "x-filename": "exclusive_ticket.png" },
  });
  const exclusiveAttId = String(exclusiveUp.json?.id);
  const secDraftRes = await driver1.request("POST", "/api/reimbursements", {
    body: {
      category: "other",
      amount: "66.50",
      expenseDate: "2026-12-24",
      vehiclePlate: "沪a99999",
      routeDesc: "草稿生命周期测试单",
      merchant: "验收商户",
      invoiceNo: "qa-sec-001",
      notes: "草稿测试",
      attachmentIds: [exclusiveAttId],
      submit: false,
    },
  });
  report.assertEq(secDraftRes.status, 201, "TC-DRV-02 新建 66.50 元草稿返回 201");
  const secDraft = secDraftRes.json?.item as ReimbursementListItem;
  const secDraftId = secDraft.id;
  report.assertEq(secDraft.status, "draft", "新单据状态为 draft");
  report.assertEq(secDraft.logs[0]?.action, "create_draft", "草稿日志记录 create_draft");

  // 草稿阶段：财务详情 404，独占票据 404
  report.assertEq(
    (await admin.request("GET", `/api/reimbursements/${secDraftId}`)).status,
    404,
    "TC-SEC-02 草稿阶段财务查看详情返回 404",
  );
  report.assertEq(
    (await admin.request("GET", `/api/attachments/${exclusiveAttId}`)).status,
    404,
    "TC-SEC-02 草稿阶段财务查看独占票据返回 404",
  );

  // 财务代办（跨角色写入）返回 403
  report.assertEq(
    (await admin.request("POST", "/api/reimbursements", {
      body: { category: "fuel", amount: "10.00", expenseDate: "2026-12-24", submit: false },
    })).status,
    403,
    "TC-SEC-04 财务新建报销单返回 403",
  );
  report.assertEq(
    (await admin.request("PATCH", `/api/reimbursements/${secDraftId}`, {
      body: { category: "fuel", amount: "10.00", expenseDate: "2026-12-24", submit: false },
    })).status,
    403,
    "TC-SEC-04 财务修改司机单据返回 403",
  );
  report.assertEq(
    (await admin.request("DELETE", `/api/reimbursements/${secDraftId}`)).status,
    403,
    "TC-SEC-04 财务删除司机单据返回 403",
  );
  report.assertEq(
    (await admin.request("POST", `/api/reimbursements/${secDraftId}/withdraw`)).status,
    403,
    "TC-SEC-04 财务撤回司机单据返回 403",
  );

  // 双向司机隔离 (user <-> user2)
  if (hasSecondUser) {
    const u2Up = await driver2.request("POST", "/api/attachments", {
      rawBody: jpgBytes,
      headers: { "content-type": "image/jpeg", "x-filename": "user2_only.jpg" },
    });
    const u2AttId = String(u2Up.json?.id);
    const u2DraftRes = await driver2.request("POST", "/api/reimbursements", {
      body: {
        category: "toll",
        amount: "55.00",
        expenseDate: "2026-12-24",
        attachmentIds: [u2AttId],
        submit: false,
      },
    });
    const u2DraftId = String((u2DraftRes.json?.item as ReimbursementListItem).id);

    // user2 访问 user
    report.assertEq((await driver2.request("GET", `/api/reimbursements/${secDraftId}`)).status, 404, "TC-SEC-01 user2 GET user 单据返回 404");
    report.assertEq((await driver2.request("PATCH", `/api/reimbursements/${secDraftId}`, { body: { category: "fuel", amount: "10", expenseDate: "2026-12-24", submit: false } })).status, 404, "TC-SEC-01 user2 PATCH user 单据返回 404");
    report.assertEq((await driver2.request("DELETE", `/api/reimbursements/${secDraftId}`)).status, 404, "TC-SEC-01 user2 DELETE user 单据返回 404");
    report.assertEq((await driver2.request("POST", `/api/reimbursements/${secDraftId}/withdraw`)).status, 404, "TC-SEC-01 user2 withdraw user 单据返回 404");
    report.assertEq((await driver2.request("GET", `/api/attachments/${exclusiveAttId}`)).status, 404, "TC-SEC-01 user2 GET user 附件返回 404");
    report.assertEq((await driver2.request("POST", "/api/reimbursements", { body: { category: "fuel", amount: "50", expenseDate: "2026-12-24", attachmentIds: [exclusiveAttId], submit: false } })).status, 400, "TC-SEC-04 user2 引用 user 附件返回 400");

    // user 访问 user2
    report.assertEq((await driver1.request("GET", `/api/reimbursements/${u2DraftId}`)).status, 404, "TC-SEC-01 user GET user2 单据返回 404");
    report.assertEq((await driver1.request("PATCH", `/api/reimbursements/${u2DraftId}`, { body: { category: "fuel", amount: "10", expenseDate: "2026-12-24", submit: false } })).status, 404, "TC-SEC-01 user PATCH user2 单据返回 404");
    report.assertEq((await driver1.request("DELETE", `/api/reimbursements/${u2DraftId}`)).status, 404, "TC-SEC-01 user DELETE user2 单据返回 404");
    report.assertEq((await driver1.request("POST", `/api/reimbursements/${u2DraftId}/withdraw`)).status, 404, "TC-SEC-01 user withdraw user2 单据返回 404");
    report.assertEq((await driver1.request("GET", `/api/attachments/${u2AttId}`)).status, 404, "TC-SEC-01 user GET user2 附件返回 404");
    report.assertEq((await driver1.request("POST", "/api/reimbursements", { body: { category: "fuel", amount: "50", expenseDate: "2026-12-24", attachmentIds: [u2AttId], submit: false } })).status, 400, "TC-SEC-04 user 引用 user2 附件返回 400");

    // 列表未混入对方单据
    const u1List = ((await driver1.request("GET", "/api/reimbursements")).json as unknown as ListPayload).items;
    const u2List = ((await driver2.request("GET", "/api/reimbursements")).json as unknown as ListPayload).items;
    report.assertTrue(u1List.every((i) => i.ownerUsername === "user"), "TC-SEC-01 user 列表未混入其他司机单据");
    report.assertTrue(u2List.every((i) => i.ownerUsername === "user2"), "TC-SEC-01 user2 列表未混入其他司机单据");

    await driver2.request("DELETE", `/api/reimbursements/${u2DraftId}`);
  }

  // =========================================================================
  // TC-DRV-02~05 + TC-SEC-02/03: 66.50 草稿 -> 88.00 提交 -> 撤回 -> 删除；直接提交
  // =========================================================================
  console.log("\n[M2] 草稿编辑提交、撤回、删除与票据可见性 (TC-DRV-02~05, TC-SEC-02/03)");
  const adminTotalBefore = ((await admin.request("GET", "/api/reimbursements")).json as unknown as ListPayload).summary.totalCents;
  const userTotalBefore = ((await driver1.request("GET", "/api/reimbursements")).json as unknown as ListPayload).summary.totalCents;

  const submit88 = await driver1.request("PATCH", `/api/reimbursements/${secDraftId}`, {
    body: {
      category: "fuel",
      amount: "88.00",
      expenseDate: "2026-12-24",
      vehiclePlate: "沪A99999",
      routeDesc: "草稿改为88元提交",
      merchant: "中石化验收站",
      invoiceNo: "QA-SEC-001",
      notes: "改为88元提交",
      attachmentIds: [exclusiveAttId],
      submit: true,
    },
  });
  report.assertEq(submit88.status, 200, "TC-DRV-03 草稿改为 88.00 元提交返回 200");
  const submittedItem = submit88.json?.item as ReimbursementListItem;
  report.assertEq(submittedItem.status, "submitted", "提交后状态为 submitted");
  report.assertTrue(Boolean(submittedItem.submittedAt), "提交后 submittedAt 非空");
  report.assertEq(submittedItem.logs[submittedItem.logs.length - 1]?.action, "submit", "提交日志记录 submit");

  const adminTotalSubmitted = ((await admin.request("GET", "/api/reimbursements")).json as unknown as ListPayload).summary.totalCents;
  const userTotalSubmitted = ((await driver1.request("GET", "/api/reimbursements")).json as unknown as ListPayload).summary.totalCents;
  report.assertEq(adminTotalSubmitted - adminTotalBefore, 8800, "提交后财务总额增加 8800 分");
  report.assertEq(userTotalSubmitted - userTotalBefore, 8800, "提交后司机总额增加 8800 分");

  // 已提交阶段：财务详情 200、独占票据 200 且 Cache-Control: private, no-store
  report.assertEq((await admin.request("GET", `/api/reimbursements/${secDraftId}`)).status, 200, "TC-SEC-02 提交后财务详情返回 200");
  const adminAttRes = await admin.request("GET", `/api/attachments/${exclusiveAttId}`);
  report.assertEq(adminAttRes.status, 200, "TC-SEC-03 提交后财务图片返回 200");
  report.assertEq(
    adminAttRes.headers.get("cache-control"),
    "private, no-store",
    "TC-SEC-03 图片响应禁止共享缓存 (private, no-store)",
  );

  // 司机越权审批返回 403，非草稿删除返回 409
  report.assertEq(
    (await driver1.request("POST", `/api/reimbursements/${secDraftId}/review`, { body: { decision: "approve" } })).status,
    403,
    "TC-SEC-04 司机越权审批返回 403",
  );
  report.assertEq(
    (await driver1.request("DELETE", `/api/reimbursements/${secDraftId}`)).status,
    409,
    "TC-DRV-04 非草稿删除返回 409",
  );

  // 撤回 -> 财务详情 404、独占票据 404、总额回退
  const withdrawRes = await driver1.request("POST", `/api/reimbursements/${secDraftId}/withdraw`);
  report.assertEq(withdrawRes.status, 200, "TC-DRV-05 撤回待审单返回 200");
  const withdrawnItem = withdrawRes.json?.item as ReimbursementListItem;
  report.assertEq(withdrawnItem.status, "draft", "撤回后状态回退为 draft");
  report.assertEq(withdrawnItem.logs[withdrawnItem.logs.length - 1]?.action, "withdraw", "撤回日志记录 withdraw");
  report.assertEq((await admin.request("GET", `/api/reimbursements/${secDraftId}`)).status, 404, "TC-SEC-02 撤回后财务详情返回 404");
  report.assertEq((await admin.request("GET", `/api/attachments/${exclusiveAttId}`)).status, 404, "TC-SEC-02 撤回后财务图片返回 404");
  const adminTotalWithdrawn = ((await admin.request("GET", "/api/reimbursements")).json as unknown as ListPayload).summary.totalCents;
  report.assertEq(adminTotalWithdrawn, adminTotalBefore, "撤回后财务总额回退原值");

  // 删除草稿
  report.assertEq((await driver1.request("DELETE", `/api/reimbursements/${secDraftId}`)).status, 200, "TC-DRV-04 司机删除草稿返回 200");

  // 直接提交单据 -> 撤回并删除
  const directRes = await driver1.request("POST", "/api/reimbursements", {
    body: { category: "other", amount: "150.00", expenseDate: "2026-12-24", submit: true },
  });
  report.assertEq(directRes.status, 201, "TC-DRV-03 直接提交新建单返回 201");
  const directItem = directRes.json?.item as ReimbursementListItem;
  report.assertEq(directItem.status, "submitted", "直接提交初始状态为 submitted");
  report.assertEq(directItem.logs[0]?.action, "submit", "直接提交首条日志为 submit");
  await driver1.request("POST", `/api/reimbursements/${directItem.id}/withdraw`);
  await driver1.request("DELETE", `/api/reimbursements/${directItem.id}`);

  // =========================================================================
  // 第 3 组：金额精度、字段边界、驳回仅保存 vs 重提、审批终态、重复预警、并发测试
  // =========================================================================
  console.log("\n[M7-A] 金额精度与字段长度/日期边界 (TC-VAL-01, TC-VAL-02)");
  // 合法数字、字符串、整数分
  const validAmounts: { label: string; payload: Record<string, unknown>; cents: number }[] = [
    { label: "数字 0.01", payload: { amount: 0.01 }, cents: 1 },
    { label: "字符串 0.01", payload: { amount: "0.01" }, cents: 1 },
    { label: "数字 42.85", payload: { amount: 42.85 }, cents: 4285 },
    { label: "字符串 42.85", payload: { amount: "42.85" }, cents: 4285 },
    { label: "数字 1000000", payload: { amount: 1000000 }, cents: 100000000 },
    { label: "字符串 1,000,000.00", payload: { amount: "1,000,000.00" }, cents: 100000000 },
    { label: "整数分 amountCents=12345", payload: { amountCents: 12345 }, cents: 12345 },
  ];
  for (const tc of validAmounts) {
    const r = await driver1.request("POST", "/api/reimbursements", {
      body: { category: "fuel", expenseDate: "2026-12-24", submit: false, ...tc.payload },
    });
    report.assertEq(r.status, 201, `TC-VAL-01 合法金额 ${tc.label} 返回 201`);
    const item = r.json?.item as ReimbursementListItem;
    report.assertEq(item.amountCents, tc.cents, `TC-VAL-01 ${tc.label} 存为 ${tc.cents} 分`);
    await driver1.request("DELETE", `/api/reimbursements/${item.id}`);
  }

  // 非法数字与字符串（含数字 12.345）均返回 400
  const invalidAmounts: { label: string; payload: Record<string, unknown> }[] = [
    { label: "数字 12.345", payload: { amount: 12.345 } },
    { label: "字符串 12.345", payload: { amount: "12.345" } },
    { label: "数字 0", payload: { amount: 0 } },
    { label: "字符串 0", payload: { amount: "0" } },
    { label: "数字 -5", payload: { amount: -5 } },
    { label: "字符串 -5", payload: { amount: "-5" } },
    { label: "数字 1000000.01", payload: { amount: 1000000.01 } },
    { label: "字符串 1000000.01", payload: { amount: "1000000.01" } },
    { label: "非金额文本 abc", payload: { amount: "abc" } },
  ];
  for (const tc of invalidAmounts) {
    const r = await driver1.request("POST", "/api/reimbursements", {
      body: { category: "fuel", expenseDate: "2026-12-24", submit: false, ...tc.payload },
    });
    report.assertEq(r.status, 400, `TC-VAL-01 非法金额 ${tc.label} 返回 400`);
  }

  // TC-VAL-02: 日期及 5 个文本字段上限与超限一位
  const boundaryDraft = await driver1.request("POST", "/api/reimbursements", {
    body: {
      category: "other",
      amount: "100.00",
      expenseDate: "2024-02-29",
      vehiclePlate: "A".repeat(32),
      routeDesc: "线".repeat(120),
      merchant: "商".repeat(120),
      invoiceNo: "I".repeat(64),
      notes: "备".repeat(500),
      attachmentIds: [attPngId],
      submit: false,
    },
  });
  report.assertEq(boundaryDraft.status, 201, "TC-VAL-02 合法闰年及五字段恰好上限保存返回 201");
  const bItem = boundaryDraft.json?.item as ReimbursementListItem;
  const bLogCount = bItem.logs.length;

  const invalidBoundaries: { label: string; patch: Record<string, unknown> }[] = [
    { label: "非闰年 2026-02-29", patch: { expenseDate: "2026-02-29" } },
    { label: "无效月份 2026-13-01", patch: { expenseDate: "2026-13-01" } },
    { label: "车牌 33 字符", patch: { vehiclePlate: "A".repeat(33) } },
    { label: "线路 121 字符", patch: { routeDesc: "线".repeat(121) } },
    { label: "商户 121 字符", patch: { merchant: "商".repeat(121) } },
    { label: "票号 65 字符", patch: { invoiceNo: "I".repeat(65) } },
    { label: "备注 501 字符", patch: { notes: "备".repeat(501) } },
  ];
  for (const tc of invalidBoundaries) {
    const r = await driver1.request("PATCH", `/api/reimbursements/${bItem.id}`, {
      body: {
        category: "other",
        amount: "100.00",
        expenseDate: "2026-12-24",
        vehiclePlate: "沪A88291",
        routeDesc: "合法线路",
        merchant: "合法商户",
        invoiceNo: "INV-OK",
        notes: "合法备注",
        attachmentIds: [attPngId],
        submit: false,
        ...tc.patch,
      },
    });
    report.assertEq(r.status, 400, `TC-VAL-02 非法边界 ${tc.label} 返回 400`);
  }
  const bAfter = (await driver1.request("GET", `/api/reimbursements/${bItem.id}`))
    .json?.item as ReimbursementListItem;
  report.assertEq(bAfter.vehiclePlate, "A".repeat(32), "TC-VAL-02 校验失败后原单字段不变");
  report.assertEq(bAfter.attachments.length, 1, "TC-VAL-02 校验失败后附件关联不变");
  report.assertEq(bAfter.logs.length, bLogCount, "TC-VAL-02 校验失败后日志条数不变");
  await driver1.request("DELETE", `/api/reimbursements/${bItem.id}`);

  // =========================================================================
  // TC-DRV-06 & TC-FIN-03~06 & TC-DRV-07: 驳回仅保存 vs 重提、审核、打款、终态只读
  // =========================================================================
  console.log("\n[M4] 驳回仅保存/重提、审批流转、意见边界与终态只读 (TC-DRV-06/07, TC-FIN-03~06)");
  const flowCreate = await driver1.request("POST", "/api/reimbursements", {
    body: {
      category: "fuel",
      amount: "200.00",
      expenseDate: "2026-12-24",
      vehiclePlate: "沪A99999",
      routeDesc: "全流程审批验收单",
      merchant: "中石化验收站",
      invoiceNo: "QA-FLOW-001",
      notes: "初次提交",
      attachmentIds: [attPngId],
      submit: true,
    },
  });
  report.assertEq(flowCreate.status, 201, "创建审批主流程测试单返回 201");
  const flowId = String((flowCreate.json?.item as ReimbursementListItem).id);

  // 驳回原因边界：空白 400、301字 400、300字 200
  const logsBeforeRejectErr = ((await admin.request("GET", `/api/reimbursements/${flowId}`)).json?.item as ReimbursementListItem).logs.length;
  report.assertEq(
    (await admin.request("POST", `/api/reimbursements/${flowId}/review`, {
      body: { decision: "reject", reason: "   " },
    })).status,
    400,
    "TC-FIN-05 驳回原因全空白返回 400",
  );
  report.assertEq(
    (await admin.request("POST", `/api/reimbursements/${flowId}/review`, {
      body: { decision: "reject", reason: "驳".repeat(301) },
    })).status,
    400,
    "TC-FIN-05 驳回原因 301 字符返回 400",
  );
  report.assertEq(
    (await admin.request("POST", `/api/reimbursements/${flowId}/review`, {
      body: { decision: "mark_paid" },
    })).status,
    409,
    "TC-FIN-06 待审核直接打款返回 409",
  );
  const logsAfterRejectErr = ((await admin.request("GET", `/api/reimbursements/${flowId}`)).json?.item as ReimbursementListItem).logs.length;
  report.assertEq(logsAfterRejectErr, logsBeforeRejectErr, "失败审批请求未新增日志");

  const reason300 = `验收驳回：${"字".repeat(295)}`;
  report.assertEq(reason300.length, 300, "构造恰好 300 字符驳回原因");
  const rejectRes = await admin.request("POST", `/api/reimbursements/${flowId}/review`, {
    body: { decision: "reject", reason: reason300 },
  });
  report.assertEq(rejectRes.status, 200, "TC-FIN-05 300 字符驳回返回 200");
  const rejectedItem = rejectRes.json?.item as ReimbursementListItem;
  report.assertEq(rejectedItem.status, "rejected", "驳回后状态为 rejected");
  report.assertEq(rejectedItem.rejectReason, reason300, "驳回原因精确保存");
  report.assertTrue(Boolean(rejectedItem.reviewerName && rejectedItem.reviewedAt), "驳回记录审核人与审核时间");

  // TC-DRV-06: 驳回后补图仅保存 (submit: false) -> 仍为 rejected，审核信息保留
  const saveOnlyRes = await driver1.request("PATCH", `/api/reimbursements/${flowId}`, {
    body: {
      category: "fuel",
      amount: "200.00",
      expenseDate: "2026-12-24",
      vehiclePlate: "沪A99999",
      routeDesc: "补图仅保存",
      merchant: "中石化验收站",
      invoiceNo: "QA-FLOW-001",
      notes: "先补图保存未重提",
      attachmentIds: [attPngId, attJpgId],
      submit: false,
    },
  });
  report.assertEq(saveOnlyRes.status, 200, "TC-DRV-06 驳回后仅保存返回 200");
  const savedOnly = saveOnlyRes.json?.item as ReimbursementListItem;
  report.assertEq(savedOnly.status, "rejected", "TC-DRV-06 仅保存后状态仍为 rejected");
  report.assertEq(savedOnly.rejectReason, reason300, "TC-DRV-06 仅保存保留当前驳回原因");
  report.assertTrue(Boolean(savedOnly.reviewerName && savedOnly.reviewedAt), "TC-DRV-06 仅保存保留审核人与审核时间");
  report.assertEq(savedOnly.attachments.length, 2, "TC-DRV-06 补图已保存");

  // TC-DRV-06: 驳回后重新提交 (submit: true) -> 清空驳回原因、审核人、审核时间，保留旧意见在日志
  const prevSubmittedAt = savedOnly.submittedAt;
  const resubmitRes = await driver1.request("PATCH", `/api/reimbursements/${flowId}`, {
    body: {
      category: "fuel",
      amount: "200.00",
      expenseDate: "2026-12-24",
      vehiclePlate: "沪A99999",
      routeDesc: "补图后重新提交",
      merchant: "中石化验收站",
      invoiceNo: "QA-FLOW-001",
      notes: "已补高清票据重提",
      attachmentIds: [attPngId, attJpgId],
      submit: true,
    },
  });
  report.assertEq(resubmitRes.status, 200, "TC-DRV-06 驳回后重提返回 200");
  const resubmitted = resubmitRes.json?.item as ReimbursementListItem;
  report.assertEq(resubmitted.status, "submitted", "TC-DRV-06 重提后状态变为 submitted");
  report.assertEq(resubmitted.rejectReason, "", "TC-DRV-06 重提后清空 rejectReason");
  report.assertEq(resubmitted.reviewerName, null, "TC-DRV-06 重提后清空 reviewerName");
  report.assertEq(resubmitted.reviewedAt, null, "TC-DRV-06 重提后清空 reviewedAt");
  report.assertTrue(
    Boolean(resubmitted.submittedAt) && resubmitted.submittedAt !== prevSubmittedAt,
    "TC-DRV-06 重提更新 submittedAt",
  );
  report.assertEq(resubmitted.logs[resubmitted.logs.length - 1]?.action, "submit", "TC-DRV-06 重提新增 submit 日志");
  report.assertTrue(
    resubmitted.logs.some((l) => l.action === "reject" && l.comment === reason300),
    "TC-DRV-06 旧驳回意见仍在时间轴日志中",
  );

  // 通过 -> 只读校验 -> 打款 -> 终态只读校验
  const approveRes = await admin.request("POST", `/api/reimbursements/${flowId}/review`, {
    body: { decision: "approve", reason: "票据清晰，准予报销" },
  });
  report.assertEq(approveRes.status, 200, "TC-FIN-03 财务审核通过返回 200");
  const approved = approveRes.json?.item as ReimbursementListItem;
  report.assertEq(approved.status, "approved", "通过后状态为 approved");
  report.assertTrue(Boolean(approved.reviewerName && approved.reviewedAt), "通过记录审核人与时间");

  // 已通过状态下：再次通过/驳回返回 409，司机修改/删除/撤回返回 409
  report.assertEq((await admin.request("POST", `/api/reimbursements/${flowId}/review`, { body: { decision: "approve" } })).status, 409, "TC-FIN-06 已通过再次 approve 返回 409");
  report.assertEq((await admin.request("POST", `/api/reimbursements/${flowId}/review`, { body: { decision: "reject", reason: "测试" } })).status, 409, "TC-FIN-06 已通过再 reject 返回 409");
  report.assertEq((await driver1.request("PATCH", `/api/reimbursements/${flowId}`, { body: { category: "fuel", amount: "200.00", expenseDate: "2026-12-24", submit: true } })).status, 409, "TC-DRV-07 已通过单司机 PATCH 返回 409");
  report.assertEq((await driver1.request("DELETE", `/api/reimbursements/${flowId}`)).status, 409, "TC-DRV-07 已通过单司机 DELETE 返回 409");
  report.assertEq((await driver1.request("POST", `/api/reimbursements/${flowId}/withdraw`)).status, 409, "TC-DRV-07 已通过单司机 withdraw 返回 409");

  const paidRes = await admin.request("POST", `/api/reimbursements/${flowId}/review`, {
    body: { decision: "mark_paid", reason: "网银打款完成" },
  });
  report.assertEq(paidRes.status, 200, "TC-FIN-04 财务标记已打款返回 200");
  const paid = paidRes.json?.item as ReimbursementListItem;
  report.assertEq(paid.status, "paid", "打款后状态为 paid");
  report.assertTrue(Boolean(paid.paidAt), "打款记录 paidAt");
  const paidLogsCount = paid.logs.length;

  // 终态只读
  report.assertEq((await admin.request("POST", `/api/reimbursements/${flowId}/review`, { body: { decision: "mark_paid" } })).status, 409, "TC-FIN-06 已打款重复 mark_paid 返回 409");
  report.assertEq((await admin.request("POST", `/api/reimbursements/${flowId}/review`, { body: { decision: "approve" } })).status, 409, "TC-FIN-06 已打款再 approve 返回 409");
  report.assertEq((await driver1.request("PATCH", `/api/reimbursements/${flowId}`, { body: { category: "fuel", amount: "200.00", expenseDate: "2026-12-24", submit: true } })).status, 409, "TC-DRV-07 已打款单司机 PATCH 返回 409");
  report.assertEq((await driver1.request("DELETE", `/api/reimbursements/${flowId}`)).status, 409, "TC-DRV-07 已打款单司机 DELETE 返回 409");
  report.assertEq((await driver1.request("POST", `/api/reimbursements/${flowId}/withdraw`)).status, 409, "TC-DRV-07 已打款单司机 withdraw 返回 409");
  const paidAfterErr = (await admin.request("GET", `/api/reimbursements/${flowId}`)).json?.item as ReimbursementListItem;
  report.assertEq(paidAfterErr.logs.length, paidLogsCount, "终态非法操作不新增日志");

  // =========================================================================
  // TC-DUP-01~05: 重复预警（同日同额、规范化、优先发票号、草稿豁免、撤回解除）
  // =========================================================================
  console.log("\n[M5] 重复预警全分支验证 (TC-DUP-01~05)");
  // E-04 草稿豁免
  const e04 = await driver1.request("POST", "/api/reimbursements", {
    body: {
      category: "fuel",
      amount: "310.00",
      expenseDate: "2026-12-24",
      invoiceNo: "inv2026122401",
      submit: false,
    },
  });
  report.assertEq(e04.status, 201, "TC-DUP-04 创建同票号草稿 E-04 返回 201");
  const e04Item = e04.json?.item as ReimbursementListItem;
  report.assertEq(e04Item.duplicateWarning, null, "TC-DUP-04 草稿本身豁免重复预警");
  await driver1.request("DELETE", `/api/reimbursements/${e04Item.id}`);

  // E-02 / E-03 同司机同日同额，双方查询均命中，撤回一方后双方均解除
  const e02 = await driver1.request("POST", "/api/reimbursements", {
    body: { category: "parking", amount: "120.00", expenseDate: "2026-12-20", invoiceNo: "PRK-SAME-A", submit: true },
  });
  const e03 = await driver1.request("POST", "/api/reimbursements", {
    body: { category: "toll", amount: "120.00", expenseDate: "2026-12-20", invoiceNo: "TOLL-SAME-B", submit: true },
  });
  const e02Id = String((e02.json?.item as ReimbursementListItem).id);
  const e03Id = String((e03.json?.item as ReimbursementListItem).id);
  const e02Check = (await driver1.request("GET", `/api/reimbursements/${e02Id}`)).json?.item as ReimbursementListItem;
  const e03Check = (await driver1.request("GET", `/api/reimbursements/${e03Id}`)).json?.item as ReimbursementListItem;
  report.assertTrue(String(e02Check.duplicateWarning ?? "").includes("同一司机当日存在相同金额"), "TC-DUP-02 E-02 命中同司机同日同额预警");
  report.assertTrue(String(e03Check.duplicateWarning ?? "").includes("同一司机当日存在相同金额"), "TC-DUP-02 E-03 命中同司机同日同额预警");

  await driver1.request("POST", `/api/reimbursements/${e03Id}/withdraw`);
  const e02AfterWithdraw = (await driver1.request("GET", `/api/reimbursements/${e02Id}`)).json?.item as ReimbursementListItem;
  const e03AfterWithdraw = (await driver1.request("GET", `/api/reimbursements/${e03Id}`)).json?.item as ReimbursementListItem;
  report.assertEq(e02AfterWithdraw.duplicateWarning, null, "TC-DUP-05 撤回 E-03 后 E-02 预警消失");
  report.assertEq(e03AfterWithdraw.duplicateWarning, null, "TC-DUP-05 撤回 E-03 后 E-03 预警消失");

  // 规范化票号（空格 + 小写）且同时命中同日同额时优先提示发票号
  const normA = await driver1.request("POST", "/api/reimbursements", {
    body: { category: "fuel", amount: "135.00", expenseDate: "2026-12-17", invoiceNo: " inv-norm-01 ", submit: true },
  });
  const normB = await driver1.request("POST", "/api/reimbursements", {
    body: { category: "fuel", amount: "135.00", expenseDate: "2026-12-17", invoiceNo: "INV-NORM-01", submit: true },
  });
  const normAId = String((normA.json?.item as ReimbursementListItem).id);
  const normBId = String((normB.json?.item as ReimbursementListItem).id);
  const normACheck = (await driver1.request("GET", `/api/reimbursements/${normAId}`)).json?.item as ReimbursementListItem;
  const normBCheck = (await driver1.request("GET", `/api/reimbursements/${normBId}`)).json?.item as ReimbursementListItem;
  report.assertEq(normACheck.duplicateWarning, "疑似重复：存在相同发票号（INV-NORM-01）的报销记录", "TC-DUP-03 规范化票号且优先提示发票号 (A)");
  report.assertEq(normBCheck.duplicateWarning, "疑似重复：存在相同发票号（INV-NORM-01）的报销记录", "TC-DUP-03 规范化票号且优先提示发票号 (B)");

  if (!keepData) {
    for (const id of [e02Id, e03Id, normAId, normBId]) {
      await driver1.request("POST", `/api/reimbursements/${id}/withdraw`).catch(() => {});
      await driver1.request("DELETE", `/api/reimbursements/${id}`).catch(() => {});
    }
  }

  // =========================================================================
  // TC-VAL-03: 并发审批与撤回竞争
  // =========================================================================
  console.log("\n[M7-B] 并发审批与撤回竞争验证 (TC-VAL-03)");
  // 并发组 1：approve vs reject
  const conc1 = await driver1.request("POST", "/api/reimbursements", {
    body: { category: "fuel", amount: "77.00", expenseDate: "2026-12-24", invoiceNo: "QA-CONC-1", submit: true },
  });
  const conc1Id = String((conc1.json?.item as ReimbursementListItem).id);
  const conc1LogsBefore = (conc1.json?.item as ReimbursementListItem).logs.length;
  const [rApprove, rReject] = await Promise.all([
    admin.request("POST", `/api/reimbursements/${conc1Id}/review`, { body: { decision: "approve", reason: "并发通过" } }),
    admin.request("POST", `/api/reimbursements/${conc1Id}/review`, { body: { decision: "reject", reason: "并发驳回" } }),
  ]);
  const statuses1 = [rApprove.status, rReject.status].sort((a, b) => a - b);
  report.assertTrue(
    statuses1[0] === 200 && statuses1[1] === 409,
    `TC-VAL-03 并发 approve/reject 恰一成功一冲突 (状态码: ${rApprove.status}, ${rReject.status})`,
  );
  const conc1Final = (await admin.request("GET", `/api/reimbursements/${conc1Id}`)).json?.item as ReimbursementListItem;
  report.assertEq(conc1Final.logs.length, conc1LogsBefore + 1, "TC-VAL-03 并发 approve/reject 恰新增 1 条日志");
  const expectedStatus1 = rApprove.status === 200 ? "approved" : "rejected";
  report.assertEq(conc1Final.status, expectedStatus1, `TC-VAL-03 最终状态与成功方一致 (${expectedStatus1})`);

  // 并发组 2：driver withdraw vs admin approve
  const conc2 = await driver1.request("POST", "/api/reimbursements", {
    body: { category: "toll", amount: "88.50", expenseDate: "2026-12-24", invoiceNo: "QA-CONC-2", submit: true },
  });
  const conc2Id = String((conc2.json?.item as ReimbursementListItem).id);
  const conc2LogsBefore = (conc2.json?.item as ReimbursementListItem).logs.length;
  const [rWithdraw, rAdminApprove] = await Promise.all([
    driver1.request("POST", `/api/reimbursements/${conc2Id}/withdraw`),
    admin.request("POST", `/api/reimbursements/${conc2Id}/review`, { body: { decision: "approve", reason: "并发审核" } }),
  ]);
  const conc2Final = (await driver1.request("GET", `/api/reimbursements/${conc2Id}`)).json?.item as ReimbursementListItem;
  if (rWithdraw.status === 200) {
    report.assertEq(rAdminApprove.status, 404, "TC-VAL-03 撤回先成功时财务返回 404（已隐藏草稿）");
    report.assertEq(conc2Final.status, "draft", "TC-VAL-03 撤回先成功最终状态为 draft");
    if (!keepData) {
      await driver1.request("DELETE", `/api/reimbursements/${conc2Id}`);
    }
  } else {
    report.assertEq(rAdminApprove.status, 200, "TC-VAL-03 财务通过先成功返回 200");
    report.assertEq(rWithdraw.status, 409, "TC-VAL-03 通过先成功时司机撤回返回 409");
    report.assertEq(conc2Final.status, "approved", "TC-VAL-03 通过先成功最终状态为 approved");
  }
  report.assertEq(conc2Final.logs.length, conc2LogsBefore + 1, "TC-VAL-03 并发 withdraw/approve 恰新增 1 条日志");

  await driver1.logout();
  await admin.logout();
  if (hasSecondUser) await driver2.logout();

  console.log(`\n=== 后端 API ${modeLabel} 完成 ===`);
  console.log(`通过断言: ${report.passed} 项 | 跳过项: ${report.skipped.length} 项`);
  if (report.skipped.length > 0) {
    console.log("跳过清单（本次并非完整验收）:");
    for (const item of report.skipped) console.log(`  - ${item}`);
  } else {
    console.log("无跳过项，所有必测接口断言已全部通过。");
  }
  console.log("说明：状态为 paid/approved/rejected 的流程与并发测试记录会按审计规则保留在测试库中，请在独立测试库运行。");
}

if (import.meta.main) {
  const args = new Set(Deno.args);
  const readFlag = (prefix: string) => {
    const found = Deno.args.find((arg) => arg.startsWith(prefix));
    return found ? found.slice(prefix.length) : undefined;
  };
  const origin = readFlag("--origin=") ?? "http://127.0.0.1:8001";
  const credentials = {
    userPass: readFlag("--user-password="),
    user2Pass: readFlag("--user2-password="),
    adminPass: readFlag("--admin-password="),
  };

  try {
    if (args.has("--generate-receipts")) {
      await generateReceipts(join(Deno.cwd(), "testdata", "receipts"));
    }
    if (args.has("--check-baseline")) {
      const testData = await loadTestData();
      const report = new RunnerReport();
      await runReadOnlyBaselineCheck(origin, testData, report, true, credentials);
      console.log(`\n=== 只读基准核对全部通过 (${report.passed} 项断言，零数据写入) ===`);
    }
    if (args.has("--full-acceptance")) {
      await runApiSuite(origin, "full", args.has("--keep-data"), credentials);
    } else if (args.has("--smoke-api")) {
      await runApiSuite(origin, "smoke", args.has("--keep-data"), credentials);
    }
    if (
      !args.has("--generate-receipts") &&
      !args.has("--check-baseline") &&
      !args.has("--full-acceptance") &&
      !args.has("--smoke-api")
    ) {
      console.log("用法:");
      console.log(
        "  生成测试小票图片: deno run --allow-env --allow-read --allow-write --allow-ffi testdata/acceptance_data_tool.ts --generate-receipts",
      );
      console.log(
        "  只读核对基准统计: deno run --allow-env --allow-net --allow-read testdata/acceptance_data_tool.ts --check-baseline [--origin=http://127.0.0.1:8001]",
      );
      console.log(
        "  完整验收(严检基准): deno run --allow-env --allow-net --allow-read --allow-ffi testdata/acceptance_data_tool.ts --full-acceptance [--origin=http://127.0.0.1:8001]",
      );
      console.log(
        "  普通冒烟(列跳过项): deno run --allow-env --allow-net --allow-read --allow-ffi testdata/acceptance_data_tool.ts --smoke-api [--origin=http://127.0.0.1:8001]",
      );
    }
  } catch (error) {
    console.error(`\n[FAILED] ${error instanceof Error ? error.message : String(error)}`);
    Deno.exit(1);
  }
}
