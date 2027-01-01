// Choronai Print Agent - tiny localhost ESC/POS bridge for thermal printers.
// Listens only on 127.0.0.1; the web app rasterizes slips and posts raw
// ESC/POS bytes so the printer cuts right after the slip (no blank tail).
using System;
using System.Collections.Generic;
using System.Drawing.Printing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

class PrintAgent
{
    const string Version = "1.1.0";

    class Config
    {
        public string printer = "XP-80C(copy2)";
        public int port = 9123;
        public string[] allowedOrigins = new string[]
        {
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "https://choronai.cc",
            "https://www.choronai.cc"
        };
    }

    static string baseDir;
    static Config config;
    static readonly object configLock = new object();
    static readonly JavaScriptSerializer json = new JavaScriptSerializer();
    static readonly object logLock = new object();
    static readonly object seenLock = new object();
    static readonly Queue<string> seenQueue = new Queue<string>();
    static readonly HashSet<string> seenSet = new HashSet<string>();

    static void Main()
    {
        bool created;
        using (Mutex mutex = new Mutex(true, "Local\\ChoronaiPrintAgent", out created))
        {
            if (!created) return;
            try
            {
                baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
                config = LoadConfig();
                Log("agent " + Version + " starting on 127.0.0.1:" + config.port + " printer=" + config.printer);
                RunServer();
            }
            catch (Exception ex)
            {
                Log("fatal: " + ex);
            }
        }
    }

    static Config LoadConfig()
    {
        string path = Path.Combine(baseDir, "print-agent.json");
        try
        {
            if (File.Exists(path))
            {
                Config loaded = json.Deserialize<Config>(File.ReadAllText(path, Encoding.UTF8));
                if (loaded != null)
                {
                    if (string.IsNullOrEmpty(loaded.printer)) loaded.printer = DefaultPrinterName();
                    if (loaded.port <= 0 || loaded.port > 65535) loaded.port = 9123;
                    if (loaded.allowedOrigins == null) loaded.allowedOrigins = new string[0];
                    return loaded;
                }
            }
            Config defaults = new Config();
            try { File.WriteAllText(path, json.Serialize(defaults), Encoding.UTF8); } catch { }
            return defaults;
        }
        catch
        {
            return new Config();
        }
    }

    static string ConfiguredPrinter()
    {
        lock (configLock) { return config.printer; }
    }

    static List<string> InstalledNames()
    {
        List<string> names = new List<string>();
        try
        {
            foreach (string name in PrinterSettings.InstalledPrinters) names.Add(name);
        }
        catch { }
        return names;
    }

    // Windows renames a re-added queue ("XP-80C (copy 2)" -> "XP-80C(copy2)"),
    // so compare queues ignoring spaces, dashes and brackets.
    static string Normalize(string value)
    {
        if (value == null) return "";
        StringBuilder sb = new StringBuilder();
        foreach (char c in value.ToLowerInvariant())
            if (char.IsLetterOrDigit(c)) sb.Append(c);
        return sb.ToString();
    }

    static string DefaultPrinterName()
    {
        try { return new PrinterSettings().PrinterName; }
        catch { return null; }
    }

    // The queue to use now: the configured name, else the same queue under its
    // new name, else the Windows default. "how" tells the UI which one won.
    static string ResolvePrinter(out string how)
    {
        string configured = ConfiguredPrinter();
        List<string> installed = InstalledNames();
        if (installed.Count == 0)
        {
            how = "unknown";
            return configured;
        }
        foreach (string name in installed)
            if (string.Equals(name, configured, StringComparison.OrdinalIgnoreCase))
            {
                how = "configured";
                return name;
            }
        string want = Normalize(configured);
        if (want.Length > 0)
            foreach (string name in installed)
                if (Normalize(name) == want)
                {
                    how = "renamed";
                    return name;
                }
        string fallback = DefaultPrinterName();
        if (!string.IsNullOrEmpty(fallback))
        {
            how = "default";
            return fallback;
        }
        how = "missing";
        return configured;
    }

