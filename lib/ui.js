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
  .keyform input, .keyform select { flex: 1 1 220px; width: auto; }
  .newkey { margin-top: 14px; border: 1px solid var(--ok); border-radius: 6px; padding: 10px; }
  .newkey pre { margin-top: 8px; max-height: none; }
  .empty { color: var(--muted); text-align: center; padding: 14px 0; }
  .switch { display: inline-flex; align-items: center; gap: 6px; color: var(--text); }
  .switch input { width: auto; }
  .loglist { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
  .logitem { border: 1px solid var(--border); border-radius: 6px; background: #0d1016; }
  .logitem summary { cursor: pointer; padding: 8px 10px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .logitem summary::-webkit-details-marker { display: none; }
  .logitem[open] summary { border-bottom: 1px solid var(--border); }
  .logitem .body { padding: 10px; }
  .badge { border: 1px solid var(--border); border-radius: 4px; padding: 1px 6px; font-size: 12px; }
  .badge.ok { color: var(--ok); border-color: var(--ok); }
  .badge.fail { color: var(--fail); border-color: var(--fail); }
  .badge.idle { color: var(--muted); }
  .logitem pre { max-height: 280px; }
  .grow { flex: 1 1 auto; }
  .muted { color: var(--muted); }
  .usage-controls { display: flex; gap: 10px; flex-wrap: wrap; align-items: end; margin-bottom: 10px; }
  .usage-controls > div { flex: 1 1 170px; }
  .usage-controls select, .usage-controls input { width: 100%; }
  .usage-controls label { margin-bottom: 4px; }
  .usage-totals { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin: 10px 0; }
  .stat { border: 1px solid var(--border); border-radius: 6px; padding: 10px; background: #0d1016; }
  .stat .label { color: var(--muted); font-size: 12px; }
  .stat .value { font-family: Consolas, monospace; font-size: 17px; font-weight: 600; margin-top: 2px; }
  .chart-wrap { position: relative; width: 100%; }
  #usageChart { width: 100%; height: 260px; display: block; background: #0d1016; border: 1px solid var(--border); border-radius: 6px; }
  .legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--muted); margin-top: 8px; }
  .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-inline-end: 5px; vertical-align: middle; }
  #usageTip { position: absolute; pointer-events: none; background: #171a21; border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; font-size: 12px; font-family: Consolas, monospace; white-space: pre; display: none; z-index: 2; }
  .num { font-family: Consolas, monospace; direction: ltr; text-align: right; }
  .usage-table-grid { display: grid; grid-template-columns: 1fr; gap: 4px; }
  @media (min-width: 820px) { .usage-table-grid { grid-template-columns: 1fr 1fr; gap: 14px; } }
  .usage-table-grid table { font-size: 12px; }
  .usage-table-grid th, .usage-table-grid td { padding: 5px 4px; }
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

    <section class="card big" id="usageCard">
      <h2>مصرف توکن‌ها و کش (به تفکیک کلید و بازه)</h2>
      <div class="usage-controls">
        <div>
          <label for="usageRange">بازه</label>
          <select id="usageRange">
            <option value="hour">۱ ساعت اخیر</option>
            <option value="6h">۶ ساعت اخیر</option>
            <option value="12h">۱۲ ساعت اخیر</option>
            <option value="day" selected>۲۴ ساعت اخیر</option>
            <option value="3d">۳ روز اخیر</option>
            <option value="week">۷ روز اخیر</option>
            <option value="2w">۲ هفته اخیر</option>
            <option value="month">۳۰ روز اخیر</option>
            <option value="year">یک سال اخیر</option>
            <option value="all">همهٔ زمان‌ها</option>
            <option value="custom">بازهٔ دستی</option>
          </select>
        </div>
        <div>
          <label for="usageKey">کلید API</label>
          <select id="usageKey"><option value="">همهٔ کلیدها</option></select>
        </div>
        <div>
          <label for="usageModel">مدل</label>
          <select id="usageModel"><option value="">همهٔ مدل‌ها</option></select>
        </div>
        <div id="usageCustomBox" hidden>
          <label for="usageFrom">از</label>
          <input id="usageFrom" type="datetime-local">
        </div>
        <div id="usageCustomBox2" hidden>
          <label for="usageTo">تا</label>
          <input id="usageTo" type="datetime-local">
        </div>
        <div style="flex:0 0 auto">
          <button id="usageRefresh" class="secondary">به‌روزرسانی</button>
        </div>
      </div>
      <div class="usage-totals">
        <div class="stat"><div class="label">درخواست‌ها</div><div class="value" id="stRequests">—</div></div>
        <div class="stat"><div class="label">ورودی (تازه)</div><div class="value" id="stInput">—</div></div>
        <div class="stat"><div class="label">کش‌هیت ورودی</div><div class="value" id="stCacheRead">—</div></div>
        <div class="stat"><div class="label">نوشتن در کش</div><div class="value" id="stCacheWrite">—</div></div>
        <div class="stat"><div class="label">خروجی</div><div class="value" id="stOutput">—</div></div>
        <div class="stat"><div class="label">نرخ کش‌هیت</div><div class="value" id="stHitRate">—</div></div>
      </div>
      <div class="chart-wrap">
        <canvas id="usageChart" width="900" height="260"></canvas>
        <div id="usageTip"></div>
      </div>
      <div class="legend">
        <span><i style="background:#58a6ff"></i>ورودی تازه</span>
        <span><i style="background:#3fb950"></i>کش‌هیت ورودی</span>
        <span><i style="background:#d29922"></i>نوشتن در کش</span>
        <span><i style="background:#bc8cff"></i>خروجی</span>
        <span><i style="background:#e67e22"></i>کش‌هیت خروجی</span>
      </div>
      <div class="hint" id="usageHint"></div>
      <div class="usage-table-grid">
        <div>
          <h2 style="margin:14px 0 4px">به تفکیک کلید API</h2>
          <table>
            <thead><tr><th>کلید</th><th>درخواست</th><th>ورودی تازه</th><th>کش‌هیت</th><th>نوشتن کش</th><th>خروجی</th></tr></thead>
            <tbody id="usageKeyRows"><tr><td colspan="6" class="empty">در انتظار</td></tr></tbody>
          </table>
        </div>
        <div>
          <h2 style="margin:14px 0 4px">به تفکیک مدل</h2>
          <table>
            <thead><tr><th>مدل</th><th>درخواست</th><th>ورودی تازه</th><th>کش‌هیت</th><th>نوشتن کش</th><th>خروجی</th></tr></thead>
            <tbody id="usageModelRows"><tr><td colspan="6" class="empty">در انتظار</td></tr></tbody>
          </table>
        </div>
      </div>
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

    <section class="card big">
      <h2>تنظیمات و نگاشت مدل</h2>
      <div class="row">
        <span>ثبت لاگ درخواست/پاسخ</span>
        <label class="switch"><input type="checkbox" id="setLogging"> فعال</label>
      </div>
      <div class="row">
        <span>ذخیرهٔ متن بدنه در لاگ</span>
        <label class="switch"><input type="checkbox" id="setBodies"> فعال</label>
      </div>
      <div class="row">
        <span>چاپ لاگ در ترمینال/کنسول</span>
        <label class="switch"><input type="checkbox" id="setConsole"> فعال</label>
      </div>
      <div class="hint">با خاموش کردن ثبت لاگ، هیچ درخواستی در پنل ذخیره نمی‌شود (خطاها همچنان در فایل لاگ می‌مانند). خاموش کردن «چاپ در کنسول» فقط خروجی ترمینال را قطع می‌کند؛ فایل <code>logs/proxy.log</code> کامل می‌ماند.</div>

      <h2 style="margin-top:22px">چرخش پروکسی هنگام خطای 429</h2>
      <div class="row"><span>آدرس هوک</span><span class="mono" id="rotState">—</span></div>
      <label for="rotUrl">آدرس هوک (GET)</label>
      <input id="rotUrl" placeholder="http://127.0.0.1:8080/rotate" dir="ltr">
      <div style="height:10px"></div>
      <label for="rotCooldown">حداقل فاصله بین دو فراخوانی (ثانیه)</label>
      <input id="rotCooldown" type="number" min="1" max="86400" value="5">
      <div class="actions">
        <button id="saveRotation">ذخیرهٔ هوک</button>
        <button id="testRotation" class="secondary">آزمایش هوک</button>
      </div>
      <div class="hint">هر بار که سرور بالادست کد 429 برگرداند، یک درخواست GET ساده به این آدرس زده می‌شود تا پروکسی اختصاصی شما خروجی/نود را عوض کند. تا پایان بازهٔ بالا، 429های بعدی درخواست تازه نمی‌فرستند. خالی گذاشتن آدرس، هوک را خاموش می‌کند.</div>
      <div class="hint" id="rotHint"></div>

      <table>
        <thead><tr><th>مدل ورودی</th><th>مدل مقصد (upstream)</th><th></th></tr></thead>
        <tbody id="mapRows"><tr><td colspan="3" class="empty">در انتظار</td></tr></tbody>
      </table>
      <div class="keyform">
        <input id="mapFrom" list="clientModelNames" placeholder="مثلاً claude-sonnet-5 یا claude-*">
        <select id="mapTo" title="مدل مقصد از فهرست زندهٔ سرور"></select>
        <button id="addMap">افزودن نگاشت</button>
        <button id="reloadMapModels" class="secondary">بارگیری از سرور</button>
      </div>
      <div class="hint">مدل مقصد از فهرست زندهٔ <code>/zen/v1/models</code> انتخاب می‌شود؛ گزینه‌های «رایگان» با هویت عمومی کار می‌کنند. نگاشت قبل از هر بررسی دیگری اعمال می‌شود و انتهای <code>*</code> یعنی تطبیق پیشوندی.</div>
      <datalist id="clientModelNames"></datalist>
    </section>

    <section class="card big">
      <h2><span id="logDot" class="dot"></span>لاگ درخواست‌ها</h2>
      <div class="actions">
        <button id="refreshLogs" class="secondary">تازه‌سازی</button>
        <button id="clearLogs" class="secondary">پاک کردن</button>
        <label class="switch"><input type="checkbox" id="autoLogs" checked> به‌روزرسانی خودکار (فقط لاگ محلی)</label>
        <span class="muted" id="logHint">—</span>
      </div>
      <div class="loglist" id="logList"><div class="empty">هنوز درخواستی ثبت نشده است</div></div>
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

let authRequired = false;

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
    required ? 'کلید فعال — چت بدون کلید رد می‌شود (لیست مدل و بررسی سرور آزاد است)' : 'بدون کلید — دسترسی باز');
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
    authRequired = Boolean(body.authRequired);
    setAuthState(authRequired);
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

