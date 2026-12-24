// 生成泳道图 SVG：node docs/diagrams/render/swimlane-svg.mjs
// 布局为「泳道 = 行，阶段 = 列」的网格，边使用显式锚点 + 折点，保证可读性。
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const LEFT = 176;
const COLW = 300;
const LANE_H = 200;
const TOP = 100;
const NODE_W = 250;
const GAP = 14;

const PHASES = ["登录与录入", "识别与核对", "校验与提交", "审核", "付款", "通知与查询"];

const LANES = [
  { title: ["司机", "手机端"], tint: "#fdf0f5" },
  { title: ["前端", "React", "frontend/src"], tint: "#eef7f4" },
  { title: ["服务端", "Deno API", "local/ + backend/"], tint: "#f6f1e8" },
  { title: ["数据", "PostgreSQL", "local/migrations"], tint: "#eef3fa" },
  { title: ["财务", "电脑端"], tint: "#f3effa" },
  { title: ["线下与外部服务", ""], tint: "#eef8ee" },
];

// tone: exist 现有能力 / new 新增 / ext 外部 / todo 待确认
const NODES = [
  { id: "D1", lane: 0, phase: 0, step: 1, tone: "user", lines: ["垫付费用后打开聊天", "发送费用信息与票据照片"] },
  { id: "D2", lane: 0, phase: 1, step: 6, tone: "user", lines: ["核对识别结果", "修改或手工填写", "补齐必填项"] },
  { id: "D3", lane: 0, phase: 2, step: 7, tone: "user", lines: ["确认提交", "（审核前仍可修改）"] },
  { id: "D4", lane: 0, phase: 3, tone: "user", lines: ["收到拒绝原因后", "修改原单重新提交"] },
  { id: "D5", lane: 0, phase: 5, step: 18, tone: "user", lines: ["接收三类通知", "查看本人记录与状态"] },

  { id: "F1", lane: 1, phase: 0, step: 2, tone: "exist", lines: ["聊天式录入页", "上传附件 + 调识别", "（复用登录与会话）"] },
  { id: "F2", lane: 1, phase: 1, step: 5, tone: "exist", lines: ["可编辑识别结果表单", "前端必填与格式校验"] },
  { id: "F3", lane: 1, phase: 2, step: 8, tone: "new", lines: ["重复提示确认弹窗", "缺失项提示"] },
  { id: "F4", lane: 1, phase: 3, step: 11, tone: "new", lines: ["财务工作台页面", "四个分类列表 + 筛选"] },
  { id: "F5", lane: 1, phase: 5, tone: "new", lines: ["我的报销页面", "列表与单据详情"] },

  { id: "A3", lane: 2, phase: 0, step: 3, tone: "exist", lines: ["POST /api/attachments", "票据上传与校验"] },
  { id: "A2", lane: 2, phase: 1, step: 4, tone: "exist", lines: ["POST /api/recognition", "/image 或 /text", "失败返回 null"] },
  { id: "A4", lane: 2, phase: 2, step: 9, tone: "new", lines: ["POST /api/reimbursements", "必填校验 + 重复检查", "（排除本单自身）"] },
  { id: "A5", lane: 2, phase: 2, tone: "new", lines: ["PATCH /api/reimbursements", "/{id} 审核前修改", "version 乐观锁"] },
  { id: "A6", lane: 2, phase: 3, step: 14, tone: "new", lines: ["POST .../review", "通过 或 驳回+原因", "requireAdmin"] },
  { id: "A7", lane: 2, phase: 4, step: 20, tone: "new", lines: ["POST .../payment", "标记已付款", "记录操作人与时间"] },
  { id: "A8", lane: 2, phase: 5, tone: "new", lines: ["GET 列表查询", "财务分类 / 司机我的"] },
  { id: "A9", lane: 2, phase: 5, step: 16, tone: "new", lines: ["通知发送与重试", "记录发送状态"] },

  { id: "B1", lane: 3, phase: 0, tone: "exist", lines: ["local_attachments", "票据附件记录"] },
  { id: "B2", lane: 3, phase: 2, step: 10, tone: "new", lines: ["0004 报销单主表", "0005 单据-票据关联", "状态 + version"] },
  { id: "B3", lane: 3, phase: 2, tone: "new", lines: ["重复键索引：报销人", "+类型+日期+运单号+金额"] },
  { id: "B4", lane: 3, phase: 3, step: 15, tone: "new", lines: ["0006 审核记录", "结论 / 拒绝原因 / 操作人"] },
  { id: "B5", lane: 3, phase: 4, step: 21, tone: "new", lines: ["0006 付款标记", "操作人 / 时间"] },
  { id: "B6", lane: 3, phase: 5, tone: "new", lines: ["0007 通知记录", "渠道 / 发送状态"] },

  { id: "C1", lane: 4, phase: 3, step: 12, tone: "user", lines: ["待审核列表打开单据", "核对票据合规性"] },
  { id: "C2", lane: 4, phase: 3, step: 13, tone: "user", lines: ["审核通过", "或填写拒绝原因驳回"] },
  { id: "C4", lane: 4, phase: 3, tone: "user", lines: ["审核未通过列表", "跟踪司机重提"] },
  { id: "C3", lane: 4, phase: 4, step: 19, tone: "user", lines: ["待付款列表", "线下打款后标记已付款"] },

  { id: "E1", lane: 5, phase: 1, tone: "ext", lines: ["识别模型服务", "LLM_BASE_URL", "LLM_VISION_MODEL"] },
  { id: "E2", lane: 5, phase: 4, tone: "ext", lines: ["银行或支付渠道", "收款核对见 9.3"] },
  { id: "E3", lane: 5, phase: 5, step: 17, tone: "todo", lines: ["通知渠道", "待确认 9.4"] },
];