    static void RunServer()
    {
        TcpListener listener = new TcpListener(IPAddress.Loopback, config.port);
        listener.Start();
        while (true)
        {
            TcpClient client = null;
            try
            {
                client = listener.AcceptTcpClient();
                TcpClient captured = client;
                ThreadPool.QueueUserWorkItem(delegate(object state) { HandleClient(captured); });
            }
            catch (Exception ex)
            {
                Log("accept error: " + ex.Message);
            }
        }
    }

    static void HandleClient(TcpClient client)
    {
        using (client)
        {
            try
            {
                client.ReceiveTimeout = 5000;
                client.SendTimeout = 5000;
                NetworkStream ns = client.GetStream();
                string requestLine;
                Dictionary<string, string> headers;
                byte[] body;
                if (!ReadRequest(ns, out requestLine, out headers, out body))
                {
                    Respond(ns, 400, "Bad Request", JsonError("Bad request"), null, false);
                    return;
                }
                string[] parts = requestLine.Split(' ');
                if (parts.Length < 2)
                {
                    Respond(ns, 400, "Bad Request", JsonError("Bad request"), null, false);
                    return;
                }
                string method = parts[0].ToUpperInvariant();
                string path = parts[1].Split('?')[0];
                string origin;
                headers.TryGetValue("origin", out origin);
                bool privateNetwork = false;
                string pna;
                if (headers.TryGetValue("access-control-request-private-network", out pna) && pna.Trim().ToLowerInvariant() == "true")
                    privateNetwork = true;

                if (!string.IsNullOrEmpty(origin) && !OriginAllowed(origin))
                {
                    Respond(ns, 403, "Forbidden", JsonError("Origin not allowed"), null, false);
                    return;
                }

                if (method == "OPTIONS")
                {
                    Respond(ns, 204, "No Content", "", origin, privateNetwork);
                    return;
                }

                if (method == "GET" && path == "/health")
                {
                    string how;
                    string resolved = ResolvePrinter(out how);
                    Dictionary<string, object> health = new Dictionary<string, object>();
                    health["ok"] = true;
                    health["version"] = Version;
                    health["printer"] = resolved;
                    health["configured"] = ConfiguredPrinter();
                    health["resolved"] = resolved;
                    health["resolvedVia"] = how;
                    health["defaultPrinter"] = DefaultPrinterName();
                    health["widthDots"] = 576;
                    health["paperWidthMm"] = 80;
                    health["printableMm"] = 72;
                    health["port"] = config.port;
                    Respond(ns, 200, "OK", json.Serialize(health), origin, privateNetwork);
                    return;
                }

                if (method == "GET" && path == "/printers")
                {
                    string how;
                    Dictionary<string, object> result = new Dictionary<string, object>();
                    result["ok"] = true;
                    result["printers"] = PrinterDetails();
                    result["configured"] = ConfiguredPrinter();
                    result["resolved"] = ResolvePrinter(out how);
                    result["resolvedVia"] = how;
                    result["defaultPrinter"] = DefaultPrinterName();
                    Respond(ns, 200, "OK", json.Serialize(result), origin, privateNetwork);
                    return;
                }

                if (method == "POST" && path == "/printer")
                {
                    HandleSetPrinter(ns, body, origin, privateNetwork);
                    return;
                }

                if (method == "POST" && path == "/print")
                {
                    HandlePrint(ns, body, origin, privateNetwork);
                    return;
                }

                Respond(ns, 404, "Not Found", JsonError("Not found"), origin, privateNetwork);
            }
            catch (Exception ex)
            {
                Log("client error: " + ex.Message);
            }
        }
    }

