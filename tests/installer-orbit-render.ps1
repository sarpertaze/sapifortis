param(
    [Parameter(Mandatory, Position=0)][string]$Preview,
    [Parameter(Mandatory, Position=1)][string]$Evidence,
    [Parameter(Mandatory, Position=2)][ValidateSet('1033','1055','1053')][string]$Locale,
    [Parameter(Position=3)][ValidateSet('motion','reduced','uninstall','setup-cancel','languages-cancel','finish-close','finish-apply')][string]$Mode = 'motion'
)

$ErrorActionPreference = 'Stop'
$Preview = (Resolve-Path -LiteralPath $Preview).Path
if ([IO.Path]::GetFileName($Preview) -notin @('orbit-preview.exe', 'orbit-preview-static.exe', 'setup-cancel-preview.exe', 'uninstall-preview.exe')) {
    throw 'Pass the display-only NSIS fixture, using its expected executable filename.'
}

Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class SapifortisWizardCapture {
    delegate bool EnumerateWindow(IntPtr window, IntPtr context);
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumerateWindow callback, IntPtr context);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr window, EnumerateWindow callback, IntPtr context);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int processId);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr window, int id);
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")] public static extern int WindowStyle(IntPtr window, int index);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern IntPtr GetPropW(IntPtr window, string name);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern bool SystemParametersInfoW(int action, int param, out int value, int flags);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern int GetClassNameW(IntPtr window, StringBuilder name, int capacity);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern IntPtr SendMessageTimeoutW(IntPtr window, int message, IntPtr wparam, IntPtr lparam,
        uint flags, uint milliseconds, out IntPtr result);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern IntPtr SendMessageTimeoutW(IntPtr window, int message, IntPtr wparam, StringBuilder lparam,
        uint flags, uint milliseconds, out IntPtr result);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern bool PrintWindow(IntPtr window, IntPtr target, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr window, out uint key, out byte alpha, out uint flags);

    public static IntPtr[] Windows(int owner, IntPtr parent) {
        var result = new List<IntPtr>();
        EnumerateWindow callback = delegate(IntPtr window, IntPtr unused) {
            int pid;
            if (GetWindowThreadProcessId(window, out pid) != 0 && pid == owner && IsWindowVisible(window))
                result.Add(window);
            return true;
        };
        if (parent == IntPtr.Zero) EnumWindows(callback, IntPtr.Zero);
        else EnumChildWindows(parent, callback, IntPtr.Zero);
        return result.ToArray();
    }

    public static string ClassName(IntPtr window) {
        var text = new StringBuilder(128);
        GetClassNameW(window, text, text.Capacity);
        return text.ToString();
    }

    public static string Label(IntPtr window) {
        var text = new StringBuilder(1024);
        IntPtr result;
        SendMessageTimeoutW(window, 0x000D, new IntPtr(text.Capacity), text, 2, 350, out result);
        return text.ToString();
    }

    public static int ReadNumber(IntPtr window, int message) {
        IntPtr result;
        return SendMessageTimeoutW(window, message, IntPtr.Zero, IntPtr.Zero, 2, 350, out result) == IntPtr.Zero
            ? -1 : result.ToInt32();
    }

    public static void ButtonMessage(IntPtr window, int message, int argument) {
        IntPtr result;
        SendMessageTimeoutW(window, message, new IntPtr(argument), IntPtr.Zero, 2, 350, out result);
    }

    public static bool ClientAnimationEnabled() {
        int enabled;
        return SystemParametersInfoW(0x1042, 0, out enabled, 0) && enabled != 0;
    }

    public static int WindowOpacity(IntPtr window) {
        uint key, flags;
        byte alpha;
        return GetLayeredWindowAttributes(window, out key, out alpha, out flags) && (flags & 2) != 0 ? alpha : -1;
    }

}
'@

