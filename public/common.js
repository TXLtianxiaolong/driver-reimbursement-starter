// 共享前端工具：登录态、API 调用、格式化。各端页面通过 <script src="/common.js"> 引入。
const TOKEN_KEY = 'der_token';
const USER_KEY = 'der_user';

function getToken() { return localStorage.getItem(TOKEN_KEY); }
function getUser() {
  try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; }
}
function setSession(token, user) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}
function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}
function homeFor(role) {
  return role === 'driver' ? '/driver/' : role === 'finance' ? '/finance/' : '/admin/';
}
function requireLogin(role) {
  const u = getUser();
  if (!getToken() || !u) { location.href = '/login.html'; return null; }
  if (role && u.role !== role) { location.href = homeFor(u.role); return null; }
  return u;
}
async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const t = getToken();
  if (t) headers['Authorization'] = 'Bearer ' + t;
  const res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = await res.json(); } catch { /* 非 JSON 响应 */ }
  if (res.status === 401) { clearSession(); location.href = '/login.html'; }
  if (!res.ok) { const err = new Error(json?.message || '请求失败'); err.status = res.status; err.data = json; throw err; }
  return json;
}
async function logout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* 忽略 */ }
  clearSession();
  location.href = '/login.html';
}
const STATUS_LABELS = { draft: '草稿', pending_review: '待审核', rejected: '审核未通过', pending_payment: '待付款', paid: '已付款' };
const EXPENSE_TYPES = ['高速费', '停车费', '油费', '电费'];
function money(n) { return n == null ? '—' : Number(n).toFixed(2) + ' 元'; }
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtTime(s) { return s ? String(s).replace('T', ' ').replace('Z', '').slice(0, 19) : '—'; }