    static void HandlePrint(NetworkStream ns, byte[] body, string origin, bool privateNetwork)
    {
        Dictionary<string, object> payload = null;
        try
        {
            string text = Encoding.UTF8.GetString(body);
            payload = json.Deserialize<Dictionary<string, object>>(text);
        }
        catch { }
        if (payload == null)
        {
            Respond(ns, 400, "Bad Request", JsonError("Invalid JSON"), origin, privateNetwork);
            return;
        }

        string jobId = payload.ContainsKey("jobId") && payload["jobId"] != null ? Convert.ToString(payload["jobId"]) : Guid.NewGuid().ToString("N");
        string data = payload.ContainsKey("data") && payload["data"] != null ? Convert.ToString(payload["data"]) : null;
        if (string.IsNullOrEmpty(data))
        {
            Respond(ns, 400, "Bad Request", JsonError("Missing data"), origin, privateNetwork);
            return;
        }

        byte[] bytes;
        try { bytes = Convert.FromBase64String(data); }
        catch
        {
            Respond(ns, 400, "Bad Request", JsonError("Invalid base64 data"), origin, privateNetwork);
            return;
        }
        if (bytes.Length < 2 || bytes.Length > 1500000)
        {
            Respond(ns, 400, "Bad Request", JsonError("Data size out of range"), origin, privateNetwork);
            return;
        }

        if (!string.IsNullOrEmpty(jobId))
        {
            lock (seenLock)
            {
                if (seenSet.Contains(jobId))
                {
                    Dictionary<string, object> dup = new Dictionary<string, object>();
                    dup["ok"] = true;
                    dup["duplicate"] = true;
                    dup["jobId"] = jobId;
                    Respond(ns, 200, "OK", json.Serialize(dup), origin, privateNetwork);
                    return;
                }
                seenSet.Add(jobId);
                seenQueue.Enqueue(jobId);
                while (seenQueue.Count > 200)
                    seenSet.Remove(seenQueue.Dequeue());
            }
        }

        string how;
        string resolved = ResolvePrinter(out how);
        List<string> candidates = new List<string>();
        candidates.Add(resolved);
        string defaultPrinter = DefaultPrinterName();
        if (!string.IsNullOrEmpty(defaultPrinter) && !string.Equals(defaultPrinter, resolved, StringComparison.OrdinalIgnoreCase))
            candidates.Add(defaultPrinter);

        string error = null;
        string used = null;
        foreach (string candidate in candidates)
        {
            string attempt;
            if (SendRaw(candidate, bytes, out attempt))
            {
                used = candidate;
                error = null;
                break;
            }
            error = candidate + ": " + attempt;
        }
        if (used == null)
        {
            lock (seenLock) { seenSet.Remove(jobId); }
            Log("print failed job=" + jobId + " tried=" + string.Join(" | ", candidates) + " error=" + error);
            Dictionary<string, object> fail = new Dictionary<string, object>();
            fail["ok"] = false;
            fail["error"] = error;
            fail["printers"] = InstalledNames();
            Respond(ns, 500, "Internal Server Error", json.Serialize(fail), origin, privateNetwork);
            return;
        }

        Log("print ok job=" + jobId + " bytes=" + bytes.Length + " printer=" + used + " via=" + (string.Equals(used, resolved, StringComparison.OrdinalIgnoreCase) ? how : "default-fallback"));
        Dictionary<string, object> ok = new Dictionary<string, object>();
        ok["ok"] = true;
        ok["duplicate"] = false;
        ok["jobId"] = jobId;
        ok["bytes"] = bytes.Length;
        ok["printer"] = used;
        ok["resolvedVia"] = how;
        Respond(ns, 200, "OK", json.Serialize(ok), origin, privateNetwork);
    }

