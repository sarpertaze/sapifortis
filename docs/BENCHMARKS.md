# Sapifortis 0.9 beta performance

## Tab Inactivity and Performance Profiles campaign

Run the fixed campaign from the checkout after the isolated runtime and packaged smoke checks. It freezes the candidate, the installed Brave executable, the ten-site main mix, the host and measurement controls before an attempt. With the applicable preconditions satisfied, the order is Brave, Epic Light, Ultra Light, Light, Balanced, Heavy, then Ultra Heavy. Ultra Heavy uses its two default manual slots on the first two background workload positions. The seven slots each permit one launch. Record launch requests before starting the browser.

```powershell
node benchmarks/tab-inactivity-campaign.mjs --preflight --sapifortis-exe release/tab-inactivity-20261206-r2/win-unpacked/Sapifortis.exe
node benchmarks/tab-inactivity-campaign.mjs --sapifortis-exe release/tab-inactivity-20261206-r2/win-unpacked/Sapifortis.exe
```

Each attempt uses a disposable profile. The foreground window targets a 1280 × 680 CSS-pixel page viewport with a two-pixel tolerance and matching device pixel ratio. The Windows sampler targets 120, 122, 124, 126, 128, 130 and 132 seconds after the final usable foreground site and setup. The first sample permits 500 ms start drift and the two-second cadence permits 30% interval deviation. Keep the foreground throughout settling and sampling. Classify missing owned processes or counter rows, focus recovery, and invalid timing as invalid. Capture lifecycle state through the shell and avoid selecting background tabs or running page probes during the sample window.

The headline is the median across seven sums of Windows private working-set bytes from the complete owned tree. Private commit and summed working set are supplemental. Compare every valid Sapifortis absolute median with its MiB band and, when Brave has a valid median, calculate `100 × mode bytes / Brave bytes`. Use the one-decimal result and include both boundaries in each test. Preserve all raw bytes and valid out-of-band values. The seven samples describe within-attempt spread only.

After the window, check each logical tab for usable foreground restoration. Measure retained switching and reopened pages separately. Heavy and Ultra Heavy then exercise a local gaming and video workload in their measured instances. The public memory and local feature results have separate acceptance gates. [Windows sampler](../benchmarks/browser-process-sample.ps1)

## Historical Adaptive Memory Engine foreground comparison

The named `same-foreground-120` protocol uses the packaged Windows x64 candidate and a dedicated installed comparison browser. It loads the ten pinned public sites and validates the final foreground visit before starting the clock. The first sample is scheduled for 120 seconds after that visit. Seven samples run two seconds apart. The runner rejects a foreground loss, an identity or attribution mismatch, and a workload or viewport change. The raw record includes states at both ends of sampling, Windows counter bytes, process creation stamps, and usable-tab switch and interaction observations.

Use `mode-native` to allow each browser's normal policy. Use `fully-retained` to require continuous page identity and time origin through reactivation. A comparator's hidden lifecycle or protection state stays unknown when the automation cannot observe it without activating the page. Loopback debugging and separate post-sample tracing are test-only. The historical 60-second and recovered-focus runs keep their original evidence scope. [Paired runner](../benchmarks/paired-browser-comparison.mjs) · [Windows counters](../benchmarks/browser-process-sample.ps1)

```powershell
node benchmarks/browser-comparison.mjs paired --protocol same-foreground-120 --workload ten --mode balanced --comparator brave --contract mode-native --rounds 7 --max-attempts 10 --no-recovery --sapifortis-exe release/adaptive-memory-20261206-r4/win-unpacked/Sapifortis.exe --output evidence/adaptive-memory/balanced-brave-primary.json
```

The historical runner also supports a single candidate arm for screening, an extended public mix and separately classified loopback fixtures. Its round counts, historical comparator, and recovery or diagnostics options belong to earlier protocols.

| Index | Calculation | Interpretation |
| --- | --- | --- |
| Memory | 100 × Sapifortis private working-set median ÷ Brave private working-set median | Lower consumes less resident memory. Balanced's 5% gate requires an index at or below 95. |
| Switch performance | 100 × Brave median retained-tab switch-to-ready time ÷ Sapifortis median | Higher reflects faster validated tab switches. |

