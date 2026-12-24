// 通用 UI 助手：DOM、toast、确认框、图片放大
function h(tag, attrs, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") node.className = v;
    else if (k === "html") node.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) node.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

function toast(text, kind = "info") {
  const wrap = document.getElementById("toasts");
  const item = h("div", { class: `toast toast-${kind}` }, h("span", { class: "toast-dot" }), text);
  wrap.append(item);
  setTimeout(() => item.classList.add("show"), 10);
  setTimeout(() => { item.classList.remove("show"); setTimeout(() => item.remove(), 260); }, 3200);
}

function confirmDialog({ title, body, confirmText = "确认", danger = false }) {
  return new Promise((resolve) => {
    const mask = h("div", { class: "mask" });
    const box = h("div", { class: "dialog" },
      h("h3", null, title),
      h("p", null, body),
      h("div", { class: "dialog-actions" },
        h("button", { class: "btn ghost", onclick: () => close(false) }, "取消"),
        h("button", { class: danger ? "btn danger" : "btn primary", onclick: () => close(true) }, confirmText),
      ));
    function close(v) { mask.remove(); resolve(v); }
    mask.append(box);
    mask.addEventListener("click", (e) => { if (e.target === mask) close(false); });
    document.body.append(mask);
    setTimeout(() => mask.classList.add("show"), 10);
  });
}

function zoomImage(src, title) {
  const mask = h("div", { class: "mask zoom-mask", onclick: (e) => { if (e.target === mask) mask.remove(); } });
  mask.append(h("div", { class: "zoom-box" },
    h("div", { class: "zoom-head" }, h("span", null, title || "票据预览"), h("button", { class: "btn ghost sm", onclick: () => mask.remove() }, "关闭")),
    h("img", { src, alt: title || "票据" })));
  document.body.append(mask);
  setTimeout(() => mask.classList.add("show"), 10);
}

function fmtMoney(n) { return "¥" + Number(n).toFixed(2); }
function fmtDate(isoStr) { return isoStr ? isoStr.slice(0, 10) : "—"; }
function fmtDateTime(isoStr) {
  if (!isoStr) return "—";
  const d = new Date(isoStr);
  const pad = (x) => String(x).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function statusChip(status) {
  const meta = window.PROTO_DATA.STATUS[status];
  return h("span", { class: `chip ${meta.cls}` }, meta.label);
}
function typeBadge(type) {
  return h("span", { class: "type-badge" }, h("i", null, window.PROTO_DATA.TYPE_ICON[type] || "🧾"), type);
}
function spinner(text) {
  return h("div", { class: "thinking" }, h("span", { class: "dots" }, h("i"), h("i"), h("i")), text);
}

window.PROTO_UI = { h, toast, confirmDialog, zoomImage, fmtMoney, fmtDate, fmtDateTime, statusChip, typeBadge, spinner };