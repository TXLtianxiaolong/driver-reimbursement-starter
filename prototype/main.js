// 原型入口：角色切换 + 变更刷新
(function () {
  const view = document.getElementById("view");
  const seg = document.getElementById("role-seg");
  let role = "d1";
  let mount = null;

  function render() {
    mount = role === "fin" ? window.mountFinance(view) : window.mountDriver(view, role);
  }
  function switchRole(next) {
    role = next;
    for (const b of seg.children) b.classList.toggle("active", b.dataset.role === next);
    render();
  }
  seg.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (btn) switchRole(btn.dataset.role);
  });
  document.getElementById("reset-db").addEventListener("click", () => {
    window.PROTO_DATA.resetDb();
    window.PROTO_UI.toast("示例数据已重置", "ok");
  });
  window.addEventListener("proto:change", () => mount && mount.refresh());
  render();
})();