function fillModelSelect(select, models, preferred) {
  const current = preferred || select.value;
  select.innerHTML = '';
  for (const model of models) {
    const option = document.createElement('option');
    option.value = model.id;
    option.textContent = model.id + (model.free ? '  (رایگان)' : '');
    select.appendChild(option);
  }
  if (!models.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'فهرست مدل‌ها در دسترس نیست — «بارگیری از سرور» را بزنید';
    select.appendChild(option);
  }
  if (current && [...select.options].some((option) => option.value === current)) {
    select.value = current;
  } else if (select.options.length && !select.value) {
    select.selectedIndex = 0;
  }
}

async function loadModels(force) {
  const { body } = await json('/api/models' + (force ? '?force=1' : '?cached=1'));
  const models = body.models || [];

  fillModelSelect($('model'), models, body.defaultModel);
  fillModelSelect($('mapTo'), models, null);

  const datalist = $('clientModelNames');
  datalist.innerHTML = '';
  for (const model of models) {
    const option = document.createElement('option');
    option.value = model.id;
    datalist.appendChild(option);
  }

  $('modelHint').textContent = body.error
    ? 'فهرست مدل‌ها از سرور خوانده نشد: ' + body.error
    : (body.cached ? 'فهرست از کش محلی (' + models.length + ' مدل)' : 'فهرست زنده (' + models.length + ' مدل)');
  return models;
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

function updateLogState(enabled) {
  $('logDot').className = 'dot ' + (enabled ? 'ok' : 'idle');
  $('logHint').textContent = enabled ? 'ثبت لاگ فعال است' : 'ثبت لاگ خاموش است';
}

function renderMap(list) {
  const tbody = $('mapRows');
  tbody.innerHTML = '';
  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="3" class="empty">نگاشتی تعریف نشده — مدل پیش‌فرض استفاده می‌شود</td></tr>';
    return;
  }
  for (const entry of list) {
    const tr = document.createElement('tr');
    const from = document.createElement('td');
    from.className = 'mono';
    from.textContent = entry.from;
    const to = document.createElement('td');
    to.className = 'mono';
    to.textContent = entry.to;
    const action = document.createElement('td');
    const button = document.createElement('button');
    button.className = 'mini secondary';
    button.textContent = 'حذف';
    button.addEventListener('click', () => removeMap(entry.from));
    action.appendChild(button);
    tr.append(from, to, action);
    tbody.appendChild(tr);
  }
}

