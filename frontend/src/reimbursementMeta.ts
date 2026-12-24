import type {
  ReimbursementAction,
  ReimbursementCategory,
  ReimbursementStatus,
} from "../../backend/reimbursement_rules.ts";
import type { RecognitionResult } from "./api.ts";

export interface CategoryMeta {
  label: string;
  shortDesc: string;
  color: string;
  bg: string;
}

export const CATEGORY_META: Record<ReimbursementCategory, CategoryMeta> = {
  fuel: { label: "加油费", shortDesc: "柴油 / 汽油 / 充电", color: "#136759", bg: "#e4f4f0" },
  toll: { label: "过路过桥", shortDesc: "高速 ETC / 路桥费", color: "#1a659e", bg: "#e6f2fa" },
  maintenance: { label: "维修保养", shortDesc: "维保 / 换胎 / 配件", color: "#b6680c", bg: "#fdf3e2" },
  parking: { label: "停车费", shortDesc: "服务区 / 园区泊车", color: "#5e4b9b", bg: "#f0ecfa" },
  lodging: { label: "住宿餐饮", shortDesc: "跨夜住宿 / 餐补", color: "#b83b5e", bg: "#fcebf0" },
  other: { label: "其他费用", shortDesc: "装卸 / 消杀 / 篷布", color: "#546b73", bg: "#edf2f4" },
};

export interface ReimbursementPrefill {
  title?: string;
  category?: ReimbursementCategory;
  amount?: string;
  expenseDate?: string;
  vehiclePlate?: string;
  routeDesc?: string;
  merchant?: string;
  notes?: string;
  initialAiMode?: "image" | "text";
}

export interface QuickPreset {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  category: ReimbursementCategory;
  prefill: ReimbursementPrefill;
}

export const DRIVER_QUICK_PRESETS: QuickPreset[] = [
  {
    id: "preset-fuel",
    title: "干线加油补能",
    subtitle: "服务区 0号柴油",
    badge: "常用 ¥400",
    category: "fuel",
    prefill: {
      title: "快捷记账 · 干线加油补能",
      category: "fuel",
      amount: "400.00",
      merchant: "中国石化高速服务区加油站",
      notes: "0号柴油补油，干线运输途中加注。",
    },
  },
  {
    id: "preset-toll",
    title: "高速 ETC 通行",
    subtitle: "省际高速路桥费",
    badge: "常用 ¥180",
    category: "toll",
    prefill: {
      title: "快捷记账 · 高速 ETC 通行",
      category: "toll",
      amount: "180.00",
      merchant: "高速公路联网营运管理中心",
      notes: "货车高速通行费，附电子通行凭证。",
    },
  },
  {
    id: "preset-parking",
    title: "园区过夜停车",
    subtitle: "货运枢纽 / 物流园",
    badge: "常用 ¥45",
    category: "parking",
    prefill: {
      title: "快捷记账 · 园区过夜停车",
      category: "parking",
      amount: "45.00",
      merchant: "智慧物流园区停车场",
      notes: "夜间等待装卸货过夜停放。",
    },
  },
  {
    id: "preset-lodging",
    title: "跨夜食宿补贴",
    subtitle: "长途干线标准住宿",
    badge: "标准 ≤¥320",
    category: "lodging",
    prefill: {
      title: "快捷记账 · 跨夜食宿补贴",
      category: "lodging",
      amount: "260.00",
      merchant: "如家精选酒店",
      notes: "跨省长途干线夜间待装住宿 1 晚。",
    },
  },
  {
    id: "preset-maintenance",
    title: "车辆维保检修",
    subtitle: "保养 / 补胎 / 配件",
    badge: "定点维保",
    category: "maintenance",
    prefill: {
      title: "快捷记账 · 车辆维保检修",
      category: "maintenance",
      merchant: "安驰商用车维修服务中心",
      notes: "定点维保站例行安全检修与易损件更换。",
    },
  },
  {
    id: "preset-other",
    title: "装卸 / 篷布杂费",
    subtitle: "车厢消杀 / 绑带雨布",
    badge: "零星垫付",
    category: "other",
    prefill: {
      title: "快捷记账 · 装卸 / 杂费",
      category: "other",
      amount: "120.00",
      merchant: "货运综合补给站",
      notes: "随车加固绑带、雨布或货厢消杀支出。",
    },
  },
];

export interface CategoryPresetOptions {
  amounts: string[];
  merchants: string[];
  routes: string[];
  notesTemplates: string[];
}

