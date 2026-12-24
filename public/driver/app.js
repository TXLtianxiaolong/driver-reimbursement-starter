// 司机端单页应用（D17 聊天问答式引导 + B 微信绿主题）。
// 视图：聊天提交 / 我的报销列表 / 详情历史 / 完整编辑重提。
/* global api, requireLogin, logout, esc, money, fmtTime, EXPENSE_TYPES, getToken */
const me = requireLogin('driver');
const $ = id => document.getElementById(id);
const MAX_PHOTOS = 5; // 与内核 config.maxPhotos 默认一致，超限由服务端兜底

// ---------- 常量（镜像内核 validators.js 规则） ----------
const FIELD_LABELS = {
  type: '费用类型', amount: '金额', expenseDate: '费用日期', driverName: '报销人',
  plateNo: '车牌号', waybillNo: '运单号', photos: '票据照片',
};
// 追问顺序（契约 A2）：类型→金额→日期→车牌→照片→报销人（仅当空）→运单号（选填可跳过）
const QUESTION_ORDER = ['type', 'amount', 'expenseDate', 'plateNo', 'photos', 'driverName', 'waybillNo'];
const PLATE_RE = /^[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼使领][A-HJ-NP-Z][A-HJ-NP-Z0-9]{4,5}[A-HJ-NP-Z0-9挂学警港澳]$/;
const WAYBILL_RE = /^[A-Za-z0-9-]{6,32}$/;
function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
function localIso(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---------- 状态 ----------
let active = null;          // 聊天中进行中的草稿 DTO
let pendingField = null;    // 当前待答问题的字段
let waybillSkipped = false; // 本草稿是否已跳过运单号
let currentChips = null;    // 当前问题的 chips 行
let activeCard = null;      // 当前核对卡片
let stagedPhotos = [];      // 无草稿时暂存待发送的照片
let lastPlate = localStorage.getItem('der_last_plate') || '';
let busy = false;
let editCtx = { from: 'chat' };
let editPhotos = [];
const photoSrcCache = new Map(); // fileId -> objectURL（带鉴权拉取二进制）

// ---------- 通用 ----------
function toast(msg, kind) {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast' + (kind ? ' ' + kind : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 2600);
}
function showView(name) {
  for (const v of ['chat', 'list', 'edit', 'detail']) {
    $('view-' + v).classList.toggle('hidden', v !== name);
  }
  $('inputbar').classList.toggle('hidden', name !== 'chat');
  $('tab-chat').classList.toggle('active', name === 'chat');
  $('tab-list').classList.toggle('active', name !== 'chat');
  if (name === 'chat') scrollChat();
  else window.scrollTo(0, 0);
}
function scrollChat() {
  const log = $('chatLog');
  log.scrollTop = log.scrollHeight;
}

// 照片需带 Bearer 头拉取，转 objectURL 供 <img> 使用（直连会 401）
async function photoSrc(p) {
  if (photoSrcCache.has(p.id)) return photoSrcCache.get(p.id);
  const res = await fetch(p.url, { headers: { Authorization: 'Bearer ' + getToken() } });
  if (!res.ok) throw new Error('照片加载失败');
  const url = URL.createObjectURL(await res.blob());
  photoSrcCache.set(p.id, url);
  return url;
}
function openLightbox(p) {
  photoSrc(p).then(src => {
    $('lightboxImg').src = src;
    $('lightbox').classList.remove('hidden');
  }).catch(e => toast(e.message, 'err'));
}
$('lightbox').addEventListener('click', () => $('lightbox').classList.add('hidden'));

// 渲染照片缩略图（可放大 / 可删除）
function renderPhotos(container, photos, onRemove) {
  container.innerHTML = '';
  photos.forEach(p => {
    const item = document.createElement('div');
    item.className = 'photo-item';
    const img = document.createElement('img');
    img.alt = p.filename;
    img.title = '点击放大：' + p.filename;
    img.addEventListener('click', () => openLightbox(p));
    photoSrc(p).then(src => { img.src = src; }).catch(() => { img.alt = '加载失败'; });
    item.appendChild(img);
    if (onRemove) {
      const btn = document.createElement('button');
      btn.className = 'photo-del';
      btn.type = 'button';
      btn.textContent = '×';
      btn.title = '删除照片';
      btn.addEventListener('click', () => onRemove(p));
      item.appendChild(btn);
    }
    container.appendChild(item);
  });
}

// 选择文件后立即上传，返回 file 对象数组
async function uploadFiles(fileList) {
  const out = [];
  for (const file of fileList) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      throw new Error('照片仅支持 JPG、PNG、WebP 格式：' + file.name);
    }
    if (file.size > 10 * 1024 * 1024) throw new Error('照片大小不能超过 10MB：' + file.name);
    const dataBase64 = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1]);
      r.onerror = () => reject(new Error('读取文件失败'));
      r.readAsDataURL(file);
    });
    const r = await api('/api/files', {
      method: 'POST', body: { filename: file.name, contentType: file.type, dataBase64 },
    });
    out.push(r.file);
  }
  return out;
}

