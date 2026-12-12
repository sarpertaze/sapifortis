param(
  [Parameter(Mandatory)][int]$RootProcessId,
  [Parameter(Mandatory)][long]$StabilizedAtMs
)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class BenchmarkWindow {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
  public static uint ForegroundProcess() {
    uint processId;
    GetWindowThreadProcessId(GetForegroundWindow(), out processId);
    return processId;
  }
}
'@

$unixTime = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$timer = [System.Diagnostics.Stopwatch]::StartNew()
$stabilized = $StabilizedAtMs - $unixTime
$rootIdentity = (Get-CimInstance Win32_Process -Filter "ProcessId = $RootProcessId").CreationDate
if (!$rootIdentity) { throw 'The benchmark process has already stopped.' }

foreach ($offset in 120,122,124,126,128,130,132) {
  $delay = $stabilized + ($offset * 1000) - $timer.ElapsedMilliseconds
  if ($delay -gt 0) { Start-Sleep -Milliseconds $delay }
  $captured = $timer.ElapsedMilliseconds - $stabilized
  $processes = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,Name)
  $root = $processes | Where-Object { $_.ProcessId -eq $RootProcessId -and $_.CreationDate -eq $rootIdentity } | Select-Object -First 1
  if (!$root) { throw 'The isolated browser root process changed identity.' }
  $tree = [System.Collections.Generic.HashSet[int]]::new()
  $null = $tree.Add($RootProcessId)
  do {
    $before = $tree.Count
    foreach ($proc in $processes) {
      if ($tree.Contains([int]$proc.ParentProcessId) -and $proc.CreationDate -ge $rootIdentity) {
        $null = $tree.Add([int]$proc.ProcessId)
      }
    }
  } until ($tree.Count -eq $before)

  $metrics = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Property IDProcess,WorkingSetPrivate,WorkingSet,PrivateBytes |
    Where-Object { $tree.Contains([int]$_.IDProcess) })
  $visible = [int][BenchmarkWindow]::ForegroundProcess()
  $details = @($processes | Where-Object { $tree.Contains([int]$_.ProcessId) } | ForEach-Object {
    [ordered]@{ id = $_.ProcessId; parent = $_.ParentProcessId; created = $_.CreationDate.ToUniversalTime().ToString('o'); name = $_.Name }
  })
  [ordered]@{
    scheduledSeconds = $offset
    elapsedMilliseconds = $captured
    foregroundProcessId = $visible
    foregroundOwned = $tree.Contains($visible)
    processes = $details
    measuredProcesses = $metrics.Count
    privateWorkingSetBytes = [long](($metrics | Measure-Object -Property WorkingSetPrivate -Sum).Sum)
    totalWorkingSetBytes = [long](($metrics | Measure-Object -Property WorkingSet -Sum).Sum)
    privateCommitBytes = [long](($metrics | Measure-Object -Property PrivateBytes -Sum).Sum)
  } | ConvertTo-Json -Depth 4 -Compress
}