function renderRotation(status) {
  const url = status?.url || '';
  const cooldown = Number(status?.cooldownSeconds);
  $('rotUrl').value = url;
  if (Number.isFinite(cooldown) && cooldown > 0) $('rotCooldown').value = String(cooldown);

  if (!url) {
    $('rotState').textContent = 'خاموش';
    $('rotHint').textContent = '';
    return;
  }
  $('rotState').textContent = url;

  const parts = [];
  if (status.lastAt) {
    parts.push('آخرین فراخوانی: ' + fmtDate(status.lastAt));
    parts.push(status.lastStatus != null ? 'کد ' + status.lastStatus : 'بدون پاسخ');
  } else {
    parts.push('هنوز فراخوانی نشده');
  }
  if (status.failures) parts.push('خطاهای پیاپی: ' + status.failures);
  if (status.lastError) parts.push(status.lastError);
  const remainingMs = Number(status.cooldownRemainingMs);
  parts.push(Number.isFinite(remainingMs) && remainingMs > 0
    ? 'در انتظار بازه: ' + Math.ceil(remainingMs / 1000) + ' ثانیه'
    : 'آمادهٔ فراخوانی');
  $('rotHint').textContent = parts.join(' — ');
}

async function loadSettings() {
  const { body } = await json('/api/settings');
  const settings = body.settings || {};
  $('setLogging').checked = settings.logging !== false;
  $('setBodies').checked = settings.captureBodies !== false;
  $('setConsole').checked = settings.consoleLogging !== false;
  $('setBodies').disabled = settings.logging === false;
  renderMap(settings.modelMap || []);
  renderRotation(body.rotation || settings.rotationHook || {});
  updateLogState(settings.logging !== false);
}