const TONES = {
  user: { stroke: "#8d5a74", chip: "", fill: "#ffffff" },
  exist: { stroke: "#3f7d6d", chip: "现有", fill: "#f4faf8" },
  new: { stroke: "#1f6f8b", chip: "新增", fill: "#f2f8fb" },
  ext: { stroke: "#6b7280", chip: "外部", fill: "#f6f7f8" },
  todo: { stroke: "#b45309", chip: "待确认", fill: "#fdf6ec" },
};

const W = LEFT + PHASES.length * COLW + 24;
const H = TOP + LANES.length * LANE_H + 92;

const cells = {};
for (const n of NODES) (cells[`${n.lane},${n.phase}`] ??= []).push(n);
const rects = new Map();
for (const [key, list] of Object.entries(cells)) {
  const [lane, phase] = key.split(",").map(Number);
  const heights = list.map((n) => 18 + n.lines.length * 19);
  const total = heights.reduce((a, b) => a + b, 0) + GAP * (list.length - 1);
  let y = TOP + lane * LANE_H + (LANE_H - total) / 2;
  list.forEach((n, i) => {
    rects.set(n.id, {
      ...n,
      x: LEFT + phase * COLW + (COLW - NODE_W) / 2,
      y,
      w: NODE_W,
      h: heights[i],
    });
    y += heights[i] + GAP;
  });
}
const N = (id) => rects.get(id);
const side = (id, s) => {
  const n = N(id);
  if (s === "top") return [n.x + n.w / 2, n.y];
  if (s === "bottom") return [n.x + n.w / 2, n.y + n.h];
  if (s === "left") return [n.x, n.y + n.h / 2];
  return [n.x + n.w, n.y + n.h / 2];
};
const colLeft = (p) => LEFT + p * COLW + 12;
const colRight = (p) => LEFT + (p + 1) * COLW - 12;
const colMid = (p) => LEFT + p * COLW + COLW / 2;
const laneMid = (l) => TOP + l * LANE_H + LANE_H / 2;
const laneGap = (l) => TOP + (l + 1) * LANE_H - 8;

