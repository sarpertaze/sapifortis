using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using Map = System.Collections.Generic.Dictionary<string, object>;

internal static class Mcp
{
    static readonly string[] Legacy = { "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05" };
    static readonly object Capabilities = new { tools = new {} };
    static object info;
    static object[] tools;
    static bool initialized, ready;
    internal static readonly HashSet<string> Names = new HashSet<string>();
    static readonly Dictionary<string, Map> Schemas = new Dictionary<string, Map>();

    sealed class Request
    {
        internal object Id;
        internal Timer Deadline;
    }
    static readonly Dictionary<string, Request> Active = new Dictionary<string, Request>();

    static int Main(string[] args)
    {
        try
        {
            if (args.Any(a => a != "--broker" && a != "--fixture")) return 2;
            Peer.Fixture = args.Contains("--fixture");
            var assembly = Assembly.GetExecutingAssembly();
            info = new { name = "sapifortis", version = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>().InformationalVersion };
            using (var input = new StreamReader(assembly.GetManifestResourceStream("tools.json")))
                tools = (object[])Wire.Parse(input.ReadToEnd());
            foreach (Map tool in tools)
            {
                string name = (string)tool["name"];
                Names.Add(name);
                Schemas.Add(name, (Map)tool["inputSchema"]);
            }
            if (args.Contains("--broker")) Bridge.Run();
            else foreach (string line in Wire.Lines(Console.OpenStandardInput(), Wire.RequestLimit))
            {
                object input;
                try { input = ParseClient(line); }
                catch (ArgumentException) { Error(null, -32700, "Parse error"); continue; }
                catch (InvalidOperationException) { Error(null, -32700, "Parse error"); continue; }
                Handle(input as Map);
            }
            return 0;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine("Sapifortis MCP unavailable: " + e.GetType().Name);
            return 1;
        }
    }

    // Framework JavaScriptSerializer also accepts JavaScript literals and overwrites
    // repeated keys. Check the JSON token stream before decoding any client request.
    static readonly Regex Token = new Regex(
        @"\G[ \t\r]*(?<token>""(?>[^""\\\x00-\x1f]+|\\(?:[""\\/bfnrt]|u[0-9A-Fa-f]{4}))*""|" +
        @"true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|[][{}:,])[ \t\r]*",
        RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(100));
    static object ParseClient(string line)
    {
        var keys = new Stack<HashSet<string>>();
        int offset = 0;
        char last = '\0';
        string previous = "";
        while (offset < line.Length)
        {
            var match = Token.Match(line, offset);
            if (!match.Success) throw new ArgumentException();
            offset += match.Length;
            string token = match.Groups["token"].Value;
            char c = token[0];
            if (c == '{')
            {
                if (keys.Count >= 32) throw new ArgumentException();
                keys.Push(new HashSet<string>());
            }
            if (c == '}' || c == ']')
            {
                if (last == ',' || (c == '}' && keys.Count == 0)) throw new ArgumentException();
                if (c == '}') keys.Pop();
            }
            if (c == ':')
            {
                if (last != '"' || keys.Count == 0) throw new ArgumentException();
                string key = Wire.Parse(previous) as string;
                if (key == null || key == "__type" || !keys.Peek().Add(key)) throw new ArgumentException();
            }
            last = c;
            previous = token;
        }
        if (offset == 0 || keys.Count != 0) throw new ArgumentException();
        return Wire.Parse(line);
    }

    internal static bool ValidId(object id)
    {
        return id is int || (id is long && (long)id >= -9007199254740991L && (long)id <= 9007199254740991L) ||
            (id is string && ((string)id).Length <= 128);
    }

    static void Error(object id, int code, string message)
    {
        Wire.Send(new { jsonrpc = "2.0", id, error = new { code, message } });
    }
    static void Result(object id, object result)
    {
        Wire.Send(new { jsonrpc = "2.0", id, result });
    }