// ---------- 聊天渲染 ----------
function addMsg(who, html) {
  const div = document.createElement('div');
  div.className = 'msg ' + who;
  div.innerHTML = html;
  $('chatLog').appendChild(div);
  scrollChat();
  return div;
}
const bot = html => addMsg('bot', html);
const mine = html => addMsg('me', html);

// 司机气泡：文字 + 照片缩略图
function myMessage(text, photos) {
  const div = document.createElement('div');
  div.className = 'msg me';
  if (photos && photos.length) {
    const grid = document.createElement('div');
    grid.className = 'photo-grid in-bubble';
    div.appendChild(grid);
    renderPhotos(grid, photos, null);
  }
  if (text) {
    const t = document.createElement('div');
    t.textContent = text;
    div.appendChild(t);
  }
  $('chatLog').appendChild(div);
  scrollChat();
}

// 快捷回复 chips（一次性：回答后禁用）
function addChips(items) {
  const row = document.createElement('div');
  row.className = 'chips';
  items.forEach(({ label, hot, onClick }) => {
    const c = document.createElement('button');
    c.type = 'button';
    c.className = 'chip' + (hot ? ' hot' : '');
    c.textContent = label;
    c.addEventListener('click', () => {
      if (row.dataset.done) return;
      onClick();
    });
    row.appendChild(c);
  });
  $('chatLog').appendChild(row);
  scrollChat();
  return row;
}
function doneChips(row) {
  if (!row) return;
  row.dataset.done = '1';
  row.classList.add('done');
}

// ---------- 问答流程 ----------
function isEmptyVal(e, f) {
  if (f === 'photos') return !e.photos || e.photos.length === 0;
  return e[f] === null || e[f] === undefined || e[f] === '';
}
function nextMissing(e) {
  for (const f of QUESTION_ORDER) {
    if (f === 'waybillNo' && waybillSkipped) continue;
    if (isEmptyVal(e, f)) return f;
  }
  return null;
}
function proceed() {
  if (!active) return;
  const f = nextMissing(active);
  if (f) askQuestion(f);
  else renderDraftCard(active);
}

const QUESTION_TEXT = {
  type: '这笔费用属于哪种类型？点下方选项或直接输入。',
  amount: '金额是多少<b>元</b>？请输入数字，如 120 或 120.50。',
  expenseDate: '费用是哪天发生的？可点快捷选项，或输入日期（YYYY-MM-DD）。',
  plateNo: '车牌号是？',
  photos: '请上传<b>票据照片</b>（发票 / 收费小票 / 支付截图，最多 5 张）。点「上传照片」或输入栏 📷 发送。',
  driverName: '报销人姓名是？',
  waybillNo: '要补充<b>运单号</b>吗？（选填，可跳过）',
};
function askQuestion(field) {
  pendingField = field;
  bot(QUESTION_TEXT[field]);
  const answer = (raw, display) => answerField(field, raw, display);
  let items = [];
  if (field === 'type') {
    items = EXPENSE_TYPES.map(t => ({ label: t, onClick: () => answer(t) }));
  } else if (field === 'expenseDate') {
    items = [
      { label: '今天', hot: true, onClick: () => answer(localIso(0), '今天（' + localIso(0) + '）') },
      { label: '昨天', onClick: () => answer(localIso(-1), '昨天（' + localIso(-1) + '）') },
    ];
  } else if (field === 'plateNo') {
    if (lastPlate) items.push({ label: lastPlate + '（上次使用）', hot: true, onClick: () => answer(lastPlate) });
    items.push({ label: '手动输入', onClick: () => { $('msgInput').focus(); toast('请在输入栏输入车牌号，如 京A12345'); } });
  } else if (field === 'photos') {
    items = [{ label: '📷 上传照片', hot: true, onClick: () => $('fileInput').click() }];
  } else if (field === 'waybillNo') {
    items = [
      { label: '跳过', onClick: () => skipWaybill() },
      { label: '输入运单号', onClick: () => { $('msgInput').focus(); toast('请输入 6-32 位字母、数字或短横线'); } },
    ];
  }
  currentChips = items.length ? addChips(items) : null;
}