// kind: main 主流程 / data 数据读写 / reject 驳回与重提 / ext 外部调用 / query 查询
const EDGES = [
  { from: ["D1", "bottom"], to: ["F1", "top"], kind: "main" },
  { from: ["F1", "bottom"], to: ["A3", "top"], kind: "main" },
  { from: ["A3", "bottom"], to: ["B1", "top"], kind: "data" },
  { from: ["F1", "right"], via: [[colRight(0), laneMid(1)], [colRight(0), laneMid(2)]], to: ["A2", "left"], kind: "main", label: "识别调用", labelAt: [colRight(0) + 6, laneMid(1) + 40, "start"] },
  { from: ["A2", "top"], to: ["F2", "bottom"], kind: "main", label: "识别结果回填", labelAt: [colMid(1) + 8, laneMid(1) + 40, "start"] },
  { from: ["A2", "bottom"], to: ["E1", "top"], kind: "ext" },
  { from: ["F2", "top"], to: ["D2", "bottom"], kind: "main" },
  { from: ["D2", "right"], to: ["D3", "left"], kind: "main" },
  { from: ["D3", "bottom"], to: ["F3", "top"], kind: "main" },
  { from: ["F3", "bottom"], to: ["A4", "top"], kind: "main" },
  { from: ["A4", "bottom"], to: ["B2", "top"], kind: "data" },
  { from: ["A4", "right"], via: [[colRight(2), N("A4").y + N("A4").h / 2], [colRight(2), laneMid(1)]], to: ["F4", "left"], kind: "main", label: "状态 = 待审核", labelAt: [colRight(2) - 6, laneMid(1) + 60, "end"] },
  { from: ["F4", "bottom"], via: [[colMid(3), laneGap(2)], [colLeft(3) - 6, laneGap(2)], [colLeft(3) - 6, N("C1").y + N("C1").h / 2]], to: ["C1", "left"], kind: "main" },
  { from: ["C1", "bottom"], to: ["C2", "top"], kind: "main" },
  { from: ["C2", "right"], via: [[colRight(3), laneMid(4)], [colRight(3), laneMid(3)]], to: ["A6", "right"], kind: "main" },
  { from: ["A6", "bottom"], to: ["B4", "top"], kind: "data" },
  { from: ["A6", "bottom"], via: [[colMid(3), 878], [1690, 878], [1690, 707]], to: ["A9", "left"], kind: "main", label: "审核通知", labelAt: [1450, 872, "middle"] },
  { from: ["A9", "bottom"], to: ["B6", "top"], kind: "data" },
  { from: ["A9", "right"], via: [[colRight(5) + 12, N("A9").y + N("A9").h / 2], [colRight(5) + 12, laneMid(5)]], to: ["E3", "right"], kind: "ext" },
  { from: ["E3", "right"], via: [[colRight(5) + 0, laneMid(5)], [colRight(5), laneMid(0)]], to: ["D5", "right"], kind: "main", label: "通过 / 未通过+原因 / 已付款", labelAt: [colRight(5) - 8, laneMid(3), "end"] },
  { from: ["C2", "bottom"], to: ["C4", "top"], kind: "reject" },
  { from: ["C4", "left"], via: [[colLeft(3) + 6, N("C4").y + N("C4").h / 2], [colLeft(3) + 6, laneMid(0)]], to: ["D4", "left"], kind: "reject", label: "驳回原因通知", labelAt: [colLeft(3) + 12, laneMid(2) + 60, "start"] },
  { from: ["D4", "right"], via: [[colRight(3) - 4, laneMid(0)], [colRight(3) - 4, 892 + 14], [colMid(2), 906]], to: ["A5", "bottom"], kind: "reject" },
  { from: ["A5", "bottom"], via: [[colMid(2), 906], [colLeft(2), 906], [colLeft(2), N("B3").y + N("B3").h / 2]], to: ["B3", "left"], kind: "data" },
  { from: ["C3", "bottom"], to: ["E2", "top"], kind: "ext", label: "线下打款 9.3", labelAt: [colMid(4) + 8, laneGap(4), "start"] },
  { from: ["C3", "right"], via: [[colRight(4), laneMid(4)], [colRight(4), laneMid(3)]], to: ["A7", "right"], kind: "main", label: "标记已付款", labelAt: [colRight(4) + 6, laneMid(4) - 30, "start"] },
  { from: ["A7", "bottom"], to: ["B5", "top"], kind: "data" },
  { from: ["A7", "right"], via: [[colRight(4) + 6, laneMid(3)], [colRight(4) + 6, 735]], to: ["A9", "left"], kind: "main", label: "付款通知", labelAt: [colRight(4) - 2, 745, "end"] },
  { from: ["D5", "bottom"], to: ["F5", "top"], kind: "query" },
  { from: ["F5", "bottom"], to: ["A8", "top"], kind: "query" },
  { from: ["A8", "bottom"], via: [[colMid(5), 892], [colLeft(2), 892], [colLeft(2), N("B2").y + N("B2").h / 2]], to: ["B2", "left"], kind: "query" },
  { from: ["C1", "right"], via: [[colRight(4) - 8, N("C1").y + N("C1").h / 2], [colRight(4) - 8, N("A8").y + N("A8").h / 2]], to: ["A8", "left"], kind: "query", label: "分类查询", labelAt: [colRight(4) - 14, laneMid(4) - 60, "end"] },
];

