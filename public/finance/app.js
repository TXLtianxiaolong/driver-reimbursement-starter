// 财务端单页应用（A 商务蓝主题）：分类列表 + 组合筛选 + 详情 + 审核 + 标记已付款。
// 第二轮 11.3/11.4/11.5：敏感操作二次确认（D15）、列表行内快捷操作（D16）、checks 留痕。
// 依赖 /common.js 提供的 api/esc/money/fmtTime/requireLogin 等工具；组件类复用 /style.css。
const user = requireLogin('finance');

const TAB_STATUSES = ['pending_review', 'rejected', 'pending_payment', 'paid'];
const EVENT_LABELS = {
  created: '创建草稿', updated: '修改信息', submitted: '提交报销', resubmitted: '重新提交',
  review_approved: '审核通过', review_rejected: '审核不通过', payment_marked: '标记已付款',
};
const ROLE_LABELS = { driver: '司机', finance: '财务', admin: '管理员' };
const FIELD_LABELS = {
  type: '费用类型', amount: '金额', expenseDate: '费用日期', driverName: '报销人',
  plateNo: '车牌号', waybillNo: '运单号', photoIds: '票据照片', photos: '票据照片',
};

// D15 必勾选人工核对项：文案即留痕内容，确认时随请求写入事件 detail.checks。
const APPROVE_CHECKS = ['票据清晰真实，与报销费用一致', '金额与票据核对无误'];
const PAID_CHECKS = ['已完成线下打款，收款人与报销人核对一致'];

const state = {
  tab: 'pending_review',
  filters: { driverId: '', type: '', dateFrom: '', dateTo: '' },
  lists: {},          // status -> DTO 数组（带当前筛选）
  detail: null,       // { expense, events }
};
const photoUrlCache = new Map(); // /api/files/:id -> objectURL（带鉴权拉取）

const $ = id => document.getElementById(id);

// ---------- 通用 UI ----------
let toastTimer = null;
function toast(msg, kind = '') {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast' + (kind ? ' ' + kind : '');
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4000);
}

// 共享弹窗组件：.modal-mask/.modal/.modal-head/.modal-body/.modal-foot。
function showModal({ title, bodyHtml, footHtml }) {
  const root = $('modalRoot');
  root.innerHTML = `<div class="modal-mask"><div class="modal">
    <div class="modal-head"><span>${title}</span><button class="x" id="modalX" title="关闭">✕</button></div>
    <div class="modal-body">${bodyHtml}</div>
    <div class="modal-foot">${footHtml}</div>
  </div></div>`;
  const mask = root.firstElementChild;
  mask.addEventListener('click', e => { if (e.target === mask) closeModal(); });
  $('modalX').addEventListener('click', closeModal);
  return mask;
}
function closeModal() { $('modalRoot').innerHTML = ''; }

// 统一错误处理：VERSION_CONFLICT 提示「内容已更新」并自动重新加载详情与列表（D11，保持既有行为）；
// ALREADY_REVIEWED 等其余错误用 .toast.err 展示服务端 message。
async function handleError(e) {
  if (e.data && e.data.code === 'VERSION_CONFLICT') {
    toast('内容已更新：' + e.message, 'err');
    if (state.detail) await openDetail(state.detail.expense.id);
    await refreshLists();
  } else {
    toast(e.message || '请求失败', 'err');
  }
}

// 照片需带 Authorization 头拉取，转 objectURL 展示。
async function loadPhoto(url) {
  if (photoUrlCache.has(url)) return photoUrlCache.get(url);
  try {
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + getToken() } });
    if (!res.ok) return null;
    const objUrl = URL.createObjectURL(await res.blob());
    photoUrlCache.set(url, objUrl);
    return objUrl;
  } catch { return null; }
}
async function hydratePhotos(container) {
  for (const img of container.querySelectorAll('img[data-photo]')) {
    const objUrl = await loadPhoto(img.dataset.photo);
    if (objUrl) img.src = objUrl; else img.alt = '照片加载失败';
  }
}
// 点击放大：共享 .lightbox 组件，点击任意处关闭。
async function openLightbox(url) {
  const objUrl = await loadPhoto(url);
  if (!objUrl) { toast('照片加载失败', 'err'); return; }
  const root = $('modalRoot');
  root.innerHTML = `<div class="lightbox"><img src="${objUrl}" alt="票据照片放大"></div>`;
  root.firstElementChild.addEventListener('click', closeModal);
}

