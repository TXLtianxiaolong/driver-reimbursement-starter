// 财务端（电脑）：四分类列表 + 筛选 + 详情抽屉 + 审核/付款
(function () {
  const { h, toast, confirmDialog, zoomImage, fmtMoney, fmtDate, fmtDateTime, statusChip, typeBadge } = window.PROTO_UI;
  const { api, USERS, TYPES, STATUS } = window.PROTO_DATA;

  const CATS = [
    { key: "pending_review", label: "待审核", icon: "🗂", desc: "等待财务审核的报销单" },
    { key: "rejected", label: "审核未通过", icon: "⛔", desc: "等待司机修改或重新提交" },
    { key: "pending_payment", label: "待付款", icon: "💳", desc: "审核通过、等待付款" },
    { key: "paid", label: "已付款", icon: "✅", desc: "已线下打款并标记" },
  ];

  window.mountFinance = function mountFinance(root) {
    let cat = "pending_review";
    const filters = { driverId: "", type: "", from: "", to: "" };
    let openId = null;
    let openedVersion = null;

    const nav = h("nav", { class: "fin-nav" });
    const tableWrap = h("div", { class: "fin-table-card" });
    const drawerHost = h("div", { class: "drawer-host" });
    const titleEl = h("h2", { class: "fin-title" });
    const descEl = h("p", { class: "fin-desc" });

    const selDriver = h("select", { class: "flt", onchange: (e) => { filters.driverId = e.target.value; reload(); } },
      h("option", { value: "" }, "全部司机"),
      ...Object.values(USERS).filter((u) => u.role === "driver").map((u) => h("option", { value: u.id }, u.name)));
    const selType = h("select", { class: "flt", onchange: (e) => { filters.type = e.target.value; reload(); } },
      h("option", { value: "" }, "全部类型"), ...TYPES.map((t) => h("option", { value: t }, t)));
    const dateFrom = h("input", { class: "flt", type: "date", onchange: (e) => { filters.from = e.target.value; reload(); } });
    const dateTo = h("input", { class: "flt", type: "date", onchange: (e) => { filters.to = e.target.value; reload(); } });
    const resetBtn = h("button", {
      class: "btn ghost sm", onclick: () => {
        filters.driverId = filters.type = filters.from = filters.to = "";
        selDriver.value = selType.value = dateFrom.value = dateTo.value = "";
        reload();
      },
    }, "重置筛选");

    function renderNav() {
      const counts = api.counts();
      nav.replaceChildren(...CATS.map((c) => h("button", {
        class: "fin-nav-item" + (cat === c.key ? " active" : ""),
        onclick: () => { cat = c.key; openId = null; renderNav(); reload(); },
      }, h("span", { class: "ni-icon" }, c.icon), h("span", { class: "ni-label" }, c.label), h("span", { class: "ni-count" }, counts[c.key]))));
    }

    async function reload() {
      const meta = CATS.find((c) => c.key === cat);
      titleEl.textContent = meta.label;
      descEl.textContent = meta.desc;
      renderNav();
      tableWrap.replaceChildren(h("div", { class: "loading" }, "加载中…"));
      const rows = await api.listFinance({ ...filters, status: cat });
      if (!rows.length) {
        tableWrap.replaceChildren(h("div", { class: "empty" },
          h("svg", { viewBox: "0 0 120 90", class: "empty-art" },
            h("rect", { x: "18", y: "26", width: "84", height: "52", rx: "8", fill: "#e7f0ee" }),
            h("rect", { x: "30", y: "14", width: "60", height: "40", rx: "6", fill: "#ffffff", stroke: "#bcd6cf" }),
            h("path", { d: "M40 30h40M40 40h28", stroke: "#9fc3bb", "stroke-width": "3", "stroke-linecap": "round" }),
            h("circle", { cx: "88", cy: "62", r: "14", fill: "#0e6b5e", opacity: ".9" }),
            h("path", { d: "M82 62l4 4 8-9", stroke: "#fff", "stroke-width": "3", fill: "none", "stroke-linecap": "round" })),
          h("p", null, "该分类下暂无报销单")));
        return;
      }
      tableWrap.replaceChildren(h("table", { class: "fin-table" },
        h("thead", null, h("tr", null, ...["单号", "司机", "费用", "金额", "费用日期", "运单号", "提交时间", "状态"].map((t) => h("th", null, t)))),
        h("tbody", null, ...rows.map((r) => h("tr", {
          class: openId === r.id ? "active" : "",
          onclick: () => { openId = r.id; openedVersion = r.version; renderDrawer(); reloadRowsOnly(); },
        },
          h("td", { class: "mono" }, r.code),
          h("td", null, USERS[r.driverId].name),
          h("td", null, typeBadge(r.type)),
          h("td", { class: "mono strong" }, fmtMoney(r.amount)),
          h("td", null, fmtDate(r.expenseDate)),
          h("td", { class: "mono" }, r.waybill),
          h("td", null, fmtDateTime(r.createdAt)),
          h("td", null, statusChip(r.status)))))));
    }
    function reloadRowsOnly() {
      for (const tr of tableWrap.querySelectorAll("tbody tr")) tr.classList.remove("active");
      // 简单处理：重查一次高亮
      reload();
    }

    function renderDrawer() {
      const r = api.get(openId);
      if (!r) { drawerHost.replaceChildren(); return; }
      const stale = openedVersion != null && r.version !== openedVersion;
      const actions = [];
      if (r.status === "pending_review") {
        const reasonBox = h("div", { class: "reason-box", hidden: true },
          h("textarea", { placeholder: "必填：写明拒绝原因，司机会收到该原因", rows: 3 }),
          h("p", { class: "reason-err", hidden: true }, "审核不通过时必须填写拒绝原因。"),
          h("div", { class: "reason-actions" },
            h("button", { class: "btn ghost sm", onclick: () => { reasonBox.hidden = true; } }, "返回"),
            h("button", {
              class: "btn danger sm", onclick: async () => {
                const reason = reasonBox.querySelector("textarea").value;
                if (!reason.trim()) { reasonBox.querySelector(".reason-err").hidden = false; return; }
                try {
                  await api.review(r.id, { approved: false, reason }, openedVersion);
                  toast("已驳回，司机将收到原因", "ok");
                  openId = null; drawerHost.replaceChildren(); reload();
                } catch (err) {
                  toast(err.message, "err");
                  if (err.code === 409) { openedVersion = api.get(r.id).version; renderDrawer(); }
                }
              },
            }, "确认驳回")));
        actions.push(
          h("button", {
            class: "btn primary block", onclick: async () => {
              if (!await confirmDialog({ title: "审核通过", body: `${r.code} · ${USERS[r.driverId].name} · ${fmtMoney(r.amount)}，确认票据合规并通过审核？`, confirmText: "通过" })) return;
              try {
                await api.review(r.id, { approved: true, reason: "" }, openedVersion);
                toast("审核通过，已进入待付款", "ok");
                openId = null; drawerHost.replaceChildren(); reload();
              } catch (err) {
                toast(err.message, "err");
                if (err.code === 409) { openedVersion = api.get(r.id).version; renderDrawer(); }
              }
            },
          }, "审核通过"),
          h("button", { class: "btn danger ghost block", onclick: () => { reasonBox.hidden = false; } }, "审核不通过"),
          reasonBox);
      } else if (r.status === "pending_payment") {
        actions.push(h("button", {
          class: "btn primary block", onclick: async () => {
            if (!await confirmDialog({ title: "标记已付款", body: "请确认已在线下完成打款并核对收款人。系统只记录你的手动标记（9.3）。", confirmText: "已打款，标记" })) return;
            await api.markPaid(r.id);
            toast("已标记付款，司机将收到通知", "ok");
            openId = null; drawerHost.replaceChildren(); reload();
          },
        }, "线下打款完成，标记已付款"));
      } else if (r.status === "rejected") {
        actions.push(h("div", { class: "drawer-note" }, "已填写拒绝原因，等待司机在原单上修改后重新提交。"));
      } else {
        actions.push(h("div", { class: "drawer-note" }, `已于 ${fmtDateTime(r.paidAt)} 标记付款，操作人 ${r.reviewedBy}。`));
      }

      drawerHost.replaceChildren(h("aside", { class: "drawer" },
        h("div", { class: "dw-head" },
          h("div", null, h("strong", null, r.code), h("div", { class: "dw-sub" }, `${USERS[r.driverId].name} · 提交于 ${fmtDateTime(r.createdAt)}`)),
          statusChip(r.status),
          h("button", { class: "icon-btn", onclick: () => { openId = null; drawerHost.replaceChildren(); reload(); } }, "✕")),
        stale ? h("div", { class: "stale-banner" }, h("span", null, "司机已更新内容，请刷新后再审核（9.1）。"), h("button", { class: "btn ghost sm", onclick: () => { openedVersion = r.version; renderDrawer(); } }, "刷新")) : null,
        h("img", { class: "dw-receipt", src: r.receipt, alt: "票据", onclick: () => zoomImage(r.receipt, r.code) }),
        h("div", { class: "kv-grid" },
          ...[["费用类型", r.type], ["金额", fmtMoney(r.amount)], ["费用日期", fmtDate(r.expenseDate)], ["报销人", r.claimer || USERS[r.driverId].name], ["车牌号", r.plate], ["运单号", r.waybill], ["审核人", r.reviewedBy || "—"], ["付款时间", r.paidAt ? fmtDateTime(r.paidAt) : "—"]]
            .map(([k, v]) => h("div", { class: "kv" }, h("span", null, k), h("b", null, v)))),
        r.rejectReason ? h("div", { class: "reject-banner" }, h("strong", null, "拒绝原因"), h("p", null, r.rejectReason)) : null,
        h("div", { class: "tl-title" }, "处理记录"),
        h("div", { class: "timeline" }, r.history.map((item) => h("div", { class: "tl-item" }, h("i"), h("div", null, h("p", null, item.text), h("small", null, `${item.who} · ${fmtDateTime(item.at)}`))))),
        h("div", { class: "dw-actions" }, ...actions)));
    }

    root.replaceChildren(h("div", { class: "fin" },
      h("aside", { class: "fin-side" },
        h("div", { class: "fin-brand" }, h("span", { class: "brand-mark" }, "¥"), h("div", null, h("strong", null, "报销工作台"), h("small", null, "财务 · 电脑端"))),
        nav,
        h("div", { class: "fin-side-foot" }, h("span", { class: "avatar-sm" }, "周"), h("div", null, h("strong", null, "周会计"), h("small", null, "财务角色")))),
      h("main", { class: "fin-main" },
        h("header", { class: "fin-head" },
          h("div", null, titleEl, descEl),
          h("div", { class: "fin-filters" }, selDriver, selType, dateFrom, h("span", { class: "flt-sep" }, "至"), dateTo, resetBtn)),
        tableWrap),
      drawerHost));
    reload();

    return {
      refresh() {
        renderNav();
        reload();
        if (openId) renderDrawer();
      },
    };
  };
})();