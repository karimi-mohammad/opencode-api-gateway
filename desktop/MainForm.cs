using System.Diagnostics;
using System.Drawing;
using System.Text;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace OpenCodeGateway;

/// <summary>
/// The desktop panel: a WebView2 window pointed at the bundled gateway's
/// dashboard, plus a narrow status strip with the address, a reload button
/// and a collapsible gateway console log for troubleshooting.
/// </summary>
internal sealed class MainForm : Form
{
    private readonly WebView2 _webView = new();
    private readonly Panel _strip = new();
    private readonly Label _statusLabel = new();
    private readonly Label _urlLabel = new();
    private readonly Button _copyButton = new();
    private readonly Button _reloadButton = new();
    private readonly Button _logButton = new();
    private readonly TextBox _logBox = new();
    private readonly System.Windows.Forms.Timer _pollTimer = new();
    private readonly StringBuilder _logBuffer = new();
    private readonly List<string> _pendingRuntimeLogs = new();

    private GatewayProcess _gateway;
    private string _dataDir;
    private string _currentUrl;
    private bool _logVisible;
    private bool _closingHandled;

    public MainForm()
    {
        Text = "OpenCode API Gateway";
        Width = 1180;
        Height = 860;
        MinimumSize = new Size(820, 600);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(15, 17, 21);
        ForeColor = Color.FromArgb(230, 233, 239);
        Icon = LoadAppIcon();

        BuildUi();

        Shown += async (_, _) => await StartAsync();
        FormClosing += OnFormClosing;
    }

    private void BuildUi()
    {
        _webView.Dock = DockStyle.Fill;
        _webView.DefaultBackgroundColor = Color.FromArgb(15, 17, 21);

        _strip.Dock = DockStyle.Top;
        _strip.Height = 38;
        _strip.BackColor = Color.FromArgb(23, 26, 33);
        _strip.Padding = new Padding(10, 6, 10, 6);

        _statusLabel.AutoSize = true;
        _statusLabel.ForeColor = Color.FromArgb(151, 160, 176);
        _statusLabel.Text = "در حال راه‌اندازی…";
        _statusLabel.TextAlign = ContentAlignment.MiddleLeft;
        _statusLabel.Dock = DockStyle.Left;
        _statusLabel.Padding = new Padding(0, 6, 12, 0);

        _urlLabel.AutoSize = false;
        _urlLabel.Dock = DockStyle.Fill;
        _urlLabel.TextAlign = ContentAlignment.MiddleLeft;
        _urlLabel.ForeColor = Color.FromArgb(230, 233, 239);
        _urlLabel.Font = new Font("Consolas", 9.5f);
        _urlLabel.Text = "";
        _urlLabel.AutoEllipsis = true;

        var buttons = new FlowLayoutPanel
        {
            Dock = DockStyle.Right,
            FlowDirection = FlowDirection.RightToLeft,
            WrapContents = false,
            AutoSize = true,
            BackColor = Color.Transparent
        };

        _reloadButton.Text = "بارگذاری دوباره";
        StyleButton(_reloadButton);
        _reloadButton.Click += (_, _) => { if (_currentUrl != null) _webView.Source = new Uri(_currentUrl); };

        _copyButton.Text = "کپی آدرس";
        StyleButton(_copyButton);
        _copyButton.Click += (_, _) =>
        {
            if (_currentUrl == null) return;
            try { Clipboard.SetText(_currentUrl); } catch { }
            _copyButton.Text = "کپی شد";
            Task.Delay(1200).ContinueWith(_ => BeginInvoke(() => _copyButton.Text = "کپی آدرس"));
        };

        _logButton.Text = "لاگ";
        StyleButton(_logButton);
        _logButton.Click += (_, _) => ToggleLog();

        buttons.Controls.Add(_logButton);
        buttons.Controls.Add(_copyButton);
        buttons.Controls.Add(_reloadButton);

        _strip.Controls.Add(_urlLabel);
        _strip.Controls.Add(buttons);
        _strip.Controls.Add(_statusLabel);

        _logBox.Dock = DockStyle.Bottom;
        _logBox.Height = 160;
        _logBox.Multiline = true;
        _logBox.ReadOnly = true;
        _logBox.ScrollBars = ScrollBars.Vertical;
        _logBox.BackColor = Color.FromArgb(15, 17, 21);
        _logBox.ForeColor = Color.FromArgb(200, 205, 215);
        _logBox.Font = new Font("Consolas", 9f);
        _logBox.BorderStyle = BorderStyle.FixedSingle;
        _logBox.Visible = false;

        Controls.Add(_webView);
        Controls.Add(_logBox);
        Controls.Add(_strip);

        _pollTimer.Interval = 1500;
        _pollTimer.Tick += async (_, _) => await PollHealthAsync();
    }