// ---------- 列表视图 ----------
function listQuery(status) {
  const p = new URLSearchParams({ status });
  for (const [k, v] of Object.entries(state.filters)) if (v) p.set(k, v);
  return '/api/finance/expenses?' + p.toString();
}

async function refreshLists() {
  const results = await Promise.all(TAB_STATUSES.map(s => api(listQuery(s))));
  TAB_STATUSES.forEach((s, i) => { state.lists[s] = results[i].expenses; });
  renderTabs();
  renderList();
}

function renderTabs() {
  $('tabs').innerHTML = TAB_STATUSES.map(s =>
    `<button class="tab${state.tab === s ? ' active' : ''}" data-status="${s}">
      ${STATUS_LABELS[s]}<span class="count">${(state.lists[s] || []).length}</span>
    </button>`).join('');
  for (const btn of $('tabs').querySelectorAll('.tab')) {
    btn.addEventListener('click', () => { state.tab = btn.dataset.status; renderTabs(); renderList(); });
  }
}

// D16 行内快捷操作：待审核 [查看][通过][退回]；待付款 [查看][标记已付款]；其余仅 [查看]。
function rowActionsHtml(e) {
  let html = '<button class="btn ghost small" data-act="view">查看</button>';
  if (e.status === 'pending_review') {
    html += '<button class="btn small" data-act="approve">通过</button>' +
      '<button class="btn danger-ghost small" data-act="reject">退回</button>';
  } else if (e.status === 'pending_payment') {
    html += '<button class="btn small" data-act="paid">标记已付款</button>';
  }
  return `<div class="row-actions">${html}</div>`;
}

function renderList() {
  const rows = state.lists[state.tab] || [];
  $('emptyTip').hidden = rows.length > 0;
  $('listBody').innerHTML = rows.map(e => `
    <tr data-id="${e.id}">
      <td>${esc(e.code)}</td>
      <td>${esc(e.driverName)}</td>
      <td>${esc(e.type)}</td>
      <td class="amount">${money(e.amount)}</td>
      <td>${esc(e.expenseDate)}</td>
      <td>${esc(e.plateNo)}</td>
      <td>${esc(e.waybillNo)}</td>
      <td>${fmtTime(e.updatedAt)}</td>
      <td><span class="badge ${e.status}">${esc(e.statusLabel)}</span></td>
      <td>${rowActionsHtml(e)}</td>
    </tr>`).join('');
  for (const tr of $('listBody').querySelectorAll('tr')) {
    const e = rows.find(x => x.id === Number(tr.dataset.id));
    tr.addEventListener('click', () => openDetail(e.id));
    for (const btn of tr.querySelectorAll('button[data-act]')) {
      btn.addEventListener('click', ev => {
        ev.stopPropagation(); // 行点击进详情，按钮走各自流程
        const act = btn.dataset.act;
        if (act === 'view') openDetail(e.id);
        else if (act === 'approve') openApproveModal(e);
        else if (act === 'reject') openRejectModal(e);
        else if (act === 'paid') openPaidModal(e);
      });
    }
  }
}

function showList() {
  state.detail = null;
  $('detailView').hidden = true;
  $('listView').hidden = false;
}

// ---------- 详情视图 ----------
async function openDetail(id) {
  const data = await api('/api/finance/expenses/' + id);
  state.detail = data;
  $('listView').hidden = true;
  $('detailView').hidden = false;
  renderDetail();
}

function fieldHtml(k, v) {
  return `<div class="field"><div class="k">${esc(k)}</div><div class="v">${v == null || v === '' ? '—' : esc(v)}</div></div>`;
}