async function saveSettings(patch) {
  const { status, body } = await json('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch)
  });
  if (status !== 200) {
    alert(body.error || 'ذخیرهٔ تنظیمات ناموفق بود');
    await loadSettings();
    return;
  }
  if (!body.settings) return;
  renderMap(body.settings.modelMap || []);
  renderRotation(body.rotation || body.settings.rotationHook || {});
  updateLogState(body.settings.logging !== false);
  $('setBodies').disabled = body.settings.logging === false;
}

async function saveRotation() {
  const url = $('rotUrl').value.trim();
  const cooldownSeconds = Math.floor(Number($('rotCooldown').value));
  if (!Number.isFinite(cooldownSeconds) || cooldownSeconds < 1) {
    alert('بازهٔ زمانی باید عددی بزرگ‌تر از صفر باشد');
    return;
  }
  await saveSettings({ rotationHook: { url, cooldownSeconds } });
}

async function testRotation() {
  const button = $('testRotation');
  button.disabled = true;
  $('rotHint').textContent = 'در حال فراخوانی...';
  try {
    const { status, body } = await json('/api/rotation/trigger', { method: 'POST' });
    if (status !== 200) {
      $('rotHint').textContent = body.error || 'فراخوانی ناموفق بود';
      return;
    }
    $('rotHint').textContent = body.ok
      ? 'هوک پاسخ داد (کد ' + body.statusCode + ')'
      : 'هوک پاسخ نداد: ' + (body.error || 'کد ' + body.statusCode);
    if (body.rotation) renderRotation(body.rotation);
  } finally {
    button.disabled = false;
  }
}

