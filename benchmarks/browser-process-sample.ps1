param(
  [Parameter(Mandatory=$true)][int]$RootId,
  [ValidateRange(1, 300)][int]$Samples = 7,
  [ValidateRange(200, 10000)][int]$DelayMilliseconds = 1000,
  [ValidateRange(0, 360000)][int]$SettleMilliseconds = 0,
  [string]$RootCreationUtc,
  [switch]$WatchForeground,
  [switch]$StrictForeground,
  [string]$TargetStartUtc,
  [string]$ExpectedExecutable,
  [string]$OwnedDirectory,
  [int]$Port,
  [string]$SampleJournal,
  [string]$ExpectedTitlePrefix,
  [int]$ExpectedWindowDpi,
  [int]$ExpectedOuterWidth,
  [int]$ExpectedOuterHeight
)
$ErrorActionPreference = 'Stop'
$clock = [Diagnostics.Stopwatch]::StartNew()
$launch = Get-CimInstance Win32_Process -Filter "ProcessId = $RootId" -Property ProcessId,CreationDate,ExecutablePath,CommandLine,Name
if (!$launch) { throw 'The test browser root has exited.' }
$created = $launch.CreationDate.ToUniversalTime().ToString('o')
if ($RootCreationUtc -and $created -ne $RootCreationUtc) { throw 'The browser root PID was reused.' }
if ($StrictForeground) {
  if (!$WatchForeground -or !$TargetStartUtc -or !$ExpectedExecutable -or !$OwnedDirectory -or $Port -lt 1) {
    throw 'The strict foreground sample requires a scheduled checkpoint and a dedicated browser identity.'
  }
  if ($launch.ExecutablePath -ine $ExpectedExecutable -or $launch.CommandLine -notmatch "(?:^|\s)`"?--remote-debugging-port=$Port(?:\s|`"|$)" -or
      ($launch.CommandLine -notmatch '(?:^|\s)"?--temporary-profile(?:\s|"|$)' -and
        $launch.CommandLine.IndexOf($OwnedDirectory, [StringComparison]::OrdinalIgnoreCase) -lt 0)) {
    throw 'The sampled browser root did not match the dedicated executable, test profile and debugging endpoint.'
  }
}
$known = @{}
$foregroundRecoveries = 0
if ($WatchForeground) {
  Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class BenchmarkForeground {
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")]
    public static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")]
    public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")]
    public static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr window, System.Text.StringBuilder text, int length);
}
'@
  [void][BenchmarkForeground]::SetThreadDpiAwarenessContext([IntPtr](-4))
  $window = (Get-Process -Id $RootId).MainWindowHandle
  if ($window -eq [IntPtr]::Zero) { throw 'The test browser has no visible window to sample.' }
}

function Test-BenchmarkForeground {
  return ([BenchmarkForeground]::GetForegroundWindow() -eq $window -and ![BenchmarkForeground]::IsIconic($window) -and
          [BenchmarkForeground]::IsWindowVisible($window))
}

function Test-BenchmarkWindow {
  if (!(Test-BenchmarkForeground)) { return $false }
  if ($ExpectedWindowDpi -and [BenchmarkForeground]::GetDpiForWindow($window) -ne $ExpectedWindowDpi) { return $false }
  if ($ExpectedOuterWidth -or $ExpectedOuterHeight) {
    $bounds = New-Object BenchmarkForeground+Rect
    if (![BenchmarkForeground]::GetWindowRect($window, [ref]$bounds) -or
        $bounds.Right - $bounds.Left -ne $ExpectedOuterWidth -or
        $bounds.Bottom - $bounds.Top -ne $ExpectedOuterHeight) { return $false }
  }
  if ($ExpectedTitlePrefix) {
    $title = New-Object System.Text.StringBuilder 512
    [void][BenchmarkForeground]::GetWindowText($window, $title, $title.Capacity)
    if (!$title.ToString().StartsWith($ExpectedTitlePrefix, [StringComparison]::Ordinal)) { return $false }
  }
  return $true
}

function Restore-BenchmarkForeground {
  if ([BenchmarkForeground]::IsIconic($window)) { [void][BenchmarkForeground]::ShowWindowAsync($window, 9) }
  $deadline = $clock.Elapsed.TotalMilliseconds + 2000
  while ([BenchmarkForeground]::IsIconic($window) -and $clock.Elapsed.TotalMilliseconds -lt $deadline) {
    Start-Sleep -Milliseconds 50
  }
  [void][BenchmarkForeground]::SetForegroundWindow($window)
  while (!(Test-BenchmarkForeground) -and $clock.Elapsed.TotalMilliseconds -lt $deadline) {
    Start-Sleep -Milliseconds 50
  }
  if (!(Test-BenchmarkForeground)) { throw 'Windows did not restore the test browser to the foreground.' }
}

$tick = $clock.Elapsed.TotalMilliseconds + $SettleMilliseconds
if ($TargetStartUtc) {
  $target = [DateTimeOffset]::Parse($TargetStartUtc, [Globalization.CultureInfo]::InvariantCulture)
  $tick = $clock.Elapsed.TotalMilliseconds + ($target - [DateTimeOffset]::UtcNow).TotalMilliseconds
}
if ($WatchForeground) {
  if (!(Test-BenchmarkWindow)) {
    if ($StrictForeground) { throw 'The test browser foreground, window dimensions, DPI or selected page title did not match at settling start.' }
    Restore-BenchmarkForeground
    $foregroundRecoveries++
    $tick = $clock.Elapsed.TotalMilliseconds + $SettleMilliseconds
  }
  while ($clock.Elapsed.TotalMilliseconds -lt $tick) {
    $checkCadence = if ($StrictForeground) { 100 } else { 500 }
    $sleep = [int][Math]::Ceiling([Math]::Min($checkCadence, $tick - $clock.Elapsed.TotalMilliseconds))
    if ($sleep -gt 0) { Start-Sleep -Milliseconds $sleep }
    if (!(Test-BenchmarkWindow)) {
      if ($StrictForeground) { throw 'The test browser lost foreground or changed window dimensions, DPI or selected page title during settling.' }
      if ($foregroundRecoveries -gt 0) { throw 'The test browser lost foreground again during the settling window.' }
      Restore-BenchmarkForeground
      $foregroundRecoveries++
      # Reacquiring the window starts a fresh, full foreground settle.
      $tick = $clock.Elapsed.TotalMilliseconds + $SettleMilliseconds
    }
  }
}
$result = for ($i = 0; $i -lt $Samples; $i++) {
  $remaining = [int][Math]::Floor($tick - $clock.Elapsed.TotalMilliseconds)
  if ($StrictForeground -and $SampleJournal) {
    while ($remaining -gt 0) {
      Start-Sleep -Milliseconds ([Math]::Min(100, $remaining))
      if (!(Test-BenchmarkWindow)) { throw "The test browser lost foreground or changed window dimensions, DPI or selected page title before sample $($i + 1)." }
      $remaining = [int][Math]::Floor($tick - $clock.Elapsed.TotalMilliseconds)
    }
  } elseif ($remaining -gt 0) { Start-Sleep -Milliseconds $remaining }
  $startedAt = [DateTime]::UtcNow.ToString('o')
  $started = $clock.Elapsed.TotalMilliseconds
  $foregroundAtStart = if ($WatchForeground) { Test-BenchmarkWindow }
  $processes = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CreationDate)
  $entries = @{}
  $ids = [Collections.Generic.HashSet[int]]::new()
  foreach ($p in $processes) {
    $entries[[int]$p.ProcessId] = $p
    if ($known.ContainsKey([int]$p.ProcessId) -and $known[[int]$p.ProcessId] -eq $p.CreationDate) {
      [void]$ids.Add([int]$p.ProcessId)
    }
  }
  if (!$entries.ContainsKey($RootId) -or $entries[$RootId].CreationDate.ToUniversalTime().ToString('o') -ne $created) {
    throw 'The test browser root has exited or its PID was reused.'
  }
  [void]$ids.Add($RootId)
  if ($StrictForeground) {
    $trackedImages = "Name = '$($launch.Name)' OR Name = 'chrome_crashpad_handler.exe' OR Name = 'crashpad_handler.exe'"
    foreach ($candidate in Get-CimInstance Win32_Process -Filter $trackedImages -Property ProcessId,CreationDate,CommandLine) {
      $entry = $entries[[int]$candidate.ProcessId]
      if ($entry -and $entry.CreationDate -eq $candidate.CreationDate -and $candidate.CreationDate -ge $launch.CreationDate -and
          $candidate.CommandLine -and $candidate.CommandLine.IndexOf($OwnedDirectory, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
        [void]$ids.Add([int]$candidate.ProcessId)
      }
    }
  }
  do {
    $changed = $false
    foreach ($p in $processes) {
      if ($ids.Contains([int]$p.ParentProcessId) -and $p.CreationDate -ge $entries[[int]$p.ParentProcessId].CreationDate -and
          $ids.Add([int]$p.ProcessId)) {
        $changed = $true
      }
    }
  } while ($changed)
  foreach ($pidValue in $ids) { $known[$pidValue] = $entries[$pidValue].CreationDate }
  $identityQuery = (($ids | ForEach-Object { "ProcessId = $_" }) -join ' OR ')
  $types = @{}
  foreach ($childProcess in Get-CimInstance Win32_Process -Filter $identityQuery -Property ProcessId,CreationDate,CommandLine) {
    $identity = $entries[[int]$childProcess.ProcessId]
    if ($identity.CreationDate -ne $childProcess.CreationDate) { throw 'A sampled browser helper PID was reused.' }
    $types[[int]$childProcess.ProcessId] = $childProcess.CommandLine + ''
  }
  $query = (($ids | ForEach-Object { "IDProcess = $_" }) -join ' OR ')
  $rows = @(Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter $query -Property IDProcess,WorkingSet,WorkingSetPeak,WorkingSetPrivate,PrivateBytes,PercentProcessorTime |
    ForEach-Object {
      $identity = $entries[[int]$_.IDProcess]
      $command = $types[[int]$_.IDProcess] + ''
      [pscustomobject]@{
        pid = [int]$_.IDProcess
        parentPid = [int]$identity.ParentProcessId
        imageName = $identity.Name
        creationUtc = $identity.CreationDate.ToUniversalTime().ToString('o')
        type = [regex]::Match($command, '(?:^|\s)--type=([A-Za-z0-9_.-]+)').Groups[1].Value
        utility = [regex]::Match($command, '(?:^|\s)--utility-sub-type=([A-Za-z0-9_.-]+)').Groups[1].Value
        extensionProcess = $command -match '(?:^|\s)--extension-process(?:\s|$)'
        v8OptimizeForSizeArgument = $command -match '(?:^|\s)"?--js-flags=--optimize-for-size"?(?:\s|$)'
        workingSet = [long]$_.WorkingSet
        workingSetLifetimePeak = [long]$_.WorkingSetPeak
        privateResident = [long]$_.WorkingSetPrivate
        privateCommit = [long]$_.PrivateBytes
        cpu100ns = [long]$_.PercentProcessorTime
      }
    })
  $missing = @($ids | Where-Object { $_ -notin $rows.pid -or ($StrictForeground -and !$types.ContainsKey($_)) } | Sort-Object)
  $foregroundAtEnd = if ($WatchForeground) { Test-BenchmarkWindow }
  if ($StrictForeground) {
    $rootAfter = Get-CimInstance Win32_Process -Filter "ProcessId = $RootId" -Property ProcessId,CreationDate
    if (!$rootAfter -or $rootAfter.CreationDate -ne $launch.CreationDate) { throw 'The sampled root changed during counter collection.' }
  }
  $row = [pscustomobject]@{
    startUtc = $startedAt
    startElapsedMs = $started
    elapsedMs = $clock.Elapsed.TotalMilliseconds
    rootCreationUtc = $created
    foregroundAtStart = $foregroundAtStart
    foregroundAtEnd = $foregroundAtEnd
    foregroundRecoveries = $foregroundRecoveries
    discoveredPids = @($ids | Sort-Object)
    missingPids = $missing
    processes = $rows
  }
  if ($SampleJournal) {
    Add-Content -LiteralPath $SampleJournal -Value (ConvertTo-Json -InputObject $row -Depth 5 -Compress) -Encoding utf8
  }
  if ($RootId -notin $rows.pid) { throw 'The Windows process counter did not include the test browser.' }
  $row
  $tick += $DelayMilliseconds
}
ConvertTo-Json -InputObject @($result) -Depth 5 -Compress
