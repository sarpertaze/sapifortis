# Adaptive Memory Engine

Sapifortis applies the Epic Light policy to every window. The Local Vault reads preferences saved by earlier versions and applies Epic Light when opening or restoring them. Open **Resource Monitor** from the browser menu to see current application measurements.

## Performance policy

| Setting | Stored ID | Continuous eligible idle time | Manual capacity | Icon cache, KiB | Concurrent icon fetches | Connection hints per minute |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Epic Light | `epic-light` | 5 s | 0 | 64 | 1 | 0 |

The build keeps automatic inactivity for websites disabled. Electron 45.6.1 exposes playback and navigation events, capture and sound queries, and a close operation that can respect a page veto. The API does not supply a synchronous, document-wide eligibility decision that covers unsaved form or editor changes, unsaved state in cross-origin frames, in-flight uploads, collaboration work, and arbitrary page-managed jobs. The scheduler accepts positive eligibility evidence only from a main-process capability. Production startup supplies no such capability. [Policy values](../src/shared/memory-profiles.ts) · [Pinned WebContents API](https://github.com/electron/electron/blob/v45.6.1/docs/api/web-contents.md) · [Chromium 156 browser eligibility policy](https://github.com/chromium/chromium/blob/156.0.8078.129/chrome/browser/performance_manager/policies/discard_eligibility_policy.cc#L392-L402)

Epic Light uses the minimal Home and pauses shell animation and speculative connections. GPU selection, hardware decode and Chromium driver protection use the normal engine behavior.

## Tab state and protection

The shell distinguishes visible and hidden live pages, saved tabs awaiting their first load, manual unload, automatic inactivity, reopening, and failed or crashed views. Selecting a saved workspace opens its selected panes. For qualified automatic inactivity, a tab must remain hidden and eligible through its entire interval. Both visible panes count even when keyboard focus is elsewhere. Power suspend cancels scheduled work and resume restarts eligibility from fresh observations, excluding sleep from elapsed idle time. [Window controller](../src/main/window.ts) · [Scheduler](../src/main/tab-inactivity.ts)

The scheduler uses one monotonic timer and handles up to eight deadlines per turn. Simultaneous expirations beyond eight continue on subsequent timer turns, with a requested delay of at least one millisecond and additional Windows timer and main-thread latency. On expiry it checks the exact page identity and navigation generation again. A native veto keeps the page live. An automatic transition publishes **Inactive** after the old contents report destruction. Opening a tab restores its address with GET in the original session. Saved state covers the tab identity, address, title and workspace layout. Scroll position, back/forward history, forms and in-memory page state require the original document.

The effective keep-active capacity is zero. Assignments saved by previous versions remain parked in the Local Vault and workspace backups.

Pinning, saved tab protection and profile site protection remain available for confirmed manual unload. They allocate no keep-active slots. Manual unload is also blocked for an effectively marked tab and for selected, split, navigating, playing, captured or downloading pages. The confirmation rechecks the exact contents and navigation version.

## Owned resources

One app-wide sampler reads the Windows low and high memory notification handles every two seconds. Three consecutive low samples enter low memory. Five consecutive high samples restore normal operation. A neutral signal retains the last classification and a failure or resume returns the classification to unknown until confirmed. Low memory cancels queued connection hints, stops icon requests and trims the app-owned cache to 64 KiB. [Windows notification API](https://learn.microsoft.com/en-us/windows/win32/api/memoryapi/nf-memoryapi-querymemoryresourcenotification) · [Governor](../src/main/memory-governor.ts)

The icon cache holds at most 192 entries. A request can read up to 96 KiB and has a 2.5-second deadline. The cache counts two bytes per character for its data strings and keys. Private cache entries are isolated and cleared when the private profile closes. The existing Chromium Blink, purge and Skia settings apply at startup. The pinned public API exposes whole-cache and targeted storage operations with different scope from a live Blink or Skia budget. [Startup](../src/main/index.ts) · [Electron Session API](https://www.electronjs.org/docs/latest/api/session)

Resource Monitor reads Electron process metrics only while visible or explicitly opened. It reports working set and private commit in MiB, samples by PID and creation time, and shows a tab's main renderer link when available. A shared process remains a single row. Off-process frames and workers can contribute to the app total. The benchmark measures Windows private working set separately. [Electron process metrics](https://www.electronjs.org/docs/latest/api/structures/process-metric) · [Windows counter definitions](https://learn.microsoft.com/en-us/windows/win32/memory/memory-performance-information)

## Benchmark reference

Earlier builds exposed six performance settings. Their benchmark records describe those builds and their measured workloads. [Benchmark protocol](BENCHMARKS.md)