async function addMap() {
  const from = $('mapFrom').value.trim();
  const to = $('mapTo').value.trim();
  if (!from || !to) {
    alert('هر دو نام مدل لازم است');
    return;
  }
  const { status, body } = await json('/api/model-map', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to })
  });
  if (status !== 200) {
    alert(body.error || 'افزودن نگاشت ناموفق بود');
    return;
  }
  $('mapFrom').value = '';
  renderMap(body.settings.modelMap || []);
}

async function removeMap(from) {
  await json('/api/model-map?from=' + encodeURIComponent(from), { method: 'DELETE' });
  await loadSettings();
}

let lastLogId = 0;
const LOG_MAX_ROWS = 100;
let logTimer = null;

function logBadgeClass(entry) {
  if (entry.pending) return 'idle';
  return entry.status >= 200 && entry.status < 400 ? 'ok' : 'fail';
}

function renderLog(entry) {
  const details = document.createElement('details');
  details.className = 'logitem';

  const summary = document.createElement('summary');
  const dot = document.createElement('span');
  dot.className = 'dot ' + logBadgeClass(entry);
  const time = document.createElement('span');
  time.className = 'mono muted';
  time.textContent = new Date(entry.ts).toLocaleTimeString('fa-IR');
  const path = document.createElement('span');
  path.className = 'mono';
  path.textContent = entry.method + ' ' + entry.path;
  const models = document.createElement('span');
  models.className = 'mono muted';
  models.textContent = (entry.requestedModel || '—') + '  →  ' + (entry.model || '—');
  const badge = document.createElement('span');
  badge.className = 'badge ' + logBadgeClass(entry);
  badge.textContent = entry.pending ? '…' : String(entry.status ?? '—');
  const latency = document.createElement('span');
  latency.className = 'mono muted';
  latency.textContent = entry.latencyMs != null ? entry.latencyMs + ' ms' : '';
  summary.append(dot, time, path, models, badge, latency);

  const body = document.createElement('div');
  body.className = 'body';

  // Bodies can be tens of KB; build the detail DOM only when a row is opened.
  let built = false;
  function buildBody() {
    if (built) return;
    built = true;

    if (entry.error) {
      const error = document.createElement('div');
      error.className = 'state fail';
      error.textContent = entry.error;
      body.appendChild(error);
    }
    function addSection(label, text) {
      if (!text) return;
      const labelEl = document.createElement('div');
      labelEl.className = 'muted';
      labelEl.textContent = label;
      const pre = document.createElement('pre');
      pre.textContent = text;
      body.append(labelEl, pre);
    }

    if (entry.headers) {
      addSection('هدرهای ورودی', JSON.stringify(entry.headers, null, 2));
    }
    if (entry.query && Object.keys(entry.query).length) {
      addSection('پارامترهای Query', JSON.stringify(entry.query, null, 2));
    }
    if (entry.toolCount != null) {
      addSection('ابزارهای اعلام‌شده (' + entry.toolCount + ')',
        (entry.toolNames || []).join('\\n') + (entry.toolChoice ? '\\n\\ntool_choice: ' + entry.toolChoice : ''));
    }
    addSection('بدنهٔ درخواست کلاینت', entry.requestPreview || '(بدون بدنه)');
    if (entry.upstreamUrl) {
      addSection('درخواست به upstream', entry.upstreamUrl
        + (entry.upstreamHeaders ? '\\n\\n' + JSON.stringify(entry.upstreamHeaders, null, 2) : ''));
    }
    if (entry.upstreamPreview) {
      addSection('بدنهٔ ارسالی به upstream', entry.upstreamPreview);
    }
    if (entry.dumpFile) {
      addSection('دامپ کامل درخواست ناموفق', entry.dumpFile);
    }
    addSection('پاسخ', entry.responsePreview || '(بدون پاسخ)');
  }

  details.addEventListener('toggle', () => {
    if (details.open) buildBody();
  });

  details.append(summary, body);
  return details;
}