// 客户端格式校验（镜像内核规则）；返回 {value} 或 {error}
function validateField(field, raw) {
  const s = String(raw ?? '').trim();
  switch (field) {
    case 'type':
      return EXPENSE_TYPES.includes(s) ? { value: s }
        : { error: '费用类型仅支持高速费、停车费、油费、电费，请点下方选项。' };
    case 'amount': {
      if (!/^\d+(\.\d{1,2})?$/.test(s)) return { error: '金额须为大于 0 的数字，最多两位小数，如 120 或 120.50。' };
      const n = Number(s);
      if (n <= 0 || n > 99999999.99) return { error: '金额须大于 0 且不超过 99999999.99 元。' };
      return { value: n };
    }
    case 'expenseDate':
      return isValidDate(s) ? { value: s }
        : { error: '日期格式须为 YYYY-MM-DD 且为有效日期，如 2026-12-20。' };
    case 'plateNo':
      return PLATE_RE.test(s) ? { value: s }
        : { error: '车牌号格式不正确（如 京A12345），请重新输入。' };
    case 'driverName':
      if (!s) return { error: '报销人不能为空，请输入姓名。' };
      return s.length <= 30 ? { value: s } : { error: '报销人姓名过长（最多 30 字）。' };
    case 'waybillNo':
      return WAYBILL_RE.test(s) ? { value: s }
        : { error: '运单号须为 6-32 位字母、数字或短横线，如 YD20261220001。也可以点「跳过」。' };
    default:
      return { error: '未知字段' };
  }
}

async function answerField(field, raw, display) {
  if (busy || field !== pendingField || !active) return;
  doneChips(currentChips);
  currentChips = null;
  myMessage(display != null ? display : String(raw));
  const v = validateField(field, raw);
  if (v.error) {
    bot(v.error);
    askQuestion(field); // 重新追问
    return;
  }
  busy = true;
  try {
    const r = await api('/api/driver/expenses/' + active.id, {
      method: 'PATCH', body: { expectedVersion: active.version, [field]: v.value },
    });
    active = r.expense;
    pendingField = null;
    if (field === 'plateNo') {
      lastPlate = v.value;
      localStorage.setItem('der_last_plate', v.value);
    }
    const shown = field === 'amount' ? money(v.value) : esc(v.value);
    bot('收到，' + FIELD_LABELS[field] + '：<b>' + shown + '</b> ✅');
    proceed();
  } catch (err) {
    handleApiError(err, () => askQuestion(field));
  }
  busy = false;
}

function skipWaybill() {
  if (busy || pendingField !== 'waybillNo' || !active) return;
  doneChips(currentChips);
  currentChips = null;
  pendingField = null;
  waybillSkipped = true;
  myMessage('跳过');
  bot('好的，运单号留空（选填）。之后可在「修改信息」里补充。');
  proceed();
}

// 统一错误处理：422 展示错误并重新追问；409 冲突提示并刷新
async function handleApiError(err, retry) {
  const code = err.data && err.data.code;
  if (err.status === 422 && err.data && Array.isArray(err.data.errors)) {
    bot('<span class="error-text">' + esc(err.data.errors.map(e => e.message).join('；')) + '</span>');
    if (retry) retry();
    return;
  }
  if (code === 'VERSION_CONFLICT' || code === 'ALREADY_REVIEWED' || code === 'INVALID_TRANSITION') {
    bot('<span class="error-text">' + esc(err.message) + '</span>');
    await refreshActive();
    return;
  }
  bot('<span class="error-text">' + esc(err.message || '请求失败，请稍后重试') + '</span>');
  if (retry) retry();
}

// 冲突后刷新进行中的草稿：可编辑则继续流程，否则结束并给查看入口
async function refreshActive() {
  if (!active) return;
  const id = active.id;
  try {
    const r = await api('/api/driver/expenses/' + id);
    const e = r.expense;
    if (['draft', 'rejected'].includes(e.status)) {
      active = e;
      pendingField = null;
      bot('已为您刷新最新内容，请继续。');
      proceed();
    } else if (e.status === 'pending_review') {
      bot('该单已提交，当前为「待审核」，审核结果会在「通知」里提醒您。');
      addChips([{ label: '查看记录', onClick: () => openDetail(id) }]);
      resetChatDraft();
    } else {
      bot('该单当前状态为「' + esc(e.statusLabel) + '」，不能再修改。');
      addChips([{ label: '查看记录', onClick: () => openDetail(id) }]);
      resetChatDraft();
    }
  } catch (e2) {
    bot('<span class="error-text">' + esc(e2.message) + '</span>');
    resetChatDraft();
  }
}
function resetChatDraft() {
  active = null;
  pendingField = null;
  waybillSkipped = false;
  doneChips(currentChips);
  currentChips = null;
}

