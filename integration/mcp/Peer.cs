using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using Microsoft.Win32.SafeHandles;

internal static class Peer
{
    [DllImport("kernel32.dll")]
    static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe, out int pid);
    [DllImport("kernel32.dll")]
    static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out int pid);

    // PROCESS_BASIC_INFORMATION contains six pointer-sized fields on Windows x64.
    [DllImport("ntdll.dll")]
    static extern int NtQueryInformationProcess(IntPtr process, int infoClass,
        [Out] IntPtr[] info, int size, out int returned);

    static readonly SecurityIdentifier User = WindowsIdentity.GetCurrent().User;
    static readonly string Self = Process.GetCurrentProcess().MainModule.FileName;
    static readonly string Digest = Hash(Self);
    internal static bool Fixture;
    internal static string PipeName {
        get {
            Guid test;
            string name = "Sapifortis.AI." + User.Value;
            if (!Fixture) return name;
            return name + ".fixture" + (Guid.TryParse(Environment.GetEnvironmentVariable("SAPIFORTIS_MCP_TEST_CHANNEL"), out test) ? test.ToString("N") : "");
        }
    }

    static string Hash(string file)
    {
        using (var stream = File.OpenRead(file))
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    internal static NamedPipeServerStream Listen()
    {
        var acl = new PipeSecurity();
        acl.SetAccessRuleProtection(true, false);
        acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null),
            PipeAccessRights.FullControl, AccessControlType.Deny));
        acl.AddAccessRule(new PipeAccessRule(User, PipeAccessRights.FullControl, AccessControlType.Allow));
        return new NamedPipeServerStream(PipeName, PipeDirection.InOut, 1, PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous, 8192, 8192, acl);
    }

    static string Parent(Process child, out string launcher)
    {
        var info = new IntPtr[6];
        int size;
        if (NtQueryInformationProcess(child.Handle, 0, info, 48, out size) != 0 || size != 48)
            throw new UnauthorizedAccessException();
        using (var parent = Process.GetProcessById(info[5].ToInt32()))
        {
            if (parent.StartTime > child.StartTime || parent.SessionId != child.SessionId)
                throw new UnauthorizedAccessException();
            byte[] material = new byte[12];
            BitConverter.GetBytes(parent.Id).CopyTo(material, 0);
            BitConverter.GetBytes(parent.StartTime.ToUniversalTime().Ticks).CopyTo(material, 4);
            using (var sha = SHA256.Create())
                launcher = BitConverter.ToString(sha.ComputeHash(material)).Replace("-", "").ToLowerInvariant();
            return parent.MainModule.FileName;
        }
    }

    static void Browser(string helper, string parent)
    {
        if (Fixture) return;
        var expected = Path.Combine(Path.GetDirectoryName(parent), @"resources\agent\SapifortisMCP.exe");
        if (!String.Equals(Path.GetFileName(parent), "Sapifortis.exe", StringComparison.OrdinalIgnoreCase) ||
            !String.Equals(expected, helper, StringComparison.OrdinalIgnoreCase) ||
            !File.Exists(Path.Combine(Path.GetDirectoryName(parent), @"resources\app.asar")))
            throw new UnauthorizedAccessException();
    }

    internal static void RequireBrowser()
    {
        string ignored;
        using (var child = Process.GetCurrentProcess()) Browser(Self, Parent(child, out ignored));
    }

    internal static string Verify(PipeStream pipe, bool broker, out string client, out string launcher)
    {
        int pid;
        if (!(broker ? GetNamedPipeClientProcessId(pipe.SafePipeHandle, out pid)
                     : GetNamedPipeServerProcessId(pipe.SafePipeHandle, out pid)))
            throw new UnauthorizedAccessException();
        using (var peer = Process.GetProcessById(pid))
        using (var current = Process.GetCurrentProcess())
        {
            string path = peer.MainModule.FileName;
            if (peer.SessionId != current.SessionId || Hash(path) != Digest)
                throw new UnauthorizedAccessException();
            string parent = Parent(peer, out launcher);
            if (!broker) Browser(path, parent);
            client = Path.GetFileName(parent);
            // Only the direct launcher is identified. Never trust clientInfo as an app identity.
            return broker ? Hash(parent) : Digest;
        }
    }
}
