param(
  [Parameter(Mandatory=$true)][int]$RootId,
  [int]$WidthChangeCss = 0,
  [int]$HeightChangeCss = 0,
  [ValidateSet('inspect','activate','close','minimize','restore')][string]$Action = 'inspect'
)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class BenchmarkWindow {
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")]
    public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")]
    public static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")]
    public static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
}
'@
$window = (Get-Process -Id $RootId).MainWindowHandle
if ($window -eq [IntPtr]::Zero) { throw 'The browser has no visible top-level window.' }
[void][BenchmarkWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))
$dpi = [BenchmarkWindow]::GetDpiForWindow($window)
if ($dpi -le 0) { throw 'The browser window DPI could not be read.' }
$rect = New-Object BenchmarkWindow+Rect
if (![BenchmarkWindow]::GetWindowRect($window, [ref]$rect)) { throw 'The native window bounds could not be read.' }
$width = $rect.Right - $rect.Left
$height = $rect.Bottom - $rect.Top
if ($WidthChangeCss -or $HeightChangeCss) {
  $width += [int][Math]::Round($WidthChangeCss * $dpi / 96)
  $height += [int][Math]::Round($HeightChangeCss * $dpi / 96)
  if (![BenchmarkWindow]::SetWindowPos($window, [IntPtr]::Zero, 0, 0, $width, $height, (0x0002 -bor 0x0004 -bor 0x0010))) {
    throw 'The native window could not be resized.'
  }
}
if ($Action -eq 'close') {
  if (![BenchmarkWindow]::PostMessage($window, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'The browser window could not be closed.' }
} elseif ($Action -eq 'activate') {
  [void][BenchmarkWindow]::SetForegroundWindow($window)
} elseif ($Action -eq 'minimize') {
  [void][BenchmarkWindow]::ShowWindowAsync($window, 6)
} elseif ($Action -eq 'restore') {
  [void][BenchmarkWindow]::ShowWindowAsync($window, 9)
  [void][BenchmarkWindow]::SetForegroundWindow($window)
}
$deadline = [DateTime]::UtcNow.AddSeconds(2)
while (($Action -eq 'minimize' -and ![BenchmarkWindow]::IsIconic($window)) -or
       ($Action -eq 'restore' -and [BenchmarkWindow]::IsIconic($window))) {
  if ([DateTime]::UtcNow -ge $deadline) { throw 'The requested browser window state did not take effect.' }
  Start-Sleep -Milliseconds 25
}
[pscustomobject]@{
  dpi = $dpi
  outerWidth = $width
  outerHeight = $height
  foreground = ([BenchmarkWindow]::GetForegroundWindow() -eq $window)
  minimized = [BenchmarkWindow]::IsIconic($window)
} | ConvertTo-Json -Compress