// ---------- 核对卡片 ----------
function renderDraftCard(e) {
  if (activeCard) activeCard.classList.add('superseded');
  const card = document.createElement('div');
  card.className = 'draft-card';
  const rows = [
    ['费用类型', esc(e.type || '—')],
    ['金额', money(e.amount)],
    ['费用日期', esc(e.expenseDate || '—')],
    ['车牌号', esc(e.plateNo || '—')],
    ['报销人', esc(e.driverName || '—')],
    ['运单号（选填）', e.waybillNo ? esc(e.waybillNo) : '<span class="opt">未填写</span>'],
  ];
  card.innerHTML =
    '<h4>草稿核对 <span class="st">' + esc(e.code) + '</span></h4>' +
    '<div class="kv">' + rows.map(([k, v]) =>
      '<div><div class="k">' + k + '</div><div class="v">' + v + '</div></div>').join('') + '</div>' +
    '<div class="photo-grid card-photos"></div>' +
    '<div class="big-actions">' +
    '<button class="btn card-submit" type="button">确认提交</button>' +
    '<button class="btn secondary card-edit" type="button">修改信息</button>' +
    '</div>';
  $('chatLog').appendChild(card);
  renderPhotos(card.querySelector('.card-photos'), e.photos, null);
  card.querySelector('.card-submit').addEventListener('click', () => {
    if (card.dataset.done) return;
    submitActive(false, card);
  });
  card.querySelector('.card-edit').addEventListener('click', () => {
    if (card.dataset.done) return;
    openEdit(e, 'chat');
  });
  activeCard = card;
  pendingField = null;
  scrollChat();
}
function doneCard(card) {
  if (!card) return;
  card.dataset.done = '1';
  card.querySelectorAll('button').forEach(b => { b.disabled = true; });
}

// ---------- 提交（成功 / 重复 / 冲突均以助手气泡 + chips 表达） ----------
async function submitActive(confirmDuplicate, card) {
  if (busy || !active) return;
  busy = true;
  showView('chat');
  const e = active;
  if (!['draft', 'rejected'].includes(e.status)) {
    bot('该单当前为「' + esc(e.statusLabel) + '」，无需重复提交。');
    addChips([{ label: '查看记录', onClick: () => openDetail(e.id) }]);
    resetChatDraft();
    busy = false;
    return;
  }
  const wasRejected = e.status === 'rejected';
  try {
    const r = await api('/api/driver/expenses/' + e.id + '/submit', {
      method: 'POST', body: { expectedVersion: e.version, ...(confirmDuplicate ? { confirmDuplicate: true } : {}) },
    });
    doneCard(card || activeCard);
    bot('🎉 ' + (wasRejected ? '重新提交' : '提交') + '成功！单号 <b>' + esc(r.expense.code) +
      '</b>，状态：<b>待审核</b>。审核结果会在「通知」里提醒您。');
    const id = r.expense.id;
    addChips([{ label: '查看记录', hot: true, onClick: () => openDetail(id) }]);
    resetChatDraft();
    bot('还有别的费用要报销吗？把信息和照片发给我就行。');
  } catch (err) {
    const data = err.data || {};
    if (data.code === 'POSSIBLE_DUPLICATE') {
      bot('<b>可能重复提交</b><br>' + esc(err.message) +
        '<div class="dup-list">' + (data.duplicates || []).map(d =>
          '<div class="dup-item">' + esc(d.code) + ' · ' + esc(d.type) + ' · ' + money(d.amount) +
          ' · ' + esc(d.expenseDate) + ' · ' + esc(d.statusLabel) + '</div>').join('') + '</div>');
      const dupRow = addChips([
        { label: '继续提交', hot: true, onClick: () => { doneChips(dupRow); submitActive(true, card); } },
        { label: '返回修改', onClick: () => { doneChips(dupRow); if (active) openEdit(active, 'chat'); } },
      ]);
    } else if (data.code === 'MISSING_FIELDS') {
      bot('<span class="error-text">还缺少必填项：' +
        esc((data.missing || []).map(m => m.label).join('、')) + '</span>');
      try {
        const r = await api('/api/driver/expenses/' + e.id);
        active = r.expense;
        proceed();
      } catch (e2) { bot('<span class="error-text">' + esc(e2.message) + '</span>'); }
    } else if (data.code === 'INVALID_FIELD') {
      bot('<span class="error-text">' + esc((data.errors || []).map(x => x.message).join('；') || err.message) + '</span>');
      const fixRow = addChips([{ label: '修改信息', hot: true, onClick: () => { doneChips(fixRow); if (active) openEdit(active, 'chat'); } }]);
    } else if (['VERSION_CONFLICT', 'ALREADY_REVIEWED', 'INVALID_TRANSITION'].includes(data.code)) {
      bot('<span class="error-text">' + esc(err.message) + '</span>');
      await refreshActive();
    } else {
      bot('<span class="error-text">' + esc(err.message || '提交失败，请稍后重试') + '</span>');
      if (card) card.querySelectorAll('button').forEach(b => { b.disabled = false; });
    }
  }
  busy = false;
}