async function loadLogs(reset = false) {
  if (reset) {
    lastLogId = 0;
    $('logList').innerHTML = '';
  }
  try {
    const { body } = await json('/api/logs?after=' + lastLogId);
    updateLogState(Boolean(body.enabled));
    const entries = body.entries || [];
    if (entries.length) {
      $('logList').querySelectorAll('.empty').forEach((node) => node.remove());
    } else if (!lastLogId) {
      $('logList').innerHTML = '<div class="empty">هنوز درخواستی ثبت نشده است</div>';
    }
    for (const entry of entries) {
      lastLogId = Math.max(lastLogId, entry.id);
      $('logList').prepend(renderLog(entry));
    }
    while ($('logList').children.length > LOG_MAX_ROWS) {
      $('logList').lastElementChild.remove();
    }
  } catch (error) {
    $('logHint').textContent = 'خطا در خواندن لاگ';
  }
}

async function clearLogs() {
  await json('/api/logs', { method: 'DELETE' });
  lastLogId = 0;
  $('logList').innerHTML = '<div class="empty">لاگ پاک شد</div>';
}

function startLogTimer() {
  if (logTimer) clearInterval(logTimer);
  logTimer = setInterval(() => {
    if ($('autoLogs').checked && !document.hidden) loadLogs(false);
  }, 2500);
}

function fmtNum(value) {
  const number = Number(value) || 0;
  try { return number.toLocaleString('fa-IR'); } catch { return String(number); }
}

let usageData = null;
const usageColors = { input: '#58a6ff', cacheRead: '#3fb950', cacheWrite: '#d29922', output: '#bc8cff', cacheOutput: '#e67e22' };

function usageRangeQuery() {
  const range = $('usageRange').value;
  const params = new URLSearchParams();
  params.set('range', range);
  if (range === 'custom') {
    const fromVal = $('usageFrom').value;
    const toVal = $('usageTo').value;
    if (fromVal) params.set('from', String(new Date(fromVal).getTime()));
    if (toVal) params.set('to', String(new Date(toVal).getTime()));
  }
  if ($('usageKey').value) params.set('key', $('usageKey').value);
  if ($('usageModel').value) params.set('model', $('usageModel').value);
  return params.toString();
}