export const CATEGORY_PRESETS: Record<ReimbursementCategory, CategoryPresetOptions> = {
  fuel: {
    amounts: ["200.00", "350.00", "450.00", "600.00"],
    merchants: [
      "中国石化京沪高速昆山服务区加油站",
      "中国石油沪杭高速嘉兴服务区",
      "中海油高速干线补能站",
    ],
    routes: [
      "上海宝山仓 → 南京江宁分拨中心",
      "上海奉贤 → 杭州萧山干线",
      "苏州工业园 → 宁波北仑港",
    ],
    notesTemplates: [
      "0号柴油补油，干线满载往返。",
      "冷链干线返程补油，已核对里程。",
    ],
  },
  toll: {
    amounts: ["85.00", "180.00", "260.00", "380.00"],
    merchants: [
      "江苏高速公路联网营运管理中心",
      "浙江沪杭甬高速公路股份有限公司",
      "上海高速公路电子不停车收费中心",
    ],
    routes: [
      "沪宁高速上海安亭 → 苏州园区",
      "苏州工业园 → 宁波北仑港集装箱班车",
      "京沪高速昆山 → 无锡互通",
    ],
    notesTemplates: [
      "货车二型高速通行费，ETC 电子发票。",
      "集港加急干线高速通行费。",
    ],
  },
  maintenance: {
    amounts: ["280.00", "680.00", "1260.00", "2400.00"],
    merchants: [
      "安驰商用车维修服务中心",
      "嘉定重卡定点维保站",
      "高速应急流动补胎救援",
    ],
    routes: [
      "季度例行保养 · 嘉定定点维保站",
      "干线途中轮胎检修",
    ],
    notesTemplates: [
      "更换机油、柴油滤芯及刹车片安全巡检。",
      "后轮扎钉应急补胎及动平衡检查。",
    ],
  },
  parking: {
    amounts: ["20.00", "45.00", "80.00", "120.00"],
    merchants: [
      "嘉定智慧物流园区停车场",
      "无锡经开物流中心重卡停放区",
      "宁波北仑港集卡待装停车场",
    ],
    routes: [
      "嘉定综合货运枢纽过夜停放",
      "港口夜间排队待装停放",
    ],
    notesTemplates: [
      "夜间等待次日早班装货过夜停放。",
      "卸货排队超时园区停车费。",
    ],
  },
  lodging: {
    amounts: ["180.00", "240.00", "320.00"],
    merchants: [
      "如家精选酒店（宁波北仑港店）",
      "汉庭酒店（南京江宁物流园店）",
      "服务区司机之家住宿餐饮",
    ],
    routes: [
      "跨省长途干线 · 港口夜间待装",
      "华东双程干线中转过夜",
    ],
    notesTemplates: [
      "跨夜装柜住宿 1 晚（标准差旅补助内）。",
      "长途跨省晚班卸货含餐住宿。",
    ],
  },
  other: {
    amounts: ["50.00", "120.00", "200.00"],
    merchants: [
      "昆山货运综合补给站",
      "冷链园区车辆消杀中心",
      "港口码头装卸服务部",
    ],
    routes: [
      "冷链车厢消杀及防水篷布采购",
      "临时装卸加固辅材采购",
    ],
    notesTemplates: [
      "购买防雨篷布、紧绳器及货厢绑带。",
      "冷链发车前例行车厢清洁消杀。",
    ],
  },
};

export const AI_SENTENCE_EXAMPLES: string[] = [
  "今天开沪A88291跑苏州线过路费180元，江苏高速ETC",
  "昨天在昆山服务区中石化加0号柴油456.8元，发票号INV998877",
  "在嘉定物流园过夜停车花了45元，等早班装车",
];

export const STATUS_META: Record<ReimbursementStatus, { label: string; badgeClass: string }> = {
  draft: { label: "草稿", badgeClass: "badge badge-draft" },
  submitted: { label: "待审核", badgeClass: "badge badge-submitted" },
  approved: { label: "已通过", badgeClass: "badge badge-approved" },
  rejected: { label: "已驳回", badgeClass: "badge badge-rejected" },
  paid: { label: "已打款", badgeClass: "badge badge-paid" },
};

export const ACTION_LABEL: Record<ReimbursementAction, string> = {
  create_draft: "保存草稿",
  submit: "提交审核",
  update: "更新单据",
  withdraw: "撤回草稿",
  approve: "审核通过",
  reject: "审核驳回",
  mark_paid: "确认打款",
};

export function formatYuan(cents: number): string {
  const value = cents / 100;
  return `¥ ${value.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${month}-${day} ${hours}:${minutes}`;
}

export function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export const RECEIPT_AI_INSTRUCTIONS = [
  "提取运输报销信息并返回 JSON，字段包括：",
  "category（枚举：fuel/toll/maintenance/parking/lodging/other）、",
  "amount（数字，单位元，最多两位小数）、",
  "expenseDate（YYYY-MM-DD 格式日期）、",
  "vehiclePlate（车牌号，如沪A88291）、",
  "routeDesc（行程线路或服务区/地点摘要）、",
  "merchant（商户或开票方名称）、",
  "invoiceNo（发票号或凭证编号）、",
  "notes（简短费用说明）。",
  "无法确认的字段请省略。",
].join("");