    // Validate only the catalog's deliberately flat schema dialect and fail closed on unknown types.
    static bool ValidArgs(string name, Map args)
    {
        if (args == null || !Names.Contains(name)) return false;
        var schema = Schemas[name];
        var props = (Map)schema["properties"];
        foreach (string key in (object[])schema["required"])
            if (!args.ContainsKey(key)) return false;
        foreach (var kv in args)
        {
            var spec = props.Get(kv.Key) as Map;
            switch (spec.Get("type") as string)
            {
                case "string":
                    string s = kv.Value as string;
                    if (s == null || Regex.IsMatch(s, @"[\p{Cc}\u202a-\u202e\u2066-\u2069]") ||
                        (spec.ContainsKey("enum") && !((object[])spec["enum"]).Contains(s)) ||
                        (spec.ContainsKey("minLength") && s.Length < (int)spec["minLength"]) ||
                        (spec.ContainsKey("maxLength") && s.Length > (int)spec["maxLength"]) ||
                        (spec.ContainsKey("pattern") && !Regex.IsMatch(s, (string)spec["pattern"]))) return false;
                    break;
                case "boolean": if (!(kv.Value is bool)) return false; break;
                case "integer":
                    if (!(kv.Value is int) || (int)kv.Value < (int)spec["minimum"] ||
                        (int)kv.Value > (int)spec["maximum"]) return false;
                    break;
                default: return false;
            }
        }
        return true;
    }

    static void Handle(Map input)
    {
        var id = input.Get("id");
        string method = input.Get("method") as string;
        if (method == null || input.Get("jsonrpc") as string != "2.0")
        { Error(null, -32600, "Invalid request"); return; }
        var p = input.Get("params") as Map;
        if (!input.ContainsKey("id"))
        {
            if (method == "notifications/initialized" && initialized) ready = true;
            if (method == "notifications/cancelled") Cancel(p.Get("requestId"));
            return;
        }
        if (!ValidId(id)) { Error(null, -32600, "Invalid request id"); return; }
        if (input.ContainsKey("params") && p == null) { Error(id, -32602, "Invalid params"); return; }
        if (method == "initialize")
        {
            string requested = p.Get("protocolVersion") as string;
            if (initialized || requested == null) { Error(id, -32602, "Invalid initialize"); return; }
            initialized = true;
            Result(id, new { protocolVersion = Legacy.Contains(requested) ? requested : Legacy[0],
                capabilities = Capabilities, serverInfo = info });
            return;
        }
        // Legacy stdio fallback per MCP 2026-07-28. The installed Codex host
        // cannot decode the modern discovery result as an initialized session.
        if (method == "server/discover") { Error(id, -32601, "Use initialize with MCP 2025-11-25"); return; }
        if (!ready && method != "ping") { Error(id, -32602, "Initialize first"); return; }
        switch (method)
        {
            case "ping": Result(id, new {}); return;
            case "tools/list": Result(id, new { tools }); return;
            case "tools/call":
                string name = p.Get("name") as string;
                var args = p != null && p.ContainsKey("arguments") ? p["arguments"] as Map : new Map();
                if (!ValidArgs(name, args)) { Error(id, -32602, "Unknown tool or invalid arguments"); return; }
                Start(id, name, args);
                return;
            default: Error(id, -32601, "Method not found"); return;
        }
    }

    static void Start(object id, string name, Map args)
    {
        // Never let late replies or cancellation collide with a reused JSON-RPC id.
        string key = Guid.NewGuid().ToString("N");
        lock (Active)
        {
            if (Active.Values.Any(r => Equals(r.Id, id))) { Error(id, -32600, "Duplicate request"); return; }
            if (Active.Count >= 16) { Error(id, -32603, "Too many active requests"); return; }
            // Allow time for one-time browser consent and local work.
            int timeout = 90000;
            Active.Add(key, new Request { Id = id, Deadline = new Timer(delegate {
                if (Fail(key, "effect_unknown")) Bridge.Cancel(key);
            }, null, timeout, Timeout.Infinite) });
        }
        Bridge.Call(key, name, args);
    }

    static void Cancel(object id)
    {
        string key;
        lock (Active)
        {
            key = Active.FirstOrDefault(kv => Equals(kv.Value.Id, id)).Key;
            if (key == null) return;
            Active[key].Deadline.Dispose();
            Active.Remove(key);
        }
        Bridge.Cancel(key);
    }

    internal static void Disconnected()
    {
        string[] pending;
        lock (Active) pending = Active.Keys.ToArray();
        foreach (string key in pending) Fail(key, "effect_unknown");
    }

    internal static bool Pending(object id)
    {
        lock (Active) return Active.ContainsKey((string)id);
    }

    internal static bool Fail(object key, string status)
    {
        return Complete(key, false, new { status, mayReplay = false });
    }

    internal static bool Complete(object token, bool ok, object data)
    {
        string key = token as string;
        Request request;
        lock (Active)
        {
            if (key == null || !Active.TryGetValue(key, out request)) return false;
            Active.Remove(key);
            request.Deadline.Dispose();
        }
        Result(request.Id, new { isError = !ok, structuredContent = data,
            content = new[] { new { type = "text", text = Wire.Encode(data) } } });
        return true;
    }
}
