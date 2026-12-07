param([Parameter(Mandatory=$true)][int]$RunnerPid)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class CampaignHost {
    [DllImport("kernel32.dll")]
    public static extern uint WTSGetActiveConsoleSessionId();
    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint desiredAccess);
    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")]
    public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")]
    public static extern uint GetDpiForSystem();
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("kernel32.dll")]
    public static extern bool GetSystemPowerStatus(out PowerStatus status);
    [StructLayout(LayoutKind.Sequential)]
    public struct PowerStatus {
        public byte ACLineStatus, BatteryFlag, BatteryLifePercent, SystemStatusFlag;
        public int BatteryLifeTime, BatteryFullLifeTime;
    }
}
'@
[void][CampaignHost]::SetThreadDpiAwarenessContext([IntPtr](-4))
$desktop = [CampaignHost]::OpenInputDesktop(0, $false, 0x0001)
$inputAvailable = $desktop -ne [IntPtr]::Zero
if ($inputAvailable) { [void][CampaignHost]::CloseDesktop($desktop) }
$foreground = [CampaignHost]::GetForegroundWindow()
$power = New-Object CampaignHost+PowerStatus
$readPower = [CampaignHost]::GetSystemPowerStatus([ref]$power)
$powerAc = if ($readPower) { [int]$power.ACLineStatus }
$batterySaver = if ($readPower) { [bool]$power.SystemStatusFlag }
$counter = Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "IDProcess = $RunnerPid" -Property IDProcess,WorkingSetPrivate,WorkingSet,PrivateBytes
[pscustomobject]@{
    session = (Get-Process -Id $RunnerPid).SessionId
    activeConsole = [CampaignHost]::WTSGetActiveConsoleSessionId()
    inputDesktopAvailable = $inputAvailable
    visibleForegroundWindow = $foreground -ne [IntPtr]::Zero -and [CampaignHost]::IsWindowVisible($foreground)
    systemDpi = [CampaignHost]::GetDpiForSystem()
    ac = $powerAc
    batterySaver = $batterySaver
    countersAvailable = ($counter.IDProcess -eq $RunnerPid -and [long]$counter.WorkingSetPrivate -gt 0 -and
        [long]$counter.WorkingSet -gt 0 -and [long]$counter.PrivateBytes -gt 0)
} | ConvertTo-Json -Compress