function Capture-Window([IntPtr]$WindowHandle, [string]$Destination, [System.Drawing.Rectangle]$Crop, [IntPtr[]]$WhiteLabels = @()) {
    $rect = [SapifortisWizardCapture+Rect]::new()
    if (![SapifortisWizardCapture]::GetWindowRect($WindowHandle, [ref]$rect)) { throw 'Window bounds were unavailable.' }
    $bitmap = [System.Drawing.Bitmap]::new(($rect.Right - $rect.Left), ($rect.Bottom - $rect.Top))
    try {
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try {
            $dc = $graphics.GetHdc()
            try {
                if (![SapifortisWizardCapture]::PrintWindow($WindowHandle, $dc, 2) -and
                    ![SapifortisWizardCapture]::PrintWindow($WindowHandle, $dc, 0)) { throw 'PrintWindow failed.' }
            } finally { $graphics.ReleaseHdc($dc) }
        } finally { $graphics.Dispose() }
        $midnight = 0
        for ($j = 4; $j -lt 18; $j++) {
            for ($i = 2; $i -lt 18; $i++) {
                $pixel = $bitmap.GetPixel([int]($bitmap.Width * $i / 20), [int]($bitmap.Height * $j / 20))
                if ($pixel.R -eq 28 -and $pixel.G -eq 22 -and $pixel.B -eq 53) { $midnight++ }
            }
        }
        if ($midnight -lt 18) { throw "Midnight background was not visible in $Destination (matching samples $midnight)." }
        $bitmap.Save($Destination, [System.Drawing.Imaging.ImageFormat]::Png)
        foreach ($textHandle in $WhiteLabels) {
            $textBounds = [SapifortisWizardCapture+Rect]::new()
            if (![SapifortisWizardCapture]::GetWindowRect($textHandle, [ref]$textBounds)) { throw 'Text bounds were unavailable.' }
            $leftInset = if ([SapifortisWizardCapture]::ClassName($textHandle) -eq 'Button') { 22 } else { 1 }
            $x0 = [Math]::Max(0, $textBounds.Left - $rect.Left + $leftInset)
            $y0 = [Math]::Max(0, $textBounds.Top - $rect.Top + 2)
            $x1 = [Math]::Min($bitmap.Width, $textBounds.Right - $rect.Left - 2)
            $y1 = [Math]::Min($bitmap.Height, $textBounds.Bottom - $rect.Top - 2)
            $white = 0
            for ($y = $y0; $y -lt $y1; $y++) {
                for ($x = $x0; $x -lt $x1; $x++) {
                    $pixel = $bitmap.GetPixel($x, $y)
                    $minimum = [Math]::Min($pixel.R, [Math]::Min($pixel.G, $pixel.B))
                    $maximum = [Math]::Max($pixel.R, [Math]::Max($pixel.G, $pixel.B))
                    # Antialiasing and layered composition blend the white glyph edges into Midnight.
                    if ($minimum -gt 203 -and ($maximum - $minimum) -lt 38) { $white++ }
                }
            }
            if ($white -lt 5) {
                $class = [SapifortisWizardCapture]::ClassName($textHandle)
                $style = '{0:x}' -f [SapifortisWizardCapture]::WindowStyle($textHandle, -16)
                $marker = [SapifortisWizardCapture]::GetPropW($textHandle, 'SapifortisMidnightControl')
                throw "White text was not visible for '$([SapifortisWizardCapture]::Label($textHandle))' ($class $style, theme $marker, bounds $x0,$y0–$x1,$y1)."
            }
        }
        if ($Crop.Width -gt 0) {
            $clip = $bitmap.Clone($Crop, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
            try {
                $clipPath = [IO.Path]::ChangeExtension($Destination, 'orbit.png')
                $clip.Save($clipPath, [System.Drawing.Imaging.ImageFormat]::Png)
                return (Get-FileHash -LiteralPath $clipPath -Algorithm SHA256).Hash
            } finally { $clip.Dispose() }
        }
    } finally { $bitmap.Dispose() }
}

$titles = @{'1033'=@('Installing files','Sapifortis is ready'); '1055'=@('Dosyalar kuruluyor','Sapifortis hazır');
    '1053'=@('Installerar filer','Sapifortis är redo')}
$finishDetails = @{'1033'='Setup is complete. Choose any options you want to apply when you finish.';
    '1055'='Kurulum tamamlandı. Bitirdiğinde uygulanmasını istediğin seçenekleri işaretle.';
    '1053'='Installationen är klar. Välj de alternativ du vill använda när du slutför den.'}
$finishOptions = @{'1033'=@('Launch Sapifortis Browser','Create a desktop shortcut');
    '1055'=@("Sapifortis Browser’ı başlat",'Masaüstü kısayolu oluştur');
    '1053'=@('Starta Sapifortis Browser','Skapa genväg på skrivbordet')}
$cancelLabels = @{'1033'=@('Install Sapifortis','Language packs','Close');
    '1055'=@("Sapifortis’i kur",'Dil paketleri','Kapat');
    '1053'=@('Installera Sapifortis','Språkpaket','Stäng')}
$uninstallText = @{'1033'=@('Uninstall Sapifortis','Uninstall','Your browser profile will stay on this computer');
    '1055'=@("Sapifortis’i kaldır",'Kaldır','Tarayıcı profilin bu bilgisayarda kalacak');
    '1053'=@('Avinstallera Sapifortis','Avinstallera','Din webbläsarprofil finns kvar')}
$evidencePath = (New-Item -ItemType Directory -Path $Evidence -Force).FullName
if ($Mode -eq 'uninstall' -and [IO.Path]::GetFileName($Preview) -ne 'uninstall-preview.exe') {
    throw 'The uninstall check accepts only the display-only uninstaller fixture.'
}
$launchArgs = "/LANG=$Locale"
if ($Mode -eq 'uninstall') { $launchArgs += ' _?=' + [IO.Path]::GetDirectoryName($Preview) }
$process = [Diagnostics.Process]::Start([Diagnostics.ProcessStartInfo]@{
    FileName = $Preview; Arguments = $launchArgs; UseShellExecute = $false
})
try {
    Write-Output "Windows client animation enabled=$([SapifortisWizardCapture]::ClientAnimationEnabled())"
    $deadline = [DateTime]::UtcNow.AddSeconds(20)
    $hashes = [Collections.Generic.HashSet[string]]::new()
    $snapshotCount = 0
    $animationPlaying = $false
    $wasOnProgress = $false
    $completed = $false
    $records = 0
    $measuredOpacity = -1
    $progressValues = [Collections.Generic.HashSet[int]]::new()
    $lastCapture = [DateTime]::MinValue
    $finishFirstSeen = $null
    $navigatedToLanguages = $false
    $branch = $cancelLabels[$Locale]
    while ([DateTime]::UtcNow -lt $deadline -and !$process.HasExited) {
        $dialog = [SapifortisWizardCapture]::Windows($process.Id, [IntPtr]::Zero) | Where-Object {
            [SapifortisWizardCapture]::ClassName($_) -eq '#32770'
        } | Select-Object -First 1
        if (!$dialog) { Start-Sleep -Milliseconds 80; continue }
        $measuredOpacity = [SapifortisWizardCapture]::WindowOpacity($dialog)
        $children = [SapifortisWizardCapture]::Windows($process.Id, $dialog)
        $labels = @($children | ForEach-Object { [SapifortisWizardCapture]::Label($_) })
        $header = [SapifortisWizardCapture]::GetDlgItem($dialog, 1046)
        $orbit = $header -ne [IntPtr]::Zero -and
            [SapifortisWizardCapture]::GetPropW($header, 'SapifortisInstallerOrbit') -ne [IntPtr]::Zero
        $cancel = [SapifortisWizardCapture]::GetDlgItem($dialog, 2)
        if ($Mode -eq 'languages-cancel' -and !$navigatedToLanguages -and $labels -contains $branch[0]) {
            $next = [SapifortisWizardCapture]::GetDlgItem($dialog, 1)
            if (!$next -or ![SapifortisWizardCapture]::IsWindowEnabled($next)) { throw 'The welcome Next button was unavailable.' }
            [SapifortisWizardCapture]::ButtonMessage($next, 0x00F5, 0)
            $navigatedToLanguages = $true
            continue
        }
        if (($Mode -eq 'setup-cancel' -and $labels -contains $branch[0]) -or
            ($Mode -eq 'languages-cancel' -and $labels -contains $branch[1])) {
            if (!$cancel -or ![SapifortisWizardCapture]::IsWindowEnabled($cancel)) { throw 'Cancel was disabled before committing installation.' }
            [SapifortisWizardCapture]::ButtonMessage($cancel, 0x00F5, 0)
            if (!$process.WaitForExit(3500)) { throw 'Clicking Cancel did not close the setup before committing.' }
            if ($process.ExitCode -ne 1) { throw "Cancel exit code was $($process.ExitCode), expected 1." }
            Write-Output "PASS $Mode closed before file writes, locale $Locale, exit $($process.ExitCode)."
            return
        }
        if ($Mode -eq 'uninstall') {
            $expected = $uninstallText[$Locale]
            if ($labels -contains $expected[0] -and $labels -contains $expected[1] -and
                ($labels -join "`n").Contains($expected[2])) {
                if ($orbit) { throw 'The install animation unexpectedly appeared in the uninstall wizard.' }
                Capture-Window $dialog (Join-Path $evidencePath "$Locale-uninstall.png") ([Drawing.Rectangle]::Empty)
                if ($measuredOpacity -ne 240) { throw 'The uninstall wizard opacity did not match Midnight.' }
                [ordered]@{ locale=$Locale; uninstallLabelsRead=$true; profileRetentionNotice=$true; windowOpacity=$measuredOpacity;
                    fixtureSha256=(Get-FileHash -LiteralPath $Preview).Hash } | ConvertTo-Json |
                    Set-Content -LiteralPath (Join-Path $evidencePath "$Locale-uninstall.json") -Encoding UTF8
                Write-Output "PASS localized uninstall preview, locale $Locale, profile-retention notice visible."
                return
            }
            Start-Sleep -Milliseconds 80
            continue
        }
        if ($labels -contains $titles[$Locale][1]) {
            if (!$finishFirstSeen) { $finishFirstSeen = [DateTime]::UtcNow }
            if (([DateTime]::UtcNow - $finishFirstSeen).TotalMilliseconds -lt 240) {
                Start-Sleep -Milliseconds 80
                continue
            }
            if ($orbit) { throw 'The animation was still visible on the finish page.' }
            $whiteLabels = @($children | Where-Object {
                $label = [SapifortisWizardCapture]::Label($_)
                $label -ceq $titles[$Locale][1] -or $label -ceq $finishDetails[$Locale]
            })
            if ($whiteLabels.Count -lt 2) { throw 'The finish title or description was missing.' }
            $optionButtons = @()
            foreach ($option in $finishOptions[$Locale]) {
                $button = $children | Where-Object {
                    [SapifortisWizardCapture]::ClassName($_) -eq 'Button' -and
                    [SapifortisWizardCapture]::Label($_) -ceq $option
                } | Select-Object -First 1
                if (!$button -or [SapifortisWizardCapture]::ReadNumber($button, 0x00F0) -ne 0) {
                    throw "The finish option was missing or checked by default ($option)."
                }
                $whiteLabels += $button
                $optionButtons += $button
            }
            if ($Mode -in @('finish-close','finish-apply')) {
                if (!$cancel -or ![SapifortisWizardCapture]::IsWindowEnabled($cancel)) { throw 'The finish-page dismiss button was disabled.' }
                if ([SapifortisWizardCapture]::Label($cancel) -cne $branch[2]) { throw 'The finish-page dismiss button was not labelled Close.' }
                foreach ($optionButton in $optionButtons) {
                    [SapifortisWizardCapture]::ButtonMessage($optionButton, 0x00F1, 1)
                    if ([SapifortisWizardCapture]::ReadNumber($optionButton, 0x00F0) -ne 1) { throw 'The test could not check a finish option.' }
                }
                $actionButton = if ($Mode -eq 'finish-apply') { [SapifortisWizardCapture]::GetDlgItem($dialog, 1) } else { $cancel }
                $expectedExit = if ($Mode -eq 'finish-apply') { 42 } else { 0 }
                if (!$actionButton -or ![SapifortisWizardCapture]::IsWindowEnabled($actionButton)) { throw 'The finish-page action button was disabled.' }
                [SapifortisWizardCapture]::ButtonMessage($actionButton, 0x00F5, 0)
                if (!$process.WaitForExit(4500)) {
                    foreach ($window in [SapifortisWizardCapture]::Windows($process.Id, [IntPtr]::Zero)) {
                        Write-Output "Remaining window: $([SapifortisWizardCapture]::Label($window))"
                        $remaining = [SapifortisWizardCapture]::Windows($process.Id, $window) | ForEach-Object { [SapifortisWizardCapture]::Label($_) }
                        Write-Output ($remaining -join ' | ')
                    }
                    throw "$Mode did not dismiss the finish page."
                }
                if ($process.ExitCode -ne $expectedExit) { throw "$Mode exit code was $($process.ExitCode), expected $expectedExit." }
                Write-Output "PASS $Mode, locale $Locale, exit $($process.ExitCode)."
                return
            }
            $completed = $true
            Capture-Window $dialog (Join-Path $evidencePath "$Locale-$Mode-finish.png") ([Drawing.Rectangle]::Empty) $whiteLabels
            break
        }
        if ($labels -notcontains $titles[$Locale][0]) { Start-Sleep -Milliseconds 80; continue }
        if ($Mode -in @('setup-cancel','languages-cancel')) { throw 'The cancel test reached the commit page.' }
        if ($cancel -and [SapifortisWizardCapture]::IsWindowEnabled($cancel)) { throw 'Cancel was active while the fixture committed files.' }
        $progress = $children | Where-Object { [SapifortisWizardCapture]::ClassName($_) -eq 'msctls_progress32' } | Select-Object -First 1
        if (!$progress) { throw 'The stock installation progress control disappeared.' }
        [void]$progressValues.Add([SapifortisWizardCapture]::ReadNumber($progress, 0x0408))
        $wasOnProgress = $true
        $list = $children | Where-Object { [SapifortisWizardCapture]::ClassName($_) -eq 'SysListView32' } | Select-Object -First 1
        if ($list) { $records = [Math]::Max($records, [SapifortisWizardCapture]::ReadNumber($list, 0x1004)) }
        if ($Mode -eq 'reduced' -and $orbit) { throw 'Animation was active in the reduced-motion fixture.' }
        if ($orbit) { $animationPlaying = $true }
        if ($snapshotCount -lt 3 -and ([DateTime]::UtcNow - $lastCapture).TotalMilliseconds -gt 235 -and
            ($orbit -or $Mode -eq 'reduced')) {
            $crop = [Drawing.Rectangle]::Empty
            if ($orbit) {
                $outer = [SapifortisWizardCapture+Rect]::new()
                $inner = [SapifortisWizardCapture+Rect]::new()
                if (![SapifortisWizardCapture]::GetWindowRect($dialog, [ref]$outer) -or
                    ![SapifortisWizardCapture]::GetWindowRect($header, [ref]$inner)) { throw 'Animation bounds were unavailable.' }
                $crop = [Drawing.Rectangle]::new(($inner.Left - $outer.Left), ($inner.Top - $outer.Top),
                    ($inner.Right - $inner.Left), ($inner.Bottom - $inner.Top))
            }
            $hash = Capture-Window $dialog (Join-Path $evidencePath "$Locale-$Mode-$snapshotCount.png") $crop
            if ($hash) { [void]$hashes.Add($hash) }
            $snapshotCount++
            $lastCapture = [DateTime]::UtcNow
        }
        Start-Sleep -Milliseconds 70
    }
    if ($Mode -eq 'uninstall') { throw 'The localized uninstall page was not readable.' }
    if (!$wasOnProgress -or !$completed -or $records -lt 3) { throw "Progress and finish were not both verified (detail rows $records)." }
    if ($measuredOpacity -ne 240) { throw 'The progress wizard opacity did not match Midnight.' }
    if ($progressValues.Count -lt 2) { throw 'The displayed progress did not observe changing NSIS positions.' }
    if ($Mode -eq 'motion' -and (!$animationPlaying -or $hashes.Count -lt 2)) {
        throw "Native playback or frame change not verified (playing $animationPlaying, distinct captures $($hashes.Count))."
    }
    [ordered]@{ locale=$Locale; mode=$Mode; animationPlaying=$animationPlaying; distinctFrames=$hashes.Count;
        emittedDetailRows=$records; localizedProgressAndFinish=$true; uncheckedFinishOptions=$true;
        whiteFinishText=$true;
        windowOpacity=$measuredOpacity; nativeProgressPositions=@($progressValues | Sort-Object);
        installFixtureSha256=(Get-FileHash -LiteralPath $Preview).Hash } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $evidencePath "$Locale-$Mode.json") -Encoding UTF8
    Write-Output "PASS NSIS orbital progress, locale $Locale, mode $Mode, $($hashes.Count) distinct frames, $records detail rows."
} finally {
    if (!$process.HasExited) { $process.Kill(); $process.WaitForExit() }
    $process.Dispose()
}