function eventDetailHtml(ev) {
  if (!ev.detail) return '';
  const parts = [];
  if (ev.detail.reason != null) parts.push(`拒绝原因：${esc(ev.detail.reason)}`);
  // 11.3 留痕展示：确认弹窗勾选的人工核对项。
  if (Array.isArray(ev.detail.checks) && ev.detail.checks.length) {
    parts.push('人工核对：' + ev.detail.checks.map(c => esc(c)).join('；'));
  }
  if (ev.type === 'updated' && ev.detail.changes) {
    const lines = Object.entries(ev.detail.changes).map(([f, c]) => {
      const fmt = v => Array.isArray(v) ? `［${v.length} 张照片］` : (v == null || v === '' ? '（空）' : String(v));
      return `${esc(FIELD_LABELS[f] || f)}：${esc(fmt(c.from))} → ${esc(fmt(c.to))}`;
    });
    parts.push(lines.join('<br>'));
  }
  return parts.length ? `<div class="t-detail">${parts.join('<br>')}</div>` : '';
}

function renderDetail() {
  const { expense: e, events } = state.detail;
  const view = $('detailView');

  // 状态相关的提示与操作区
  let banner = '';
  let actions = '';
  if (e.status === 'rejected' && e.rejectReason) {
    banner = `<div class="reject-banner"><b>拒绝原因：</b>${esc(e.rejectReason)}（等待司机修改后重新提交）</div>`;
  }
  if (e.status === 'pending_review') {
    actions = `<div class="action-bar">
      <button class="btn" id="approveBtn">审核通过</button>
      <button class="btn danger" id="rejectBtn">审核不通过</button>
    </div>`;
  }
  if (e.status === 'pending_payment') {
    banner = `<div class="pay-check">
      <b>打款核对要素</b>
      <div class="field-grid">
        ${fieldHtml('报销人', e.driverName)}
        ${fieldHtml('金额', money(e.amount))}
        ${fieldHtml('报销单号', e.code)}
        ${fieldHtml('费用类型 / 日期', (e.type || '—') + ' / ' + (e.expenseDate || '—'))}
        ${fieldHtml('车牌号', e.plateNo)}
        ${fieldHtml('运单号', e.waybillNo)}
      </div>
      <p class="note">收款信息按公司线下渠道取得，系统不记录收款信息（D3 默认方案，待业务确认）。请自行核对收款人与报销人一致；线下打款完成后请点击「标记已付款」。</p>
    </div>
    <div class="action-bar"><button class="btn" id="markPaidBtn">标记已付款</button></div>`;
  }
  if (e.status === 'paid') {
    banner = `<div class="paid-info">已由 <b>${esc(e.paidByName)}</b> 于 ${fmtTime(e.paidAt)} 标记为已付款。</div>`;
  }

  const photos = (e.photos || []).map(p =>
    `<img class="photo-thumb" data-photo="${esc(p.url)}" alt="${esc(p.filename)}" title="点击放大">`).join('');

  view.innerHTML = `
    <div class="detail-head">
      <button class="btn secondary" id="backBtn">← 返回列表</button>
      <h2>${esc(e.code)}</h2>
      <span class="badge ${e.status}">${esc(e.statusLabel)}</span>
      <span class="muted">版本 v${e.version}</span>
    </div>
    ${banner}
    ${actions}
    <div class="detail-grid">
      <div>
        <div class="card">
          <h3>报销单信息</h3>
          <div class="field-grid">
            ${fieldHtml('报销人', e.driverName)}
            ${fieldHtml('费用类型', e.type)}
            ${fieldHtml('金额', money(e.amount))}
            ${fieldHtml('费用日期', e.expenseDate)}
            ${fieldHtml('车牌号', e.plateNo)}
            ${fieldHtml('运单号', e.waybillNo)}
            ${fieldHtml('提交时间', fmtTime(e.submittedAt))}
            ${fieldHtml('创建时间', fmtTime(e.createdAt))}
            ${fieldHtml('更新时间', fmtTime(e.updatedAt))}
            ${fieldHtml('审核人 / 时间', e.reviewedByName ? e.reviewedByName + ' / ' + fmtTime(e.reviewedAt) : null)}
            ${fieldHtml('付款标记人 / 时间', e.paidByName ? e.paidByName + ' / ' + fmtTime(e.paidAt) : null)}
            ${fieldHtml('拒绝原因', e.rejectReason)}
          </div>
        </div>
        <div class="card">
          <h3>审核与修改历史（倒序）</h3>
          ${events.length === 0 ? '<p class="muted">暂无历史记录</p>' : `<ul class="timeline">${events.map(ev => `
            <li>
              <div class="t-head">${esc(EVENT_LABELS[ev.type] || ev.type)}</div>
              <div class="t-meta">${esc(ev.actorName || '系统')}${ev.actorRole ? '（' + esc(ROLE_LABELS[ev.actorRole] || ev.actorRole) + '）' : ''} · ${fmtTime(ev.createdAt)}</div>
              ${eventDetailHtml(ev)}
            </li>`).join('')}</ul>`}
        </div>
      </div>
      <div class="card">
        <h3>票据照片（${(e.photos || []).length} 张，点击放大）</h3>
        ${photos ? `<div class="photo-grid">${photos}</div>` : '<p class="muted">未上传照片</p>'}
      </div>
    </div>`;

  $('backBtn').addEventListener('click', async () => { showList(); await refreshLists(); });
  for (const img of view.querySelectorAll('img[data-photo]')) {
    img.addEventListener('click', () => openLightbox(img.dataset.photo));
  }
  hydratePhotos(view);

  if ($('approveBtn')) $('approveBtn').addEventListener('click', () => openApproveModal(e));
  if ($('rejectBtn')) $('rejectBtn').addEventListener('click', () => openRejectModal(e));
  if ($('markPaidBtn')) $('markPaidBtn').addEventListener('click', () => openPaidModal(e));
}

