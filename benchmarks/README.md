# Browser performance calibration

The campaign contains ten scenarios. BrowserBench contributes one selected workload from each of three published suites. The remaining cases use fixed loopback documents with no remote dependencies. Each result identifies its browser, execution adapter and window mode. A headless calibration measures an intentionally different browser state from the fixed foreground working-set protocol.

| Case | Workload |
| --- | --- |
| `speedometer_3.1` | TodoMVC JavaScript ES6 Webpack, one iteration |
| `jetstream_2.2` | The `richards` JavaScript test |
| `motionmark_1.3` | The `Multiply` graphics test |
| `article-load` | Parse and render 96 fixed article items, then count the rendered document nodes |
| `long-scroll` | Scroll the loaded document in eight increments separated by animation frames |
| `live-filter` | Apply 18 list filters and count the visible items after painting |
| `form-typing` | Update the form model with an input event for each character |
| `canvas-draw` | Draw 1,800 rectangles and read a canvas pixel |
| `wasm-compute` | Instantiate a local arithmetic module and call its export 100,000 times |
| `fetch-sequence` | Receive eight 128 KiB responses concurrently from loopback |

## Headless campaign

Use the exact named unpacked Sapifortis candidate and the detected Windows browser executables. The default adapter uses the stock Chromium DevTools Protocol on loopback. The three standalone browsers use Chromium’s headless mode. Sapifortis retains its actual shell and remote page views in a hidden BaseWindow and explicitly reports that native visibility state. Its benchmark entry requires a package built with the disposable `--temporary-profile --hidden-test-window` path. The runner checks this capability before starting the candidate and records the loaded document’s visibility and dimensions.

```powershell
node benchmarks/campaign.mjs --sapifortis-exe=path/to/win-unpacked/Sapifortis.exe
```

The official runner is installed Crossbench `1.2026.02` from Chromium commit `edff52ab24d0f7b1745ade337394b6c84fd9cd46`. Use its native headless driver for Chrome, Edge and Brave calibration. Brave uses the upstream explicit Chromium configuration with its own executable and the Chromium version returned by a preliminary headless CDP call. The recommended suite commands use the official BrowserBench Speedometer site and the Chromium-maintained JetStream and MotionMark mirrors. The Crossbench logs record the effective URL, browser, driver, selected workload and probe output for each run.

```powershell
node benchmarks/campaign.mjs --adapter=crossbench --browser=chrome,edge,brave
```

`--cases=` accepts comma-separated IDs from the table. `--out=` sets the evidence directory. The controlled fixture scores come from the CDP harness. The official Crossbench adapter records its own page actions, reports and benchmark probe outputs. Compare values only among matching window modes, adapters and workloads.

## Fixed foreground private working set

The fixed runner uses one new headful browser process with ten documents served on separate loopback origins. It starts the measurement clock once all ten document markers have loaded. The sampler reads Windows `WorkingSetPrivate`, `WorkingSet` and `PrivateBytes` at 120, 122, 124, 126, 128, 130 and 132 seconds. It verifies the browser’s process tree using timestamps, checks the foreground window owner on each sample, and reports retention, actual sample offsets and the median for each counter. Distinct loopback ports give distinct web origins while sharing a loopback network site. This design isolates document and browser variability and does not reproduce a ten-public-site browsing workload.

The official runner and suite documentation describe the supported engines and workload families. [Crossbench](https://chromium.googlesource.com/crossbench/) · [BrowserBench](https://browserbench.org/).
