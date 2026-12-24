// 示例数据与模拟 API（仅前端原型使用，不对接真实后端）
const DB_KEY = "reimb.prototype.v2";

const STATUS = {
  pending_review: { label: "待审核", cls: "st-review" },
  rejected: { label: "审核未通过", cls: "st-reject" },
  pending_payment: { label: "待付款", cls: "st-payment" },
  paid: { label: "已付款", cls: "st-paid" },
};

const TYPES = ["高速费", "停车费", "油费", "电费"];
const TYPE_ICON = { "高速费": "🛣️", "停车费": "🅿️", "油费": "⛽", "电费": "⚡" };

const USERS = {
  d1: { id: "d1", name: "王师傅", role: "driver", plate: "辽A·D8213" },
  d2: { id: "d2", name: "李师傅", role: "driver", plate: "辽A·F5076" },
  fin: { id: "fin", name: "财务 · 周会计", role: "finance" },
};

function iso(d) { return d.toISOString().slice(0, 10); }
function shift(days) { const d = new Date(); d.setDate(d.getDate() + days); return d; }
function at(days, h, m) { const d = shift(days); d.setHours(h, m, 0, 0); return d.toISOString(); }
function uid(p) { return p + Math.random().toString(36).slice(2, 8); }

// 生成一张“票据”示意图（SVG data URI），字段与单据一致
function receiptSvg(r) {
  const s = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">
  <rect width="640" height="420" fill="#ffffff"/>
  <rect width="640" height="86" fill="#0e6b5e"/>
  <text x="36" y="52" font-family="Microsoft YaHei" font-size="26" fill="#ffffff" font-weight="700">${r.type}票据</text>
  <text x="36" y="74" font-family="Microsoft YaHei" font-size="13" fill="#bfe3da">电子凭证 · 示例数据</text>
  <text x="604" y="52" text-anchor="end" font-family="Microsoft YaHei" font-size="15" fill="#bfe3da">${r.code}</text>
  <text x="36" y="150" font-family="Microsoft YaHei" font-size="15" fill="#5c7078">金额（元）</text>
  <text x="36" y="196" font-family="Microsoft YaHei" font-size="44" fill="#122b33" font-weight="700">${Number(r.amount).toFixed(2)}</text>
  <line x1="36" y1="228" x2="604" y2="228" stroke="#dbe5e7" stroke-dasharray="6 6"/>
  <text x="36" y="266" font-family="Microsoft YaHei" font-size="15" fill="#5c7078">费用日期</text>
  <text x="36" y="292" font-family="Microsoft YaHei" font-size="19" fill="#122b33">${r.expenseDate}</text>
  <text x="250" y="266" font-family="Microsoft YaHei" font-size="15" fill="#5c7078">车牌号</text>
  <text x="250" y="292" font-family="Microsoft YaHei" font-size="19" fill="#122b33">${r.plate}</text>
  <text x="430" y="266" font-family="Microsoft YaHei" font-size="15" fill="#5c7078">运单号</text>
  <text x="430" y="292" font-family="Microsoft YaHei" font-size="19" fill="#122b33">${r.waybill}</text>
  <line x1="36" y1="322" x2="604" y2="322" stroke="#dbe5e7" stroke-dasharray="6 6"/>
  <g fill="#122b33">${Array.from({ length: 42 }, (_, i) => `<rect x="${36 + i * 13}" y="344" width="${i % 3 === 0 ? 6 : 3}" height="34"/>`).join("")}</g>
  <circle cx="540" cy="330" r="52" fill="none" stroke="#c2410c" stroke-width="3" opacity="0.55"/>
  <text x="540" y="324" text-anchor="middle" font-family="Microsoft YaHei" font-size="15" fill="#c2410c" opacity="0.75">示例</text>
  <text x="540" y="346" text-anchor="middle" font-family="Microsoft YaHei" font-size="12" fill="#c2410c" opacity="0.75">专用章</text>
</svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(s);
}

