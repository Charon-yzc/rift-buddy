using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Windows.Foundation;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

internal static class Program
{
    private const int MaxPngBytes = 16 * 1024 * 1024;
    private const int MaxBase64LineChars = 22 * 1024 * 1024;
    private const long MaxImagePixels = 16L * 1024L * 1024L;
    private const int StdinBufferSize = 65536;
    private const int WinRtTimeoutMs = 4000;
    private const int TrimBuilderCapacityThreshold = 2 * 1024 * 1024;

    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };

    private static readonly string[] PreferredChineseTags = new string[]
    {
        "zh-Hans-CN",
        "zh-CN",
        "zh-Hans",
        "zh-SG",
        "zh-Hant-TW",
        "zh-TW",
        "zh-HK"
    };

    private static bool IsChineseLanguageTag(string tag)
    {
        if (string.IsNullOrEmpty(tag)) return false;
        return tag.Equals("zh", StringComparison.OrdinalIgnoreCase)
            || tag.StartsWith("zh-", StringComparison.OrdinalIgnoreCase);
    }

    private static OcrEngine CreateChineseOcrEngine()
    {
        for (int i = 0; i < PreferredChineseTags.Length; i++)
        {
            try
            {
                var lang = new Language(PreferredChineseTags[i]);
                if (OcrEngine.IsLanguageSupported(lang))
                {
                    var candidate = OcrEngine.TryCreateFromLanguage(lang);
                    if (candidate != null) return candidate;
                }
            }
            catch { }
        }

        try
        {
            var available = OcrEngine.AvailableRecognizerLanguages;
            if (available != null)
            {
                Language fallbackChinese = null;
                foreach (var lang in available)
                {
                    if (lang == null) continue;
                    var tag = lang.LanguageTag ?? "";
                    if (tag.StartsWith("zh-Hans", StringComparison.OrdinalIgnoreCase)
                        || tag.Equals("zh-CN", StringComparison.OrdinalIgnoreCase))
                    {
                        var candidate = OcrEngine.TryCreateFromLanguage(lang);
                        if (candidate != null) return candidate;
                    }
                    if (fallbackChinese == null && IsChineseLanguageTag(tag))
                    {
                        fallbackChinese = lang;
                    }
                }
                if (fallbackChinese != null)
                {
                    var candidate = OcrEngine.TryCreateFromLanguage(fallbackChinese);
                    if (candidate != null) return candidate;
                }
            }
        }
        catch { }

        try
        {
            var profileEngine = OcrEngine.TryCreateFromUserProfileLanguages();
            if (profileEngine != null && profileEngine.RecognizerLanguage != null
                && IsChineseLanguageTag(profileEngine.RecognizerLanguage.LanguageTag))
            {
                return profileEngine;
            }
        }
        catch { }

        return null;
    }

    private static T AwaitOp<T>(IAsyncOperation<T> op)
    {
        using (var gate = new ManualResetEventSlim(false))
        {
            try
            {
                op.Completed = delegate
                {
                    try { gate.Set(); } catch { }
                };
                if (op.Status != AsyncStatus.Started)
                {
                    try { gate.Set(); } catch { }
                }
                if (!gate.Wait(WinRtTimeoutMs))
                {
                    try { op.Cancel(); } catch { }
                    throw new TimeoutException("WinRT async operation timed out");
                }
                if (op.Status == AsyncStatus.Error) throw op.ErrorCode ?? new Exception("WinRT async error");
                if (op.Status == AsyncStatus.Canceled) throw new OperationCanceledException();
                return op.GetResults();
            }
            finally
            {
                try { op.Close(); } catch { }
            }
        }
    }

    private sealed class BoundedLineReader
    {
        private readonly TextReader _reader;
        private readonly char[] _buf;
        private StringBuilder _sb;
        private int _pos;
        private int _len;

        public BoundedLineReader(TextReader reader, int bufferChars)
        {
            _reader = reader;
            _buf = new char[bufferChars];
            _sb = new StringBuilder(65536);
        }

        public string ReadLine(int maxChars, out bool overflow)
        {
            overflow = false;
            if (_sb.Capacity > TrimBuilderCapacityThreshold)
            {
                _sb = new StringBuilder(65536);
            }
            else
            {
                _sb.Length = 0;
            }
            bool sawAny = false;
            while (true)
            {
                if (_pos >= _len)
                {
                    _pos = 0;
                    _len = _reader.Read(_buf, 0, _buf.Length);
                    if (_len <= 0)
                    {
                        return sawAny ? (overflow ? string.Empty : _sb.ToString()) : null;
                    }
                }
                sawAny = true;
                int start = _pos;
                int nl = -1;
                for (int i = start; i < _len; i++)
                {
                    if (_buf[i] == '\n')
                    {
                        nl = i;
                        break;
                    }
                }
                int end = nl >= 0 ? nl : _len;
                _pos = nl >= 0 ? nl + 1 : _len;

                if (!overflow && end > start)
                {
                    int segStart = start;
                    for (int i = start; i < end; i++)
                    {
                        if (_buf[i] == '\r')
                        {
                            if (i > segStart && !AppendChecked(_buf, segStart, i - segStart, maxChars))
                            {
                                overflow = true;
                                break;
                            }
                            segStart = i + 1;
                        }
                    }
                    if (!overflow && end > segStart && !AppendChecked(_buf, segStart, end - segStart, maxChars))
                    {
                        overflow = true;
                    }
                }
                if (nl >= 0)
                {
                    return overflow ? string.Empty : _sb.ToString();
                }
            }
        }

        private bool AppendChecked(char[] buf, int index, int count, int maxChars)
        {
            if (_sb.Length + count > maxChars)
            {
                _sb.Length = 0;
                return false;
            }
            _sb.Append(buf, index, count);
            return true;
        }
    }

    [MTAThread]
    private static int Main()
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        var stdin = new StreamReader(Console.OpenStandardInput(StdinBufferSize), new UTF8Encoding(false), false, StdinBufferSize);
        var lineReader = new BoundedLineReader(stdin, StdinBufferSize);

        OcrEngine engine = CreateChineseOcrEngine();
        string languageTag = "";

        if (engine != null)
        {
            try { languageTag = engine.RecognizerLanguage.LanguageTag ?? ""; } catch { }
        }

        Console.Out.WriteLine("READY " + Json.Serialize(new Dictionary<string, object>
        {
            { "engine", engine != null },
            { "language", languageTag },
            { "gray8", true }
        }));
        Console.Out.Flush();

        string line;
        bool overflow;
        while ((line = lineReader.ReadLine(MaxBase64LineChars, out overflow)) != null)
        {
            var trimmed = line.Trim();
            if (!overflow && trimmed == "EXIT") break;

            var status = "empty";
            var rows = new List<Dictionary<string, object>>();

            if (engine == null)
            {
                status = "no_language_pack";
            }
            else if (overflow)
            {
                status = "decode_error";
            }
            else if (trimmed.Length > 0)
            {
                if (trimmed.StartsWith("GRAY8:", StringComparison.Ordinal))
                {
                    try
                    {
                        rows = RecognizeGray8Line(engine, trimmed);
                        status = rows.Count > 0 ? "ok" : "empty";
                    }
                    catch (TimeoutException)
                    {
                        status = "timeout";
                    }
                    catch
                    {
                        status = "decode_error";
                    }
                }
                else if (trimmed.StartsWith("B64:", StringComparison.Ordinal))
                {
                    byte[] bytes = null;
                    try
                    {
                        bytes = Convert.FromBase64String(trimmed.Substring(4));
                        if (bytes.Length == 0 || bytes.Length > MaxPngBytes)
                        {
                            bytes = null;
                            status = "decode_error";
                        }
                    }
                    catch
                    {
                        status = "decode_error";
                    }

                    if (bytes != null)
                    {
                        try
                        {
                            rows = RecognizeBytes(engine, bytes);
                            status = rows.Count > 0 ? "ok" : "empty";
                        }
                        catch (TimeoutException)
                        {
                            status = "timeout";
                        }
                        catch
                        {
                            status = "decode_error";
                        }
                    }
                }
                else
                {
                    status = "decode_error";
                }
            }

            Console.Out.WriteLine(Json.Serialize(new Dictionary<string, object>
            {
                { "status", status },
                { "rows", rows }
            }));
            Console.Out.Flush();
        }
        return 0;
    }

    private static void ValidateDimensions(uint wPx, uint hPx)
    {
        uint maxDim = OcrEngine.MaxImageDimension;
        if (wPx == 0 || hPx == 0 || wPx > maxDim || hPx > maxDim || ((long)wPx * (long)hPx) > MaxImagePixels)
        {
            throw new InvalidOperationException("Image dimensions exceed OCR limits");
        }
    }

    private static List<Dictionary<string, object>> RecognizeGray8Line(OcrEngine engine, string line)
    {
        // Format: GRAY8:<width>:<height>:<base64>
        int c1 = line.IndexOf(':', 6);
        if (c1 <= 6) throw new FormatException("Missing width");
        int c2 = line.IndexOf(':', c1 + 1);
        if (c2 <= c1 + 1 || c2 + 1 >= line.Length) throw new FormatException("Missing height or payload");

        uint wPx;
        uint hPx;
        if (!uint.TryParse(line.Substring(6, c1 - 6), out wPx) || !uint.TryParse(line.Substring(c1 + 1, c2 - c1 - 1), out hPx))
        {
            throw new FormatException("Invalid dimensions");
        }
        ValidateDimensions(wPx, hPx);

        long expectedBytes = (long)wPx * (long)hPx;
        if (expectedBytes <= 0 || expectedBytes > MaxPngBytes)
        {
            throw new InvalidOperationException("Gray8 buffer exceeds byte limit");
        }

        byte[] bytes = Convert.FromBase64String(line.Substring(c2 + 1));
        if (bytes.Length != (int)expectedBytes)
        {
            throw new InvalidOperationException("Gray8 payload length mismatch");
        }

        IBuffer buffer;
        using (var writer = new DataWriter())
        {
            writer.WriteBytes(bytes);
            buffer = writer.DetachBuffer();
        }

        using (var grayBmp = SoftwareBitmap.CreateCopyFromBuffer(buffer, BitmapPixelFormat.Gray8, (int)wPx, (int)hPx))
        {
            OcrResult result = null;
            try
            {
                result = AwaitOp(engine.RecognizeAsync(grayBmp));
            }
            catch (TimeoutException)
            {
                throw;
            }
            catch
            {
                using (var bgraBmp = SoftwareBitmap.Convert(grayBmp, BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied))
                {
                    result = AwaitOp(engine.RecognizeAsync(bgraBmp));
                }
            }
            return ExtractRows(result);
        }
    }

    private static List<Dictionary<string, object>> RecognizeBytes(OcrEngine engine, byte[] bytes)
    {
        using (var stream = new InMemoryRandomAccessStream())
        {
            using (var writer = new DataWriter(stream))
            {
                writer.WriteBytes(bytes);
                AwaitOp<uint>(writer.StoreAsync());
                writer.DetachStream();
            }
            stream.Seek(0);
            var decoder = AwaitOp(BitmapDecoder.CreateAsync(stream));
            ValidateDimensions(decoder.PixelWidth, decoder.PixelHeight);
            using (var bmp = AwaitOp(decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied)))
            {
                var result = AwaitOp(engine.RecognizeAsync(bmp));
                return ExtractRows(result);
            }
        }
    }

    private static List<Dictionary<string, object>> ExtractRows(OcrResult result)
    {
        var rows = new List<Dictionary<string, object>>();
        if (result == null || result.Lines == null) return rows;

        foreach (var ocrLine in result.Lines)
        {
            var words = ocrLine.Words;
            if (words == null || words.Count == 0) continue;

            var segText = new StringBuilder();
            double minX = 999999.0, minY = 999999.0, maxX = 0.0, maxY = 0.0, segH = 0.0;
            double? prevRight = null;

            foreach (var w in words)
            {
                var r = w.BoundingRect;
                double gap = prevRight.HasValue ? r.X - prevRight.Value : 0.0;
                double splitAt = Math.Max(segH * 2.2, 48.0);

                if (segText.Length > 0 && gap > splitAt)
                {
                    EmitSegment(rows, segText, minX, minY, maxX, maxY);
                    segText.Clear();
                    minX = 999999.0; minY = 999999.0; maxX = 0.0; maxY = 0.0; segH = 0.0;
                }

                var wordText = w.Text ?? "";
                for (int i = 0; i < wordText.Length; i++)
                {
                    if (!char.IsWhiteSpace(wordText[i])) segText.Append(wordText[i]);
                }
                if (r.X < minX) minX = r.X;
                if (r.Y < minY) minY = r.Y;
                if (r.X + r.Width > maxX) maxX = r.X + r.Width;
                if (r.Y + r.Height > maxY) maxY = r.Y + r.Height;
                if (r.Height > segH) segH = r.Height;
                prevRight = r.X + r.Width;
            }

            if (segText.Length > 0)
            {
                EmitSegment(rows, segText, minX, minY, maxX, maxY);
            }
        }
        return rows;
    }

    private static void EmitSegment(List<Dictionary<string, object>> rows, StringBuilder text, double minX, double minY, double maxX, double maxY)
    {
        if (maxX <= minX || maxY <= minY) return;
        var clean = text.ToString().Trim();
        if (clean.Length == 0) return;
        rows.Add(new Dictionary<string, object>
        {
            { "text", clean },
            { "x", Math.Round(minX, 1) },
            { "y", Math.Round(minY, 1) },
            { "width", Math.Round(maxX - minX, 1) },
            { "height", Math.Round(maxY - minY, 1) }
        });
    }
}
