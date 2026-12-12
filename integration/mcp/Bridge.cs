using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Map = System.Collections.Generic.Dictionary<string, object>;

internal static class Wire
{
    internal const int RequestLimit = 65536;
    internal const int ReplyLimit = 1048576;
    static readonly Encoding Utf8 = new UTF8Encoding(false, true);
    static readonly Stream Output = Console.OpenStandardOutput();
    static JavaScriptSerializer Json() {
        return new JavaScriptSerializer { MaxJsonLength = 8 * ReplyLimit, RecursionLimit = 32 };
    }
    internal static string Encode(object value) { return Json().Serialize(value); }
    internal static object Parse(string line) { return Json().DeserializeObject(line); }
    internal static object Get(this Map obj, string key)
    {
        object value;
        return obj != null && obj.TryGetValue(key, out value) ? value : null;
    }
    internal static void Send(object value) { Write(Output, value, 8 * ReplyLimit); }
    internal static void Write(Stream stream, object value, int max)
    {
        var bytes = Utf8.GetBytes(Encode(value) + "\n");
        if (bytes.Length > max) throw new InvalidDataException();
        lock (stream) { stream.Write(bytes, 0, bytes.Length); stream.Flush(); }
    }

    // Read ahead only on the input side. Discard a truncated last record on EOF.
    internal static IEnumerable<string> Lines(Stream stream, int max)
    {
        var chunk = new byte[8192];
        var line = new byte[max];
        int read, length = 0;
        while ((read = stream.Read(chunk, 0, chunk.Length)) > 0)
        {
            for (int i = 0; i < read; i++)
            {
                if (chunk[i] == 10)
                {
                    yield return Utf8.GetString(line, 0, length);
                    length = 0;
                }
                else
                {
                    if (length == max) throw new InvalidDataException();
                    line[length++] = chunk[i];
                }
            }
        }
    }

    internal static void Background(ThreadStart work)
    {
        new Thread(work) { IsBackground = true }.Start();
    }
}

internal static class Bridge
{
    const string Protocol = "sapifortis-bridge/1";
    static readonly object Gate = new object();
    static string connection;
    static NamedPipeServerStream server;
    static NamedPipeClientStream outgoing;

    // Electron owns the broker lifetime. No service or listener survives stdin EOF.
    internal static void Run()
    {
        Peer.RequireBrowser();
        server = Peer.Listen();
        Wire.Send(new { kind = "ready" });
        Wire.Background(Accept);
        foreach (string line in Wire.Lines(Console.OpenStandardInput(), Wire.ReplyLimit))
        {
            Map reply = Wire.Parse(line) as Map;
            lock (Gate)
            {
                if (connection == null || reply.Get("connection") as string != connection) continue;
                try { Wire.Write(server, reply, Wire.ReplyLimit); }
                catch (IOException) { server.Dispose(); }
            }
        }
    }

    static void Accept()
    {
        while (true)
        {
            try
            {
                server.WaitForConnection();
                string client, launcher;
                string identity = Peer.Verify(server, true, out client, out launcher);
                var token = Guid.NewGuid().ToString("N");
                lock (Gate) connection = token;
                Wire.Write(server, new { protocol = Protocol }, 128);
                foreach (var line in Wire.Lines(server, 2 * Wire.RequestLimit))
                {
                    var message = Wire.Parse(line) as Map;
                    var id = message.Get("id");
                    if (message.Get("protocol") as string != Protocol || !Mcp.ValidId(id)) break;
                    if (message.Get("kind") as string == "cancel")
                        Wire.Send(new { kind = "cancel", connection = token, id });
                    else if (message.Get("kind") as string == "call" &&
                             Mcp.Names.Contains(message.Get("name") as string) && message.Get("args") is Map)
                        Wire.Send(new { kind = "call", connection = token, client, identity, launcher, id,
                            name = message["name"], args = message["args"] });
                    else break;
                }
            }
            catch (Exception) { Console.Error.WriteLine("Sapifortis MCP: rejected or disconnected peer."); }
            lock (Gate)
            {
                if (connection != null) Wire.Send(new { kind = "closed", connection });
                connection = null;
                server.Dispose();
                try { server = Peer.Listen(); }
                catch (IOException) { Environment.Exit(3); }
            }
        }
    }

    internal static void Call(object id, string name, Map args)
    {
        lock (Gate)
        {
            if (outgoing == null)
            {
                var pipe = new NamedPipeClientStream(".", Peer.PipeName, PipeDirection.InOut,
                    PipeOptions.Asynchronous, TokenImpersonationLevel.Identification);
                bool connected = false;
                try
                {
                    pipe.Connect(700);
                    connected = true;
                    string ignored, launcher;
                    Peer.Verify(pipe, false, out ignored, out launcher);
                    // Only the protocol header is sent before the first request.
                    var header = System.Threading.Tasks.Task.Run(delegate {
                        foreach (string line in Wire.Lines(pipe, 128)) return line;
                        return null;
                    });
                    if (!header.Wait(4000) || header.Result == null ||
                        (Wire.Parse(header.Result) as Map).Get("protocol") as string != Protocol)
                        throw new UnauthorizedAccessException();
                    outgoing = pipe;
                    Wire.Background(delegate { Receive(pipe); });
                }
                catch (Exception)
                {
                    pipe.Dispose();
                    Mcp.Fail(id, connected ? "incompatible_or_untrusted_peer" : "browser_unavailable_or_busy");
                    return;
                }
            }
            // A previous pipe can close while a new request is waiting for Gate.
            // Never dispatch that request if disconnect has already resolved it.
            if (!Mcp.Pending(id)) return;
            try { Wire.Write(outgoing, new { protocol = Protocol, kind = "call", id, name, args }, 2 * Wire.RequestLimit); }
            catch (Exception) { outgoing.Dispose(); Mcp.Fail(id, "effect_unknown"); }
        }
    }

    static void Receive(NamedPipeClientStream pipe)
    {
        try
        {
            foreach (string line in Wire.Lines(pipe, Wire.ReplyLimit))
            {
                Map reply = Wire.Parse(line) as Map;
                if (!(reply.Get("data") is Map) || !(reply.Get("ok") is bool)) break;
                Mcp.Complete(reply.Get("id"), (bool)reply["ok"], reply["data"]);
            }
        }
        catch (Exception) { Console.Error.WriteLine("Sapifortis MCP: browser connection lost."); }
        lock (Gate)
        {
            pipe.Dispose();
            outgoing = null;
            Mcp.Disconnected();
        }
    }

    internal static void Cancel(object id)
    {
        lock (Gate)
        {
            if (outgoing == null) return;
            try { Wire.Write(outgoing, new { protocol = Protocol, kind = "cancel", id }, 4096); }
            catch (IOException) { outgoing.Dispose(); }
            catch (ObjectDisposedException) { }
        }
    }
}
