param(
  [Parameter(Mandatory=$true)][int]$BrowserPid,
  [Parameter(Mandatory=$true)][ValidateSet('open','save')][string]$Operation,
  [Parameter(Mandatory=$true)][string]$File,
  [switch]$DownloadFixture,
  [switch]$ModelFixture,
  [switch]$LanguageFixture
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class BookmarkFixtureWindows {
    private delegate bool WindowCallback(IntPtr window, IntPtr parameter);

    [DllImport("user32.dll")]
    private static extern bool EnumDesktopWindows(IntPtr desktop, WindowCallback callback, IntPtr parameter);

    [DllImport("user32.dll")]
    private static extern bool EnumChildWindows(IntPtr parent, WindowCallback callback, IntPtr parameter);

    [DllImport("user32.dll")]
    private static extern IntPtr GetThreadDesktop(uint threadId);

    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    private static extern bool GetUserObjectInformation(IntPtr item, int index, StringBuilder name, int bytes, out int needed);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder name, int length);

    [DllImport("user32.dll")]
    private static extern int GetDlgCtrlID(IntPtr window);

    [DllImport("user32.dll")]
    private static extern IntPtr GetParent(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr window);

    [DllImport("user32.dll")]
    private static extern bool IsChild(IntPtr parent, IntPtr child);

    [DllImport("user32.dll")]
    private static extern IntPtr GetDlgItem(IntPtr dialog, int id);

    [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageTimeoutW")]
    private static extern IntPtr GetControlText(IntPtr window, uint message, IntPtr maximum, StringBuilder text,
        uint flags, uint timeout, out IntPtr result);

    [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageTimeoutW")]
    private static extern IntPtr SetControlText(IntPtr window, uint message, IntPtr unused, string text,
        uint flags, uint timeout, out IntPtr result);

    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    private static extern bool PostMessage(IntPtr window, uint message, IntPtr key, IntPtr parameter);

    [DllImport("user32.dll")]
    private static extern IntPtr GetWindow(IntPtr window, uint command);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out int processId);

    public static IntPtr[] Dialogs(int[] fixturePids) {
        var allowed = new HashSet<int>(fixturePids);
        var result = new List<IntPtr>();
        EnumDesktopWindows(GetThreadDesktop(GetCurrentThreadId()), (window, ignored) => {
            int pid;
            var name = new StringBuilder(128);
            if (GetWindowThreadProcessId(window, out pid) != 0 &&
                (allowed.Contains(pid) || OwnedByBrowser(window, fixturePids[0])) &&
                GetClassName(window, name, name.Capacity) != 0 && name.ToString() == "#32770") {
                result.Add(window);
            }
            return true;
        }, IntPtr.Zero);
        return result.ToArray();
    }

    public static IntPtr[] FilenameEdits(IntPtr dialog) {
        var result = new List<IntPtr>();
        EnumChildWindows(dialog, (window, ignored) => {
            var name = new StringBuilder(128);
            if (GetClassName(window, name, name.Capacity) != 0 && name.ToString() == "Edit" &&
                (GetDlgCtrlID(window) == 1001 || GetDlgCtrlID(GetParent(window)) == 1148)) {
                result.Add(window);
            }
            return true;
        }, IntPtr.Zero);
        return result.ToArray();
    }

    public static bool Exists(IntPtr window) { return IsWindow(window); }

    public static bool AcceptOnIsolatedDesktop(IntPtr dialog, string target, bool allowEmptyDefault) {
        var desktop = new StringBuilder(256);
        int needed;
        if (!GetUserObjectInformation(GetThreadDesktop(GetCurrentThreadId()), 2, desktop, desktop.Capacity * 2, out needed) ||
            !desktop.ToString().StartsWith("SapifortisTest-", StringComparison.Ordinal) || !IsWindow(dialog)) return false;
        var edits = FilenameEdits(dialog);
        var button = GetDlgItem(dialog, 1);
        if (edits.Length != 1 || button == IntPtr.Zero || !IsChild(dialog, edits[0]) || !IsChild(dialog, button)) return false;
        var type = new StringBuilder(64);
        if (GetClassName(button, type, type.Capacity) == 0 || type.ToString() != "Button") return false;
        var value = new StringBuilder(1024);
        IntPtr result;
        var maximum = new IntPtr(value.Capacity);
        if (GetControlText(edits[0], 0x000D, maximum, value, 2, 1000, out result) == IntPtr.Zero) return false;
        var initial = value.ToString();
        if ((!allowEmptyDefault && System.IO.Path.GetFileName(initial) != System.IO.Path.GetFileName(target)) ||
            (allowEmptyDefault && initial.Length != 0)) return false;
        if (SetControlText(edits[0], 0x000C, IntPtr.Zero, target, 2, 1000, out result) == IntPtr.Zero) return false;
        value.Clear();
        if (GetControlText(edits[0], 0x000D, maximum, value, 2, 1000, out result) == IntPtr.Zero ||
            value.ToString() != target) return false;
        // BN_CLICKED (hiword zero) for the grounded IDOK button, without focus or input injection.
        return PostMessage(dialog, 0x0111, new IntPtr(1), button);
    }

    public static bool OwnedByBrowser(IntPtr window, int browserPid) {
        const uint GW_OWNER = 4;
        for (int depth = 0; depth < 8 && window != IntPtr.Zero; depth++) {
            int pid;
            if (GetWindowThreadProcessId(window, out pid) != 0 && pid == browserPid)
                return true;
            window = GetWindow(window, GW_OWNER);
        }
        return false;
    }
}
'@

$target = [IO.Path]::GetFullPath($File)
$directory = [IO.Path]::GetDirectoryName($target)
$canonicalTemp = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path.TrimEnd('\')
$fixture = (Resolve-Path -LiteralPath $directory).Path
$extension = if ($DownloadFixture) { '.bin' } elseif ($ModelFixture) { '.gguf' } elseif ($LanguageFixture) { '.sapilang' } else { '.html' }
$fixtureOpen = $ModelFixture -or $LanguageFixture
$fixtureNative = $DownloadFixture -or $fixtureOpen
if (($DownloadFixture -and $fixtureOpen) -or ($ModelFixture -and $LanguageFixture) -or ($DownloadFixture -and $Operation -ne 'save') -or
    ($fixtureOpen -and $Operation -ne 'open') -or
    ![IO.Path]::GetExtension($target).Equals($extension, [StringComparison]::OrdinalIgnoreCase) -or
    [IO.Path]::GetFileName($fixture) -notmatch '^sapifortis-test-[a-zA-Z0-9-]+$' -or
    !(Get-Item -LiteralPath $fixture).Parent.FullName.TrimEnd('\').Equals($canonicalTemp, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'The selection must be an approved disposable fixture destination.'
}
if (($Operation -eq 'open') -ne (Test-Path -LiteralPath $target)) {
  throw 'The selected fixture had an unexpected file existence state.'
}
$title = if ($DownloadFixture) {
  '^(Save download|Save with restart recovery|Save As|Save|Spara hämtad fil|Spara som|Spara|İndirilen dosyayı kaydet|Farklı Kaydet|Kaydet)$'
} elseif ($ModelFixture) {
  '^(Choose a local GGUF model|Yerel bir GGUF modeli seç|Välj en lokal GGUF-modell|Open|Öppna|Aç)$'
} elseif ($LanguageFixture) {
  '^(Install a signed language pack|İmzalı dil paketi kur|Installera ett signerat språkpaket|Open|Öppna|Aç)$'
} elseif ($Operation -eq 'save') {
  '^(Save As|Save|Spara som|Spara|Farklı Kaydet|Kaydet)$'
} else { '^(Open|Öppna|Aç)$' }
$deadline = [DateTime]::UtcNow.AddSeconds(9)
$descendants = [Windows.Automation.TreeScope]::Descendants
$nameId = New-Object Windows.Automation.PropertyCondition(
  [Windows.Automation.AutomationElement]::AutomationIdProperty, '1148')
$editControl = New-Object Windows.Automation.PropertyCondition(
  [Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Edit)
$nativeEditId = New-Object Windows.Automation.PropertyCondition(
  [Windows.Automation.AutomationElement]::AutomationIdProperty, '1001')
$editIdCondition = New-Object Windows.Automation.AndCondition($editControl, $nativeEditId)
$buttonId = New-Object Windows.Automation.PropertyCondition(
  [Windows.Automation.AutomationElement]::AutomationIdProperty, '1')
$ownedDialogs = New-Object 'System.Collections.Generic.HashSet[string]'
$fixturePids = @($BrowserPid)
if ($fixtureNative) {
  $fixturePids += @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $BrowserPid" | Select-Object -ExpandProperty ProcessId)
}
do {
  foreach ($handle in [BookmarkFixtureWindows]::Dialogs([int[]]$fixturePids)) {
    try { $window = [Windows.Automation.AutomationElement]::FromHandle($handle) }
    catch { [void]$ownedDialogs.Add('owned dialog could not be read by UI Automation'); continue }
    # Chromium can show the file picker from its UtilWin process, with the test browser as the owner.
    $ownedByBrowser = [BookmarkFixtureWindows]::OwnedByBrowser([IntPtr]$window.Current.NativeWindowHandle, $BrowserPid)
    if (!$ownedByBrowser -and (!$fixtureNative -or $window.Current.ProcessId -notin $fixturePids)) { continue }
    $name = $window.FindFirst($descendants, $nameId)
    $accept = $window.FindFirst($descendants, $buttonId)
    $edit = if ($name) { $name.FindFirst($descendants, $editControl) } else { $null }
    if (!$edit -and $name) { $edit = $name }
    if (!$edit -and $window.Current.Name -match $title) {
      $edit = $window.FindFirst($descendants, $editIdCondition)
      if (!$edit) {
        $nativeEdits = [BookmarkFixtureWindows]::FilenameEdits($handle)
        if ($nativeEdits.Length -eq 1) {
          try { $edit = [Windows.Automation.AutomationElement]::FromHandle($nativeEdits[0]) }
          catch { [void]$ownedDialogs.Add('one native filename edit could not be read by UI Automation') }
        }
      }
    }
    if ($fixtureNative) {
      [void]$ownedDialogs.Add("title match=$($window.Current.Name -match $title), filename field=$([bool]$edit), accept button=$([bool]$accept)")
    }
    if ($window.Current.Name -notmatch $title) { continue }
    $value = $null
    $invoke = $null
    if ($edit -and $accept -and $edit.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$value) -and
        $accept.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
      if (!$ownedByBrowser -and !$fixtureOpen -and [IO.Path]::GetFileName($value.Current.Value) -ne [IO.Path]::GetFileName($target)) {
        continue
      }
      $value.SetValue($target)
      if ($value.Current.Value -ne $target) { throw 'The native file picker did not retain the selected fixture.' }
      $invoke.Invoke()
      Write-Output 'Verified native browser file dialog accepted the fixture.'
      exit 0
    }
    if ($fixtureNative -and [BookmarkFixtureWindows]::AcceptOnIsolatedDesktop($handle, $target, $fixtureOpen)) {
      $dismissDeadline = [DateTime]::UtcNow.AddSeconds(3)
      do {
        if (![BookmarkFixtureWindows]::Exists($handle)) {
          Write-Output 'Verified native browser file dialog accepted the fixture.'
          exit 0
        }
        Start-Sleep -Milliseconds 75
      } while ([DateTime]::UtcNow -lt $dismissDeadline)
      throw 'The isolated native file dialog did not close after accepting the fixture.'
    }
  }
  Start-Sleep -Milliseconds 225
} while ([DateTime]::UtcNow -lt $deadline)
if ($fixtureNative) {
  $details = if ($ownedDialogs.Count) { $ownedDialogs -join '; ' } else { 'no owned classic dialog was visible' }
  throw "The browser-owned download dialog could not be operated ($details)."
}
throw 'The browser-owned file dialog or its filename control could not be identified.'