    // Remember the queue the shop picked, so a renamed queue is fixed from the
    // browser instead of by editing print-agent.json by hand.
    static void HandleSetPrinter(NetworkStream ns, byte[] body, string origin, bool privateNetwork)
    {
        Dictionary<string, object> payload = null;
        try
        {
            payload = json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(body));
        }
        catch { }
        string wanted = payload != null && payload.ContainsKey("name") && payload["name"] != null
            ? Convert.ToString(payload["name"]).Trim() : "";
        if (wanted.Length == 0)
        {
            Respond(ns, 400, "Bad Request", JsonError("Missing printer name"), origin, privateNetwork);
            return;
        }
        string match = null;
        foreach (string name in InstalledNames())
        {
            if (string.Equals(name, wanted, StringComparison.OrdinalIgnoreCase) || Normalize(name) == Normalize(wanted))
            {
                match = name;
                break;
            }
        }
        if (match == null)
        {
            Respond(ns, 400, "Bad Request", JsonError("No such printer on this PC"), origin, privateNetwork);
            return;
        }
        lock (configLock) { config.printer = match; }
        try
        {
            File.WriteAllText(Path.Combine(baseDir, "print-agent.json"), json.Serialize(config), Encoding.UTF8);
        }
        catch (Exception ex)
        {
            Log("config save failed: " + ex.Message);
        }
        Log("printer set to " + match);
        Dictionary<string, object> result = new Dictionary<string, object>();
        result["ok"] = true;
        result["printer"] = match;
        Respond(ns, 200, "OK", json.Serialize(result), origin, privateNetwork);
    }

    // Queue names plus why a job would fail: offline or pending-deletion
    // queues accept OpenPrinter but die at StartDocPrinter.
    static List<Dictionary<string, object>> PrinterDetails()
    {
        List<Dictionary<string, object>> rows = new List<Dictionary<string, object>>();
        string defaultPrinter = DefaultPrinterName();
        try
        {
            int needed, count;
            if (!EnumPrinters(PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS, IntPtr.Zero, 2, IntPtr.Zero, 0, out needed, out count) && needed <= 0)
                throw new Exception("EnumPrinters size probe failed");
            IntPtr buffer = Marshal.AllocHGlobal(needed);
            try
            {
                if (!EnumPrinters(PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS, IntPtr.Zero, 2, buffer, needed, out needed, out count))
                    throw new Exception("EnumPrinters failed");
                int size = Marshal.SizeOf(typeof(PRINTER_INFO_2));
                for (int i = 0; i < count; i++)
                {
                    PRINTER_INFO_2 info = (PRINTER_INFO_2)Marshal.PtrToStructure(IntPtr.Add(buffer, i * size), typeof(PRINTER_INFO_2));
                    if (string.IsNullOrEmpty(info.pPrinterName)) continue;
                    Dictionary<string, object> row = new Dictionary<string, object>();
                    row["name"] = info.pPrinterName;
                    row["port"] = info.pPortName ?? "";
                    row["offline"] = (info.Attributes & PRINTER_ATTRIBUTE_WORK_OFFLINE) != 0;
                    row["pendingDelete"] = (info.Attributes & PRINTER_ATTRIBUTE_PENDING_DELETION) != 0;
                    row["isDefault"] = string.Equals(info.pPrinterName, defaultPrinter, StringComparison.OrdinalIgnoreCase);
                    rows.Add(row);
                }
            }
            finally { Marshal.FreeHGlobal(buffer); }
        }
        catch (Exception ex)
        {
            Log("printer details failed: " + ex.Message);
            rows.Clear();
        }
        if (rows.Count == 0)
        {
            foreach (string name in InstalledNames())
            {
                Dictionary<string, object> row = new Dictionary<string, object>();
                row["name"] = name;
                row["port"] = "";
                row["offline"] = false;
                row["pendingDelete"] = false;
                row["isDefault"] = string.Equals(name, defaultPrinter, StringComparison.OrdinalIgnoreCase);
                rows.Add(row);
            }
        }
        return rows;
    }

    static bool OriginAllowed(string origin)
    {
        string value = origin.Trim();
        Uri uri;
        if (!Uri.TryCreate(value, UriKind.Absolute, out uri)) return false;
        if (uri.Scheme != "http" && uri.Scheme != "https") return false;
        string host = uri.Host.ToLowerInvariant();
        if (host == "localhost" || host == "127.0.0.1") return true;
        foreach (string pattern in config.allowedOrigins)
        {
            if (string.IsNullOrEmpty(pattern)) continue;
            if (string.Equals(pattern, value, StringComparison.OrdinalIgnoreCase)) return true;
            if (pattern.StartsWith("*.", StringComparison.Ordinal))
            {
                string suffix = pattern.Substring(1).ToLowerInvariant();
                if (uri.Host.ToLowerInvariant().EndsWith(suffix)) return true;
            }
        }
        return false;
    }

    static bool ReadRequest(NetworkStream ns, out string requestLine, out Dictionary<string, string> headers, out byte[] body)
    {
        requestLine = null;
        headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        body = new byte[0];
        MemoryStream buffer = new MemoryStream();
        byte[] chunk = new byte[4096];
        int headerEnd = -1;
        byte[] all;
        while (headerEnd < 0 && buffer.Length < 131072)
        {
            int n = ns.Read(chunk, 0, chunk.Length);
            if (n <= 0) break;
            buffer.Write(chunk, 0, n);
            all = buffer.ToArray();
            headerEnd = FindHeaderEnd(all);
        }
        all = buffer.ToArray();
        if (headerEnd < 0) return false;
        string head = Encoding.ASCII.GetString(all, 0, headerEnd);
        string[] lines = head.Split(new string[] { "\r\n" }, StringSplitOptions.None);
        if (lines.Length == 0) return false;
        requestLine = lines[0];
        for (int i = 1; i < lines.Length; i++)
        {
            int colon = lines[i].IndexOf(':');
            if (colon <= 0) continue;
            headers[lines[i].Substring(0, colon).Trim().ToLowerInvariant()] = lines[i].Substring(colon + 1).Trim();
        }
        int contentLength = 0;
        string cl;
        if (headers.TryGetValue("content-length", out cl))
            int.TryParse(cl, out contentLength);
        if (contentLength < 0 || contentLength > 2000000) return false;
        int bodyStart = headerEnd + 4;
        int have = all.Length - bodyStart;
        body = new byte[contentLength];
        int copied = Math.Min(have, contentLength);
        if (copied > 0) Buffer.BlockCopy(all, bodyStart, body, 0, copied);
        int read = copied;
        while (read < contentLength)
        {
            int n = ns.Read(body, read, contentLength - read);
            if (n <= 0) break;
            read += n;
        }
        return read == contentLength;
    }

    static int FindHeaderEnd(byte[] data)
    {
        for (int i = 0; i + 3 < data.Length; i++)
        {
            if (data[i] == 13 && data[i + 1] == 10 && data[i + 2] == 13 && data[i + 3] == 10)
                return i;
        }
        return -1;
    }

    static string JsonError(string message)
    {
        Dictionary<string, object> err = new Dictionary<string, object>();
        err["ok"] = false;
        err["error"] = message;
        return json.Serialize(err);
    }

    static void Respond(NetworkStream ns, int status, string statusText, string jsonBody, string origin, bool allowPrivate)
    {
        byte[] body = Encoding.UTF8.GetBytes(jsonBody ?? "");
        StringBuilder sb = new StringBuilder();
        sb.Append("HTTP/1.1 ").Append(status).Append(' ').Append(statusText).Append("\r\n");
        sb.Append("Content-Type: application/json; charset=utf-8\r\n");
        sb.Append("Content-Length: ").Append(body.Length).Append("\r\n");
        sb.Append("Connection: close\r\n");
        sb.Append("Cache-Control: no-store\r\n");
        sb.Append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n");
        sb.Append("Access-Control-Allow-Headers: Content-Type\r\n");
        sb.Append("Access-Control-Max-Age: 600\r\n");
        if (!string.IsNullOrEmpty(origin))
        {
            sb.Append("Access-Control-Allow-Origin: ").Append(origin).Append("\r\n");
            sb.Append("Vary: Origin\r\n");
        }
        if (allowPrivate) sb.Append("Access-Control-Allow-Private-Network: true\r\n");
        sb.Append("\r\n");
        byte[] head = Encoding.ASCII.GetBytes(sb.ToString());
        ns.Write(head, 0, head.Length);
        if (body.Length > 0) ns.Write(body, 0, body.Length);
        ns.Flush();
    }

    static void Log(string message)
    {
        try
        {
            lock (logLock)
            {
                File.AppendAllText(Path.Combine(baseDir, "print-agent.log"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + message + Environment.NewLine, Encoding.UTF8);
            }
        }
        catch { }
    }

    const int PRINTER_ENUM_LOCAL = 0x2;
    const int PRINTER_ENUM_CONNECTIONS = 0x4;
    const uint PRINTER_ATTRIBUTE_WORK_OFFLINE = 0x400;
    const uint PRINTER_ATTRIBUTE_PENDING_DELETION = 0x100000;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct PRINTER_INFO_2
    {
        public string pServerName;
        public string pPrinterName;
        public string pShareName;
        public string pPortName;
        public string pDriverName;
        public string pComment;
        public string pLocation;
        public IntPtr pDevMode;
        public string pSepFile;
        public string pPrintProcessor;
        public string pDatatype;
        public string pParameters;
        public IntPtr pSecurityDescriptor;
        public uint Attributes;
        public uint Priority;
        public uint DefaultPriority;
        public uint StartTime;
        public uint UntilTime;
        public uint Status;
        public uint cJobs;
        public uint AveragePPM;
    }

    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool EnumPrinters(int flags, IntPtr name, int level, IntPtr pPrinterEnum, int cbBuf, out int pcbNeeded, out int pcReturned);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct DOC_INFO_1
    {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDatatype;
    }

    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool OpenPrinter(string pPrinterName, out IntPtr hPrinter, IntPtr pDefault);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool StartDocPrinter(IntPtr hPrinter, int level, ref DOC_INFO_1 pDocInfo);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool EndDocPrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool StartPagePrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool EndPagePrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, int dwCount, out int dwWritten);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool ClosePrinter(IntPtr hPrinter);

    static bool SendRaw(string printerName, byte[] data, out string error)
    {
        error = null;
        IntPtr hPrinter = IntPtr.Zero;
        if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero))
        {
            error = "Cannot open printer '" + printerName + "' (Win32 " + Marshal.GetLastWin32Error() + ")";
            return false;
        }
        try
        {
            DOC_INFO_1 doc = new DOC_INFO_1();
            doc.pDocName = "Choronai Receipt";
            doc.pOutputFile = null;
            doc.pDatatype = "RAW";
            if (!StartDocPrinter(hPrinter, 1, ref doc))
            {
                error = "StartDocPrinter failed (Win32 " + Marshal.GetLastWin32Error() + ")";
                return false;
            }
            bool ended = false;
            try
            {
                if (!StartPagePrinter(hPrinter))
                {
                    error = "StartPagePrinter failed (Win32 " + Marshal.GetLastWin32Error() + ")";
                    return false;
                }
                int written;
                if (!WritePrinter(hPrinter, data, data.Length, out written) || written != data.Length)
                {
                    error = "WritePrinter failed (Win32 " + Marshal.GetLastWin32Error() + ")";
                    EndPagePrinter(hPrinter);
                    return false;
                }
                EndPagePrinter(hPrinter);
                EndDocPrinter(hPrinter);
                ended = true;
                return true;
            }
            finally
            {
                if (!ended) EndDocPrinter(hPrinter);
            }
        }
        finally
        {
            ClosePrinter(hPrinter);
        }
    }
}