    private static void StyleButton(Button button)
    {
        button.FlatStyle = FlatStyle.Flat;
        button.FlatAppearance.BorderColor = Color.FromArgb(38, 43, 53);
        button.BackColor = Color.FromArgb(23, 26, 33);
        button.ForeColor = Color.FromArgb(230, 233, 239);
        button.Height = 26;
        button.Width = 92;
        button.Margin = new Padding(4, 0, 0, 0);
        button.Cursor = Cursors.Hand;
    }

    private static Icon LoadAppIcon()
    {
        // Draw a small gateway glyph at runtime so no binary icon asset has
        // to be shipped or checked in.
        try
        {
            using var bitmap = new Bitmap(32, 32);
            using (var graphics = Graphics.FromImage(bitmap))
            {
                graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                graphics.Clear(Color.FromArgb(23, 26, 33));
                using var pen = new Pen(Color.FromArgb(88, 166, 255), 3f);
                using var dot = new SolidBrush(Color.FromArgb(63, 185, 80));
                graphics.DrawEllipse(pen, 6, 6, 20, 20);
                graphics.FillEllipse(dot, 12, 12, 8, 8);
            }
            return Icon.FromHandle(bitmap.GetHicon());
        }
        catch
        {
            return null;
        }
    }

    private async Task StartAsync()
    {
        try
        {
            _dataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "OpenCodeGateway");
            var runtimeDir = Path.Combine(_dataDir, "runtime");

            AddLog("Extracting runtime…");
            var extractor = PayloadExtractor.LoadEmbedded();
            var nodePath = extractor.EnsureExtracted(runtimeDir);
            AddLog($"Runtime ready: {nodePath}");

            _gateway = new GatewayProcess(nodePath, runtimeDir, Path.Combine(_dataDir, "data"));
            _gateway.Log += line => PostLog(line);
            _gateway.Exited += code => BeginInvoke(() => OnGatewayExited(code));
            _gateway.Start();
            AddLog($"Gateway started on {_gateway.BaseUrl}");

            using (var cts = new CancellationTokenSource(TimeSpan.FromSeconds(30)))
            {
                var ready = await _gateway.WaitUntilReadyAsync(TimeSpan.FromSeconds(30), cts.Token);
                if (!ready)
                {
                    SetStatus("پروکسی راه‌اندازی نشد", Color.FromArgb(210, 100, 100));
                    AddLog("Gateway did not become ready in 30s. See log above.");
                    ShowLog(true);
                    return;
                }
            }

            var version = await _gateway.ReadVersionAsync();
            Text = version != null ? $"OpenCode API Gateway {version}" : "OpenCode API Gateway";
            _currentUrl = _gateway.BaseUrl + "/";
            SetStatus("آماده", Color.FromArgb(63, 185, 80));
            _urlLabel.Text = _currentUrl;

            await InitializeWebViewAsync();
            _pollTimer.Start();
        }
        catch (Exception error)
        {
            SetStatus("خطا", Color.FromArgb(210, 100, 100));
            AddLog($"Startup failed: {error}");
            ShowLog(true);
            MessageBox.Show(this, error.Message, "OpenCode API Gateway", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private async Task InitializeWebViewAsync()
    {
        var userDataDir = Path.Combine(_dataDir, "webview");
        Directory.CreateDirectory(userDataDir);
        var environment = await CoreWebView2Environment.CreateAsync(null, userDataDir);
        await _webView.EnsureCoreWebView2Async(environment);

        var core = _webView.CoreWebView2;
        var origin = _gateway.BaseUrl;
        core.Settings.AreDevToolsEnabled = true;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = true;
        core.Settings.IsZoomControlEnabled = true;
        core.Settings.AreBrowserAcceleratorKeysEnabled = true;

        // The panel needs the clipboard for its copy buttons; everything else
        // the page could ask a browser for is denied — it is a local dashboard.
        core.PermissionRequested += (_, args) =>
        {
            args.Handled = true;
            args.State = args.PermissionKind == CoreWebView2PermissionKind.ClipboardRead
                ? CoreWebView2PermissionState.Allow
                : CoreWebView2PermissionState.Deny;
        };

        // Keep navigation inside the local gateway; external links open in the
        // user's browser so tokens/keys never leak into an embedded page.
        core.NavigationStarting += (_, args) =>
        {
            if (args.Uri.StartsWith(origin, StringComparison.OrdinalIgnoreCase)) return;
            args.Cancel = true;
            OpenExternal(args.Uri);
        };
        core.NewWindowRequested += (_, args) =>
        {
            args.Handled = true;
            OpenExternal(args.Uri);
        };

        core.DocumentTitleChanged += (_, _) =>
        {
            var title = core.DocumentTitle;
            if (!string.IsNullOrWhiteSpace(title)) Text = title;
        };

        _webView.Source = new Uri(_currentUrl);
    }

    private static void OpenExternal(string uri)
    {
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var parsed)) return;
        if (parsed.Scheme != Uri.UriSchemeHttp && parsed.Scheme != Uri.UriSchemeHttps) return;
        try { Process.Start(new ProcessStartInfo(parsed.AbsoluteUri) { UseShellExecute = true }); }
        catch { }
    }