// ---------- 新建草稿 ----------
function recognitionSummary(recognition, e) {
  const f = (recognition && recognition.fields) || {};
  const parts = [];
  if (f.type) parts.push('类型 ' + esc(f.type));
  if (f.amount != null) parts.push('金额 ' + money(f.amount));
  if (f.expenseDate) parts.push('日期 ' + esc(f.expenseDate));
  if (f.plateNo) parts.push('车牌 ' + esc(f.plateNo));
  if (f.waybillNo) parts.push('运单号 ' + esc(f.waybillNo));
  let html = '已生成草稿 <b>' + esc(e.code) + '</b>。';
  if (parts.length) html += '<br>已识别：' + parts.join('、') + '，请核对。';
  else html += '<br>未能从消息或照片中识别出费用信息，我来逐项问您。';
  if (e.driverName) html += '<br>报销人默认为您：<b>' + esc(e.driverName) + '</b>。';
  return html;
}
async function createDraft(message, photos) {
  busy = true;
  myMessage(message, photos);
  $('msgInput').value = '';
  stagedPhotos = [];
  renderStaged();
  try {
    const r = await api('/api/driver/expenses/draft', {
      method: 'POST', body: { message, photoIds: photos.map(p => p.id) },
    });
    active = r.expense;
    waybillSkipped = false;
    pendingField = null;
    if (active.plateNo) {
      lastPlate = active.plateNo;
      localStorage.setItem('der_last_plate', active.plateNo);
    }
    bot(recognitionSummary(r.recognition, r.expense));
    proceed();
  } catch (err) {
    bot('<span class="error-text">' + esc(err.message || '生成草稿失败，请稍后重试') + '</span>');
  }
  busy = false;
}

// ---------- 输入栏 ----------
function renderStaged() {
  const box = $('stagedPhotos');
  box.classList.toggle('hidden', stagedPhotos.length === 0);
  renderPhotos(box, stagedPhotos, p => {
    stagedPhotos = stagedPhotos.filter(x => x.id !== p.id);
    renderStaged();
  });
}
async function onFilesPicked(fileList) {
  const files = [...fileList];
  if (!files.length || busy) return;
  const existing = active ? active.photos.length : stagedPhotos.length;
  if (existing + files.length > MAX_PHOTOS) {
    toast('每笔费用最多上传 ' + MAX_PHOTOS + ' 张凭证照片', 'err');
    return;
  }
  busy = true;
  try {
    const uploaded = await uploadFiles(files);
    if (active) {
      // 有进行中的草稿：照片直接附加到该草稿
      const ids = [...active.photos.map(p => p.id), ...uploaded.map(p => p.id)];
      const r = await api('/api/driver/expenses/' + active.id, {
        method: 'PATCH', body: { expectedVersion: active.version, photoIds: ids },
      });
      active = r.expense;
      myMessage('', uploaded);
      bot('照片已收到 ✅（共 ' + active.photos.length + ' 张）');
      if (pendingField === 'photos') {
        doneChips(currentChips);
        currentChips = null;
        pendingField = null;
        proceed();
      }
    } else {
      stagedPhotos.push(...uploaded);
      renderStaged();
      toast('照片已就绪，点「发送」生成草稿');
    }
  } catch (err) {
    if (active) bot('<span class="error-text">' + esc(err.message) + '</span>');
    else toast(err.message, 'err');
  }
  busy = false;
}
$('photoBtn').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', e => {
  onFilesPicked(e.target.files);
  e.target.value = '';
});
async function sendText() {
  if (busy) return;
  const text = $('msgInput').value.trim();
  if (!text && stagedPhotos.length === 0) return;
  if (pendingField && active) {
    // 有待答问题：文本 = 当前问题的回答
    $('msgInput').value = '';
    if (pendingField === 'photos') {
      myMessage(text);
      bot('这一步需要上传<b>票据照片</b>，请点「📷 上传照片」或输入栏 📷 发送。');
      return;
    }
    answerField(pendingField, text);
    return;
  }
  // 无待答问题：新建一笔草稿
  createDraft(text, stagedPhotos);
}
$('sendBtn').addEventListener('click', sendText);
$('msgInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); sendText(); }
});