export interface ParsedAiDraft {
  category?: ReimbursementCategory;
  amount?: string;
  expenseDate?: string;
  vehiclePlate?: string;
  routeDesc?: string;
  merchant?: string;
  invoiceNo?: string;
  notes?: string;
}

export type AiDraftField = keyof ParsedAiDraft;

const MIN_AMOUNT_CENTS = 1;
const MAX_AMOUNT_CENTS = 100_000_000;
const STRICT_AMOUNT_PATTERN = /^\d+(?:\.\d{1,2})?$/;

function numberToPlainDecimal(value: number): string {
  const raw = value.toString();
  if (!/[eE]/.test(raw)) return raw;
  const [mantissa, expPart] = raw.toLowerCase().split("e");
  const exp = Number(expPart);
  const [intPart, fracPart = ""] = mantissa.split(".");
  const digits = intPart + fracPart;
  const decimalPos = intPart.length + exp;
  if (decimalPos <= 0) {
    return `0.${"0".repeat(-decimalPos)}${digits}`;
  }
  if (decimalPos >= digits.length) {
    return `${digits}${"0".repeat(decimalPos - digits.length)}`;
  }
  return `${digits.slice(0, decimalPos)}.${digits.slice(decimalPos)}`;
}

function parseStrictDecimalToYuanString(decimalText: string): string | undefined {
  if (!STRICT_AMOUNT_PATTERN.test(decimalText)) return undefined;
  const [yuanPart, fenPart = ""] = decimalText.split(".");
  const cents = Number(yuanPart) * 100 + Number(fenPart.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents < MIN_AMOUNT_CENTS || cents > MAX_AMOUNT_CENTS) {
    return undefined;
  }
  const yuan = Math.floor(cents / 100);
  const fen = String(cents % 100).padStart(2, "0");
  return `${yuan}.${fen}`;
}

function parseAiAmount(rawAmount: unknown): string | undefined {
  if (typeof rawAmount === "number") {
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) return undefined;
    return parseStrictDecimalToYuanString(numberToPlainDecimal(rawAmount));
  }
  if (typeof rawAmount === "string") {
    const stripped = rawAmount
      .trim()
      .replace(/^(?:¥|￥|cny|rmb)\s*/i, "")
      .replace(/\s*元$/, "")
      .trim()
      .replace(/,/g, "");
    return parseStrictDecimalToYuanString(stripped);
  }
  return undefined;
}

function parseAiDate(rawDate: unknown): string | undefined {
  if (typeof rawDate !== "string") return undefined;
  const normalized = rawDate
    .trim()
    .replace(/[./年]/g, "-")
    .replace(/月/g, "-")
    .replace(/日/g, "");
  const match = normalized.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return undefined;
  }
  return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
}

function normalizeCategory(raw: unknown): ReimbursementCategory | undefined {
  if (typeof raw !== "string") return undefined;
  const text = raw.trim().toLowerCase();
  if (text === "fuel" || /油|柴油|汽油|加气|充电|diesel|fuel/.test(text)) return "fuel";
  if (text === "toll" || /过路|过桥|高速|通行|etc|toll|expressway/.test(text)) return "toll";
  if (text === "maintenance" || /修|保养|轮胎|机油|维保|service|repair/.test(text)) {
    return "maintenance";
  }
  if (text === "parking" || /停车|泊车|park/.test(text)) return "parking";
  if (text === "lodging" || /住|酒店|宾馆|餐|饭|hotel|food/.test(text)) return "lodging";
  if (text === "other" || /其他/.test(text)) return "other";
  return undefined;
}

export function extractAiDraft(result: RecognitionResult | null): ParsedAiDraft {
  if (!result) return {};
  const draft: ParsedAiDraft = {};

  const category = normalizeCategory(result.category ?? result.type);
  if (category) draft.category = category;

  const amount = parseAiAmount(result.amount ?? result.total ?? result.totalAmount);
  if (amount) draft.amount = amount;

  const expenseDate = parseAiDate(result.expenseDate ?? result.date);
  if (expenseDate) draft.expenseDate = expenseDate;

  const readStr = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : "");
  const plate = readStr(result.vehiclePlate ?? result.plate);
  if (plate) draft.vehiclePlate = plate.toUpperCase();

  const route = readStr(result.routeDesc ?? result.route);
  if (route) draft.routeDesc = route;

  const merchant = readStr(result.merchant ?? result.vendor ?? result.seller);
  if (merchant) draft.merchant = merchant;

  const invoiceNo = readStr(result.invoiceNo ?? result.invoiceNumber);
  if (invoiceNo) draft.invoiceNo = invoiceNo.toUpperCase();

  const notes = readStr(result.notes ?? result.summary ?? result.text);
  if (notes) draft.notes = notes;

  return draft;
}