function drawUsageChart(series) {
  const canvas = $('usageChart');
  const tip = $('usageTip');
  const wrap = canvas.parentElement;
  const dpr = window.devicePixelRatio || 1;
  const cssWidth = Math.max(320, wrap.clientWidth || 900);
  const cssHeight = 260;
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  canvas.style.height = cssHeight + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);

  const pad = { left: 58, right: 12, top: 14, bottom: 30 };
  const chartW = cssWidth - pad.left - pad.right;
  const chartH = cssHeight - pad.top - pad.bottom;
  const points = series || [];
  if (!points.length) {
    ctx.fillStyle = '#97a0b0';
    ctx.font = '13px Segoe UI, Tahoma, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('در این بازه مصرفی ثبت نشده است', cssWidth / 2, cssHeight / 2);
    return;
  }
  const maxTotal = Math.max(1, ...points.map((p) => (p.inputTokens || 0) + (p.cacheReadTokens || 0) + (p.cacheWriteTokens || 0) + (p.outputTokens || 0) + (p.cacheReadOutputTokens || 0)));
  const niceMax = (() => {
    const exp = Math.pow(10, Math.floor(Math.log10(maxTotal)));
    const f = maxTotal / exp;
    const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
    return step * exp;
  })();

  // grid + y labels
  ctx.strokeStyle = '#262b35';
  ctx.fillStyle = '#97a0b0';
  ctx.font = '11px Consolas, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const y = pad.top + chartH - (chartH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + chartW, y);
    ctx.stroke();
    const val = (niceMax * i) / 4;
    ctx.fillText(fmtCompact(val), pad.left - 6, y);
  }

  const gap = points.length > 1 ? Math.min(14, chartW / points.length * 0.25) : 0;
  const barW = Math.max(4, (chartW - gap * (points.length - 1)) / points.length);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  points.forEach((p, i) => {
    const x = pad.left + i * (barW + gap);
    const segments = [
      ['inputTokens', usageColors.input],
      ['cacheReadTokens', usageColors.cacheRead],
      ['cacheWriteTokens', usageColors.cacheWrite],
      ['outputTokens', usageColors.output],
      ['cacheReadOutputTokens', usageColors.cacheOutput]
    ];
    let cursorY = pad.top + chartH;
    for (const [field, color] of segments) {
      const val = Number(p[field]) || 0;
      if (!val) continue;
      const h = (val / niceMax) * chartH;
      cursorY -= h;
      ctx.fillStyle = color;
      ctx.fillRect(x, cursorY, barW, Math.max(1, h));
    }
    const labelEvery = Math.ceil(points.length / 7);
    if (i % labelEvery === 0 || i === points.length - 1) {
      const d = new Date(p.start);
      const label = (window.innerWidth < 600 ? '' : d.toLocaleDateString('fa-IR', { month: '2-digit', day: '2-digit' }) + ' ')
        + d.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
      ctx.fillStyle = '#97a0b0';
      ctx.fillText(label, x + barW / 2, pad.top + chartH + 7);
    }
  });

  // hover tooltip
  canvas.onmousemove = (event) => {
    const rect = canvas.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const index = Math.floor((mx - pad.left) / (barW + gap));
    if (index < 0 || index >= points.length || mx < pad.left) { tip.style.display = 'none'; return; }
    const p = points[index];
    const date = new Date(p.start).toLocaleString('fa-IR');
    tip.textContent = [
      date,
      'درخواست: ' + fmtNum(p.requests),
      'ورودی تازه: ' + fmtNum(p.inputTokens),
      'کش‌هیت: ' + fmtNum(p.cacheReadTokens),
      'نوشتن کش: ' + fmtNum(p.cacheWriteTokens),
      'خروجی: ' + fmtNum(p.outputTokens),
      'کش‌هیت خروجی: ' + fmtNum(p.cacheReadOutputTokens || 0)
    ].join(String.fromCharCode(10));
    tip.style.display = 'block';
    const left = Math.min(rect.width - 170, Math.max(4, event.clientX - rect.left + 10));
    tip.style.left = left + 'px';
    tip.style.top = Math.max(4, event.clientY - rect.top - 20) + 'px';
  };
  canvas.onmouseleave = () => { tip.style.display = 'none'; };
}

function fmtCompact(value) {
  const n = Number(value) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(Math.round(n));
}