// ---------- 完整编辑 / 重提视图 ----------
const EDIT_FIELDS = ['type', 'amount', 'expenseDate', 'driverName', 'plateNo', 'waybillNo'];
function clearHints() {
  for (const f of [...EDIT_FIELDS, 'photos']) $('h-' + f).textContent = '';
  $('editErr').textContent = '';
}
function openEdit(expense, from) {
  editCtx = { from };
  editPhotos = [...expense.photos];
  clearHints();
  $('editCode').textContent = expense.code;
  $('editStatus').textContent = expense.statusLabel;
  $('editStatus').className = 'badge ' + expense.status;
  const rej = $('rejectBox');
  if (expense.status === 'rejected') {
    rej.textContent = '审核未通过：' + (expense.rejectReason || '') + '。请修改后重新提交。';
    rej.classList.remove('hidden');
  } else rej.classList.add('hidden');
  $('f-type').value = expense.type || '';
  $('f-amount').value = expense.amount == null ? '' : expense.amount;
  $('f-expenseDate').value = expense.expenseDate || '';
  $('f-driverName').value = expense.driverName || '';
  $('f-plateNo').value = expense.plateNo || '';
  $('f-waybillNo').value = expense.waybillNo || '';
  renderEditPhotos();
  // pending_review 只能保存，不能重复提交（状态机）
  const canSubmit = ['draft', 'rejected'].includes(expense.status);
  $('submitBtn').classList.toggle('hidden', !canSubmit);
  $('submitBtn').textContent = expense.status === 'rejected' ? '重新提交' : '确认提交';
  $('editBackBtn').textContent = from === 'chat' ? '返回聊天' : '返回详情';
  editCtx.expense = expense;
  showView('edit');
}
function renderEditPhotos() {
  renderPhotos($('editPhotos'), editPhotos, p => {
    editPhotos = editPhotos.filter(x => x.id !== p.id);
    renderEditPhotos();
  });
}

$('editAddPhotoBtn').addEventListener('click', () => $('editFiles').click());
$('editFiles').addEventListener('change', async e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  if (editPhotos.length + files.length > MAX_PHOTOS) {
    $('h-photos').textContent = '每笔费用最多上传 ' + MAX_PHOTOS + ' 张凭证照片';
    return;
  }
  try {
    editPhotos.push(...await uploadFiles(files));
    renderEditPhotos();
  } catch (err) { $('h-photos').textContent = err.message; }
});

