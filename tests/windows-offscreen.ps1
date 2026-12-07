# Run Windows package and Electron tests on a desktop that is never activated.
[CmdletBinding(DefaultParameterSetName = 'Run')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Run')][string]$WorkingDirectory,
    [Parameter(Mandatory, ParameterSetName = 'Run')][string]$LogPath,
    [Parameter(Mandatory, ParameterSetName = 'Run')][string]$Executable,
    [Parameter(Mandatory, ParameterSetName = 'Run')][string]$ArgumentsJson,
    [Parameter(ParameterSetName = 'Run')][ValidateRange(5, 3600)][int]$TimeoutSeconds = 600,
    [Parameter(Mandatory, ParameterSetName = 'Worker')][string]$Payload
)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class SapifortisOffscreen {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct StartupInfo {
        public int Size;
        public string Reserved, Desktop, Title;
        public uint X, Y, XSize, YSize, XChars, YChars, Fill, Flags;
        public ushort Show, ReservedBytes;
        public IntPtr ReservedPtr, Input, Output, Error;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo {
        public IntPtr Process, Thread;
        public uint ProcessId, ThreadId;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateDesktopW(string name, IntPtr device, IntPtr mode, uint flags, uint access, IntPtr security);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll", SetLastError = true)]
    static extern IntPtr GetThreadDesktop(uint threadId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool GetUserObjectInformationW(IntPtr item, int index, StringBuilder name, int bytes, out int needed);
    [DllImport("kernel32.dll")]
    static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcessW(string application, StringBuilder command, IntPtr processSecurity,
        IntPtr threadSecurity, bool inherit, uint flags, IntPtr environment, string directory,
        ref StartupInfo startup, out ProcessInfo process);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr handle);

    public static string DesktopName() {
        var name = new StringBuilder(256);
        int needed;
        if (!GetUserObjectInformationW(GetThreadDesktop(GetCurrentThreadId()), 2, name, name.Capacity * 2, out needed))
            throw new Win32Exception();
        return name.ToString();
    }

    public static int Run(string name, string host, string command, string directory, int timeout) {
        const uint DesktopAccess = 0x01ff;
        const uint CreateNoWindow = 0x08000000;
        IntPtr desk = CreateDesktopW(name, IntPtr.Zero, IntPtr.Zero, 0, DesktopAccess, IntPtr.Zero);
        if (desk == IntPtr.Zero) throw new Win32Exception();
        var process = new ProcessInfo();
        try {
            var startup = new StartupInfo { Size = Marshal.SizeOf(typeof(StartupInfo)), Desktop = name };
            if (!CreateProcessW(host, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero, false, CreateNoWindow,
                    IntPtr.Zero, directory, ref startup, out process)) throw new Win32Exception();
            uint result = WaitForSingleObject(process.Process, checked((uint)timeout * 1000));
            if (result == 258) {
                // This PID is the still-owned child launcher, not a process-name-wide match.
                using (var cleanup = Process.Start(new ProcessStartInfo {
                    FileName = System.IO.Path.Combine(Environment.SystemDirectory, "taskkill.exe"),
                    Arguments = "/PID " + process.ProcessId + " /T /F", UseShellExecute = false,
                    CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true
                })) cleanup.WaitForExit(8000);
                throw new TimeoutException("The isolated test process exceeded its deadline.");
            }
            if (result != 0) throw new Win32Exception();
            uint code;
            if (!GetExitCodeProcess(process.Process, out code)) throw new Win32Exception();
            return unchecked((int)code);
        } finally {
            if (process.Thread != IntPtr.Zero) CloseHandle(process.Thread);
            if (process.Process != IntPtr.Zero) CloseHandle(process.Process);
            CloseDesktop(desk);
        }
    }
}
'@

if ($PSCmdlet.ParameterSetName -eq 'Worker') {
    $config = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Payload)) | ConvertFrom-Json
    $desktop = [SapifortisOffscreen]::DesktopName()
    if ($desktop -cne $config.desktop) { throw 'The child did not start on its assigned isolated desktop.' }
    Set-Location -LiteralPath $config.cwd
    $testArguments = @($config.args)
    "verifiedWindowsDesktop=$desktop" | Set-Content -LiteralPath $config.log -Encoding utf8
    & $config.executable @testArguments *>> $config.log
    exit $LASTEXITCODE
}

$cwd = (Resolve-Path -LiteralPath $WorkingDirectory).ProviderPath
$resolvedExecutable = (Resolve-Path -LiteralPath $Executable).ProviderPath
$log = [IO.Path]::GetFullPath($LogPath)
$testArguments = @($ArgumentsJson | ConvertFrom-Json)
if ($testArguments.Where({ $_ -isnot [string] }).Count) { throw 'Pass a JSON array of process arguments.' }
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($log)) | Out-Null
$name = 'SapifortisTest-' + [Guid]::NewGuid().ToString('N')
$config = @{ desktop = $name; cwd = $cwd; log = $log; executable = $resolvedExecutable; args = $testArguments }
$base64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($config | ConvertTo-Json -Compress)))
$hostExecutable = (Get-Process -Id $PID).Path
$command = '"' + $hostExecutable + '" -NoProfile -NonInteractive -File "' + $PSCommandPath + '" -Payload ' + $base64
$result = [SapifortisOffscreen]::Run($name, $hostExecutable, $command, $cwd, $TimeoutSeconds)
if (-not (Test-Path -LiteralPath $log -PathType Leaf)) { throw "The isolated worker did not produce a log (exit $result)." }
Get-Content -LiteralPath $log -Tail 18
exit $result