// ---------- 敏感操作确认弹窗（D15，详情页与列表快捷操作共用，凭行/详情 DTO 即可打开） ----------

// 操作成功后：关弹窗、toast、切到目标分类、刷新列表与计数；若详情正打开同一单则同步重载。
async function afterAction(expenseId, targetTab, msg) {
  closeModal();
  toast(msg, 'ok');
  state.tab = targetTab;
  await refreshLists();
  if (state.detail && state.detail.expense.id === expenseId) await openDetail(expenseId);
}

// 勾选门槛：全部必勾选项选中后才可点确认。
function bindChecksGate(boxes, confirmBtn) {
  const update = () => { confirmBtn.disabled = !boxes.every(b => b.checked); };
  boxes.forEach(b => b.addEventListener('change', update));
  update();
}

// 审核通过：摘要（报销人/类型/金额/票据 N 张）+ 两项必勾选，确认时 checks 随请求留痕。
function openApproveModal(e) {
  showModal({
    title: `确认审核通过 · ${esc(e.code)}`,
    bodyHtml: `
      <div class="sum"><span>${esc(e.driverName)}</span><span>${esc(e.type)}</span><b>${money(e.amount)}</b><span>票据 ${(e.photos || []).length} 张</span></div>
      ${APPROVE_CHECKS.map(c => `<label class="check"><input type="checkbox" class="approve-check"> ${esc(c)}</label>`).join('')}
      <p class="muted modal-note">两项人工核对全部勾选后才能确认；确认将记录操作人、时间与核对项。</p>`,
    footHtml: `<button class="btn secondary" id="mCancel">取消</button>
      <button class="btn" id="mConfirm" disabled>确认审核通过</button>`,
  });
  const boxes = [...document.querySelectorAll('.approve-check')];
  const btn = $('mConfirm');
  bindChecksGate(boxes, btn);
  $('mCancel').addEventListener('click', closeModal);
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      await api(`/api/finance/expenses/${e.id}/review`, {
        method: 'POST', body: { decision: 'approve', expectedVersion: e.version, checks: APPROVE_CHECKS },
      });
      await afterAction(e.id, 'pending_payment', `已审核通过，${e.code} 进入待付款`);
    } catch (err) { closeModal(); await handleError(err); }
  });
}

// 审核不通过：原因必填（保持既有规则），不强制勾选核对项。
function openRejectModal(e) {
  showModal({
    title: `审核不通过 · ${esc(e.code)}`,
    bodyHtml: `
      <div class="sum"><span>${esc(e.driverName)}</span><span>${esc(e.type)}</span><b>${money(e.amount)}</b><span>票据 ${(e.photos || []).length} 张</span></div>
      <p class="muted">拒绝原因为必填项，将随单保存并通知司机修改后重新提交。</p>
      <label for="rejectReason">拒绝原因（必填）</label>
      <textarea id="rejectReason" rows="4" placeholder="如：票据模糊，请更换清晰照片"></textarea>
      <p class="error-text" id="rejectErr"></p>`,
    footHtml: `<button class="btn secondary" id="mCancel">取消</button>
      <button class="btn danger" id="mConfirm">提交审核不通过</button>`,
  });
  $('mCancel').addEventListener('click', closeModal);
  $('mConfirm').addEventListener('click', async () => {
    const reason = $('rejectReason').value.trim();
    if (!reason) { $('rejectErr').textContent = '必须填写拒绝原因'; return; }
    $('mConfirm').disabled = true;
    try {
      await api(`/api/finance/expenses/${e.id}/review`, {
        method: 'POST', body: { decision: 'reject', reason, expectedVersion: e.version },
      });
      await afterAction(e.id, 'rejected', `已审核不通过，${e.code} 退回司机修改`);
    } catch (err) { closeModal(); await handleError(err); }
  });
}