// 保存编辑：客户端逐项校验已填字段 → PATCH 全字段 + photoIds
async function saveEdit({ silent } = {}) {
  clearHints();
  const body = { expectedVersion: editCtx.expense.version, photoIds: editPhotos.map(p => p.id) };
  let bad = false;
  for (const f of EDIT_FIELDS) {
    const raw = $(('f-' + f)).value.trim();
    if (raw === '') { body[f] = ''; continue; } // 空串 = 清空（运单号可空）
    const v = validateField(f, raw);
    if (v.error) { $('h-' + f).textContent = v.error; bad = true; continue; }
    body[f] = v.value;
  }
  if (bad) return null;
  try {
    const r = await api('/api/driver/expenses/' + editCtx.expense.id, { method: 'PATCH', body });
    if (body.plateNo) {
      lastPlate = body.plateNo;
      localStorage.setItem('der_last_plate', body.plateNo);
    }
    if (active && active.id === r.expense.id) active = r.expense;
    editCtx.expense = r.expense;
    if (!silent) {
      if (editCtx.from === 'chat') {
        showView('chat');
        bot('修改已保存 ✅');
        proceed();
      } else {
        toast('已保存', 'ok');
        openDetail(r.expense.id);
      }
    }
    return r.expense;
  } catch (err) {
    const data = err.data || {};
    if (err.status === 422 && Array.isArray(data.errors)) {
      for (const e of data.errors) {
        const el = $('h-' + e.field);
        if (el) el.textContent = e.message;
        else $('editErr').textContent = e.message;
      }
      if (!$('editErr').textContent && data.errors.some(e => !EDIT_FIELDS.includes(e.field) && e.field !== 'photos')) {
        $('editErr').textContent = err.message;
      }
    } else if (['VERSION_CONFLICT', 'ALREADY_REVIEWED'].includes(data.code)) {
      $('editErr').textContent = err.message;
      toast(err.message, 'err');
      try {
        const r = await api('/api/driver/expenses/' + editCtx.expense.id);
        openEdit(r.expense, editCtx.from);
        $('editErr').textContent = err.message + '（已刷新最新内容）';
      } catch { /* 忽略 */ }
    } else {
      $('editErr').textContent = err.message || '保存失败，请稍后重试';
    }
    return null;
  }
}
$('saveBtn').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  $('saveBtn').disabled = true;
  await saveEdit();
  $('saveBtn').disabled = false;
  busy = false;
});
$('submitBtn').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  $('submitBtn').disabled = true;
  const saved = await saveEdit({ silent: true });
  $('submitBtn').disabled = false;
  busy = false;
  if (!saved) return;
  // 提交结果统一回聊天视图，用助手气泡 + chips 表达
  active = saved;
  waybillSkipped = !!saved.waybillNo;
  pendingField = null;
  doneChips(currentChips);
  currentChips = null;
  showView('chat');
  myMessage(saved.status === 'rejected' ? '重新提交 ' + saved.code : '确认提交 ' + saved.code);
  submitActive(false, null);
});
$('editBackBtn').addEventListener('click', () => {
  if (editCtx.from === 'chat') {
    showView('chat');
    if (active) proceed();
  } else {
    openDetail(editCtx.expense.id);
  }
});

// ---------- 我的报销列表 ----------
async function openList() {
  showView('list');
  const box = $('expenseList');
  box.innerHTML = '<div class="card muted">加载中…</div>';
  try {
    const r = await api('/api/driver/expenses');
    if (!r.expenses.length) {
      box.innerHTML = '<div class="card empty">还没有报销记录。到「聊天提交」发一笔费用吧。</div>';
      return;
    }
    box.innerHTML = '';
    r.expenses.forEach(e => {
      const card = document.createElement('div');
      card.className = 'card expense-item';
      card.innerHTML =
        '<div class="item-head"><span class="code">' + esc(e.code) + '</span>' +
        '<span class="badge ' + esc(e.status) + '">' + esc(e.statusLabel) + '</span></div>' +
        '<div class="item-main">' + esc(e.type || '未识别类型') + ' · <b>' + money(e.amount) + '</b></div>' +
        '<div class="muted">费用日期 ' + esc(e.expenseDate || '—') + ' · ' + esc(e.plateNo || '车牌未填') + '</div>' +
        '<div class="muted">更新于 ' + fmtTime(e.updatedAt) + '</div>';
      card.addEventListener('click', () => openDetail(e.id));
      box.appendChild(card);
    });
  } catch (err) { box.innerHTML = '<div class="card error-text">' + esc(err.message) + '</div>'; }
}

