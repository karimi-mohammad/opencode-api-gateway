using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace OpenCodeGateway;

internal sealed class PayloadFile
{
    public long Size { get; set; }
    public long Offset { get; set; }
    public long Length { get; set; }
}

internal sealed class PayloadHeader
{
    public string Id { get; set; }
    public string Node { get; set; }
    public Dictionary<string, PayloadFile> Files { get; set; }
}

/// <summary>
/// Opens the payload container embedded in this exe (<c>payload.bin</c>) and
/// extracts it on first launch to the app's data directory.
///
/// Container layout (written by scripts/build-desktop.js):
///   magic "OCGW1\0" | uint32 LE header length | UTF-8 JSON header | gzip blobs
/// </summary>
internal sealed class PayloadExtractor
{
    private const string ResourceName = "payload.bin";
    private static readonly byte[] Magic = { (byte)'O', (byte)'C', (byte)'G', (byte)'W', (byte)'1', 0 };

    public PayloadHeader Header { get; }
    private readonly byte[] _bytes;
    private readonly int _blobsStart;

    private PayloadExtractor(PayloadHeader header, byte[] bytes, int blobsStart)
    {
        Header = header;
        _bytes = bytes;
        _blobsStart = blobsStart;
    }

    public static PayloadExtractor LoadEmbedded()
    {
        using var stream = typeof(PayloadExtractor).Assembly.GetManifestResourceStream(ResourceName)
            ?? throw new InvalidOperationException(
                "The embedded desktop payload (payload.bin) is missing. Build with `npm run desktop:build`.");
        using var memory = new MemoryStream();
        stream.CopyTo(memory);
        return Parse(memory.ToArray());
    }

    public static PayloadExtractor Parse(byte[] bytes)
    {
        if (bytes.Length < 10 || !bytes.AsSpan(0, Magic.Length).SequenceEqual(Magic))
        {
            throw new InvalidOperationException("The desktop payload is corrupt (bad magic header).");
        }

        var headerLength = BitConverter.ToUInt32(bytes, 6);
        var headerEnd = 10 + (int)headerLength;
        if (headerEnd > bytes.Length)
        {
            throw new InvalidOperationException("The desktop payload is corrupt (truncated header).");
        }

        var header = JsonSerializer.Deserialize<PayloadHeader>(
            Encoding.UTF8.GetString(bytes, 10, (int)headerLength),
            new JsonSerializerOptions { PropertyNameCaseInsensitive = true })
            ?? throw new InvalidOperationException("The desktop payload is corrupt (empty header).");
        return new PayloadExtractor(header, bytes, headerEnd);
    }

    /// <summary>
    /// Extracts every payload file into <paramref name="targetDir"/> unless an
    /// extraction with the same id marker already exists. Returns the path of
    /// the extracted Node executable.
    /// </summary>
    public string EnsureExtracted(string targetDir)
    {
        var marker = Path.Combine(targetDir, ".payload-id");
        var nodePath = Path.Combine(targetDir, Header.Node);

        if (File.Exists(marker) && File.Exists(nodePath)
            && string.Equals(File.ReadAllText(marker).Trim(), Header.Id, StringComparison.Ordinal))
        {
            return nodePath;
        }

        // A stale or interrupted extraction is replaced wholesale.
        if (Directory.Exists(targetDir))
        {
            try { Directory.Delete(targetDir, recursive: true); }
            catch (IOException) { /* files still in use; overwrite below */ }
            catch (UnauthorizedAccessException) { }
        }
        Directory.CreateDirectory(targetDir);

        var root = Path.GetFullPath(targetDir) + Path.DirectorySeparatorChar;
        foreach (var pair in Header.Files)
        {
            var destination = Path.GetFullPath(Path.Combine(targetDir, pair.Key.Replace('/', Path.DirectorySeparatorChar)));
            if (!destination.StartsWith(root, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException($"Refusing to extract outside the payload directory: {pair.Key}");
            }
            Directory.CreateDirectory(Path.GetDirectoryName(destination)!);

            var entry = pair.Value;
            if (entry.Offset < 0 || entry.Length < 0 || _blobsStart + entry.Offset + entry.Length > _bytes.Length)
            {
                throw new InvalidOperationException($"The desktop payload is corrupt (file out of range: {pair.Key}).");
            }

            using var compressed = new MemoryStream(_bytes, _blobsStart + (int)entry.Offset, (int)entry.Length, writable: false);
            using var gzip = new System.IO.Compression.GZipStream(compressed, System.IO.Compression.CompressionMode.Decompress);
            using var output = File.Create(destination);
            gzip.CopyTo(output);
        }

        File.WriteAllText(marker, Header.Id);
        return nodePath;
    }

    /// <summary>SHA-256 of a file, used only for diagnostics/tests.</summary>
    public static string Sha256(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
    }
}
