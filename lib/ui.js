'use strict';

// Dependency-free dashboard. Served at GET / and talks to the JSON endpoints
// below; no build step, no external assets, so it works offline. The Persian
// Vazirmatn webfont is bundled under assets/fonts/ and served at /fonts/...
const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OpenCode Proxy — وضعیت</title>
<style>
  @font-face {
    font-family: "Vazirmatn";
    font-style: normal;
    font-weight: 400;
    font-display: swap;
    src: url("/fonts/Vazirmatn-Regular.woff2") format("woff2");
  }
  @font-face {
    font-family: "Vazirmatn";
    font-style: normal;
    font-weight: 500;
    font-display: swap;
    src: url("/fonts/Vazirmatn-Medium.woff2") format("woff2");
  }
  @font-face {
    font-family: "Vazirmatn";
    font-style: normal;
    font-weight: 700;
    font-display: swap;
    src: url("/fonts/Vazirmatn-Bold.woff2") format("woff2");
  }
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
    font-family: "Vazirmatn", "Segoe UI", Tahoma, sans-serif;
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
  /* ---- token usage analytics panel ---- */
  .usage-controls { display: flex; gap: 10px; flex-wrap: wrap; align-items: end; margin-bottom: 10px; }
  .usage-controls > div { flex: 1 1 170px; }
  .usage-controls select, .usage-controls input { width: 100%; }
  .usage-controls label { margin-bottom: 4px; }
  .usage-toolbar { display: flex; gap: 10px; flex-wrap: wrap; align-items: end; margin: 6px 0 12px; }
  .usage-toolbar > div { flex: 1 1 180px; }
  .usage-toolbar select { width: 100%; }
  .usage-presets { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
  .chip { padding: 4px 10px; border-radius: 999px; font-size: 12px; line-height: 1.6; background: transparent; border: 1px solid var(--border); color: var(--muted); cursor: pointer; }
  .chip:hover { color: var(--text); border-color: #3a4250; }
  .chip.active { color: #fff; border-color: #1f6feb; background: #1f6feb; }
  .usage-tabs { display: flex; gap: 4px; flex-wrap: wrap; border-bottom: 1px solid var(--border); margin: 14px 0 12px; }
  .usage-tabs button { background: transparent; border: none; border-bottom: 2px solid transparent; border-radius: 0; color: var(--muted); padding: 8px 12px; font-size: 13px; }
  .usage-tabs button:hover { color: var(--text); }
  .usage-tabs button.active { color: var(--text); border-bottom-color: #58a6ff; font-weight: 600; }
  .usage-totals { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin: 10px 0; }
  .stat { border: 1px solid var(--border); border-radius: 6px; padding: 10px; background: #0d1016; }
  .stat .label { color: var(--muted); font-size: 12px; }
  .stat .value { font-family: Consolas, monospace; font-size: 17px; font-weight: 600; margin-top: 2px; direction: ltr; text-align: left; }
  .stat .sub { font-size: 11px; color: var(--muted); font-family: Consolas, monospace; direction: ltr; text-align: left; }
  .stat.accent { border-color: #1f6feb55; }
  .stat.ok { border-color: #3fb95055; }
  .usage-view { display: block; }
  .usage-view[hidden] { display: none; }
  .chart-card { border: 1px solid var(--border); border-radius: 8px; background: #0d1016; padding: 12px; margin-bottom: 14px; }
  .chart-head { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; flex-wrap: wrap; margin-bottom: 6px; }
  .chart-title { font-size: 13px; font-weight: 600; }
  .chart-meta { font-size: 11px; color: var(--muted); }
  .chart-wrap { position: relative; width: 100%; }
  .chart-wrap canvas { width: 100%; height: 300px; display: block; outline: none; }
  .chart-wrap canvas:focus-visible { box-shadow: 0 0 0 2px var(--accent); border-radius: 4px; }
  .chart-wrap.tall canvas { height: 340px; }
  .legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--muted); margin-top: 8px; }
  .legend span { display: inline-flex; align-items: center; gap: 5px; }
  .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; }
  .legend i.dash { height: 0; border-top: 2px dashed currentColor; background: transparent; border-radius: 0; width: 14px; }
  .chart-tip { position: absolute; pointer-events: none; background: #171a21; border: 1px solid #3a4250; border-radius: 6px; padding: 8px 10px; font-size: 12px; font-family: "Vazirmatn", Tahoma, sans-serif; box-shadow: 0 6px 18px #0008; display: none; z-index: 5; min-width: 160px; max-width: 280px; direction: rtl; }
  .chart-tip .tip-title { font-weight: 600; margin-bottom: 4px; color: var(--text); }
  .chart-tip .tip-row { display: flex; justify-content: space-between; gap: 14px; color: var(--muted); }
  .chart-tip .tip-row b { color: var(--text); font-family: Consolas, monospace; font-weight: 600; direction: ltr; }
  .chart-tip .tip-row i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-inline-end: 4px; }
  .usage-metrics { display: flex; gap: 8px; flex-wrap: wrap; }
  .usage-metrics button { padding: 5px 10px; font-size: 12px; background: transparent; border: 1px solid var(--border); color: var(--muted); border-radius: 6px; }
  .usage-metrics button.active { color: #fff; border-color: #1f6feb; background: #1f6feb; }
  .usage-table-grid { display: grid; grid-template-columns: 1fr; gap: 4px; margin-top: 12px; }
  @media (min-width: 820px) { .usage-table-grid { grid-template-columns: 1fr 1fr; gap: 14px; } }
  .usage-table-grid table { font-size: 12px; margin-top: 4px; }
  .usage-table-grid th, .usage-table-grid td { padding: 5px 4px; }
  .bar-cell { min-width: 90px; }
  .bar-track { height: 6px; border-radius: 3px; background: #1c212b; margin-top: 3px; overflow: hidden; display: flex; direction: ltr; }
  .bar-track i { display: block; height: 100%; }
  .usage-table-grid tbody tr:hover { background: #12161e; }
  .usage-table-grid td.num, .usage-table-grid th.num { text-align: left; direction: ltr; }
  .key-detail { border: 1px solid var(--border); border-radius: 8px; background: #0d1016; padding: 12px; margin-bottom: 12px; }
  .key-detail-head { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; align-items: baseline; margin-bottom: 8px; }
  .key-detail-head .kname { font-weight: 600; font-size: 14px; }
  .key-detail .chips { display: flex; gap: 6px; flex-wrap: wrap; font-size: 11px; color: var(--muted); }
  .key-detail .kpi-inline { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--muted); }
  .key-detail .kpi-inline b { color: var(--text); font-family: Consolas, monospace; direction: ltr; }
  .usage-empty { color: var(--muted); text-align: center; padding: 18px 0; font-size: 13px; }
  .usage-msg { font-size: 12px; color: var(--muted); }
  .usage-msg.err { color: var(--fail); }
  .tbl-scroll { overflow-x: auto; }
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

    <section class="card big" id="usageCard" aria-labelledby="usageHeading">
      <div class="chart-head">
        <div>
          <h2 id="usageHeading" style="margin:0">مصرف توکن‌ها و کش</h2>
          <div class="chart-meta" id="usageHint">در انتظار داده</div>
        </div>
        <div class="usage-metrics" role="group" aria-label="نوع نمایش">
          <button type="button" id="usageMetricTokens" class="active" aria-pressed="true">همهٔ توکن‌ها</button>
          <button type="button" id="usageMetricCache" aria-pressed="false">فقط ورودی/کش</button>
        </div>
      </div>

      <div class="usage-presets" role="group" aria-label="بازهٔ زمانی">
        <button type="button" class="chip" data-range="today">امروز</button>
        <button type="button" class="chip" data-range="yesterday">دیروز</button>
        <button type="button" class="chip" data-range="hour">۱ ساعت</button>
        <button type="button" class="chip" data-range="6h">۶ ساعت</button>
        <button type="button" class="chip" data-range="12h">۱۲ ساعت</button>
        <button type="button" class="chip active" data-range="day">۲۴ ساعت</button>
        <button type="button" class="chip" data-range="3d">۳ روز</button>
        <button type="button" class="chip" data-range="week">۷ روز</button>
        <button type="button" class="chip" data-range="2w">۲ هفته</button>
        <button type="button" class="chip" data-range="month">۳۰ روز</button>
        <button type="button" class="chip" data-range="year">۱ سال</button>
        <button type="button" class="chip" data-range="all">همه</button>
        <button type="button" class="chip" data-range="custom">دستی…</button>
      </div>

      <div class="usage-toolbar">
        <div>
          <label for="usageKey">کلید API</label>
          <select id="usageKey"><option value="">همهٔ کلیدها</option></select>
        </div>
        <div>
          <label for="usageModel">مدل</label>
          <select id="usageModel"><option value="">همهٔ مدل‌ها</option></select>
        </div>
        <div>
          <label for="usageGranularity">تایم‌فریم چارت</label>
          <select id="usageGranularity">
            <option value="auto">خودکار</option>
            <option value="1m">۱ دقیقه‌ای</option>
            <option value="5m">۵ دقیقه‌ای</option>
            <option value="15m">۱۵ دقیقه‌ای</option>
            <option value="30m">۳۰ دقیقه‌ای</option>
            <option value="hour">ساعتی</option>
            <option value="6h">۶ ساعته</option>
            <option value="12h">۱۲ ساعته</option>
            <option value="day">روزانه</option>
            <option value="week">هفتگی</option>
            <option value="month">ماهانه</option>
          </select>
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
          <button type="button" id="usageRefresh" class="secondary">به‌روزرسانی</button>
        </div>
      </div>

      <div class="usage-totals" aria-live="polite">
        <div class="stat accent"><div class="label">درخواست‌ها</div><div class="value" id="stRequests">—</div><div class="sub" id="stRequestsSub"></div></div>
        <div class="stat"><div class="label">ورودی تازه</div><div class="value" id="stInput">—</div><div class="sub" id="stInputSub"></div></div>
        <div class="stat ok"><div class="label">کش‌هیت ورودی</div><div class="value" id="stCacheRead">—</div><div class="sub" id="stCacheReadSub"></div></div>
        <div class="stat"><div class="label">نوشتن در کش</div><div class="value" id="stCacheWrite">—</div></div>
        <div class="stat"><div class="label">خروجی</div><div class="value" id="stOutput">—</div><div class="sub" id="stOutputSub"></div></div>
        <div class="stat ok"><div class="label">نرخ کش‌هیت</div><div class="value" id="stHitRate">—</div><div class="sub" id="stHitRateSub"></div></div>
      </div>

      <div class="usage-tabs" role="tablist" aria-label="نمای مصرف">
        <button type="button" role="tab" id="tabOverview" class="active" aria-selected="true" tabindex="0" aria-controls="viewOverview">نمای کلی</button>
        <button type="button" role="tab" id="tabKeys" aria-selected="false" tabindex="-1" aria-controls="viewKeys">هر کلید در زمان</button>
        <button type="button" role="tab" id="tabModels" aria-selected="false" tabindex="-1" aria-controls="viewModels">کلید × مدل</button>
        <button type="button" role="tab" id="tabCompare" aria-selected="false" tabindex="-1" aria-controls="viewCompare">مقایسه</button>
      </div>

      <div class="usage-view" id="viewOverview" role="tabpanel" aria-labelledby="tabOverview">
        <div class="chart-card">
          <div class="chart-head">
            <div class="chart-title">مصرف کل در زمان</div>
            <div class="chart-meta" id="overviewMeta"></div>
          </div>
          <div class="chart-wrap">
            <canvas id="overviewChart" tabindex="0" role="img" aria-label="نمودار میله‌ای انباشتهٔ مصرف کل در زمان"></canvas>
            <div class="chart-tip" id="overviewTip"></div>
          </div>
          <div class="legend" id="overviewLegend"></div>
        </div>
        <div class="usage-table-grid">
          <div>
            <div class="chart-title">به تفکیک کلید API</div>
            <div class="tbl-scroll"><table>
              <thead><tr><th>کلید</th><th class="num">درخواست</th><th class="num">ورودی تازه</th><th class="num">کش‌هیت</th><th class="num">نوشتن کش</th><th class="num">خروجی</th><th>سهم</th></tr></thead>
              <tbody id="usageKeyRows"><tr><td colspan="7" class="empty">در انتظار</td></tr></tbody>
            </table></div>
          </div>
          <div>
            <div class="chart-title">به تفکیک مدل</div>
            <div class="tbl-scroll"><table>
              <thead><tr><th>مدل</th><th class="num">درخواست</th><th class="num">ورودی تازه</th><th class="num">کش‌هیت</th><th class="num">نوشتن کش</th><th class="num">خروجی</th><th>سهم</th></tr></thead>
              <tbody id="usageModelRows"><tr><td colspan="7" class="empty">در انتظار</td></tr></tbody>
            </table></div>
          </div>
        </div>
      </div>

      <div class="usage-view" id="viewKeys" role="tabpanel" aria-labelledby="tabKeys" hidden>
        <div class="chart-card">
          <div class="chart-head">
            <div class="chart-title" id="keysChartTitle">مصرف هر کلید در زمان</div>
            <div class="chart-meta">هر ستون: مجموع توکن کلید در آن بازه — روی ستون‌ها hover کنید</div>
          </div>
          <div class="chart-wrap tall">
            <canvas id="keysChart" tabindex="0" role="img" aria-label="نمودار میله‌ای گروهی مصرف هر کلید در زمان"></canvas>
            <div class="chart-tip" id="keysTip"></div>
          </div>
          <div class="legend" id="keysLegend"></div>
        </div>
        <div id="keyDetails"></div>
      </div>

      <div class="usage-view" id="viewModels" role="tabpanel" aria-labelledby="tabModels" hidden>
        <div id="keyModelBreakdown"><div class="usage-empty">در این بازه داده‌ای نیست</div></div>
      </div>

      <div class="usage-view" id="viewCompare" role="tabpanel" aria-labelledby="tabCompare" hidden>
        <div class="chart-card">
          <div class="chart-head">
            <div class="chart-title">مقایسهٔ مصرف مدل‌ها در زمان</div>
            <div class="chart-meta">Stacked = مجموع، Line = روند هر مدل</div>
          </div>
          <div class="usage-metrics" style="margin-bottom:8px" role="group" aria-label="نوع نمودار مقایسه">
            <button type="button" id="compareStacked" class="active" aria-pressed="true">Stacked</button>
            <button type="button" id="compareLines" aria-pressed="false">Line</button>
          </div>
          <div class="chart-wrap">
            <canvas id="compareChart" tabindex="0" role="img" aria-label="نمودار مقایسهٔ مصرف مدل‌ها در زمان"></canvas>
            <div class="chart-tip" id="compareTip"></div>
          </div>
          <div class="legend" id="compareLegend"></div>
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

let usageData = null;
let usageMetric = 'tokens';
let usageCompareMode = 'stacked';
let usageTab = 'overview';
let usageRange = 'day';
let usageGranularity = 'auto';
const usageColors = {
  input: '#58a6ff',
  cacheRead: '#3fb950',
  cacheWrite: '#d29922',
  output: '#bc8cff',
  cacheOutput: '#e67e22'
};
const usageLegendItems = [
  ['inputTokens', 'ورودی تازه', usageColors.input],
  ['cacheReadTokens', 'کش‌هیت ورودی', usageColors.cacheRead],
  ['cacheWriteTokens', 'نوشتن در کش', usageColors.cacheWrite],
  ['outputTokens', 'خروجی', usageColors.output],
  ['cacheReadOutputTokens', 'کش‌هیت خروجی', usageColors.cacheOutput]
];
const usageSeriesPalette = ['#58a6ff', '#3fb950', '#d29922', '#bc8cff', '#e67e22', '#39c5cf', '#f778ba', '#79c0ff', '#a5d6ff'];

function fmtNum(value) {
  const number = Number(value) || 0;
  try { return number.toLocaleString('fa-IR'); } catch { return String(number); }
}

function fmtCompact(value) {
  const n = Number(value) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(Math.round(n));
}

function usageQueryParams() {
  const params = new URLSearchParams();
  const range = usageRange;
  params.set('range', range);
  if (range === 'custom') {
    const fromVal = $('usageFrom').value;
    const toVal = $('usageTo').value;
    if (fromVal) params.set('from', String(new Date(fromVal).getTime()));
    if (toVal) params.set('to', String(new Date(toVal).getTime()));
  }
  if ($('usageKey').value) params.set('key', $('usageKey').value);
  if ($('usageModel').value) params.set('model', $('usageModel').value);
  if (usageGranularity && usageGranularity !== 'auto') params.set('granularity', usageGranularity);
  return params;
}

function usageRangeLabel() {
  const range = usageRange;
  const map = {
    today: 'امروز', yesterday: 'دیروز',
    hour: '۱ ساعت اخیر', '6h': '۶ ساعت اخیر', '12h': '۱۲ ساعت اخیر',
    day: '۲۴ ساعت اخیر', '3d': '۳ روز اخیر', week: '۷ روز اخیر', '2w': '۲ هفته اخیر',
    month: '۳۰ روز اخیر', year: 'یک سال اخیر', all: 'همهٔ زمان‌ها'
  };
  if (range === 'custom') {
    const from = $('usageFrom').value ? new Date($('usageFrom').value).toLocaleString('fa-IR') : '—';
    const to = $('usageTo').value ? new Date($('usageTo').value).toLocaleString('fa-IR') : 'اکنون';
    return 'بازهٔ دستی: ' + from + ' تا ' + to;
  }
  return map[range] || range;
}

function usageMetricsForMode() {
  if (usageMetric === 'cache') {
    return {
      legend: [
        ['inputTokens', 'ورودی تازه', usageColors.input],
        ['cacheReadTokens', 'کش‌هیت ورودی', usageColors.cacheRead],
        ['cacheWriteTokens', 'نوشتن در کش', usageColors.cacheWrite]
      ],
      keys: ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens']
    };
  }
  return {
    legend: usageLegendItems,
    keys: usageLegendItems.map((item) => item[0])
  };
}

function segmentTotal(p, keys) {
  let sum = 0;
  for (const key of keys) sum += Number(p?.[key]) || 0;
  return sum;
}

function pointLabel(start, granularity, multiDay) {
  const d = new Date(start);
  if (granularity === 'month') {
    try { return d.toLocaleDateString('fa-IR', { year: 'numeric', month: 'long' }); } catch { return d.toISOString().slice(0, 7); }
  }
  if (granularity === 'week') {
    try { return 'هفتهٔ ' + d.toLocaleDateString('fa-IR', { month: '2-digit', day: '2-digit' }); } catch { return d.toISOString().slice(0, 10); }
  }
  if (granularity === 'day') {
    try { return d.toLocaleDateString('fa-IR', { month: '2-digit', day: '2-digit' }); } catch { return d.toISOString().slice(0, 10); }
  }
  const time = (() => {
    try { return d.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }); } catch { return d.toISOString().slice(11, 16); }
  })();
  if (multiDay || granularity === '6h' || granularity === '12h') {
    const day = (() => {
      try { return d.toLocaleDateString('fa-IR', { month: '2-digit', day: '2-digit' }); } catch { return d.toISOString().slice(5, 10); }
    })();
    return day + ' ' + time;
  }
  return time;
}

function pointFullLabel(start) {
  const d = new Date(start);
  try { return d.toLocaleString('fa-IR'); } catch { return String(d); }
}

function niceMax(value) {
  const max = Math.max(1, value);
  const exp = Math.pow(10, Math.floor(Math.log10(max)));
  const f = max / exp;
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return step * exp;
}

function canvasSetup(canvas, height) {
  const parent = canvas.parentElement;
  const dpr = window.devicePixelRatio || 1;
  const cssWidth = Math.max(320, parent.clientWidth || 900);
  const cssHeight = height || 300;
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  canvas.style.height = cssHeight + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  ctx.fillStyle = '#0d1016';
  ctx.fillRect(0, 0, cssWidth, cssHeight);
  return { ctx, cssWidth, cssHeight };
}

function chartPad(cssWidth) {
  return { left: 56, right: 12, top: 14, bottom: 42, width: cssWidth - 68 };
}

function drawGrid(ctx, pad, chartH, max) {
  ctx.strokeStyle = '#262b35';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#97a0b0';
  ctx.font = '11px Consolas, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const y = pad.top + chartH - (chartH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + pad.width, y);
    ctx.stroke();
    ctx.fillText(fmtCompact((max * i) / 4), pad.left - 6, y);
  }
}

function drawXLabels(ctx, pad, chartH, points, granularity, xFor, slotWidth) {
  const count = points.length;
  if (!count) return;
  const maxLabels = Math.max(2, Math.floor(pad.width / 78));
  const step = Math.max(1, Math.ceil(count / maxLabels));
  ctx.fillStyle = '#97a0b0';
  ctx.font = '11px Vazirmatn, Segoe UI, Tahoma, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const firstDate = new Date(points[0].start).toDateString();
  const lastDate = new Date(points[count - 1].start).toDateString();
  const multiDay = firstDate !== lastDate;
  for (let i = 0; i < count; i++) {
    if (i % step !== 0 && i !== count - 1) continue;
    const label = pointLabel(points[i].start, granularity, multiDay);
    ctx.fillText(label, xFor(i) + slotWidth / 2, pad.top + chartH + 8);
  }
}

function showTip(tip, html, x, y, rect) {
  tip.innerHTML = html;
  tip.style.display = 'block';
  const tipWidth = tip.offsetWidth || 180;
  const tipHeight = tip.offsetHeight || 100;
  const maxLeft = Math.max(4, rect.width - tipWidth - 4);
  const left = Math.min(maxLeft, Math.max(4, x + 12));
  const top = Math.min(Math.max(4, rect.height - tipHeight - 4), Math.max(4, y - tipHeight - 12));
  tip.style.left = left + 'px';
  tip.style.top = top + 'px';
}

function tipRowsHtml(rows) {
  return rows.map(([color, label, value]) =>
    '<div class="tip-row"><span>' + (color ? '<i style="background:' + color + '"></i>' : '') + label + '</span><b>' + fmtNum(value) + '</b></div>'
  ).join('');
}

function bindChartKeyboard(canvas, tip, points, getTipHtml) {
  let index = 0;
  canvas.onkeydown = (event) => {
    if (!points.length) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      index = Math.max(0, Math.min(points.length - 1, index + (event.key === 'ArrowLeft' ? 1 : -1)));
      const rect = canvas.getBoundingClientRect();
      showTip(tip, getTipHtml(index), 60 + ((rect.width - 120) * index) / Math.max(1, points.length - 1), rect.height * 0.45, rect);
    } else if (event.key === 'Escape') {
      tip.style.display = 'none';
    }
  };
  canvas.onblur = () => { tip.style.display = 'none'; };
}

function drawStackedChart({ canvas, tip, points, granularity, legend, keys, aria }) {
  const { ctx, cssWidth, cssHeight } = canvasSetup(canvas, canvas.classList.contains('tall') ? 340 : 300);
  if (!points.length) {
    ctx.fillStyle = '#97a0b0';
    ctx.font = '13px Vazirmatn, Segoe UI, Tahoma, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('در این بازه مصرفی ثبت نشده است', cssWidth / 2, cssHeight / 2);
    tip.style.display = 'none';
    canvas.onmousemove = null;
    return;
  }
  const pad = chartPad(cssWidth);
  const chartH = cssHeight - pad.top - pad.bottom;
  const maxTotal = Math.max(1, ...points.map((p) => segmentTotal(p, keys)));
  const max = niceMax(maxTotal);
  drawGrid(ctx, pad, chartH, max);

  const count = points.length;
  const gap = count > 1 ? Math.min(12, (pad.width / count) * 0.22) : 0;
  const slotW = (pad.width - gap * (count - 1)) / count;
  const barW = Math.max(3, Math.min(slotW, 42));
  const xFor = (i) => pad.left + i * (slotW + gap) + (slotW - barW) / 2;

  points.forEach((p, i) => {
    const x = xFor(i);
    let cursorY = pad.top + chartH;
    for (const [field, , color] of legend) {
      const val = Number(p[field]) || 0;
      if (!val) continue;
      const h = (val / max) * chartH;
      cursorY -= h;
      ctx.fillStyle = color;
      ctx.fillRect(x, cursorY, barW, Math.max(1, h));
    }
  });

  drawXLabels(ctx, pad, chartH, points, granularity, xFor, slotW);

  const getTipHtml = (idx) => {
    const p = points[idx];
    const rows = legend.map(([field, label, color]) => [color, label, p[field] || 0]);
    const total = segmentTotal(p, keys);
    return '<div class="tip-title">' + pointFullLabel(p.start) + '</div>'
      + tipRowsHtml(rows)
      + '<div class="tip-row"><span>مجموع</span><b>' + fmtNum(total) + '</b></div>'
      + '<div class="tip-row"><span>درخواست</span><b>' + fmtNum(p.requests || 0) + '</b></div>';
  };
  const indexAt = (clientX) => {
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    for (let i = 0; i < count; i++) {
      if (mx >= xFor(i) - gap / 2 && mx <= xFor(i) + barW + gap / 2) return i;
    }
    return -1;
  };
  canvas.onmousemove = (event) => {
    const idx = indexAt(event.clientX);
    if (idx < 0) { tip.style.display = 'none'; return; }
    const rect = canvas.getBoundingClientRect();
    showTip(tip, getTipHtml(idx), event.clientX - rect.left, event.clientY - rect.top, rect);
  };
  canvas.onmouseleave = () => { tip.style.display = 'none'; };
  bindChartKeyboard(canvas, tip, points, getTipHtml);
  canvas.setAttribute('aria-label', aria || 'نمودار مصرف');
}

function drawGroupedChart({ canvas, tip, points, granularity, series, keys, mode, aria }) {
  const { ctx, cssWidth, cssHeight } = canvasSetup(canvas, 300);
  if (!points.length) {
    ctx.fillStyle = '#97a0b0';
    ctx.font = '13px Vazirmatn, Segoe UI, Tahoma, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('داده‌ای برای نمایش نیست', cssWidth / 2, cssHeight / 2);
    return;
  }
  const pad = chartPad(cssWidth);
  const chartH = cssHeight - pad.top - pad.bottom;
  const maxTotal = Math.max(1, ...series.flatMap((s) => s.points.map((p) => segmentTotal(p, keys))));
  const max = niceMax(maxTotal);
  drawGrid(ctx, pad, chartH, max);

  const count = points.length;
  const slotW = pad.width / count;
  const xCenter = (i) => pad.left + i * slotW + slotW / 2;
  drawXLabels(ctx, pad, chartH, points, granularity, (i) => pad.left + i * slotW, slotW);

  if (mode === 'stacked') {
    const barW = Math.max(3, Math.min(slotW * 0.72, 42));
    points.forEach((point, i) => {
      const x = pad.left + i * slotW + (slotW - barW) / 2;
      let cursorY = pad.top + chartH;
      series.forEach((s) => {
        const val = segmentTotal(s.points[i] || {}, keys);
        if (!val) return;
        const h = (val / max) * chartH;
        cursorY -= h;
        ctx.fillStyle = s.color;
        ctx.fillRect(x, cursorY, barW, Math.max(1, h));
      });
    });
  } else {
    series.forEach((s, sIdx) => {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2;
      ctx.setLineDash(sIdx % 2 ? [6, 4] : []);
      ctx.beginPath();
      let started = false;
      s.points.forEach((p, i) => {
        const val = segmentTotal(p, keys);
        const x = xCenter(i);
        const y = pad.top + chartH - (val / max) * chartH;
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = s.color;
      s.points.forEach((p, i) => {
        const val = segmentTotal(p, keys);
        if (!val) return;
        const x = xCenter(i);
        const y = pad.top + chartH - (val / max) * chartH;
        ctx.beginPath();
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      });
    });
  }

  const getTipHtml = (i) => {
    const rows = series.map((s) => [s.color, s.label, segmentTotal(s.points[i] || {}, keys)]);
    const sum = rows.reduce((acc, row) => acc + row[2], 0);
    return '<div class="tip-title">' + pointFullLabel(points[i].start) + '</div>'
      + tipRowsHtml(rows)
      + '<div class="tip-row"><span>مجموع</span><b>' + fmtNum(sum) + '</b></div>';
  };
  const indexAt = (clientX) => {
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left - pad.left;
    return Math.max(0, Math.min(count - 1, Math.floor(mx / slotW)));
  };
  canvas.onmousemove = (event) => {
    const idx = indexAt(event.clientX);
    const rect = canvas.getBoundingClientRect();
    showTip(tip, getTipHtml(idx), event.clientX - rect.left, event.clientY - rect.top, rect);
  };
  canvas.onmouseleave = () => { tip.style.display = 'none'; };
  bindChartKeyboard(canvas, tip, points, getTipHtml);
  canvas.setAttribute('aria-label', aria || 'نمودار مقایسه');
}

function renderLegendIn(el, items) {
  if (!el) return;
  el.innerHTML = '';
  for (const item of items) {
    const span = document.createElement('span');
    const i = document.createElement('i');
    i.style.background = item.color;
    span.append(i, document.createTextNode(item.label));
    el.appendChild(span);
  }
}

const GRANULARITY_LABELS = {
  '1m': '۱ دقیقه‌ای', '5m': '۵ دقیقه‌ای', '15m': '۱۵ دقیقه‌ای', '30m': '۳۰ دقیقه‌ای',
  hour: 'ساعتی', '6h': '۶ ساعته', '12h': '۱۲ ساعته', day: 'روزانه', week: 'هفتگی', month: 'ماهانه'
};

function granularityLabel(g) {
  return GRANULARITY_LABELS[g] || GRANULARITY_LABELS.day;
}

// Dense zero-filled timeline (same buckets as the overview chart) so per-key
// and per-model charts share the selected range and timeframe exactly.
function timelinePoints() {
  const series = usageData && Array.isArray(usageData.series) ? usageData.series : [];
  if (series.length) return series.map((p) => ({ start: p.start }));
  return buildSharedPoints([
    ...((usageData && usageData.seriesByKey) || []),
    ...((usageData && usageData.seriesByModel) || [])
  ]);
}

function buildSharedPoints(seriesList) {
  const set = new Map();
  for (const entry of seriesList) {
    for (const point of entry.points || []) set.set(point.start, { start: point.start });
  }
  return [...set.values()].sort((a, b) => a.start - b.start);
}

function alignSeries(sharedPoints, points) {
  const map = new Map((points || []).map((p) => [p.start, p]));
  return sharedPoints.map((sp) => map.get(sp.start) || {
    start: sp.start, requests: 0, inputTokens: 0, outputTokens: 0,
    cacheReadTokens: 0, cacheWriteTokens: 0, cacheReadOutputTokens: 0
  });
}

function keyName(id) {
  if (!id) return 'بدون کلید';
  const entry = (usageData.keys || []).find((k) => k.id === id);
  return entry ? entry.name : 'کلید حذف‌شده';
}

function drawKeyStackedChart(keyList, sharedPoints, granularity, keys) {
  const canvas = $('keysChart');
  const tip = $('keysTip');
  const { ctx, cssWidth, cssHeight } = canvasSetup(canvas, 340);
  if (!sharedPoints.length || !keyList.length) {
    ctx.fillStyle = '#97a0b0';
    ctx.font = '13px Vazirmatn, Segoe UI, Tahoma, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('در این بازه مصرفی ثبت نشده است', cssWidth / 2, cssHeight / 2);
    tip.style.display = 'none';
    canvas.onmousemove = null;
    return;
  }
  const pad = chartPad(cssWidth);
  const chartH = cssHeight - pad.top - pad.bottom;
  const maxTotal = Math.max(1, ...sharedPoints.map((p, i) => keyList.reduce((sum, k) => sum + segmentTotal(k.points[i] || {}, keys), 0)));
  const max = niceMax(maxTotal);
  drawGrid(ctx, pad, chartH, max);

  const count = sharedPoints.length;
  const slotW = pad.width / count;
  const barW = Math.max(3, Math.min(slotW * 0.72, 48));
  sharedPoints.forEach((p, i) => {
    const x = pad.left + i * slotW + (slotW - barW) / 2;
    let cursorY = pad.top + chartH;
    keyList.forEach((k) => {
      const val = segmentTotal(k.points[i] || {}, keys);
      if (!val) return;
      const h = (val / max) * chartH;
      cursorY -= h;
      ctx.fillStyle = k.color;
      ctx.fillRect(x, cursorY, barW, Math.max(1, h));
    });
  });
  drawXLabels(ctx, pad, chartH, sharedPoints, granularity, (i) => pad.left + i * slotW, slotW);

  const getTipHtml = (i) => {
    const rows = keyList.map((k) => [k.color, k.label, segmentTotal(k.points[i] || {}, keys)]);
    const sum = rows.reduce((acc, row) => acc + row[2], 0);
    return '<div class="tip-title">' + pointFullLabel(sharedPoints[i].start) + '</div>'
      + tipRowsHtml(rows)
      + '<div class="tip-row"><span>مجموع</span><b>' + fmtNum(sum) + '</b></div>';
  };
  const indexAt = (clientX) => {
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left - pad.left;
    return Math.max(0, Math.min(count - 1, Math.floor(mx / slotW)));
  };
  canvas.onmousemove = (event) => {
    const idx = indexAt(event.clientX);
    const rect = canvas.getBoundingClientRect();
    showTip(tip, getTipHtml(idx), event.clientX - rect.left, event.clientY - rect.top, rect);
  };
  canvas.onmouseleave = () => { tip.style.display = 'none'; };
  bindChartKeyboard(canvas, tip, sharedPoints, getTipHtml);
  canvas.setAttribute('aria-label', 'نمودار مصرف هر کلید در زمان');
}

function renderOverviewChart() {
  if (!usageData) return;
  const { legend, keys } = usageMetricsForMode();
  const granularity = usageData.granularity || 'day';
  drawStackedChart({
    canvas: $('overviewChart'),
    tip: $('overviewTip'),
    points: usageData.series || [],
    granularity,
    legend,
    keys,
    aria: 'نمودار میله‌ای انباشتهٔ مصرف کل در زمان'
  });
  renderLegendIn($('overviewLegend'), legend.map(([, label, color]) => ({ label, color })));
  $('overviewMeta').textContent = 'گروه‌بندی: ' + granularityLabel(granularity) + ' — ' + usageRangeLabel();
}

function renderKeysChart() {
  if (!usageData) return;
  const { keys } = usageMetricsForMode();
  const granularity = usageData.granularity || 'day';
  const keySeries = usageData.seriesByKey || [];
  const keyPoints = timelinePoints();
  const keyList = keySeries.map((entry, i) => ({
    label: entry.keyId ? keyName(entry.keyId) : 'بدون کلید',
    color: usageSeriesPalette[i % usageSeriesPalette.length],
    points: alignSeries(keyPoints, entry.points)
  }));
  drawKeyStackedChart(keyList, keyPoints, granularity, keys);
  renderLegendIn($('keysLegend'), keyList.map((k) => ({ label: k.label, color: k.color })));
}

function renderCompareChart() {
  if (!usageData) return;
  const { keys } = usageMetricsForMode();
  const granularity = usageData.granularity || 'day';
  const modelSeries = usageData.seriesByModel || [];
  const modelPoints = timelinePoints();
  const modelList = modelSeries.map((entry, i) => ({
    label: entry.model || 'نامشخص',
    color: usageSeriesPalette[i % usageSeriesPalette.length],
    points: alignSeries(modelPoints, entry.points)
  }));
  drawGroupedChart({
    canvas: $('compareChart'),
    tip: $('compareTip'),
    points: modelPoints,
    granularity,
    series: modelList,
    keys,
    mode: usageCompareMode === 'lines' ? 'lines' : 'stacked',
    aria: usageCompareMode === 'lines' ? 'نمودار روند مصرف مدل‌ها' : 'نمودار میله‌ای مقایسهٔ مدل‌ها'
  });
  renderLegendIn($('compareLegend'), modelList.map((m) => ({ label: m.label, color: m.color })));
}

function renderUsageChart() {
  if (!usageData) return;
  renderOverviewChart();
  renderKeysChart();
  renderCompareChart();
}

function renderVisibleCharts() {
  if (!usageData) return;
  if (usageTab === 'overview') renderOverviewChart();
  else if (usageTab === 'keys') renderKeysChart();
  else if (usageTab === 'compare') renderCompareChart();
  else if (usageTab === 'models') renderKeyModelBreakdown();
}

function renderUsageTable(tbodyId, rows, labelKey) {
  const tbody = $(tbodyId);
  tbody.innerHTML = '';
  if (!rows || !rows.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty">داده‌ای ثبت نشده</td></tr>';
    return;
  }
  const maxTotal = Math.max(1, ...rows.map((r) => r.totalTokens || 0));
  for (const row of rows) {
    const tr = document.createElement('tr');
    const share = Math.max(2, Math.round(((row.totalTokens || 0) / maxTotal) * 100));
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
    const shareTd = document.createElement('td');
    shareTd.className = 'bar-cell';
    const track = document.createElement('div');
    track.className = 'bar-track';
    const fill = document.createElement('i');
    fill.style.width = share + '%';
    fill.style.background = usageColors.input;
    track.appendChild(fill);
    const shareLabel = document.createElement('div');
    shareLabel.className = 'muted';
    shareLabel.style.fontSize = '11px';
    shareLabel.style.fontFamily = 'Consolas, monospace';
    shareLabel.style.direction = 'ltr';
    shareLabel.style.textAlign = 'left';
    shareLabel.textContent = share + '%';
    shareTd.append(track, shareLabel);
    tr.appendChild(shareTd);
    tbody.appendChild(tr);
  }
}

function drawSmallKeyChart(canvas, tip, points, granularity, legend, keys) {
  const { ctx, cssWidth, cssHeight } = canvasSetup(canvas, 220);
  const pad = chartPad(cssWidth);
  const chartH = cssHeight - pad.top - pad.bottom;
  if (!points.length) {
    ctx.fillStyle = '#97a0b0';
    ctx.font = '13px Vazirmatn, Segoe UI, Tahoma, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('در این بازه مصرفی ثبت نشده است', cssWidth / 2, cssHeight / 2);
    return;
  }
  const max = niceMax(Math.max(1, ...points.map((p) => segmentTotal(p, keys))));
  drawGrid(ctx, pad, chartH, max);
  const count = points.length;
  const gap = count > 1 ? Math.min(10, (pad.width / count) * 0.22) : 0;
  const slotW = (pad.width - gap * (count - 1)) / count;
  const barW = Math.max(3, Math.min(slotW, 40));
  const xFor = (i) => pad.left + i * (slotW + gap) + (slotW - barW) / 2;
  points.forEach((p, i) => {
    const x = xFor(i);
    let cursorY = pad.top + chartH;
    for (const [field, , color] of legend) {
      const val = Number(p[field]) || 0;
      if (!val) continue;
      const h = (val / max) * chartH;
      cursorY -= h;
      ctx.fillStyle = color;
      ctx.fillRect(x, cursorY, barW, Math.max(1, h));
    }
  });
  drawXLabels(ctx, pad, chartH, points, granularity, xFor, slotW);
  const getTipHtml = (idx) => {
    const p = points[idx];
    const rows = legend.map(([field, label, color]) => [color, label, p[field] || 0]);
    return '<div class="tip-title">' + pointFullLabel(p.start) + '</div>' + tipRowsHtml(rows)
      + '<div class="tip-row"><span>درخواست</span><b>' + fmtNum(p.requests || 0) + '</b></div>';
  };
  const indexAt = (clientX) => {
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    for (let i = 0; i < count; i++) {
      if (mx >= xFor(i) - gap / 2 && mx <= xFor(i) + barW + gap / 2) return i;
    }
    return -1;
  };
  canvas.onmousemove = (event) => {
    const idx = indexAt(event.clientX);
    if (idx < 0) { tip.style.display = 'none'; return; }
    const rect = canvas.getBoundingClientRect();
    showTip(tip, getTipHtml(idx), event.clientX - rect.left, event.clientY - rect.top, rect);
  };
  canvas.onmouseleave = () => { tip.style.display = 'none'; };
  bindChartKeyboard(canvas, tip, points, getTipHtml);
}

function renderKeyDetails() {
  const host = $('keyDetails');
  host.innerHTML = '';
  const seriesByKey = usageData.seriesByKey || [];
  const keyModels = new Map((usageData.seriesByKeyModel || []).map((entry) => [entry.keyId || '__none__', entry.models || []]));
  const { keys, legend } = usageMetricsForMode();
  const granularity = usageData.granularity || 'day';
  if (!seriesByKey.length) {
    host.innerHTML = '<div class="usage-empty">هنوز مصرفی برای هیچ کلیدی ثبت نشده است</div>';
    return;
  }
  for (const entry of seriesByKey) {
    const keyId = entry.keyId || null;
    const summary = (usageData.byKey || []).find((row) => (row.keyId || null) === (keyId || '__none__')) || {};
    const card = document.createElement('div');
    card.className = 'key-detail';
    const head = document.createElement('div');
    head.className = 'key-detail-head';
    const name = document.createElement('div');
    name.className = 'kname';
    name.textContent = keyId ? keyName(keyId) : 'بدون کلید';
    const kpi = document.createElement('div');
    kpi.className = 'kpi-inline';
    kpi.innerHTML = '<span>درخواست: <b>' + fmtNum(summary.requests || 0) + '</b></span>'
      + '<span>کل: <b>' + fmtCompact(summary.totalTokens || 0) + '</b></span>'
      + '<span>کش‌هیت: <b>' + fmtNum(summary.cacheReadTokens || 0) + '</b></span>'
      + '<span>نرخ کش: <b>' + fmtNum(summary.cacheHitRate || 0) + '٪</b></span>';
    head.append(name, kpi);
    card.appendChild(head);

    const wrap = document.createElement('div');
    wrap.className = 'chart-wrap';
    const canvas = document.createElement('canvas');
    canvas.style.height = '220px';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('tabindex', '0');
    canvas.setAttribute('aria-label', 'نمودار مصرف کلید ' + (keyId ? keyName(keyId) : 'بدون کلید'));
    const tip = document.createElement('div');
    tip.className = 'chart-tip';
    wrap.append(canvas, tip);
    card.appendChild(wrap);
    drawSmallKeyChart(canvas, tip, alignSeries(timelinePoints(), entry.points), granularity, legend, keys);

    const models = keyModels.get(keyId || '__none__') || [];
    if (models.length) {
      const modelsRow = document.createElement('div');
      modelsRow.className = 'chips';
      modelsRow.style.marginTop = '8px';
      for (const modelEntry of models.slice(0, 10)) {
        const chip = document.createElement('span');
        chip.className = 'badge';
        chip.textContent = (modelEntry.model || '—') + ' — ' + fmtCompact(modelEntry.totalTokens || 0);
        modelsRow.appendChild(chip);
      }
      card.appendChild(modelsRow);
    }
    host.appendChild(card);
  }
}

function renderKeyModelBreakdown() {
  const host = $('keyModelBreakdown');
  host.innerHTML = '';
  const breakdown = usageData.byKeyModel || [];
  if (!breakdown.length) {
    host.innerHTML = '<div class="usage-empty">در این بازه داده‌ای برای تفکیک کلید و مدل نیست</div>';
    return;
  }
  const { keys } = usageMetricsForMode();
  for (const entry of breakdown) {
    const section = document.createElement('div');
    section.className = 'key-detail';
    const head = document.createElement('div');
    head.className = 'key-detail-head';
    const name = document.createElement('div');
    name.className = 'kname';
    name.textContent = entry.keyId ? keyName(entry.keyId) : 'بدون کلید';
    head.appendChild(name);
    section.appendChild(head);

    const table = document.createElement('table');
    table.innerHTML = '<thead><tr><th>مدل</th><th class="num">درخواست</th><th class="num">ورودی تازه</th><th class="num">کش‌هیت</th><th class="num">نوشتن کش</th><th class="num">خروجی</th><th class="num">کل</th></tr></thead>';
    const tbody = document.createElement('tbody');
    for (const modelRow of entry.models || []) {
      const tr = document.createElement('tr');
      const values = [
        modelRow.model || '—',
        fmtNum(modelRow.requests),
        fmtNum(modelRow.inputTokens),
        fmtNum(modelRow.cacheReadTokens),
        fmtNum(modelRow.cacheWriteTokens),
        fmtNum(modelRow.outputTokens),
        fmtNum(modelRow.totalTokens)
      ];
      values.forEach((value, idx) => {
        const td = document.createElement('td');
        td.textContent = value;
        if (idx > 0) td.className = 'num';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    section.appendChild(table);

    const seriesEntry = (usageData.seriesByKeyModel || []).find((e) => (e.keyId || '__none__') === (entry.keyId || '__none__'));
    if (seriesEntry && seriesEntry.models && seriesEntry.models.length > 0) {
      const shared = timelinePoints();
      const series = seriesEntry.models.map((m, i) => ({
        label: m.model || '—',
        color: usageSeriesPalette[i % usageSeriesPalette.length],
        points: alignSeries(shared, m.points)
      }));
      const title = document.createElement('div');
      title.className = 'chart-meta';
      title.style.marginTop = '10px';
      title.textContent = 'روند مدل‌های این کلید در زمان';
      const wrap = document.createElement('div');
      wrap.className = 'chart-wrap';
      wrap.style.marginTop = '6px';
      const canvas = document.createElement('canvas');
      canvas.style.height = '240px';
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('tabindex', '0');
      canvas.setAttribute('aria-label', 'نمودار مدل‌های کلید در زمان');
      const tip = document.createElement('div');
      tip.className = 'chart-tip';
      wrap.append(canvas, tip);
      section.append(title, wrap);
      drawGroupedChart({
        canvas,
        tip,
        points: shared,
        granularity: usageData.granularity || 'day',
        series,
        keys,
        mode: 'lines',
        aria: 'روند مدل‌های کلید'
      });
      const legendWrap = document.createElement('div');
      legendWrap.className = 'legend';
      renderLegendIn(legendWrap, series.map((s) => ({ label: s.label, color: s.color })));
      section.appendChild(legendWrap);
    }

    host.appendChild(section);
  }
}

function renderUsage() {
  if (!usageData) return;
  const totals = usageData.totals || {};
  $('stRequests').textContent = fmtNum(totals.requests);
  $('stInput').textContent = fmtCompact(totals.inputTokens);
  $('stCacheRead').textContent = fmtCompact(totals.cacheReadTokens);
  $('stCacheWrite').textContent = fmtCompact(totals.cacheWriteTokens);
  $('stOutput').textContent = fmtCompact(totals.outputTokens);
  $('stHitRate').textContent = fmtNum(totals.cacheHitRate) + '٪';
  $('stRequestsSub').textContent = fmtNum(totals.totalTokens) + ' توکن';
  $('stInputSub').textContent = fmtNum(totals.inputTokens);
  $('stCacheReadSub').textContent = 'از ' + fmtCompact(totals.promptTokens || 0) + ' ورودی';
  $('stOutputSub').textContent = fmtNum(totals.outputTokens);

  renderVisibleCharts();
  renderUsageTable('usageKeyRows', (usageData.byKey || []).map((row) => ({
    ...row,
    keyName: row.keyId ? keyName(row.keyId) : 'بدون کلید'
  })), 'keyName');
  renderUsageTable('usageModelRows', usageData.byModel || [], 'model');

  const g = usageData.granularity || 'day';
  const parts = [usageRangeLabel(), 'گروه‌بندی: ' + granularityLabel(g)];
  const requested = usageData.requestedGranularity;
  if (requested && requested !== 'auto' && requested !== g) {
    parts.push('(درخواست ' + granularityLabel(requested) + ' به ' + granularityLabel(g) + ' محدود شد — بازه را کوتاه‌تر کنید)');
  }
  if ($('usageKey').value) parts.push('کلید: ' + keyName($('usageKey').value));
  if ($('usageModel').value) parts.push('مدل: ' + $('usageModel').value);
  parts.push(fmtNum(usageData.series ? usageData.series.length : 0) + ' نقطه در چارت');
  $('usageHint').textContent = parts.join(' — ');
}

async function loadUsage() {
  try {
    const { body } = await json('/api/usage?' + usageQueryParams().toString());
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
    for (const row of (body.allModels || [])) if (row) models.add(row);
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

    renderUsage();
  } catch (error) {
    $('usageHint').textContent = 'خطا در خواندن آمار مصرف';
  }
}

function switchUsageTab(tab) {
  usageTab = tab;
  const map = { overview: 'Overview', keys: 'Keys', models: 'Models', compare: 'Compare' };
  for (const [key, suffix] of Object.entries(map)) {
    const tabBtn = $('tab' + suffix);
    const view = $('view' + suffix);
    const active = key === tab;
    tabBtn.classList.toggle('active', active);
    tabBtn.setAttribute('aria-selected', active ? 'true' : 'false');
    tabBtn.setAttribute('tabindex', active ? '0' : '-1');
    view.hidden = !active;
  }
  if (usageData) {
    // Re-render the visible view so canvases get the real visible width.
    if (tab === 'models') renderKeyModelBreakdown();
    else if (tab === 'keys') { renderKeysChart(); renderKeyDetails(); }
    else if (tab === 'compare') renderCompareChart();
    else renderOverviewChart();
  }
}

function toLocalInput(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
    + 'T' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

function selectUsageRange(range) {
  usageRange = range;
  document.querySelectorAll('.usage-presets .chip').forEach((chip) => {
    const active = chip.getAttribute('data-range') === range;
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  const custom = range === 'custom';
  $('usageCustomBox').hidden = !custom;
  $('usageCustomBox2').hidden = !custom;
  if (custom) {
    if (!$('usageFrom').value) $('usageFrom').value = toLocalInput(new Date(Date.now() - 24 * 60 * 60 * 1000));
    if (!$('usageTo').value) $('usageTo').value = toLocalInput(new Date());
  }
  loadUsage();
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
document.querySelectorAll('.usage-presets .chip').forEach((chip) => {
  chip.addEventListener('click', () => selectUsageRange(chip.getAttribute('data-range')));
});
$('usageRefresh').addEventListener('click', loadUsage);
$('usageKey').addEventListener('change', loadUsage);
$('usageModel').addEventListener('change', loadUsage);
$('usageGranularity').addEventListener('change', () => {
  usageGranularity = $('usageGranularity').value;
  loadUsage();
});
$('usageFrom').addEventListener('change', loadUsage);
$('usageTo').addEventListener('change', loadUsage);
$('usageMetricTokens').addEventListener('click', () => {
  usageMetric = 'tokens';
  $('usageMetricTokens').classList.add('active');
  $('usageMetricTokens').setAttribute('aria-pressed', 'true');
  $('usageMetricCache').classList.remove('active');
  $('usageMetricCache').setAttribute('aria-pressed', 'false');
  renderUsage();
});
$('usageMetricCache').addEventListener('click', () => {
  usageMetric = 'cache';
  $('usageMetricCache').classList.add('active');
  $('usageMetricCache').setAttribute('aria-pressed', 'true');
  $('usageMetricTokens').classList.remove('active');
  $('usageMetricTokens').setAttribute('aria-pressed', 'false');
  renderUsage();
});
const tabButtons = [
  ['tabOverview', 'overview'], ['tabKeys', 'keys'], ['tabModels', 'models'], ['tabCompare', 'compare']
];
for (const [id, tab] of tabButtons) {
  const btn = $(id);
  btn.addEventListener('click', () => switchUsageTab(tab));
  btn.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const idx = tabButtons.findIndex(([entryId]) => entryId === id);
      const next = tabButtons[(idx + (event.key === 'ArrowLeft' ? 1 : tabButtons.length - 1)) % tabButtons.length];
      $(next[0]).focus();
      switchUsageTab(next[1]);
    }
  });
}
$('compareStacked').addEventListener('click', () => {
  usageCompareMode = 'stacked';
  $('compareStacked').classList.add('active');
  $('compareStacked').setAttribute('aria-pressed', 'true');
  $('compareLines').classList.remove('active');
  $('compareLines').setAttribute('aria-pressed', 'false');
  renderCompareChart();
});
$('compareLines').addEventListener('click', () => {
  usageCompareMode = 'lines';
  $('compareLines').classList.add('active');
  $('compareLines').setAttribute('aria-pressed', 'true');
  $('compareStacked').classList.remove('active');
  $('compareStacked').setAttribute('aria-pressed', 'false');
  renderCompareChart();
});
let usageResizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(usageResizeTimer);
  usageResizeTimer = setTimeout(() => { if (usageData) renderVisibleCharts(); }, 120);
});

init();
</script>
</body>
</html>`;

module.exports = { DASHBOARD_HTML };