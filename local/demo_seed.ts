import { Buffer } from "node:buffer";
import sharp from "sharp";
import type {
  ReimbursementAction,
  ReimbursementCategory,
  ReimbursementStatus,
} from "../backend/reimbursement_rules.ts";
import { db } from "./db.ts";
import { saveVerifiedAttachmentBytes } from "./files.ts";

interface ReceiptTemplate {
  title: string;
  subtitle: string;
  invoiceNo: string;
  plate: string;
  date: string;
  amount: string;
  accent: string;
  detailLine: string;
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function renderReceiptPng(template: ReceiptTemplate): Promise<Uint8Array> {
  const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="640" height="820" viewBox="0 0 640 820">
  <rect width="640" height="820" fill="#eef3f4"/>
  <rect x="36" y="32" width="568" height="756" rx="18" fill="#ffffff" stroke="#d4dfe2" stroke-width="2"/>
  <rect x="36" y="32" width="568" height="122" rx="18" fill="${template.accent}"/>
  <rect x="36" y="130" width="568" height="24" fill="${template.accent}"/>
  <text x="72" y="88" font-family="Arial, sans-serif" font-size="28" font-weight="700" fill="#ffffff">${
    escapeXml(template.title)
  }</text>
  <text x="72" y="122" font-family="Arial, sans-serif" font-size="16" fill="#d9ece8">${
    escapeXml(template.subtitle)
  }</text>

  <text x="72" y="210" font-family="Arial, sans-serif" font-size="15" fill="#637880">TOTAL AMOUNT (CNY)</text>
  <text x="72" y="264" font-family="Arial, sans-serif" font-size="48" font-weight="700" fill="#112b32">CNY ${
    escapeXml(template.amount)
  }</text>
  <line x1="72" y1="296" x2="568" y2="296" stroke="#d9e4e7" stroke-width="2" stroke-dasharray="6 6"/>

  <text x="72" y="352" font-family="Arial, sans-serif" font-size="15" fill="#637880">INVOICE NO.</text>
  <text x="260" y="352" font-family="Consolas, monospace" font-size="18" font-weight="700" fill="#142a34">${
    escapeXml(template.invoiceNo)
  }</text>

  <text x="72" y="406" font-family="Arial, sans-serif" font-size="15" fill="#637880">DATE</text>
  <text x="260" y="406" font-family="Consolas, monospace" font-size="18" fill="#142a34">${
    escapeXml(template.date)
  }</text>

  <text x="72" y="460" font-family="Arial, sans-serif" font-size="15" fill="#637880">VEHICLE PLATE</text>
  <text x="260" y="460" font-family="Consolas, monospace" font-size="18" font-weight="700" fill="#142a34">${
    escapeXml(template.plate)
  }</text>

  <text x="72" y="514" font-family="Arial, sans-serif" font-size="15" fill="#637880">DESCRIPTION</text>
  <text x="260" y="514" font-family="Arial, sans-serif" font-size="17" fill="#142a34">${
    escapeXml(template.detailLine)
  }</text>

  <line x1="72" y1="564" x2="568" y2="564" stroke="#d9e4e7" stroke-width="2" stroke-dasharray="6 6"/>

  <g transform="translate(430, 610) rotate(-14)">
    <circle cx="52" cy="52" r="46" fill="none" stroke="#c83e4d" stroke-width="3.5" opacity="0.72"/>
    <circle cx="52" cy="52" r="36" fill="none" stroke="#c83e4d" stroke-width="1.5" opacity="0.6"/>
    <text x="52" y="48" text-anchor="middle" font-family="Arial, sans-serif" font-size="12" font-weight="700" fill="#c83e4d" opacity="0.82">VERIFIED</text>
    <text x="52" y="66" text-anchor="middle" font-family="Arial, sans-serif" font-size="11" fill="#c83e4d" opacity="0.82">E-RECEIPT</text>
  </g>

  <rect x="72" y="620" width="260" height="84" rx="10" fill="#f5f8f9" stroke="#dde7ea"/>
  <text x="90" y="652" font-family="Arial, sans-serif" font-size="14" font-weight="700" fill="#1f4950">FLEET DEMO VOUCHER</text>
  <text x="90" y="680" font-family="Consolas, monospace" font-size="13" fill="#5e747c">AUTH #${
    escapeXml(template.invoiceNo.slice(-6))
  } · PAID</text>
</svg>`.trim();
  const buffer = await sharp(Buffer.from(svg)).png().toBuffer();
  return new Uint8Array(buffer);
}

function daysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

interface SeedSpec {
  ownerUsername: "user" | "user2";
  category: ReimbursementCategory;
  amountCents: number;
  daysBack: number;
  vehiclePlate: string;
  routeDesc: string;
  merchant: string;
  invoiceNo: string;
  notes: string;
  status: ReimbursementStatus;
  rejectReason?: string;
  receipt?: Omit<ReceiptTemplate, "date" | "invoiceNo" | "plate" | "amount">;
  logs: { by: "owner" | "admin"; action: ReimbursementAction; comment: string }[];
}

export async function seedDemoReimbursements(): Promise<void> {
  const users = await db().query<{ subject: string; username: string; displayName: string }>(
    `select subject, username, display_name as "displayName" from local_users`,
  );
  const userByName = new Map(users.map((u) => [u.username, u]));
  const driver1 = userByName.get("user");
  const admin = userByName.get("admin");
  if (!driver1 || !admin) return;
  const driver2 = userByName.get("user2") ?? driver1;

  const existing = await db().queryOne<{ count: string }>(
    "select count(*)::text as count from reimbursements",
  );
  if (Number(existing?.count ?? "0") > 0) return;

  const specs: SeedSpec[] = [
    {
      ownerUsername: "user",
      category: "fuel",
      amountCents: 42850,
      daysBack: 0,
      vehiclePlate: "沪A88291",
      routeDesc: "上海宝山仓 → 南京江宁分拨中心",
      merchant: "中国石化京沪高速昆山服务区加油站",
      invoiceNo: "INV2026122401",
      notes: "0号柴油 58.2L，冷链干线满载往返补油。",
      status: "submitted",
      receipt: {
        title: "SINOPEC FUEL RECEIPT",
        subtitle: "Kunshan Service Area · 0# Diesel 58.2L",
        accent: "#136759",
        detailLine: "Highway Diesel Refuel",
      },
      logs: [{ by: "owner", action: "submit", comment: "上传加油小票并提交财务审核" }],
    },
    {
      ownerUsername: "user",
      category: "toll",
      amountCents: 18500,
      daysBack: 1,
      vehiclePlate: "沪A88291",
      routeDesc: "沪宁高速上海安亭 → 苏州园区",
      merchant: "江苏高速公路联网营运管理中心",
      invoiceNo: "ETC2026122308",
      notes: "货车二型通行费，电子发票已补拍。",
      status: "rejected",
      rejectReason: "原上传小票金额区域反光模糊，请重新上传清晰电子通行费发票后再提交。",
      receipt: {
        title: "EXPRESSWAY TOLL E-TICKET",
        subtitle: "G2 Beijing-Shanghai Expressway · ETC",
        accent: "#2c5f7c",
        detailLine: "Anting to Suzhou Park",
      },
      logs: [
        { by: "owner", action: "submit", comment: "提交过路费报销单" },
        {
          by: "admin",
          action: "reject",
          comment: "原上传小票金额区域反光模糊，请重新上传清晰电子通行费发票后再提交。",
        },
      ],
    },
    {
      ownerUsername: "user",
      category: "maintenance",
      amountCents: 126000,
      daysBack: 2,
      vehiclePlate: "沪A88291",
      routeDesc: "季度例行保养 · 嘉定定点维保站",
      merchant: "安驰商用车维修服务中心",
      invoiceNo: "SRV2026122219",
      notes: "更换机油、柴油滤芯及后轮刹车片安全巡检。",
      status: "approved",
      receipt: {
        title: "VEHICLE SERVICE INVOICE",
        subtitle: "Anchi Commercial Truck Maintenance",
        accent: "#35536b",
        detailLine: "Oil Filter & Brake Pad Check",
      },
      logs: [
        { by: "owner", action: "submit", comment: "提交季度车辆维保结算单" },
        { by: "admin", action: "approve", comment: "维保明细与定点报价单一致，审核通过" },
      ],
    },
    {
      ownerUsername: "user",
      category: "parking",
      amountCents: 4500,
      daysBack: 0,
      vehiclePlate: "沪A88291",
      routeDesc: "嘉定综合货运枢纽过夜停放",
      merchant: "嘉定智慧物流园区停车场",
      invoiceNo: "PRK2026122405",
      notes: "待补充装车单号后一并提交。",
      status: "draft",
      logs: [{ by: "owner", action: "create_draft", comment: "暂存园区停车费草稿" }],
    },
    {
      ownerUsername: "user",
      category: "fuel",
      amountCents: 39600,
      daysBack: 5,
      vehiclePlate: "沪A88291",
      routeDesc: "上海奉贤 → 杭州萧山干线",
      merchant: "中国石油沪杭高速嘉兴服务区",
      invoiceNo: "INV2026121902",
      notes: "干线配送返程加油，已核验里程。",
      status: "paid",
      receipt: {
        title: "PETROCHINA FUEL RECEIPT",
        subtitle: "Jiaxing Service Area · 0# Diesel 54.0L",
        accent: "#136759",
        detailLine: "Shanghai-Hangzhou Line Fuel",
      },
      logs: [
        { by: "owner", action: "submit", comment: "提交沪杭线加油报销" },
        { by: "admin", action: "approve", comment: "油耗与里程匹配，准予报销" },
        { by: "admin", action: "mark_paid", comment: "已通过企业网银批量打款" },
      ],
    },
    {
      ownerUsername: "user2",
      category: "toll",
      amountCents: 26800,
      daysBack: 0,
      vehiclePlate: "苏E55102",
      routeDesc: "苏州工业园 → 宁波北仑港集装箱班车",
      merchant: "浙江沪杭甬高速公路股份有限公司",
      invoiceNo: "INV2026122401",
      notes: "集港加急单，注意核对发票号（用于演示重复发票号预警）。",
      status: "submitted",
      receipt: {
        title: "ZHEJIANG HIGHWAY TOLL",
        subtitle: "Ningbo Beilun Port Corridor · Truck",
        accent: "#2c5f7c",
        detailLine: "Suzhou to Beilun Port Toll",
      },
      logs: [{ by: "owner", action: "submit", comment: "提交集港高速通行费报销单" }],
    },
    {
      ownerUsername: "user2",
      category: "lodging",
      amountCents: 32000,
      daysBack: 3,
      vehiclePlate: "苏E55102",
      routeDesc: "跨省长途干线 · 宁波港夜间待装",
      merchant: "如家精选酒店（宁波北仑港店）",
      invoiceNo: "HTL2026122104",
      notes: "跨夜装柜住宿 1 晚（标准差旅补助内）。",
      status: "paid",
      receipt: {
        title: "HOMEINN HOTEL FOLIO",
        subtitle: "Ningbo Beilun Port · 1 Night Lodging",
        accent: "#b83b5e",
        detailLine: "Inter-Province Overnight Stay",
      },
      logs: [
        { by: "owner", action: "submit", comment: "提交长途跨夜住宿报销" },
        { by: "admin", action: "approve", comment: "符合长途跨夜住宿标准，审核通过" },
        { by: "admin", action: "mark_paid", comment: "已随本周报销批次完成打款" },
      ],
    },
  ];

  const preparedAttachments = new Map<number, string>();
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    if (!spec.receipt) continue;
    const owner = spec.ownerUsername === "user2" ? driver2 : driver1;
    const date = daysAgo(spec.daysBack);
    const asciiPlate = spec.vehiclePlate.replace(/^沪/, "SH-").replace(/^苏/, "JS-");
    const pngBytes = await renderReceiptPng({
      ...spec.receipt,
      date,
      invoiceNo: spec.invoiceNo,
      plate: asciiPlate,
      amount: (spec.amountCents / 100).toFixed(2),
    });
    const saved = await saveVerifiedAttachmentBytes(
      owner.subject,
      `${spec.invoiceNo.toLowerCase()}.png`,
      "image/png",
      pngBytes,
    );
    preparedAttachments.set(i, saved.id);
  }

  await db().tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(1279417681, 4)");
    const check = await tx.queryOne<{ count: string }>(
      "select count(*)::text as count from reimbursements",
    );
    if (Number(check?.count ?? "0") > 0) return;

    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      const owner = spec.ownerUsername === "user2" ? driver2 : driver1;
      const id = crypto.randomUUID();
      const expenseDate = daysAgo(spec.daysBack);
      const isSubmitted = spec.status !== "draft";
      const isReviewed = spec.status === "approved" || spec.status === "rejected" ||
        spec.status === "paid";
      const isPaid = spec.status === "paid";

      await tx.query(
        `insert into reimbursements (
          id, owner_subject, category, amount_cents, expense_date,
          vehicle_plate, route_desc, merchant, invoice_no, notes,
          status, reject_reason, reviewer_subject, submitted_at, reviewed_at, paid_at,
          created_at, updated_at
        ) values (
          $1, $2, $3, $4, $5::date,
          $6, $7, $8, $9, $10,
          $11, $12, $13,
          ${isSubmitted ? "now() - ($14::integer * interval '6 hours')" : "null"},
          ${isReviewed ? "now() - ($14::integer * interval '3 hours')" : "null"},
          ${isPaid ? "now() - ($14::integer * interval '1 hour')" : "null"},
          now() - ($14::integer * interval '8 hours'),
          now() - ($14::integer * interval '1 hour')
        )`,
        [
          id,
          owner.subject,
          spec.category,
          spec.amountCents,
          expenseDate,
          spec.vehiclePlate,
          spec.routeDesc,
          spec.merchant,
          spec.invoiceNo,
          spec.notes,
          spec.status,
          spec.rejectReason ?? "",
          isReviewed ? admin.subject : null,
          spec.daysBack + 1,
        ],
      );

      const attachmentId = preparedAttachments.get(i);
      if (attachmentId) {
        await tx.query(
          `insert into reimbursement_attachments (reimbursement_id, attachment_id, sort_order)
           values ($1, $2, 0)`,
          [id, attachmentId],
        );
      }

      for (let logIndex = 0; logIndex < spec.logs.length; logIndex++) {
        const entry = spec.logs[logIndex];
        const actor = entry.by === "admin" ? admin : owner;
        await tx.query(
          `insert into reimbursement_logs (
            id, reimbursement_id, actor_subject, actor_name, action, comment, created_at
          ) values (
            $1, $2, $3, $4, $5, $6,
            now() - ($7::integer * interval '6 hours') + ($8::integer * interval '45 minutes')
          )`,
          [
            crypto.randomUUID(),
            id,
            actor.subject,
            actor.displayName,
            entry.action,
            entry.comment,
            spec.daysBack + 1,
            logIndex,
          ],
        );
      }
    }
  });
}
