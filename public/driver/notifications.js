// 司机通知页（任务组 9 / A2 B 风格重做）：展示本人已送达通知，sent_at 倒序（接口已排序）。
// API 与行为不变：GET /api/driver/notifications。
const user = requireLogin('driver');
if (user) {
  document.getElementById('who').textContent = user.name;
  document.getElementById('logoutLink').addEventListener('click', (e) => { e.preventDefault(); logout(); });
  document.getElementById('tab-logout').addEventListener('click', (e) => { e.preventDefault(); logout(); });
  load();
}

// 类型图标与标签：审核通过 / 审核未通过 / 已付款
const TYPE_META = {
  review_approved: { icon: '✅', label: '审核通过' },
  review_rejected: { icon: '❌', label: '审核未通过' },
  paid: { icon: '💰', label: '已付款' },
};

async function load() {
  const err = document.getElementById('err');
  err.textContent = '';
  try {
    const r = await api('/api/driver/notifications');
    render(r.notifications || []);
  } catch (e) {
    err.textContent = e.message || '加载失败，请稍后重试';
  }
}

function render(notifications) {
  const list = document.getElementById('list');
  if (!notifications.length) {
    list.innerHTML = '<div class="card empty">暂无通知。报销单审核或付款后会在这里收到消息。</div>';
    return;
  }
  list.innerHTML = notifications.map((n) => {
    const meta = TYPE_META[n.type] || { icon: '🔔', label: '通知' };
    return `<div class="card notif-item">
      <div class="notif-icon" aria-hidden="true">${meta.icon}</div>
      <div class="notif-body">
        <div><span class="badge ${esc(n.type)}">${esc(meta.label)}</span></div>
        <div class="notif-msg">${esc(n.message)}</div>
        <div class="notif-meta">
          <span>单号：${esc(n.expenseCode)}</span>
          <span>${esc(fmtTime(n.createdAt))}</span>
        </div>
      </div>
    </div>`;
  }).join('');
}