// 标记已付款：打款核对要素 + 必勾选「已完成线下打款，收款人与报销人核对一致」。
function openPaidModal(e) {
  showModal({
    title: `确认标记已付款 · ${esc(e.code)}`,
    bodyHtml: `
      <div class="sum"><span>${esc(e.driverName)}</span><span>${esc(e.type)}</span><b>${money(e.amount)}</b><span>票据 ${(e.photos || []).length} 张</span></div>
      <div class="pay-check compact">
        <b>打款核对要素</b>
        <div class="field-grid">
          ${fieldHtml('报销人', e.driverName)}
          ${fieldHtml('金额', money(e.amount))}
          ${fieldHtml('报销单号', e.code)}
          ${fieldHtml('费用类型 / 日期', (e.type || '—') + ' / ' + (e.expenseDate || '—'))}
          ${fieldHtml('车牌号', e.plateNo)}
          ${fieldHtml('运单号', e.waybillNo)}
        </div>
        <p class="note">收款信息按公司线下渠道取得，系统不记录（D3）。标记后将记录标记人、时间与核对项，并通知司机。</p>
      </div>
      ${PAID_CHECKS.map(c => `<label class="check"><input type="checkbox" class="paid-check"> ${esc(c)}</label>`).join('')}`,
    footHtml: `<button class="btn secondary" id="mCancel">取消</button>
      <button class="btn" id="mConfirm" disabled>已完成打款，标记已付款</button>`,
  });
  const boxes = [...document.querySelectorAll('.paid-check')];
  const btn = $('mConfirm');
  bindChecksGate(boxes, btn);
  $('mCancel').addEventListener('click', closeModal);
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      await api(`/api/finance/expenses/${e.id}/mark-paid`, {
        method: 'POST', body: { expectedVersion: e.version, checks: PAID_CHECKS },
      });
      await afterAction(e.id, 'paid', `${e.code} 已标记为已付款`);
    } catch (err) { closeModal(); await handleError(err); }
  });
}

// ---------- 初始化 ----------
async function init() {
  if (!user) return;
  $('who').textContent = `${user.name}（财务）`;
  $('logoutBtn').addEventListener('click', logout);

  // 筛选下拉：司机列表 + 固定费用类型
  const { drivers } = await api('/api/finance/drivers');
  for (const d of drivers) {
    const opt = document.createElement('option');
    opt.value = d.id; opt.textContent = d.name;
    $('fDriver').appendChild(opt);
  }
  for (const t of EXPENSE_TYPES) {
    const opt = document.createElement('option');
    opt.value = t; opt.textContent = t;
    $('fType').appendChild(opt);
  }

  $('applyBtn').addEventListener('click', async () => {
    state.filters = {
      driverId: $('fDriver').value, type: $('fType').value,
      dateFrom: $('fFrom').value, dateTo: $('fTo').value,
    };
    if (state.filters.dateFrom && state.filters.dateTo && state.filters.dateFrom > state.filters.dateTo) {
      toast('起始日期不能晚于截止日期', 'err'); return;
    }
    try { await refreshLists(); } catch (e) { await handleError(e); }
  });
  $('resetBtn').addEventListener('click', async () => {
    $('fDriver').value = ''; $('fType').value = ''; $('fFrom').value = ''; $('fTo').value = '';
    state.filters = { driverId: '', type: '', dateFrom: '', dateTo: '' };
    try { await refreshLists(); } catch (e) { await handleError(e); }
  });

  try { await refreshLists(); } catch (e) { await handleError(e); }
}
init();