function seed() {
  const mk = (o) => {
    const r = {
      version: 1, rejectReason: "", paidAt: "", reviewedBy: "",
      history: [], notifications: [], receipt: "", ...o,
    };
    r.receipt = receiptSvg(r);
    return r;
  };
  const records = [
    mk({
      id: "r1", code: "BX-2026-0101", driverId: "d1", type: "高速费", amount: 86, expenseDate: iso(shift(-6)),
      plate: "辽A·D8213", waybill: "YD-2026-0118", status: "paid", createdAt: at(-6, 9, 12),
      reviewedBy: "财务 · 周会计", paidAt: at(-4, 15, 2), version: 3,
      history: [
        { at: at(-6, 9, 12), who: "王师傅", text: "提交报销单" },
        { at: at(-5, 10, 40), who: "财务 · 周会计", text: "审核通过" },
        { at: at(-4, 15, 2), who: "财务 · 周会计", text: "线下打款完成，标记已付款" },
      ],
    }),
    mk({
      id: "r2", code: "BX-2026-0102", driverId: "d1", type: "油费", amount: 320.5, expenseDate: iso(shift(-3)),
      plate: "辽A·D8213", waybill: "YD-2026-0131", status: "pending_payment", createdAt: at(-3, 8, 40),
      reviewedBy: "财务 · 周会计", version: 2,
      history: [
        { at: at(-3, 8, 40), who: "王师傅", text: "提交报销单" },
        { at: at(-2, 11, 5), who: "财务 · 周会计", text: "审核通过" },
      ],
    }),
    mk({
      id: "r3", code: "BX-2026-0103", driverId: "d1", type: "电费", amount: 58.8, expenseDate: iso(shift(-1)),
      plate: "辽A·D8213", waybill: "YD-2026-0147", status: "pending_review", createdAt: at(-1, 19, 26), version: 1,
      history: [{ at: at(-1, 19, 26), who: "王师傅", text: "提交报销单" }],
    }),
    mk({
      id: "r4", code: "BX-2026-0104", driverId: "d1", type: "停车费", amount: 15, expenseDate: iso(shift(-2)),
      plate: "辽A·D8213", waybill: "YD-2026-0139", status: "rejected", createdAt: at(-2, 12, 3),
      rejectReason: "小票缺少支付时间，请补带时间戳的支付截图后重新提交。", reviewedBy: "财务 · 周会计", version: 2,
      history: [
        { at: at(-2, 12, 3), who: "王师傅", text: "提交报销单" },
        { at: at(-1, 9, 47), who: "财务 · 周会计", text: "审核未通过：小票缺少支付时间" },
      ],
    }),
    mk({
      id: "r5", code: "BX-2026-0105", driverId: "d1", type: "高速费", amount: 86, expenseDate: iso(shift(-1)),
      plate: "辽A·D8213", waybill: "YD-2026-0142", status: "paid", createdAt: at(-1, 7, 55),
      reviewedBy: "财务 · 周会计", paidAt: at(0, 9, 30), version: 3,
      history: [
        { at: at(-1, 7, 55), who: "王师傅", text: "提交报销单" },
        { at: at(-1, 10, 20), who: "财务 · 周会计", text: "审核通过" },
        { at: at(0, 9, 30), who: "财务 · 周会计", text: "线下打款完成，标记已付款" },
      ],
    }),
    mk({
      id: "r6", code: "BX-2026-0106", driverId: "d2", type: "高速费", amount: 132, expenseDate: iso(shift(-1)),
      plate: "辽A·F5076", waybill: "YD-2026-0150", status: "pending_review", createdAt: at(-1, 16, 8), version: 1,
      history: [{ at: at(-1, 16, 8), who: "李师傅", text: "提交报销单" }],
    }),
    mk({
      id: "r7", code: "BX-2026-0107", driverId: "d2", type: "油费", amount: 405, expenseDate: iso(shift(-8)),
      plate: "辽A·F5076", waybill: "YD-2026-0102", status: "paid", createdAt: at(-8, 10, 15),
      reviewedBy: "财务 · 周会计", paidAt: at(-6, 14, 0), version: 3,
      history: [
        { at: at(-8, 10, 15), who: "李师傅", text: "提交报销单" },
        { at: at(-7, 9, 30), who: "财务 · 周会计", text: "审核通过" },
        { at: at(-6, 14, 0), who: "财务 · 周会计", text: "线下打款完成，标记已付款" },
      ],
    }),
    mk({
      id: "r8", code: "BX-2026-0108", driverId: "d2", type: "电费", amount: 76.4, expenseDate: iso(shift(-2)),
      plate: "辽A·F5076", waybill: "YD-2026-0144", status: "pending_payment", createdAt: at(-2, 20, 12),
      reviewedBy: "财务 · 周会计", version: 2,
      history: [
        { at: at(-2, 20, 12), who: "李师傅", text: "提交报销单" },
        { at: at(-1, 15, 33), who: "财务 · 周会计", text: "审核通过" },
      ],
    }),
  ];
  const notifications = [
    { id: uid("n"), driverId: "d1", kind: "paid", recordId: "r1", text: "BX-2026-0101 已付款 ¥86.00", at: at(-4, 15, 3), read: true },
    { id: uid("n"), driverId: "d1", kind: "approved", recordId: "r2", text: "BX-2026-0102 审核通过，等待付款", at: at(-2, 11, 6), read: true },
    { id: uid("n"), driverId: "d1", kind: "rejected", recordId: "r4", text: "BX-2026-0104 审核未通过：小票缺少支付时间", at: at(-1, 9, 48), read: false },
    { id: uid("n"), driverId: "d1", kind: "paid", recordId: "r5", text: "BX-2026-0105 已付款 ¥86.00", at: at(0, 9, 31), read: false },
    { id: uid("n"), driverId: "d2", kind: "approved", recordId: "r8", text: "BX-2026-0108 审核通过，等待付款", at: at(-1, 15, 34), read: false },
  ];
  return { records, notifications, seq: 109 };
}