const KIND = {
  main: { stroke: "#0f766e", width: 2, dash: "" },
  data: { stroke: "#64748b", width: 1.5, dash: "5 4" },
  reject: { stroke: "#b91c1c", width: 1.8, dash: "7 4" },
  ext: { stroke: "#6b7280", width: 1.5, dash: "2 4" },
  query: { stroke: "#7c6bd4", width: 1.5, dash: "5 4" },
};

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const out = [];
out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="'Microsoft YaHei','PingFang SC','Noto Sans CJK SC',sans-serif">`);
out.push(`<defs>`);
for (const [kind, cfg] of Object.entries(KIND)) {
  out.push(`<marker id="arrow-${kind}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${cfg.stroke}"/></marker>`);
}
out.push(`</defs>`);
out.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>`);
out.push(`<text x="${LEFT}" y="38" font-size="22" font-weight="700" fill="#12333b">司机垫付费用报销 · 泳道图（角色 × 系统 × 仓库落点）</text>`);
out.push(`<text x="${LEFT}" y="62" font-size="13" fill="#5b6b72">泳道为行、流程阶段为列；圆圈数字为主流程顺序；虚线为数据读写、查询、外部调用与驳回分支。</text>`);

// phase header
for (let p = 0; p < PHASES.length; p++) {
  out.push(`<text x="${colMid(p)}" y="${TOP - 14}" font-size="14" font-weight="700" fill="#33474f" text-anchor="middle">${esc(PHASES[p])}</text>`);
  out.push(`<line x1="${LEFT + p * COLW}" y1="${TOP - 4}" x2="${LEFT + p * COLW}" y2="${TOP + LANES.length * LANE_H}" stroke="#c9d4d8" stroke-dasharray="3 5"/>`);
}
out.push(`<line x1="${LEFT + PHASES.length * COLW}" y1="${TOP - 4}" x2="${LEFT + PHASES.length * COLW}" y2="${TOP + LANES.length * LANE_H}" stroke="#c9d4d8" stroke-dasharray="3 5"/>`);

