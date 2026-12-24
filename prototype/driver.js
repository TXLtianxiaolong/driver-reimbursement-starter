// 司机端（手机）：聊天录入 + 识别确认 + 我的报销 + 通知
(function () {
  const { h, toast, zoomImage, fmtMoney, fmtDate, fmtDateTime, statusChip, typeBadge, spinner } = window.PROTO_UI;
  const { api, USERS, TYPES, findDuplicates } = window.PROTO_DATA;
  const { parseExpenseText, recognizeImage, SAMPLE_RECEIPTS } = window.PROTO_RECOGNIZE;

  const REQUIRED = [
    ["type", "费用类型"], ["amount", "金额"], ["expenseDate", "费用日期"],
    ["claimer", "报销人"], ["plate", "车牌号"], ["waybill", "运单号"], ["receipt", "票据照片"],
  ];

  window.mountDriver = function mountDriver(root, driverId) {
    const me = USERS[driverId];
    let tab = "chat";
    let messages = [
      { role: "sys", kind: "text", text: `${me.name}你好，垫付的高速费、停车费、油费、电费都可以发给我。一句话或一张票据照片即可，我来识别并帮你填单。` },
    ];
    let detailId = null;
    let bodyEl = null;

    // ---------- 识别确认卡片 ----------
    function buildCard({ fields = {}, receiptUrl = "", receiptLabel = "", baseRecord = null }) {
      const state = {
        ...fields,
        claimer: fields.claimer || me.name,
        plate: fields.plate || me.plate,
        receiptUrl, receiptLabel,
        baseVersion: baseRecord ? baseRecord.version : null,
        baseId: baseRecord ? baseRecord.id : null,
        dup: null, submitting: false,
      };
      const card = h("div", { class: "rc-card" });

      function missingList() {
        const miss = [];
        for (const [key, label] of REQUIRED) {
          const v = key === "receipt" ? state.receiptUrl : state[key];
          if (v === "" || v == null) miss.push(label);
        }
        return miss;
      }

      function field(key, label, input) {
        return h("label", { class: "field" }, h("span", null, label, h("em", null, "*")), input);
      }

      function render() {
        card.replaceChildren(
          h("div", { class: "rc-head" },
            h("span", { class: "rc-spark" }, "✨"),
            h("div", null,
              h("strong", null, baseRecord ? "修改报销单" : "识别结果确认"),
              h("small", null, baseRecord ? `原单 ${baseRecord.code} · 审核前可修改` : "系统识别内容，可逐项修改")),
            baseRecord ? statusChip(baseRecord.status) : null),
          state.receiptUrl
            ? h("div", { class: "rc-receipt" },
                h("img", { src: state.receiptUrl, alt: "票据", onclick: () => zoomImage(state.receiptUrl, "票据预览") }),
                h("span", null, state.receiptLabel || "票据照片"))
            : h("div", { class: "rc-receipt empty" },
                h("span", null, "还缺票据照片："),
                ...SAMPLE_RECEIPTS.slice(0, 2).map((s) => h("button", {
                  class: "chip-btn",
                  onclick: () => { state.receiptUrl = window.PROTO_DATA.receiptSvg({ ...state, code: "样例", ...s.fields }); state.receiptLabel = s.label + "（样例）"; render(); },
                }, "用" + s.label)),
                h("label", { class: "chip-btn" }, "上传照片",
                  h("input", { type: "file", accept: "image/*", style: "display:none", onchange: (e) => readFile(e.target.files[0], (url) => { state.receiptUrl = url; state.receiptLabel = "已上传照片"; render(); }) }))),
          h("div", { class: "rc-grid" },
            field("type", "费用类型", h("select", { onchange: (e) => { state.type = e.target.value; render(); } },
              h("option", { value: "" }, "请选择"),
              ...TYPES.map((t) => h("option", { value: t, selected: state.type === t }, t)))),
            field("amount", "金额（元）", h("input", { type: "number", step: "0.01", min: "0", placeholder: "0.00", value: state.amount ?? "", oninput: (e) => { state.amount = e.target.value; } })),
            field("expenseDate", "费用日期", h("input", { type: "date", value: state.expenseDate || "", oninput: (e) => { state.expenseDate = e.target.value; } })),
            field("claimer", "报销人", h("input", { value: state.claimer, oninput: (e) => { state.claimer = e.target.value; } })),
            field("plate", "车牌号", h("input", { value: state.plate, oninput: (e) => { state.plate = e.target.value; } })),
            field("waybill", "运单号", h("input", { value: state.waybill || "", placeholder: "如 YD-2026-0168", oninput: (e) => { state.waybill = e.target.value; } }))),
          state.dup ? h("div", { class: "dup-warn" },
            h("strong", null, "⚠ 可能重复："),
            h("span", null, `与 ${state.dup.map((d) => d.code).join("、")} 的费用类型、日期、运单号、金额相同。`),
            h("div", { class: "dup-actions" },
              h("button", { class: "btn ghost sm", onclick: () => { state.dup = null; render(); } }, "返回检查"),
              h("button", { class: "btn primary sm", onclick: () => doSubmit(true) }, "确认是不同费用，继续提交"))) : null,
          h("div", { class: "rc-actions" },
            h("button", { class: "btn ghost", onclick: () => { card.classList.add("gone"); setTimeout(() => card.remove(), 200); pushSys(baseRecord ? "已放弃修改，原单保持不变。" : "已取消，本次内容不会提交。"); } }, "取消"),
            h("button", { class: "btn primary", onclick: () => doSubmit(false) }, baseRecord ? "保存修改" : "确认提交")),
        );
      }

      async function doSubmit(forceDup) {
        if (state.submitting) return;
        const miss = missingList();
        if (miss.length) {
          pushSys(`还缺：${miss.join("、")}。补齐后才能提交。`);
          card.classList.add("shake");
          setTimeout(() => card.classList.remove("shake"), 400);
          return;
        }
        const payload = {
          type: state.type, amount: Number(state.amount), expenseDate: state.expenseDate,
          claimer: state.claimer, plate: state.plate, waybill: state.waybill,
          receiptDataUrl: state.receiptUrl.startsWith("data:") && state.receiptLabel?.includes("上传") ? state.receiptUrl : "",
        };
        if (!forceDup) {
          const dups = findDuplicates({ driverId, ...payload }, state.baseId);
          if (dups.length) { state.dup = dups; render(); return; }
        }
        state.submitting = true;
        render();
        try {
          if (state.baseId) {
            const saved = await api.update(state.baseId, payload, state.baseVersion);
            card.replaceChildren(h("div", { class: "rc-done" }, h("strong", null, `✅ ${saved.code} 已保存`), h("span", null, saved.status === "pending_review" ? "状态：待审核" : "状态已更新"), statusChip(saved.status)));
            toast("修改已保存", "ok");
          } else {
            const created = await api.submit(driverId, payload);
            card.replaceChildren(h("div", { class: "rc-done" }, h("strong", null, `✅ 提交成功 ${created.code}`), h("span", null, "已交给财务审核，审核前你仍可修改"), statusChip(created.status)));
            pushSys(`${created.code} 已提交，状态：待审核。财务审核前你可以随时修改。`);
            toast("报销单已提交", "ok");
          }
          refresh();
        } catch (err) {
          toast(err.message, "err");
          if (err.code === 409) {
            card.replaceChildren(h("div", { class: "rc-done err" }, h("strong", null, "无法保存"), h("span", null, err.message)));
            refresh();
          } else state.submitting = false;
        }
      }

      render();
      return card;
    }

    function readFile(file, cb) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => cb(reader.result);
      reader.readAsDataURL(file);
    }

    function pushSys(text) { messages.push({ role: "sys", kind: "text", text }); renderBody(); }

    // ---------- 聊天 ----------
    function msgNode(m) {
      if (m.kind === "card") return m.node;
      if (m.kind === "image") {
        return h("div", { class: `msg ${m.role}` }, h("div", { class: "bubble bubble-img" }, h("img", { src: m.src, alt: "票据" })));
      }
      if (m.kind === "think") return h("div", { class: "msg sys" }, h("div", { class: "bubble" }, spinner("正在识别票据…")));
      return h("div", { class: `msg ${m.role}` }, h("div", { class: "bubble" }, m.text));
    }

    async function sendText(text) {
      messages.push({ role: "me", kind: "text", text });
      const think = { role: "sys", kind: "think" };
      messages.push(think);
      renderBody();
      await new Promise((r) => setTimeout(r, 600));
      messages.splice(messages.indexOf(think), 1);
      const { fields, hits } = parseExpenseText(text);
      if (!hits.length) {
        pushSys("没识别到报销信息。可以这样发：「昨天高速费 86 元，车牌辽A·D8213，运单 YD-2026-0168」，或直接发票据照片。");
        return;
      }
      messages.push({ role: "sys", kind: "text", text: `识别到 ${hits.length} 项信息：${hits.join("、")}。请核对并补齐后提交。` });
      messages.push({ role: "sys", kind: "card", node: buildCard({ fields }) });
      renderBody();
    }

    async function sendImage(file, sampleKey) {
      let url = "";
      if (file) url = await new Promise((res) => readFile(file, res));
      messages.push({ role: "me", kind: "image", src: url || window.PROTO_DATA.receiptSvg({ code: "样例", ...SAMPLE_RECEIPTS.find((s) => s.key === sampleKey).fields }) });
      const think = { role: "sys", kind: "think" };
      messages.push(think);
      renderBody();
      const result = await recognizeImage(sampleKey, file);
      messages.splice(messages.indexOf(think), 1);
      messages.push({ role: "sys", kind: "text", text: `已从${result.sampleLabel || "照片"}识别出：${result.hits.join("、")}。请核对并补齐后提交。` });
      messages.push({
        role: "sys", kind: "card",
        node: buildCard({ fields: result.fields, receiptUrl: url || window.PROTO_DATA.receiptSvg({ code: "样例", ...result.fields }), receiptLabel: result.sampleLabel || "已上传照片" }),
      });
      renderBody();
    }

    // ---------- 我的报销 / 详情 / 通知 ----------
    async function renderMine(body) {
      body.replaceChildren(h("div", { class: "loading" }, "加载中…"));
      const rows = await api.listMine(driverId);
      if (detailId) return renderDetail(body, detailId);
      body.replaceChildren(
        h("div", { class: "mine-head" }, h("strong", null, "我的报销"), h("span", null, `共 ${rows.length} 笔 · 仅本人可见`)),
        h("div", { class: "mine-list" }, rows.length ? rows.map((r) => h("button", { class: "mine-card", onclick: () => { detailId = r.id; renderBody(); } },
          h("div", { class: "mc-top" }, typeBadge(r.type), statusChip(r.status)),
          h("div", { class: "mc-amount" }, fmtMoney(r.amount)),
          h("div", { class: "mc-meta" }, h("span", null, fmtDate(r.expenseDate)), h("span", null, r.code)),
          r.status === "rejected" ? h("div", { class: "mc-reject" }, "驳回原因：", r.rejectReason) : null,
        )) : h("div", { class: "empty-sm" }, "还没有报销记录，去聊天里发一笔吧")),
      );
    }

    async function renderDetail(body, id) {
      const r = api.get(id);
      if (!r) { detailId = null; return renderMine(body); }
      body.replaceChildren(h("div", { class: "detail" },
        h("button", { class: "back", onclick: () => { detailId = null; renderBody(); } }, "‹ 返回列表"),
        h("div", { class: "dt-head" }, h("strong", null, r.code), statusChip(r.status)),
        r.status === "rejected" ? h("div", { class: "reject-banner" }, h("strong", null, "审核未通过"), h("p", null, r.rejectReason)) : null,
        h("img", { class: "dt-receipt", src: r.receipt, alt: "票据", onclick: () => zoomImage(r.receipt, r.code) }),
        h("div", { class: "kv-grid" },
          ...[["费用类型", r.type], ["金额", fmtMoney(r.amount)], ["费用日期", fmtDate(r.expenseDate)], ["报销人", r.claimer || me.name], ["车牌号", r.plate], ["运单号", r.waybill], ["提交时间", fmtDateTime(r.createdAt)], ["审核人", r.reviewedBy || "—"], ["付款时间", r.paidAt ? fmtDateTime(r.paidAt) : "—"]]
            .map(([k, v]) => h("div", { class: "kv" }, h("span", null, k), h("b", null, v)))),
        h("div", { class: "tl-title" }, "处理记录"),
        h("div", { class: "timeline" }, r.history.map((item) => h("div", { class: "tl-item" }, h("i"), h("div", null, h("p", null, item.text), h("small", null, `${item.who} · ${fmtDateTime(item.at)}`))))),
        r.status === "pending_review" || r.status === "rejected"
          ? h("button", {
              class: "btn primary block",
              onclick: () => {
                tab = "chat";
                messages.push({ role: "sys", kind: "text", text: r.status === "rejected" ? `已带入 ${r.code} 的原内容，修改后重新提交。` : `已带入 ${r.code} 的内容，财务审核前可修改。` });
                messages.push({ role: "sys", kind: "card", node: buildCard({ fields: { ...r }, receiptUrl: r.receipt, receiptLabel: "原票据", baseRecord: r }) });
                renderBody();
              },
            }, r.status === "rejected" ? "修改并重新提交" : "修改信息或票据")
          : null,
      ));
    }

    function renderNotes(body) {
      const notes = api.notificationsFor(driverId);
      api.markAllRead(driverId);
      body.replaceChildren(
        h("div", { class: "mine-head" }, h("strong", null, "通知"), h("span", null, "审核 / 付款结果都会在这里")),
        h("div", { class: "notes-list" }, notes.length ? notes.map((n) => h("div", { class: `note-item k-${n.kind}` },
          h("i", null, n.kind === "paid" ? "💰" : n.kind === "rejected" ? "⛔" : "✅"),
          h("div", null, h("p", null, n.text), h("small", null, fmtDateTime(n.at))))) : h("div", { class: "empty-sm" }, "暂无通知")),
      );
      updateBell();
    }

    // ---------- 框架 ----------
    const bell = h("button", { class: "bell", onclick: () => { tab = "notes"; renderBody(); } }, "🔔", h("span", { class: "bell-badge", hidden: true }, "0"));
    const tabs = h("div", { class: "ph-tabs" },
      h("button", { class: "ph-tab active", "data-tab": "chat", onclick: () => switchTab("chat") }, "对话"),
      h("button", { class: "ph-tab", "data-tab": "mine", onclick: () => switchTab("mine") }, "我的报销"));

    function switchTab(next) {
      tab = next;
      if (next !== "mine") detailId = null;
      for (const b of tabs.children) b.classList.toggle("active", b.dataset.tab === next);
      renderBody();
    }

    function updateBell() {
      const unread = api.notificationsFor(driverId).filter((n) => !n.read).length;
      bell.lastChild.hidden = unread === 0;
      bell.lastChild.textContent = unread;
    }

    const input = h("input", { class: "chat-input", placeholder: "例：昨天高速费 86 元，运单 YD-2026-0168" });
    const foot = h("div", { class: "phone-foot" },
      h("div", { class: "sample-row" },
        h("span", null, "试试发票据："),
        ...SAMPLE_RECEIPTS.map((s) => h("button", { class: "chip-btn", onclick: () => sendImage(null, s.key) }, "📷 " + s.label))),
      h("div", { class: "input-row" },
        h("label", { class: "icon-btn", title: "发送票据照片" }, "🖼",
          h("input", { type: "file", accept: "image/*", style: "display:none", onchange: (e) => { sendImage(e.target.files[0], null); e.target.value = ""; } })),
        input,
        h("button", {
          class: "btn primary send", onclick: () => {
            const text = input.value.trim();
            if (!text) return;
            input.value = "";
            sendText(text);
          },
        }, "发送")));
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") foot.querySelector(".send").click(); });

    bodyEl = h("div", { class: "phone-body" });
    function renderBody() {
      if (tab === "chat") {
        bodyEl.replaceChildren(h("div", { class: "chat-list" }, ...messages.map(msgNode)));
        requestAnimationFrame(() => { bodyEl.scrollTop = bodyEl.scrollHeight; });
      } else if (tab === "mine") renderMine(bodyEl);
      else renderNotes(bodyEl);
      updateBell();
    }

    const phone = h("div", { class: "phone" },
      h("div", { class: "phone-notch" }),
      h("div", { class: "phone-head" },
        h("div", { class: "ph-avatar" }, me.name.slice(0, 1)),
        h("div", { class: "ph-meta" }, h("strong", null, me.name), h("small", null, `${me.plate} · 手机端`)),
        bell),
      tabs,
      bodyEl,
      foot);

    root.replaceChildren(h("div", { class: "stage driver-stage" },
      h("div", { class: "stage-side" },
        h("h2", null, "司机端 · 手机"),
        h("p", null, "聊天即录入：发一句话或一张票据照片，系统识别后由司机核对、补齐、提交。审核前可修改，被驳回可在原单上重提。"),
        h("ul", { class: "stage-points" },
          h("li", null, "识别失败不阻断：转手工填写"),
          h("li", null, "必填缺失：提示缺什么，补齐前不能提交"),
          h("li", null, "重复命中：只提示，由司机决定是否继续"),
          h("li", null, "通知：审核通过 / 未通过+原因 / 已付款")),
      ),
      phone));
    renderBody();

    return {
      refresh() {
        updateBell();
        if (tab === "mine") renderBody();
      },
    };
  };
})();