let db = null;
function load() {
  if (db) return db;
  try {
    const raw = localStorage.getItem(DB_KEY);
    db = raw ? JSON.parse(raw) : seed();
  } catch { db = seed(); }
  return db;
}
function save() {
  localStorage.setItem(DB_KEY, JSON.stringify(db));
  window.dispatchEvent(new CustomEvent("proto:change"));
}
function resetDb() { localStorage.removeItem(DB_KEY); db = seed(); save(); }

window.addEventListener("storage", (e) => {
  if (e.key === DB_KEY) { db = e.newValue ? JSON.parse(e.newValue) : seed(); window.dispatchEvent(new CustomEvent("proto:change")); }
});

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function withLatency(fn, ms = 220) { await delay(ms + Math.random() * 160); return fn(); }

function dupKey(r) { return [r.driverId, r.type, r.expenseDate, r.waybill, Number(r.amount).toFixed(2)].join("|"); }
function findDuplicates(candidate, excludeId) {
  return load().records.filter((r) => r.id !== excludeId && dupKey(r) === dupKey(candidate));
}

const api = {
  listMine(driverId) {
    return withLatency(() => load().records.filter((r) => r.driverId === driverId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  },
  listFinance(filters = {}) {
    return withLatency(() => {
      let rows = load().records.slice();
      if (filters.status) rows = rows.filter((r) => r.status === filters.status);
      if (filters.driverId) rows = rows.filter((r) => r.driverId === filters.driverId);
      if (filters.type) rows = rows.filter((r) => r.type === filters.type);
      if (filters.from) rows = rows.filter((r) => r.expenseDate >= filters.from);
      if (filters.to) rows = rows.filter((r) => r.expenseDate <= filters.to);
      return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    });
  },
  counts() {
    const c = { pending_review: 0, rejected: 0, pending_payment: 0, paid: 0 };
    for (const r of load().records) c[r.status]++;
    return c;
  },
  get(id) { return load().records.find((r) => r.id === id) ?? null; },
  nextCode() { const d = load(); d.seq += 1; return "BX-2026-" + d.seq; },

  async submit(driverId, fields) {
    return withLatency(() => {
      const d = load();
      const record = {
        id: uid("r"), code: api.nextCode(), driverId, ...fields, amount: Number(fields.amount),
        status: "pending_review", version: 1, rejectReason: "", paidAt: "", reviewedBy: "",
        createdAt: new Date().toISOString(), history: [{ at: new Date().toISOString(), who: USERS[driverId].name, text: "提交报销单" }],
      };
      record.receipt = fields.receiptDataUrl || receiptSvg(record);
      delete record.receiptDataUrl;
      d.records.unshift(record);
      save();
      return record;
    }, 320);
  },

  async update(id, fields, expectedVersion) {
    return withLatency(() => {
      const r = api.get(id);
      if (!r) throw new Error("单据不存在。");
      if (r.version !== expectedVersion) {
        const err = new Error("单据已被财务审核，请查看最新状态。"); err.code = 409; throw err;
      }
      Object.assign(r, fields, { amount: Number(fields.amount) });
      if (r.receiptDataUrl) { r.receipt = r.receiptDataUrl; delete r.receiptDataUrl; }
      else r.receipt = receiptSvg(r);
      r.version += 1;
      r.history.push({ at: new Date().toISOString(), who: USERS[r.driverId].name, text: "修改了报销信息与票据" });
      if (r.status === "rejected") {
        r.status = "pending_review"; r.rejectReason = "";
        r.history.push({ at: new Date().toISOString(), who: USERS[r.driverId].name, text: "重新提交报销单" });
      }
      save();
      return r;
    }, 320);
  },

  async review(id, { approved, reason }, openedVersion) {
    return withLatency(() => {
      const r = api.get(id);
      if (!r) throw new Error("单据不存在。");
      if (openedVersion != null && r.version !== openedVersion) {
        const err = new Error("内容已被司机更新，请刷新后再审核。"); err.code = 409; throw err;
      }
      if (r.status !== "pending_review") throw new Error("当前状态不能审核。");
      if (!approved && !reason.trim()) throw new Error("审核不通过时必须填写拒绝原因。");
      r.status = approved ? "pending_payment" : "rejected";
      r.rejectReason = approved ? "" : reason.trim();
      r.reviewedBy = USERS.fin.name;
      r.version += 1;
      r.history.push({ at: new Date().toISOString(), who: USERS.fin.name, text: approved ? "审核通过" : "审核未通过：" + reason.trim() });
      load().notifications.unshift({
        id: uid("n"), driverId: r.driverId, kind: approved ? "approved" : "rejected", recordId: r.id,
        text: approved ? `${r.code} 审核通过，等待付款` : `${r.code} 审核未通过：${reason.trim()}`,
        at: new Date().toISOString(), read: false,
      });
      save();
      return r;
    }, 360);
  },

  async markPaid(id) {
    return withLatency(() => {
      const r = api.get(id);
      if (!r || r.status !== "pending_payment") throw new Error("当前状态不能标记付款。");
      r.status = "paid";
      r.paidAt = new Date().toISOString();
      r.reviewedBy = USERS.fin.name;
      r.version += 1;
      r.history.push({ at: new Date().toISOString(), who: USERS.fin.name, text: "线下打款完成，标记已付款" });
      load().notifications.unshift({
        id: uid("n"), driverId: r.driverId, kind: "paid", recordId: r.id,
        text: `${r.code} 已付款 ¥${Number(r.amount).toFixed(2)}`, at: new Date().toISOString(), read: false,
      });
      save();
      return r;
    }, 360);
  },

  notificationsFor(driverId) {
    return load().notifications.filter((n) => n.driverId === driverId).sort((a, b) => b.at.localeCompare(a.at));
  },
  markAllRead(driverId) {
    for (const n of load().notifications) if (n.driverId === driverId) n.read = true;
    save();
  },
};

window.PROTO_DATA = { STATUS, TYPES, TYPE_ICON, USERS, api, resetDb, findDuplicates, receiptSvg, iso, shift };