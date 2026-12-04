'use strict';

// Dependency-free dashboard. Served at GET / and talks to the JSON endpoints
// below; no build step, no external assets, so it works offline.
const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OpenCode Proxy — وضعیت</title>
<style>
  :root {
    --bg: #0f1115;
    --panel: #171a21;
    --border: #262b35;
    --text: #e6e9ef;
    --muted: #97a0b0;
    --ok: #3fb950;
    --warn: #d29922;
    --fail: #f85149;
    --idle: #6e7681;
    --accent: #58a6ff;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 24px;
    background: var(--bg); color: var(--text);
    font-family: "Segoe UI", Tahoma, sans-serif;
    font-size: 14px; line-height: 1.7;
  }
  .wrap { max-width: 980px; margin: 0 auto; }
  header { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 20px; }
  h1 { font-size: 20px; margin: 0; font-weight: 600; }
  .sub { color: var(--muted); font-size: 13px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 16px; }
  .card h2 { font-size: 14px; margin: 0 0 12px; font-weight: 600; color: var(--muted); }
  .row { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; }
  .row span:first-child { color: var(--muted); }
  .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-inline-end: 6px; background: var(--idle); vertical-align: middle; }
  .dot.ok { background: var(--ok); }
  .dot.warn { background: var(--warn); }
  .dot.fail { background: var(--fail); }
  .state { font-weight: 600; }
  .state.ok { color: var(--ok); }
  .state.warn { color: var(--warn); }
  .state.fail { color: var(--fail); }
  .state.idle { color: var(--muted); }
  .big { grid-column: 1 / -1; }
  label { display: block; color: var(--muted); margin-bottom: 6px; font-size: 13px; }
  select, input, textarea, button {
    font: inherit; color: var(--text); background: #0d1016;
    border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px;
  }
  select, input { width: 100%; }
  textarea { width: 100%; min-height: 64px; resize: vertical; }
  button { cursor: pointer; background: #1f6feb; border-color: #1f6feb; color: #fff; padding: 8px 16px; }
  button.secondary { background: transparent; border-color: var(--border); color: var(--text); }
  button:disabled { opacity: .55; cursor: default; }
  .actions { display: flex; gap: 10px; margin-top: 12px; flex-wrap: wrap; }
  pre {
    white-space: pre-wrap; word-break: break-word; margin: 10px 0 0;
    background: #0d1016; border: 1px solid var(--border); border-radius: 6px;
    padding: 10px; font-family: Consolas, monospace; font-size: 12px; max-height: 220px; overflow: auto;
  }
  .hint { color: var(--muted); font-size: 12px; margin-top: 8px; }
  .mono { font-family: Consolas, monospace; font-size: 12px; }
  code { background: #0d1016; border: 1px solid var(--border); border-radius: 4px; padding: 2px 6px; }
  button.mini { padding: 2px 8px; font-size: 12px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
  th, td { text-align: right; padding: 7px 6px; border-bottom: 1px solid var(--border); vertical-align: middle; }
  th { color: var(--muted); font-weight: 600; }
  .keyform { display: flex; gap: 10px; margin-top: 14px; flex-wrap: wrap; }
  .keyform input { flex: 1 1 220px; width: auto; }
  .newkey { margin-top: 14px; border: 1px solid var(--ok); border-radius: 6px; padding: 10px; }
  .newkey pre { margin-top: 8px; max-height: none; }
  .empty { color: var(--muted); text-align: center; padding: 14px 0; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>OpenCode Proxy</h1>
      <div class="sub">بررسی سلامت پروکسی، سرور بالادست و مدل</div>
    </div>
    <button id="refresh" class="secondary">بررسی همه</button>
  </header>

  <div class="grid">
    <section class="card">
      <h2><span id="proxyDot" class="dot"></span>پروکسی محلی</h2>
      <div class="row"><span>وضعیت</span><span id="proxyState" class="state idle">در انتظار</span></div>
      <div class="row"><span>پورت</span><span id="proxyPort" class="mono">—</span></div>
      <div class="row"><span>مدت اجرا</span><span id="proxyUptime" class="mono">—</span></div>
      <div class="row"><span>مدل پیش‌فرض</span><span id="proxyModel" class="mono">—</span></div>
    </section>

    <section class="card">
      <h2><span id="upDot" class="dot"></span>سرور OpenCode</h2>
      <div class="row"><span>وضعیت</span><span id="upState" class="state idle">در انتظار</span></div>
      <div class="row"><span>کد HTTP</span><span id="upStatus" class="mono">—</span></div>
      <div class="row"><span>تأخیر</span><span id="upLatency" class="mono">—</span></div>
      <div class="row"><span>مسیر</span><span id="upPath" class="mono">—</span></div>
    </section>

    <section class="card big">
      <h2><span id="modelDot" class="dot"></span>تست مدل</h2>
      <label for="model">مدل</label>
      <select id="model"></select>
      <div style="height:10px"></div>
      <label for="prompt">پرامپت آزمایشی</label>
      <input id="prompt" value="Reply with the single word: pong">
      <div class="actions">
        <button id="runModel">تست مدل</button>
        <button id="reloadModels" class="secondary">بارگیری دوبارهٔ فهرست مدل‌ها</button>
      </div>
      <div class="row" style="margin-top:12px"><span>وضعیت</span><span id="modelState" class="state idle">در انتظار</span></div>
      <div class="row"><span>کد HTTP</span><span id="modelStatus" class="mono">—</span></div>
      <div class="row"><span>تأخیر</span><span id="modelLatency" class="mono">—</span></div>
      <div class="hint" id="modelHint"></div>
      <pre id="modelOutput">—</pre>
    </section>

    <section class="card big">
      <h2><span id="authDot" class="dot"></span>اتصال و کلیدهای API</h2>
      <div class="row">
        <span>Base URL</span>
        <span><code id="baseUrl" class="mono">—</code> <button class="mini secondary" id="copyBase">کپی</button></span>
      </div>
      <div class="row"><span>وضعیت دسترسی</span><span id="authState" class="state idle">—</span></div>

      <table>
        <thead><tr><th>Endpoint</th><th>کاربرد</th></tr></thead>
        <tbody id="endpointRows"><tr><td colspan="2" class="empty">در انتظار</td></tr></tbody>
      </table>

      <div class="keyform">
        <input id="keyName" placeholder="نام کلید (مثلاً claude-code)">
        <button id="createKey">ساخت کلید</button>
      </div>

      <div id="newKeyBox" class="newkey" hidden>
        <div>کلید ساخته شد — این مقدار فقط یک بار نمایش داده می‌شود:</div>
        <pre id="newKeyValue"></pre>
        <button class="secondary" id="copyKey">کپی کلید</button>
      </div>

      <table>
        <thead><tr><th>نام</th><th>پیشوند</th><th>ساخته</th><th>آخرین استفاده</th><th>درخواست</th><th></th></tr></thead>
        <tbody id="keyRows"><tr><td colspan="6" class="empty">در انتظار</td></tr></tbody>
      </table>
      <div class="hint">همهٔ کلیدها از یک هویت عمومی upstream استفاده می‌کنند و سهمیهٔ رایگان بین آن‌ها مشترک است.</div>
    </section>
  </div>
</div>

<script>
const $ = (id) => document.getElementById(id);

function setStatus(dotId, stateId, kind, text) {
  const dot = $(dotId);
  const state = $(stateId);
  dot.className = 'dot ' + kind;
  state.className = 'state ' + kind;
  state.textContent = text;
}

function fmtMs(ms) {
  return Number.isFinite(ms) ? ms + ' ms' : '—';
}

function fmtUptime(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return (h ? h + 'h ' : '') + (m ? m + 'm ' : '') + s + 's';
}

async function json(url, options) {
  const res = await fetch(url, options);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

const ENDPOINT_LABELS = {
  anthropic: 'Claude Code / Anthropic Messages',
  openai: 'OpenAI Chat Completions',
  models: 'فهرست مدل‌ها',
  countTokens: 'تخمین تعداد توکن'
};

function renderEndpoints(endpoints) {
  const tbody = $('endpointRows');
  tbody.innerHTML = '';
  const entries = Object.entries(endpoints || {});
  if (!entries.length) {
    tbody.innerHTML = '<tr><td colspan="2" class="empty">در دسترس نیست</td></tr>';
    return;
  }
  for (const [key, url] of entries) {
    const tr = document.createElement('tr');
    const first = document.createElement('td');
    const code = document.createElement('code');
    code.className = 'mono';
    code.textContent = url;
    first.appendChild(code);
    const second = document.createElement('td');
    second.textContent = ENDPOINT_LABELS[key] || key;
    tr.append(first, second);
    tbody.appendChild(tr);
  }
}

function setAuthState(required) {
  setStatus('authDot', 'authState', required ? 'warn' : 'ok',
    required ? 'کلید فعال — درخواست بدون کلید رد می‌شود' : 'بدون کلید — دسترسی باز');
}

async function checkProxy() {
  try {
    const { body } = await json('/api/health');
    setStatus('proxyDot', 'proxyState', body.ok ? 'ok' : 'fail', body.ok ? 'سالم' : 'خطا');
    $('proxyPort').textContent = body.port ?? '—';
    $('proxyUptime').textContent = fmtUptime(body.uptimeSeconds);
    $('proxyModel').textContent = body.model || '—';
    if (body.baseUrl) $('baseUrl').textContent = body.baseUrl;
    renderEndpoints(body.endpoints);
    setAuthState(Boolean(body.authRequired));
  } catch (error) {
    setStatus('proxyDot', 'proxyState', 'fail', 'بی‌پاسخ');
  }
}

async function checkUpstream() {
  setStatus('upDot', 'upState', 'idle', 'در حال بررسی');
  try {
    const { body } = await json('/api/health/upstream');
    const kind = body.ok ? 'ok' : 'fail';
    setStatus('upDot', 'upState', kind, body.ok ? 'سالم' : 'خطا');
    $('upStatus').textContent = body.status ?? '—';
    $('upLatency').textContent = fmtMs(body.latencyMs);
    $('upPath').textContent = body.path || '—';
    if (!body.ok && body.error) $('upState').title = body.error;
  } catch (error) {
    setStatus('upDot', 'upState', 'fail', 'بی‌پاسخ');
  }
}

async function loadModels(force) {
  const { body } = await json('/api/models' + (force ? '?force=1' : ''));
  const select = $('model');
  const current = select.value;
  select.innerHTML = '';
  const models = body.models || [];
  for (const model of models) {
    const option = document.createElement('option');
    option.value = model.id;
    option.textContent = model.id + (model.free ? '  (رایگان)' : '');
    select.appendChild(option);
  }
  if (!models.length) {
    const option = document.createElement('option');
    option.value = body.defaultModel || '';
    option.textContent = (body.defaultModel || 'مدل پیش‌فرض') + '  (فهرست در دسترس نیست)';
    select.appendChild(option);
  }
  const preferred = current || body.defaultModel;
  if (preferred) select.value = preferred;
  $('modelHint').textContent = body.error
    ? 'فهرست مدل‌ها از سرور خوانده نشد: ' + body.error
    : (body.cached ? 'فهرست از کش محلی (' + models.length + ' مدل)' : 'فهرست زنده (' + models.length + ' مدل)');
}

async function testModel() {
  const button = $('runModel');
  button.disabled = true;
  setStatus('modelDot', 'modelState', 'idle', 'در حال تست');
  $('modelStatus').textContent = '—';
  $('modelLatency').textContent = '—';
  $('modelOutput').textContent = 'در انتظار پاسخ...';
  try {
    const { body } = await json('/api/health/model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: $('model').value, prompt: $('prompt').value })
    });
    const kind = body.ok ? 'ok' : 'fail';
    setStatus('modelDot', 'modelState', kind, body.ok ? 'پاسخ گرفت' : 'خطا');
    $('modelStatus').textContent = body.status ?? '—';
    $('modelLatency').textContent = fmtMs(body.latencyMs);
    $('modelOutput').textContent = body.ok
      ? (body.text || '(پاسخ خالی)')
      : (body.error || JSON.stringify(body.raw || body, null, 2));
  } catch (error) {
    setStatus('modelDot', 'modelState', 'fail', 'خطای شبکه');
    $('modelOutput').textContent = String(error);
  } finally {
    button.disabled = false;
  }
}

function fmtDate(value) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString('fa-IR');
  } catch {
    return value;
  }
}

async function copyText(text, button) {
  if (!text) return;
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    copied = document.execCommand('copy');
    area.remove();
  }
  if (copied && button) {
    const original = button.textContent;
    button.textContent = 'کپی شد';
    setTimeout(() => { button.textContent = original; }, 1200);
  }
}

async function loadKeys() {
  try {
    const { body } = await json('/api/keys');
    setAuthState(Boolean(body.authRequired));
    const tbody = $('keyRows');
    tbody.innerHTML = '';
    const keys = body.keys || [];
    if (!keys.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty">هنوز کلیدی ساخته نشده — دسترسی باز است</td></tr>';
      return;
    }
    for (const key of keys) {
      const tr = document.createElement('tr');
      const cells = [
        key.name,
        key.prefix,
        fmtDate(key.createdAt),
        fmtDate(key.lastUsedAt),
        String(key.requestCount || 0)
      ];
      for (const value of cells) {
        const td = document.createElement('td');
        td.textContent = value;
        if (value === key.prefix) td.className = 'mono';
        tr.appendChild(td);
      }
      const action = document.createElement('td');
      const button = document.createElement('button');
      button.className = 'mini secondary';
      button.textContent = 'حذف';
      button.addEventListener('click', () => revokeKey(key.id, key.name));
      action.appendChild(button);
      tr.appendChild(action);
      tbody.appendChild(tr);
    }
  } catch (error) {
    $('keyRows').innerHTML = '<tr><td colspan="6" class="empty">خطا در خواندن کلیدها</td></tr>';
  }
}

async function createKey() {
  const name = $('keyName').value.trim();
  const button = $('createKey');
  button.disabled = true;
  try {
    const { status, body } = await json('/api/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    if (status !== 201 || !body.key) throw new Error(body.error || 'ساخت کلید ناموفق بود');
    $('newKeyValue').textContent = body.key;
    $('newKeyBox').hidden = false;
    $('keyName').value = '';
    await loadKeys();
  } catch (error) {
    $('newKeyValue').textContent = String(error.message || error);
    $('newKeyBox').hidden = false;
  } finally {
    button.disabled = false;
  }
}

async function revokeKey(id, name) {
  if (!confirm('کلید «' + name + '» حذف شود؟')) return;
  await json('/api/keys/' + encodeURIComponent(id), { method: 'DELETE' });
  await loadKeys();
}

async function refreshAll() {
  await Promise.all([checkProxy(), checkUpstream(), loadKeys()]);
}

$('refresh').addEventListener('click', refreshAll);
$('runModel').addEventListener('click', testModel);
$('reloadModels').addEventListener('click', () => loadModels(true));
$('createKey').addEventListener('click', createKey);
$('copyBase').addEventListener('click', () => copyText($('baseUrl').textContent, $('copyBase')));
$('copyKey').addEventListener('click', () => copyText($('newKeyValue').textContent, $('copyKey')));

refreshAll();
loadModels(false);
setInterval(checkUpstream, 15000);
</script>
</body>
</html>`;

module.exports = { DASHBOARD_HTML };