    private async Task PollHealthAsync()
    {
        if (_gateway == null || _currentUrl == null) return;
        if (_gateway.IsRunning)
        {
            SetStatus("آماده", Color.FromArgb(63, 185, 80));
            return;
        }
        SetStatus("پروکسی متوقف شد", Color.FromArgb(210, 100, 100));
        _pollTimer.Stop();
        await Task.CompletedTask;
    }

    private void OnGatewayExited(int code)
    {
        _pollTimer.Stop();
        SetStatus($"پروکسی خارج شد (کد {code})", Color.FromArgb(210, 100, 100));
        AddLog($"Gateway process exited with code {code}.");
    }

    private void SetStatus(string text, Color color)
    {
        if (IsDisposed) return;
        _statusLabel.Text = text;
        _statusLabel.ForeColor = color;
    }

    private void PostLog(string line)
    {
        if (IsDisposed) return;
        try
        {
            BeginInvoke(() => AddLog(line));
        }
        catch (InvalidOperationException)
        {
            _pendingRuntimeLogs.Add(line);
        }
    }

    private void AddLog(string line)
    {
        if (IsDisposed) return;
        _logBuffer.AppendLine($"[{DateTime.Now:HH:mm:ss}] {line}");
        if (_logBuffer.Length > 64 * 1024)
        {
            _logBuffer.Remove(0, _logBuffer.Length - 48 * 1024);
        }
        _logBox.Text = _logBuffer.ToString();
        _logBox.SelectionStart = _logBox.TextLength;
        _logBox.ScrollToCaret();
    }

    private void ToggleLog() => ShowLog(!_logVisible);

    private void ShowLog(bool visible)
    {
        _logVisible = visible;
        _logBox.Visible = visible;
        _logButton.Text = visible ? "بستن لاگ" : "لاگ";
    }

    private async void OnFormClosing(object sender, FormClosingEventArgs e)
    {
        if (_closingHandled || _gateway == null) return;
        _closingHandled = true;
        e.Cancel = true;
        _pollTimer.Stop();
        Hide();
        SetStatus("در حال خاموش کردن…", Color.FromArgb(151, 160, 176));
        try { await _gateway.StopAsync(TimeSpan.FromSeconds(5)); } catch { }
        _gateway.Dispose();
        _gateway = null;
        Close();
    }
}