function renderUsageTable(tbodyId, rows, labelKey) {
  const tbody = $(tbodyId);
  tbody.innerHTML = '';
  if (!rows || !rows.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty">داده‌ای ثبت نشده</td></tr>';
    return;
  }
  for (const row of rows) {
    const tr = document.createElement('tr');
    const values = [
      row[labelKey] || '—',
      fmtNum(row.requests),
      fmtNum(row.inputTokens),
      fmtNum(row.cacheReadTokens),
      fmtNum(row.cacheWriteTokens),
      fmtNum(row.outputTokens)
    ];
    values.forEach((value, idx) => {
      const td = document.createElement('td');
      td.textContent = value;
      if (idx > 0) td.className = 'num';
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }
}

async function loadUsage() {
  try {
    const query = usageRangeQuery();
    const { body } = await json('/api/usage?' + query);
    usageData = body;
    const keySelect = $('usageKey');
    const currentKey = keySelect.value;
    const existing = new Set([...keySelect.options].map((o) => o.value));
    for (const entry of body.keys || []) {
      if (!existing.has(entry.id)) {
        const option = document.createElement('option');
        option.value = entry.id;
        option.textContent = entry.name;
        keySelect.appendChild(option);
      }
    }
    if (currentKey && existing.has(currentKey)) keySelect.value = currentKey;

    const modelSelect = $('usageModel');
    const currentModel = modelSelect.value;
    const models = new Set();
    for (const row of body.byModel || []) if (row.model) models.add(row.model);
    for (const row of (usageData.allModels || [])) if (row) models.add(row);
    if (currentModel) models.add(currentModel);
    const modelSet = new Set([...modelSelect.options].map((o) => o.value));
    for (const model of models) {
      if (!modelSet.has(model)) {
        const option = document.createElement('option');
        option.value = model;
        option.textContent = model;
        modelSelect.appendChild(option);
      }
    }
    if (currentModel && [...modelSelect.options].some((o) => o.value === currentModel)) modelSelect.value = currentModel;

    const totals = body.totals || {};
    $('stRequests').textContent = fmtNum(totals.requests);
    $('stInput').textContent = fmtNum(totals.inputTokens);
    $('stCacheRead').textContent = fmtNum(totals.cacheReadTokens);
    $('stCacheWrite').textContent = fmtNum(totals.cacheWriteTokens);
    $('stOutput').textContent = fmtNum(totals.outputTokens);
    $('stHitRate').textContent = fmtNum(totals.cacheHitRate) + '٪';

    drawUsageChart(body.series || []);

    const keyNames = new Map((body.keys || []).map((entry) => [entry.id, entry.name]));
    renderUsageTable('usageKeyRows', (body.byKey || []).map((row) => ({
      ...row,
      keyName: row.keyId ? (keyNames.get(row.keyId) || 'کلید حذف‌شده') : 'بدون کلید'
    })), 'keyName');
    renderUsageTable('usageModelRows', body.byModel || [], 'model');
    const g = body.granularity === 'hour' ? 'ساعتی' : body.granularity === 'day' ? 'روزانه' : 'ماهانه';
    $('usageHint').textContent = 'بازه: ' + new Date(body.from).toLocaleString('fa-IR') + ' تا ' + new Date(body.to).toLocaleString('fa-IR') + ' — گروه‌بندی چارت: ' + g;
  } catch (error) {
    $('usageHint').textContent = 'خطا در خواندن آمار مصرف';
  }
}

async function refreshAll() {
  await Promise.all([checkProxy(), checkUpstream(), loadKeys(), loadSettings(), loadLogs(false), loadUsage()]);
}

async function init() {
  await checkProxy();
  // Logs and keys must render immediately; the catalogue can arrive later.
  await Promise.all([loadKeys(), loadSettings(), loadLogs(true), loadUsage()]);
  startLogTimer();
  loadModels(false).then((models) => {
    // Only reach the upstream when the local catalogue is still cold.
    if (!models.length) loadModels(true);
  });
}

$('refresh').addEventListener('click', refreshAll);
$('runModel').addEventListener('click', testModel);
$('reloadModels').addEventListener('click', () => loadModels(true));
$('reloadMapModels').addEventListener('click', () => loadModels(true));
$('createKey').addEventListener('click', createKey);
$('copyBase').addEventListener('click', () => copyText($('baseUrl').textContent, $('copyBase')));
$('copyKey').addEventListener('click', () => copyText($('newKeyValue').textContent, $('copyKey')));
$('setLogging').addEventListener('change', () => saveSettings({ logging: $('setLogging').checked }));
$('setBodies').addEventListener('change', () => saveSettings({ captureBodies: $('setBodies').checked }));
$('setConsole').addEventListener('change', () => saveSettings({ consoleLogging: $('setConsole').checked }));
$('saveRotation').addEventListener('click', saveRotation);
$('testRotation').addEventListener('click', testRotation);
$('addMap').addEventListener('click', addMap);
$('mapFrom').addEventListener('keydown', (event) => { if (event.key === 'Enter') addMap(); });
$('refreshLogs').addEventListener('click', () => loadLogs(true));
$('clearLogs').addEventListener('click', clearLogs);
$('usageRange').addEventListener('change', () => {
  const custom = $('usageRange').value === 'custom';
  $('usageCustomBox').hidden = !custom;
  $('usageCustomBox2').hidden = !custom;
  if (!custom) loadUsage();
});
$('usageRefresh').addEventListener('click', loadUsage);
$('usageKey').addEventListener('change', loadUsage);
$('usageModel').addEventListener('change', loadUsage);
$('usageFrom').addEventListener('change', loadUsage);
$('usageTo').addEventListener('change', loadUsage);
window.addEventListener('resize', () => { if (usageData) drawUsageChart(usageData.series || []); });

init();
</script>
</body>
</html>`;

module.exports = { DASHBOARD_HTML };