The result must name the actual comparator, setting, executable fingerprint, workload, and valid run count. Calculate paired indexes first and then summarize the paired distribution. Compare responsiveness using the same stimuli and report p95 alongside the median. For exploratory screening, flag a candidate retained-switch median above 35 ms or p95 above 175 ms. These provisional thresholds round the baseline figures of 23.59 ms and 140.58 ms upward and leave room for the spread observed in that single baseline pair. The CPU screening limit is the previous paired baseline median plus 0.25 host percentage points under a matched counter method. The baseline pair used a focus recovery in the Sapifortis arm. It provides engineering context ahead of repeatability evidence.

## Earlier fixture measurements

Measured on Windows 11 Pro build 26300, Intel Core i5-13500H with 16 logical processors, 13.70 GiB of OS-visible memory, and 125% display scaling. The build used Electron 45.6.1 and Chromium 156.0.8078.129. The production-mode source build ran in the foreground with Playwright attached and the sandbox policy enabled. Browsed pages were reproducible same-origin loopback fixtures.

Run `npm.cmd run build:native`, `npm.cmd run build`, and `npm.cmd run benchmark` from the project directory. The script uses disposable profiles.

## Startup

| Scenario | Median to usable shell bridge | Range | Runs |
| --- | ---: | ---: | ---: |
| New local profile, warm OS file cache | 397 ms | 395–414 ms | 3 |
| Reused local profile, warm OS file cache | 396 ms | 393–400 ms | 3 |

Elapsed time runs from Playwright launch to a responding Sapifortis shell with tab state. These runs did not drop OS caches or measure time from a fresh Windows boot.

## Memory and CPU

The table reports medians of three consecutive 700 ms samples per workload. CPU is percentage of the host's total logical CPU capacity. Each row sums Electron's reported application processes. Working-set totals can count shared resident pages more than once. Windows private commit is shown separately and can include nonresident pages. [Electron 45.6.1 implementation and units](https://github.com/electron/electron/blob/v45.6.1/shell/browser/api/electron_api_app.cc#L1384-L1447)

| Workload | Summed working set | Private commit | CPU | Processes |
| --- | ---: | ---: | ---: | ---: |
| Default home, static Matrix | 397.5 MiB | 263.5 MiB | 0.044% | 4 |
| Minimal home | 397.4 MiB | 281.1 MiB | 0.081% | 4 |
| Visible animated Matrix | 411.5 MiB | 315.1 MiB | 1.769% | 4 |
| 1 loaded fixture tab | 519.1 MiB | 359.8 MiB | 0.172% | 5 |
| 5 loaded fixture tabs | 931.4 MiB | 484.3 MiB | 0.117% | 9 |
| 10 loaded fixture tabs | 1,450.9 MiB | 636.5 MiB | 0.126% | 14 |
| 25 loaded fixture tabs | 3,002.2 MiB | 1,090.3 MiB | 0.220% | 29 |
| 25 after unloading and restoring one tab | 3,008.0 MiB | 1,091.6 MiB | 0.243% | 29 |
| 1 after closing 24 tabs | 598.8 MiB | 524.3 MiB | 0.075% | 5 |

The measured static home passed the 1% idle CPU target. Its summed working set exceeded the 300 MB target. Starting with a new profile and warm OS caches reached the shell within the 3-second target. Matrix animation stayed off by default. After closing 24 tabs, the process count returned to five and the memory samples remained above the initial single-tab row. The short sample does not establish long-running memory behavior.

## Native filtering

On desktop Node 24.14.0, the compiled Windows x64 addon took a median **0.0186 ms per decision**, with run means from 0.0170 to 0.0187 ms. Each of three runs made 300 sequential native calls alternating an allowed URL and a tracker URL. Timing includes the async Node-API boundary. The Electron fixture suite separately recorded real network cancellation and exception behavior. These runs establish a local baseline. Comparative browser, sustained and cross-origin stress, GPU, PDF throughput, and cold-system startup measurements remain open.