// ---------- 详情视图 ----------
const EVENT_LABELS = {
  created: '创建草稿', updated: '保存修改', submitted: '提交审核', resubmitted: '重新提交',
  review_approved: '审核通过', review_rejected: '审核不通过', payment_marked: '标记已付款',
};
function eventDetailHtml(ev) {
  if (ev.type === 'review_rejected' && ev.detail && ev.detail.reason) {
    return '<div class="error-text">原因：' + esc(ev.detail.reason) + '</div>';
  }
  if (ev.type === 'updated' && ev.detail && ev.detail.changes) {
    const parts = Object.entries(ev.detail.changes).map(([f, c]) => {
      const label = FIELD_LABELS[f] || f;
      if (f === 'photos') {
        return label + '：' + (c.from || []).length + ' 张 → ' + (c.to || []).length + ' 张';
      }
      const show = v => v == null || v === '' ? '（空）' : (f === 'amount' ? money(v) : esc(v));
      return label + '：' + show(c.from) + ' → ' + show(c.to);
    });
    if (parts.length) return '<div class="muted">' + parts.join('<br>') + '</div>';
    return '<div class="muted">内容无变化</div>';
  }
  return '';
}
async function openDetail(id) {
  showView('detail');
  $('detailCard').innerHTML = '<span class="muted">加载中…</span>';
  $('historyList').innerHTML = '';
  let r;
  try { r = await api('/api/driver/expenses/' + id); }
  catch (err) { $('detailCard').innerHTML = '<span class="error-text">' + esc(err.message) + '</span>'; return; }
  const e = r.expense;
  const rows = [
    ['费用类型', esc(e.type || '—')], ['金额', money(e.amount)],
    ['费用日期', esc(e.expenseDate || '—')], ['报销人', esc(e.driverName || '—')],
    ['车牌号', esc(e.plateNo || '—')], ['运单号（选填）', esc(e.waybillNo || '未填写')],
    ['提交时间', fmtTime(e.submittedAt)],
  ];
  if (e.reviewedAt) rows.push(['审核', esc(e.reviewedByName || '') + ' · ' + fmtTime(e.reviewedAt)]);
  if (e.paidAt) rows.push(['付款标记', esc(e.paidByName || '') + ' · ' + fmtTime(e.paidAt)]);
  let html =
    '<div class="edit-head"><span class="code">' + esc(e.code) + '</span>' +
    '<span class="badge ' + esc(e.status) + '">' + esc(e.statusLabel) + '</span></div>';
  if (e.status === 'rejected' && e.rejectReason) {
    html += '<div class="reject-box">审核未通过：' + esc(e.rejectReason) + '</div>';
  }
  html += rows.map(([k, v]) => '<div class="kv-row"><span class="k">' + k + '</span><span>' + v + '</span></div>').join('');
  html += '<label>票据照片（点击放大）</label><div id="detailPhotos" class="photo-grid"></div>';
  const editable = ['draft', 'rejected', 'pending_review'].includes(e.status);
  if (editable) {
    const label = e.status === 'draft' ? '去核对提交' : e.status === 'rejected' ? '修改并重新提交' : '修改';
    html += '<button class="btn block" id="detailEditBtn">' + label + '</button>';
  } else {
    html += '<p class="muted">该单已审核，内容不可再修改。</p>';
  }
  html += '<button class="btn secondary block mt" id="detailRefreshBtn">刷新</button>';
  $('detailCard').innerHTML = html;
  renderPhotos($('detailPhotos'), e.photos, null);
  if (editable) $('detailEditBtn').addEventListener('click', () => openEdit(e, 'list'));
  $('detailRefreshBtn').addEventListener('click', () => openDetail(e.id));
  $('historyList').innerHTML = r.events.length
    ? r.events.map(ev =>
        '<div class="hist-item">' +
        '<div><b>' + (EVENT_LABELS[ev.type] || esc(ev.type)) + '</b>' +
        ' <span class="muted">' + esc(ev.actorName || '') +
        (ev.actorRole === 'finance' ? '（财务）' : ev.actorRole === 'driver' ? '（司机）' : '') +
        ' · ' + fmtTime(ev.createdAt) + '</span></div>' + eventDetailHtml(ev) + '</div>').join('')
    : '<div class="muted">暂无历史记录</div>';
}
$('detailBackBtn').addEventListener('click', openList);

// ---------- 导航与初始化 ----------
$('tab-chat').addEventListener('click', e => { e.preventDefault(); showView('chat'); });
$('tab-list').addEventListener('click', e => { e.preventDefault(); openList(); });
$('tab-logout').addEventListener('click', e => { e.preventDefault(); logout(); });

async function initLastPlate() {
  if (lastPlate) return;
  try {
    const r = await api('/api/driver/expenses');
    const withPlate = r.expenses.find(e => e.plateNo); // updated_at 倒序，取最近一张
    if (withPlate) lastPlate = withPlate.plateNo;
  } catch { /* 忽略，chip 不显示即可 */ }
}
if (me) {
  $('who').textContent = me.name;
  const sel = $('f-type');
  for (const t of EXPENSE_TYPES) {
    const opt = document.createElement('option');
    opt.value = t; opt.textContent = t;
    sel.appendChild(opt);
  }
  bot('您好，' + esc(me.name) + '！把一笔费用的信息或票据照片发给我（例：高速费120元 2026-12-20 京A12345），我来帮您逐项补齐并提交报销单。一笔费用一张单，多笔请分次发送。');
  initLastPlate();
  if (location.hash === '#list') openList();
  else showView('chat');
}