// lanes
LANES.forEach((lane, i) => {
  const y = TOP + i * LANE_H;
  out.push(`<rect x="0" y="${y}" width="${W}" height="${LANE_H}" fill="${lane.tint}"/>`);
  out.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="#b9c6cb"/>`);
  out.push(`<rect x="8" y="${y + 10}" width="${LEFT - 20}" height="${LANE_H - 20}" rx="10" fill="#ffffff" stroke="#b9c6cb"/>`);
  const lines = lane.title.filter(Boolean);
  lines.forEach((t, k) => {
    out.push(`<text x="${LEFT / 2 + 2}" y="${y + LANE_H / 2 + (k - (lines.length - 1) / 2) * 22 - (lines.length > 1 ? 2 : -6)}" font-size="${k === 0 ? 15 : 11.5}" font-weight="${k === 0 ? 700 : 400}" fill="#28414a" text-anchor="middle">${esc(t)}</text>`);
  });
});
out.push(`<line x1="0" y1="${TOP + LANES.length * LANE_H}" x2="${W}" y2="${TOP + LANES.length * LANE_H}" stroke="#b9c6cb"/>`);

// edges
for (const e of EDGES) {
  const cfg = KIND[e.kind];
  const points = [side(...e.from), ...(e.via ?? []), side(...e.to)];
  const d = points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  out.push(`<path d="${d}" fill="none" stroke="${cfg.stroke}" stroke-width="${cfg.width}"${cfg.dash ? ` stroke-dasharray="${cfg.dash}"` : ""} marker-end="url(#arrow-${e.kind})"/>`);
  if (e.label) {
    let mx, my, anchor = "middle";
    if (e.labelAt) {
      [mx, my, anchor] = e.labelAt;
    } else {
      const seg = points.reduce((best, p, i) => {
        if (i === 0) return best;
        const q = points[i - 1];
        const len = Math.hypot(p[0] - q[0], p[1] - q[1]);
        return len > best.len ? { len, mx: (p[0] + q[0]) / 2, my: (p[1] + q[1]) / 2 } : best;
      }, { len: -1, mx: 0, my: 0 });
      mx = seg.mx; my = seg.my - 6;
    }
    out.push(`<text x="${mx}" y="${my}" font-size="12" fill="${cfg.stroke}" text-anchor="${anchor}" stroke="#ffffff" stroke-width="4" paint-order="stroke">${esc(e.label)}</text>`);
  }
}

// nodes
for (const n of rects.values()) {
  const tone = TONES[n.tone];
  out.push(`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="10" fill="${tone.fill}" stroke="${tone.stroke}" stroke-width="1.6"/>`);
  n.lines.forEach((t, i) => {
    out.push(`<text x="${n.x + n.w / 2}" y="${n.y + 24 + i * 19}" font-size="12.5" font-weight="${i === 0 ? 700 : 400}" fill="#1f3239" text-anchor="middle">${esc(t)}</text>`);
  });
  if (tone.chip) {
    out.push(`<text x="${n.x + n.w - 8}" y="${n.y + 14}" font-size="10" fill="${tone.stroke}" text-anchor="end">${tone.chip}</text>`);
  }
  if (n.step) {
    out.push(`<circle cx="${n.x - 2}" cy="${n.y - 2}" r="11" fill="#0f766e"/>`);
    out.push(`<text x="${n.x - 2}" y="${n.y + 2}" font-size="11" font-weight="700" fill="#ffffff" text-anchor="middle">${n.step}</text>`);
  }
}

// legend
const legendY = TOP + LANES.length * LANE_H + 34;
const legend = [
  ["main", "主流程（实线）"],
  ["data", "数据读写（灰虚线）"],
  ["query", "列表查询（紫虚线）"],
  ["ext", "外部服务调用（点线）"],
  ["reject", "驳回与重提（红虚线）"],
];
let lx = LEFT;
for (const [kind, label] of legend) {
  const cfg = KIND[kind];
  out.push(`<line x1="${lx}" y1="${legendY}" x2="${lx + 42}" y2="${legendY}" stroke="${cfg.stroke}" stroke-width="${cfg.width}"${cfg.dash ? ` stroke-dasharray="${cfg.dash}"` : ""} marker-end="url(#arrow-${kind})"/>`);
  out.push(`<text x="${lx + 52}" y="${legendY + 4}" font-size="12.5" fill="#33474f">${esc(label)}</text>`);
  lx += 52 + label.length * 13 + 46;
}
out.push(`<text x="${LEFT}" y="${legendY + 30}" font-size="12" fill="#5b6b72">节点角标：现有 = 仓库已有能力；新增 = 本次需求要开发；外部 / 待确认 = 依赖外部或待业务确认（9.3、9.4）。</text>`);
out.push(`</svg>`);

const target = join(dirname(fileURLToPath(import.meta.url)), "..", "images", "swimlane.svg");
writeFileSync(target, out.join("\n"), "utf8");
console.log("written", target, W, H);