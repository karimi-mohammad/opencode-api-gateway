using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

namespace OpenCodeGateway;

/// <summary>
/// Starts the bundled Node runtime with proxy.js and tracks its lifecycle.
/// </summary>
internal sealed class GatewayProcess : IDisposable
{
    private readonly string _nodePath;
    private readonly string _gatewayDir;
    private readonly string _dataDir;
    private Process _process;

    public int Port { get; private set; }
    public string BaseUrl => $"http://127.0.0.1:{Port}";
    public string Token { get; }
    public bool IsRunning => _process is { HasExited: false };

    public event Action<int> Exited;

    public GatewayProcess(string nodePath, string gatewayDir, string dataDir)
    {
        _nodePath = nodePath;
        _gatewayDir = gatewayDir;
        _dataDir = dataDir;
        Token = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(24)).ToLowerInvariant();
    }

    /// <summary>
    /// Pick the preferred port (3001, matching `npm start`) if it is free, else
    /// the first free loopback port above it. A running gateway holds its port,
    /// so a second instance lands on the next one instead of fighting for it.
    /// </summary>
    public static int FindFreePort(int preferred = 3001)
    {
        for (var port = preferred; port < preferred + 200; port++)
        {
            if (IsPortFree(port)) return port;
        }
        using var probe = new TcpListener(IPAddress.Loopback, 0);
        probe.Start();
        var chosen = ((IPEndPoint)probe.LocalEndpoint).Port;
        probe.Stop();
        return chosen;
    }

    private static bool IsPortFree(int port)
    {
        try
        {
            using var probe = new TcpListener(IPAddress.Loopback, port);
            probe.Start();
            probe.Stop();
            return true;
        }
        catch (SocketException)
        {
            return false;
        }
    }

    public void Start()
    {
        Port = FindFreePort();
        var startInfo = new ProcessStartInfo
        {
            FileName = _nodePath,
            WorkingDirectory = _gatewayDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        startInfo.ArgumentList.Add(Path.Combine(_gatewayDir, "proxy.js"));

        // The host owns the user's config: point the proxy at its data dir and
        // keep its console output in the sidebar log instead of nowhere.
        startInfo.Environment["PORT"] = Port.ToString();
        startInfo.Environment["HOST"] = "127.0.0.1";
        startInfo.Environment["CCOP_DATA_DIR"] = _dataDir;
        startInfo.Environment["CCOP_LOG_DIR"] = Path.Combine(_dataDir, "logs");
        startInfo.Environment["CCOP_SHUTDOWN_TOKEN"] = Token;
        // The desktop window is the console; do not double-log there.
        startInfo.Environment["CCOP_CONSOLE_LOG"] = "0";

        _process = new Process { StartInfo = startInfo };
        _process.OutputDataReceived += (_, e) => { if (e.Data != null) OnLog(e.Data); };
        _process.ErrorDataReceived += (_, e) => { if (e.Data != null) OnLog(e.Data); };
        _process.Exited += (_, _) =>
        {
            var code = -1;
            try { code = _process.ExitCode; } catch { }
            Exited?.Invoke(code);
        };
        _process.EnableRaisingEvents = true;
        if (!_process.Start()) throw new InvalidOperationException("Could not start the bundled Node runtime.");
        _process.BeginOutputReadLine();
        _process.BeginErrorReadLine();
    }

    public event Action<string> Log;

    private void OnLog(string line) => Log?.Invoke(line);

    /// <summary>Wait until /health answers 200, or return false on timeout/exit.</summary>
    public async Task<bool> WaitUntilReadyAsync(TimeSpan timeout, CancellationToken cancellationToken = default)
    {
        using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(2) };
        var deadline = DateTime.UtcNow + timeout;
        while (DateTime.UtcNow < deadline && !cancellationToken.IsCancellationRequested)
        {
            if (!IsRunning) return false;
            try
            {
                using var response = await client.GetAsync($"{BaseUrl}/health", cancellationToken).ConfigureAwait(false);
                if (response.IsSuccessStatusCode) return true;
            }
            catch
            {
                // Not up yet.
            }
            await Task.Delay(150, cancellationToken).ConfigureAwait(false);
        }
        return false;
    }

    /// <summary>
    /// Ask the proxy to exit cleanly (flushes the usage ledger, stops the HTTP
    /// server). Falls back to killing the process tree if it does not stop in
    /// time. Safe to call more than once.
    /// </summary>
    public async Task StopAsync(TimeSpan timeout = default)
    {
        if (timeout == default) timeout = TimeSpan.FromSeconds(5);
        var process = _process;
        if (process == null) return;
        if (process.HasExited) return;

        try
        {
            using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(2) };
            using var body = new StringContent("{}", Encoding.UTF8, "application/json");
            using var request = new HttpRequestMessage(HttpMethod.Post, $"{BaseUrl}/api/shutdown") { Content = body };
            request.Headers.Add("X-Shutdown-Token", Token);
            await client.SendAsync(request).ConfigureAwait(false);
        }
        catch
        {
            // Endpoint unreachable: fall through to a hard stop.
        }

        try
        {
            if (await Task.Run(() => process.WaitForExit((int)timeout.TotalMilliseconds)).ConfigureAwait(false)) return;
        }
        catch { }

        try { process.Kill(entireProcessTree: true); } catch { }
    }

    public void Dispose()
    {
        try
        {
            if (_process is { HasExited: false }) _process.Kill(entireProcessTree: true);
        }
        catch { }
        _process?.Dispose();
        _process = null;
    }

    /// <summary>Read the version reported by the running gateway (for the title bar).</summary>
    public async Task<string> ReadVersionAsync(CancellationToken cancellationToken = default)
    {
        try
        {
            using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(3) };
            var text = await client.GetStringAsync($"{BaseUrl}/health", cancellationToken).ConfigureAwait(false);
            using var doc = JsonDocument.Parse(text);
            return doc.RootElement.TryGetProperty("version", out var version) ? version.GetString() : null;
        }
        catch
        {
            return null;
        }
    }
}
