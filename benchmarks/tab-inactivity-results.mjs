import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";

const project = fileURLToPath(new URL("../", import.meta.url));
const mib = 1048576n;
const fields = ["privateResident", "privateCommit", "workingSet"];
const campaignSlots = [
  { browser: "brave", mode: null, name: "Brave" },
  { browser: "sapifortis", mode: "epic-light", name: "Epic Light", absolute: [2474, 2774], index: [350, 392] },
  { browser: "sapifortis", mode: "ultra-light", name: "Ultra Light", absolute: [3374, 3749], index: [477, 530] },
  { browser: "sapifortis", mode: "light", name: "Light", absolute: [4499, 4874], index: [636, 689] },
  { browser: "sapifortis", mode: "balanced", name: "Balanced", absolute: [6373, 6673], index: [901, 944] },
  { browser: "sapifortis", mode: "fast", name: "Heavy", absolute: [7873, 8622], index: [1113, 1220] },
  { browser: "sapifortis", mode: "ultra-fast", name: "Ultra Heavy", absolute: [10497, 11247], index: [1485, 1591] },
];

const roundTenth = (numerator, denominator) => (20n * numerator + denominator) / (2n * denominator);
const ceiling = (numerator, denominator) => (numerator + denominator - 1n) / denominator;
const decimalTenth = (value) => (Number(value) / 10).toFixed(1);

function fraction(numerator, denominator) {
  return { numerator: String(numerator), denominator: String(denominator), value: Number(numerator) / Number(denominator) };
}

export function assessBand(numerator, denominator, band) {
  const [low, high] = band.map(BigInt);
  const tenths = roundTenth(numerator, denominator);
  const result = tenths < low ? "Below band" : tenths > high ? "Above band" : "In band";
  return { result, decimal: decimalTenth(tenths), ...fraction(numerator, denominator),
    published: band.map(decimalTenth),
    signedDistanceFromLower: fraction(10n * numerator - low * denominator, 10n * denominator),
    signedDistanceFromUpper: fraction(10n * numerator - high * denominator, 10n * denominator),
  };
}

function boundsInBytes(band, valueDivisor, valueMultiplier, useRounded) {
  const [low, high] = band.map(BigInt);
  const scale = (useRounded ? 20n : 10n) * valueMultiplier;
  const lowerNumerator = (useRounded ? 2n * low - 1n : low) * valueDivisor;
  const upperNumerator = (useRounded ? 2n * high + 1n : high) * valueDivisor;
  return [ceiling(lowerNumerator, scale), useRounded ? ceiling(upperNumerator, scale) - 1n : upperNumerator / scale];
}

export function overlap(absolute, index, reference, useRounded) {
  const absoluteBounds = boundsInBytes(absolute, mib, 1n, useRounded);
  const indexBounds = boundsInBytes(index, reference, 100n, useRounded);
  const low = absoluteBounds[0] > indexBounds[0] ? absoluteBounds[0] : indexBounds[0];
  const high = absoluteBounds[1] < indexBounds[1] ? absoluteBounds[1] : indexBounds[1];
  const interval = (values) => ({ bytes: values.map(String), MiB: values.map((value) => Number(value) / Number(mib)) });
  return { absolute: interval(absoluteBounds), fromIndex: interval(indexBounds), intersection: low <= high ? interval([low, high]) : null,
    gapBytes: low > high ? String(low - high) : "0" };
}

function rawSummary(journal, record) {
  const checks = [];
  const rows = record.headline?.samples ?? [];
  const counts = { journal: journal.length, asCopied: rows.length };
  const totals = Object.fromEntries(fields.map((field) => [field, []]));
  if (journal.length !== 7 || rows.length !== 7) checks.push("Expected seven Windows journal rows and seven copied rows");
  for (const [index, sample] of journal.entries()) {
    const label = `sample ${index + 1}`;
    const recorded = rows[index];
    const copy = recorded && { ...recorded, processes: recorded.processes?.map(({ classification, ...row }) => row) };
    if (!isDeepStrictEqual(copy, sample)) checks.push(`The copied ${label} differs from its Windows journal row`);
    if (!sample.foregroundAtStart || !sample.foregroundAtEnd || sample.foregroundRecoveries !== 0) {
      checks.push(`The frozen foreground conditions failed in ${label}`);
    }
    const delta = index ? sample.startElapsedMs - journal[index - 1].startElapsedMs - 2000
      : Date.parse(sample.startUtc) - Date.parse(record.headline?.targetStartUtc);
    if (!Number.isFinite(delta) || Math.abs(delta) > (index ? 600 : 500)) checks.push(`The schedule disagrees in ${label}`);
    const processes = sample.processes ?? [];
    const pids = processes.map(({ pid }) => pid);
    const identities = processes.map(({ pid, creationUtc }) => `${pid}/${creationUtc}`);
    const discovered = sample.discoveredPids ?? [];
    const missing = sample.missingPids ?? [];
    const root = record.launch;
    if (!root || !processes.some(({ pid, creationUtc }) => pid === root.rootPid && creationUtc === root.creationUtc) ||
        sample.rootCreationUtc !== root.creationUtc || missing.length || pids.length !== new Set(pids).size ||
        identities.length !== new Set(identities).size || discovered.length !== pids.length ||
        pids.some((pid) => !discovered.includes(pid))) checks.push(`Unreconciled process census in ${label}`);
    for (const field of fields) {
      if (!processes.every((row) => Number.isSafeInteger(row[field]) && row[field] >= 0)) {
        checks.push(`Invalid integer ${field} in ${label}`);
        continue;
      }
      totals[field].push(processes.reduce((sum, row) => sum + BigInt(row[field]), 0n));
    }
  }
  if (checks.length) return { ...counts, checks, statistics: null };

  const statistics = Object.fromEntries(fields.map((field) => {
    const raw = totals[field];
    const sorted = [...raw].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    const prior = record.headline?.bytes?.[field];
    const summary = { samples: raw.map(String), min: String(sorted[0]), median: String(sorted[3]), max: String(sorted[6]) };
    if (!prior || !isDeepStrictEqual(prior.samples?.map(String), summary.samples) ||
        !["min", "median", "max"].every((name) => String(prior[name]) === summary[name])) {
      checks.push(`The independently calculated ${field} totals differ from the slot summary`);
    }
    return [field, summary];
  }));
  return { ...counts, checks, statistics };
}

function tabSnapshot(checkpoint) {
  if (!checkpoint) return null;
  const lifecycle = {};
  for (const { state, lifecycle: phase } of checkpoint.tabs ?? []) lifecycle[state ?? phase ?? "unknown"] = (lifecycle[state ?? phase ?? "unknown"] ?? 0) + 1;
  return { logical: checkpoint.logicalCount, targets: checkpoint.observedTargetCount, lifecycle,
    keepActive: checkpoint.keepActive ?? null, inactivityAvailable: checkpoint.inactivityAvailable ?? null };
}

async function optional(path) {
  try { return (await readFile(path, "utf8")).replace(/^\uFEFF/, ""); }
  catch (error) { if (error.code !== "ENOENT") throw error; return null; }
}

function decodeJsonl(text) {
  const rows = [];
  const errors = [];
  for (const [index, line] of (text ?? "").split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); }
    catch { errors.push("Malformed JSONL at line " + (index + 1)); }
  }
  return { rows, errors };
}
function decodeJson(text) { return text === null ? null : JSON.parse(text); }

const textCell = (value) => String(value ?? "—").replaceAll("|", "\\|").replace(/[\r\n]+/g, " ");
const cellLink = (path, label) => `[${label}](${path.replaceAll(sep, "/")})`;
const number = (value, decimalPlaces = 1) => Number.isFinite(value) ? value.toFixed(decimalPlaces) : "—";
const ms = (value) => Number.isFinite(value) ? `${number(value)} ms` : "—";

function buildLabel(result) {
  const build = result.build;
  if (!build) return "—";
  const version = build.fileVersionInfo?.ProductVersion ?? build.productVersion ?? "version unavailable";
  const product = result.browser === "brave" ? /^\d+\.(\d+\.\d+\.\d+)$/.exec(version)?.[1] : result.appVersion;
  const chromium = /(?:Chrome|Chromium)\/([\d.]+)/.exec(result.runtime?.product ?? result.runtime?.userAgent ?? "")?.[1];
  const engine = chromium ? ` / Chromium ${chromium}` : build.engine?.directory ? ` / engine ${build.engine.directory}` : "";
  const fingerprint = build.hashes?.executable ? " / `" + build.hashes.executable.slice(0, 12) + "…`" : "";
  return (product ? product + " / " : "") + "PE " + version + engine + fingerprint;
}

function showSnapshot(snapshot) {
  if (!snapshot) return "—";
  const { logical, targets, lifecycle } = snapshot;
  const states = Object.entries(lifecycle).map(([state, count]) => `${count} ${state}`).join(", ");
  return `${logical ?? "?"} logical / ${targets ?? "?"} targets${states ? ` (${states})` : ""}`;
}

function showQuota(states) {
  const [first, last] = [states.start?.keepActive, states.end?.keepActive];
  const describe = (state) => state ? `${state.used}/${state.capacity}` : "—";
  return first && last && describe(first) === describe(last) ? describe(first) : `${describe(first)} → ${describe(last)}`;
}

function showLatency(latency) { return latency ? `${ms(latency.p50)} p50, ${ms(latency.p95)} p95 (n=${latency.count})` : "—"; }

function videoDescription(probe, expectedSize) {
  if (!probe) return `Unverified (${expectedSize} expected)`;
  const video = probe.video;
  if (!video) return `Unverified (${probe.reason ?? `${expectedSize} expected`})`;
  const media = video.record?.media;
  const decoder = Object.values(video.decoder?.players ?? {}).map(({ properties }) => {
    const name = properties.kVideoDecoderName;
    if (!name) return null;
    const platform = properties.kIsPlatformVideoDecoder;
    return `${name}${platform === undefined ? "" : ` (platform=${platform})`}`;
  }).filter(Boolean).join(", ");
  const backend = decoder || "decoder unverified";
  const gpuDecode = probe.gpu?.featureStatus?.video_decode;
  const dimensions = media?.width && media.height ? `${media.width}×${media.height}` : `${expectedSize} expected`;
  const fullscreen = video.mediaChecks?.fullscreenRoundTrip && probe.timingVerified !== false
    ? "Fullscreen round trip measured" : "Fullscreen round trip unverified";
  const playback = video.mediaChecks?.completePlayback && video.mediaChecks.fullResolution && video.mediaChecks.frameCounters && probe.timingVerified !== false
    ? "Playback measured" : "Playback unverified";
  const mediaDuration = media?.currentTimeSeconds == null ? "—" : `${number(media.currentTimeSeconds, 2)} s of media played`;
  const playbackDuration = video.record?.endedAtMs == null ? "—" : `${number(video.record.endedAtMs / 1000, 3)} s elapsed`;
  return `${playback} (${dimensions}, ${number(video.outputFrameRate, 2)} presented fps, ${mediaDuration}, ${playbackDuration}, ` +
    `${video.counters?.totalVideoFrames ?? "—"} frames, ${video.counters?.droppedVideoFrames ?? "—"} dropped, ` +
    `${video.counters?.corruptedVideoFrames ?? "—"} corrupted, ${ms(video.firstFrameMs)} first frame, ` +
    `${video.rebufferCount ?? "—"} rebuffer ${video.rebufferCount === 1 ? "event" : "events"} totaling ${ms(video.rebufferMs)}, ` +
    `${backend}${gpuDecode ? `, GPU decode ${gpuDecode}` : ""}). ` +
    `${fullscreen}${video.reason ? ` (${video.reason.split(/\r?\n/, 1)[0]})` : ""}.`;
}

function gameDescription(game) {
  if (!game) return "Unverified";
  const adapter = game.detail?.adapter;
  const renderer = game.detail?.renderer?.match(/NVIDIA GeForce [^()]+/)?.[0] ?? game.detail?.renderer ??
    (adapter?.vendor ? [adapter.vendor.toUpperCase(), adapter.architecture].filter(Boolean).join(" ") : null);
  const inputs = game.inputs?.map(({ inputToRenderSubmitMs }) => inputToRenderSubmitMs).filter(Number.isFinite);
  const interval = inputs?.length ? `, ${ms(Math.min(...inputs))}–${ms(Math.max(...inputs))} input to render submission (n=${inputs.length})` : "";
  return `${game.status}${game.detail?.api ? ` (${game.detail.api}${renderer ? `, ${renderer.trim()}` : ""})` : ""}` +
    `${game.frameStatistics ? `, ${ms(game.frameStatistics.p95Ms)} frame p95` : ""}` + interval +
    `${game.reason ? `, ${game.reason.split(/\r?\n/, 1)[0]}` : ""}`;
}

function signed(distance) {
  if (!distance) return "—";
  return `${distance.value >= 0 ? "+" : ""}${number(distance.value, 4)}`;
}

function overlapDescription(band) {
  if (!band) return "Unverified";
  const interval = band.intersection;
  return interval ? `${number(interval.MiB[0], 4)}–${number(interval.MiB[1], 4)} MiB` : `Empty (${band.gapBytes} bytes between bounds)`;
}

function renderMarkdown(report) {
  const candidate = report.candidate;
  const hash = (suffix) => candidate?.artifacts?.find(({ path }) => path.endsWith(suffix))?.sha256 ?? "unavailable";
  const lines = [
    `# ${candidate?.id ?? "Sapifortis candidate"} comparison results`, "",
    `Candidate ${candidate?.productVersion ?? "unavailable"}, Electron ${candidate?.electronLock ?? "unavailable"}. ` +
      "Executable SHA-256 `" + hash("/Sapifortis.exe") + "`. ASAR SHA-256 `" + hash("/app.asar") + "`.", "",
    "| Slot and headline status | Browser or mode | Build | Logical, target and lifecycle counts at start → end | Effective keep active used/capacity | Windows samples | Median private bytes | MiB | Brave index | Absolute result | Index result | Retained switch | Reloaded reopen | Raw evidence |",
    "| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- | --- | --- | --- |",
  ];
  for (const result of report.slots) {
    const { start, end } = result.states;
    const raw = result.recordPath ? cellLink(result.recordPath, "Slot JSON") : "—";
    const journal = result.windowsPath ? ` · ${cellLink(result.windowsPath, "Windows JSONL")}` : "";
    const values = [
      `${result.slot} · ${result.headlineStatus}`, result.name, buildLabel(result), `${showSnapshot(start)} → ${showSnapshot(end)}`,
      showQuota(result.states), result.windowsSampleCount, result.medianBytes,
      result.headlineMiB?.decimal ?? "—", result.memoryIndex?.decimal ?? "—",
      result.slot === 1 ? "Reference" : result.absolute?.result ?? "Unverified",
      result.slot === 1 ? "Reference" : result.index?.result ?? "Unverified",
      showLatency(result.latencyMs?.switchToReady), showLatency(result.latencyMs?.reopenToReady), raw + journal,
    ];
    lines.push(`| ${values.map(textCell).join(" | ")} |`);
  }

  const ledgerLink = report.ledgerPresent ? cellLink("launch-ledger.jsonl", "Launch ledger") : "Launch ledger unavailable";
  const manifestLink = report.manifestPresent ? cellLink("manifest.json", "Frozen manifest") : "Frozen manifest unavailable";
  const accounting = report.accounting;
  lines.push("", `${manifestLink} · ${ledgerLink} · ${cellLink("results-recomputed.json", "Exact machine-readable results")}`, "",
    `${accounting.consumedSlots} of 7 slots consumed. ${accounting.validHeadlines} independently reconciled valid headlines. ` +
    (report.braveMedianBytes ? `The single Brave denominator was ${report.braveMedianBytes} bytes.` : "A valid Brave denominator is unavailable."),
    "", "## Heavy and Ultra Heavy feature checks", "",
    "| Mode | WebGL | WebGPU | Playback and decode |", "| --- | --- | --- | --- |");
  for (const row of report.slots.slice(5)) {
    const probe = row.probes;
    lines.push(`| ${[row.name, gameDescription(probe?.webgl), gameDescription(probe?.webgpu),
      videoDescription(probe, row.slot === 6 ? "2560×1440 at 60 fps" : "3840×2160 at 60 fps")].map(textCell).join(" | ")} |`);
  }

  lines.push("", "## Target distances and overlap", "",
    "Measurements are compared after nearest-tenth rounding with exact halfway values rounded upward. Published interval endpoints are inclusive. " +
    "Signed distances below are the full-precision reading minus each published boundary, displayed to four decimals. " +
    "Both outcomes must be in band. The overlap column gives the byte-resolved intersection under the stated rounding rule. " +
    "The exact JSON also contains intersections for the nominal boundary values.", "",
    "| Mode | Absolute band (MiB) | Distances from absolute lower / upper | Index band | Distances from index lower / upper | Both in band | Rounded acceptance overlap |",
    "| --- | --- | --- | --- | --- | --- | --- |");
  for (const row of report.slots.slice(1)) {
    const values = [row.name, row.targets.absolute.join("–"), `${signed(row.absolute?.signedDistanceFromLower)} / ${signed(row.absolute?.signedDistanceFromUpper)}`,
      row.targets.index.join("–"), `${signed(row.index?.signedDistanceFromLower)} / ${signed(row.index?.signedDistanceFromUpper)}`,
      row.combined, overlapDescription(row.overlap?.rounded)];
    lines.push(`| ${values.map(textCell).join(" | ")} |`);
  }
  lines.push("", "## Validity and acceptance gaps", "");
  const sapifortis = report.slots.slice(1);
  if (sapifortis.every((row) => row.headlineValid && row.states.start?.lifecycle.hidden === 9 && row.states.end?.lifecycle.hidden === 9)) {
    const retained = sapifortis.reduce((total, row) => total + (row.latencyMs?.switchToReady?.count ?? 0), 0);
    const reloaded = sapifortis.reduce((total, row) => total + (row.latencyMs?.reopenToReady?.count ?? 0), 0);
    const unavailable = sapifortis.every((row) => row.states.start.inactivityAvailable === false && row.states.end.inactivityAvailable === false);
    lines.push("- " + (unavailable ? "The measured build reported automatic inactivity unavailable for general websites. " : "") +
      "Every Sapifortis mode retained nine hidden tabs and one visible tab at both checkpoints. " +
      `Post-headline validation measured ${retained} retained switches and ${reloaded} reloaded reopens across the six modes.`);
  }
  if (sapifortis.every((row) => row.combined === "No")) lines.push("- Zero modes landed in both memory bands. The table preserves each measured direction and distance.");
  if (!accounting.problems.length && accounting.validHeadlines === 7 && sapifortis.every((row) => row.overlap?.rounded.intersection)) {
    lines.push("- The seven Windows medians and slot summaries reconcile. All six band pairs overlap with this Brave reference.");
  }
  const upperModes = report.slots.slice(5);
  if (upperModes.every((row) => row.probes?.timingVerified === true)) {
    lines.push("- Heavy and Ultra Heavy feature timestamps reconcile within their original launches after headline sampling.");
  }
  for (const row of upperModes) {
    if (!row.probes?.video?.mediaChecks?.fullscreenRoundTrip || row.probes?.timingVerified === false) {
      lines.push(`- ${row.name} fullscreen entry and return remain unverified.`);
    }
    if (row.probes?.webgpu?.status !== "measured") lines.push(`- ${row.name} WebGPU rendering and responsiveness remain unverified.`);
  }
  for (const problem of accounting.problems) lines.push(`- ${textCell(problem)}`);
  for (const row of report.slots) {
    const affected = row.slot === 1 ? "benchmark scope and all six index thresholds" : "benchmark scope and the slot’s memory thresholds";
    for (const reason of row.headlineReasons) lines.push(`- Slot ${row.slot} ${row.name}. ${textCell(reason)}. Affects ${affected}.`);
    if (row.postStatus && row.postStatus !== "passed") {
      lines.push(`- Slot ${row.slot} ${row.name} post-sample use ${textCell(row.postStatus)}${row.postReason ? ` (${textCell(row.postReason)})` : ""}. Affects intent and restoration.`);
    }
    if (row.overlap && !row.overlap.rounded.intersection) lines.push(`- ${row.name} has no byte count that meets both frozen thresholds with this Brave reference.`);
  }
  lines.push("", "A single attempt per mode provides one observed median and spread. " +
    "The exact JSON retains range endpoints and separate private-commit and summed working-set totals. " +
    "Below-band absolute readings use less resident memory than the supplied target and miss its lower bound. " +
    "Feature probes use separate loopback workloads after the ten-tab sample window.", "");
  return lines.join("\n");
}

function assessCandidate(candidate, build) {
  const names = {
    executable: "win-unpacked/Sapifortis.exe", "app.asar": "win-unpacked/resources/app.asar",
    "sapifortis-core.node": "win-unpacked/resources/sapifortis-core.node",
    "sapifortis-network.txt": "win-unpacked/resources/sapifortis-network.txt",
  };
  return Object.entries(names).flatMap(([key, path]) => {
    const expected = candidate?.artifacts?.find((artifact) => artifact.path === path)?.sha256;
    return expected && expected === build?.hashes?.[key] ? [] : [
      "Frozen Sapifortis " + key + " hash differs from or is missing in candidate provenance",
    ];
  });
}

function checkProbeTiming(record, journal) {
  const probes = record.probes;
  if (!probes?.startedAt) return probes ?? null;
  const parse = (value) => Date.parse(value);
  const sample = journal.at(-1);
  const lastSampleEnd = parse(sample?.startUtc) + (sample?.elapsedMs ?? 0) - (sample?.startElapsedMs ?? 0);
  const start = parse(probes.startedAt);
  const end = parse(probes.finishedAt);
  const phases = [probes.webgl, probes.webgpu, probes.video];
  const beforePhase = (index) => index ? parse(phases[index - 1]?.finishedAt) : start;
  const timingVerified = record.consumed && probes.mode === record.mode && start >= lastSampleEnd &&
    start >= parse(record.tabStates?.sampleEnd?.observedAt) && end <= parse(record.finishedAt) &&
    phases.every((phase, index) => parse(phase?.startedAt) >= beforePhase(index) &&
      parse(phase?.finishedAt) >= parse(phase?.startedAt) && parse(phase?.finishedAt) <= end);
  if (timingVerified) return { ...probes, timingVerified };
  return { ...probes, timingVerified, originalStatuses: Object.fromEntries(phases.map((phase, index) =>
    [["webgl", "webgpu", "video"][index], phase?.status])),
    reason: "The feature timestamps could not reconcile with the owning slot and headline window",
    webgl: { ...probes.webgl, status: "unverified" }, webgpu: { ...probes.webgpu, status: "unverified" },
    video: { ...probes.video, status: "unverified" },
  };
}

async function collectRow(directory, slotNumber, specification, context) {
  const { ledger, manifest, manifestSha256, candidateProblems } = context;
  const prefix = "slot-" + String(slotNumber).padStart(2, "0");
  const [recordText, windowsText] = await Promise.all([
    optional(resolve(directory, prefix + ".json")), optional(resolve(directory, prefix + "-windows.jsonl")),
  ]);
  const record = decodeJson(recordText);
  const windows = decodeJsonl(windowsText);
  const reservations = ledger.filter((entry) => entry.event === "launch-reserved" && entry.slot === slotNumber);
  const frozen = manifest?.plan?.find(({ slot }) => slot === slotNumber);
  const headlineReasons = [];
  let recomputed = null;
  let headlineStatus = record?.status ?? "unstarted";
  if (record?.valid === true && record.status === "valid") {
    recomputed = rawSummary(windows.rows, record);
    const build = manifest?.builds?.[specification.browser];
    const [reservation] = reservations;
    if (record.slot !== slotNumber || record.browser !== specification.browser || record.mode !== specification.mode ||
        frozen?.browser !== specification.browser || frozen?.mode !== specification.mode) {
      headlineReasons.push("Slot identity differs from the fixed plan");
    }
    if (!manifest || record.manifestSha256 !== manifestSha256 || record.campaign !== manifest.campaign ||
        reservations.length !== 1 || reservation.manifestSha256 !== manifestSha256 ||
        reservation.executableSha256 !== build?.hashes?.executable || !record.consumed ||
        reservation.browser !== specification.browser || reservation.mode !== specification.mode || reservation.campaign !== manifest.campaign ||
        !isDeepStrictEqual(build, record.build)) {
      headlineReasons.push("Frozen manifest, build, record and launch reservation do not reconcile");
    }
    if (specification.browser === "sapifortis") headlineReasons.push(...candidateProblems);
    if (record.headline?.sampleIntegrity !== "passed" || !record.tabStates?.sampleStart || !record.tabStates?.sampleEnd) {
      headlineReasons.push("Headline integrity or lifecycle checkpoints are missing");
    }
    headlineReasons.push(...windows.errors, ...recomputed.checks);
    if (headlineReasons.length) headlineStatus = "invalid on independent review";
  } else {
    headlineReasons.push(record?.excludedReason ?? (reservations.length ? "A launch was reserved without a validated headline" :
      record ? "No measurement was started for this slot" : "No per-slot evidence was present"));
    if (reservations.length && (headlineStatus === "unstarted" || headlineStatus === "started")) headlineStatus = "interrupted";
  }
  const headlineValid = headlineStatus === "valid" && headlineReasons.length === 0;
  if (!headlineValid && headlineStatus === "valid") headlineStatus = "invalid on independent review";
  const medianBytes = headlineValid ? recomputed.statistics.privateResident.median : null;
  const { sampleStart, sampleEnd } = record?.tabStates ?? {};
  const states = { start: tabSnapshot(sampleStart), end: tabSnapshot(sampleEnd) };
  return {
    slot: slotNumber, name: specification.name, browser: specification.browser, mode: specification.mode,
    headlineStatus, headlineValid, consumed: reservations.length > 0, recordedStatus: record?.status ?? null,
    headlineReasons, build: record?.build ?? manifest?.builds?.[specification.browser] ?? null,
    runtime: record?.runtime ?? null, appVersion: record?.runtimeSettings?.build ?? null, states, windowsSampleCount: windows.rows.length,
    recordPath: recordText !== null ? prefix + ".json" : null,
    windowsPath: windowsText !== null ? prefix + "-windows.jsonl" : null,
    postStatus: record?.usability ?? null, postReason: record?.usabilityReason ?? null,
    latencyMs: record?.latencyMs ?? null, probes: record ? checkProbeTiming(record, windows.rows) : null,
    medianBytes, recomputed,
  };
}

async function frozenProtocolProblems(manifest) {
  if (!manifest) return ["Frozen manifest unavailable"];
  const problems = [];
  if (manifest.plan?.length !== campaignSlots.length) problems.push("The manifest does not contain the fixed seven-slot design");
  for (const [index, expected] of campaignSlots.entries()) {
    const actual = manifest.plan?.[index];
    if (actual?.slot !== index + 1 || actual.browser !== expected.browser || actual.mode !== expected.mode ||
        (expected.absolute && (!isDeepStrictEqual(actual.absoluteMiB, expected.absolute.map((value) => value / 10)) ||
          !isDeepStrictEqual(actual.index, expected.index.map((value) => value / 10))))) {
      problems.push("The frozen plan differs from the brief for slot " + (index + 1));
    }
  }
  const inputs = Object.entries({ ...manifest.tools, ...manifest.feature?.hashes });
  for (const [name, sha256] of inputs) {
    if (!/^[a-z0-9.-]+$/i.test(name)) { problems.push("Invalid bench input name " + name); continue; }
    const directory = name === "media-manifest.json" ? "evidence/tab-inactivity-20261206/feature-media" : "benchmarks";
    try {
      const bytes = await readFile(resolve(project, directory, name));
      if (createHash("sha256").update(bytes).digest("hex") !== sha256) problems.push("Current " + name + " differs from its frozen fingerprint");
    } catch (error) { problems.push("Frozen input " + name + " is unavailable (" + (error.code ?? error.name) + ")"); }
  }
  return problems;
}

export async function recomputeCampaign(directory, candidateFile) {
  const [manifestText, ledgerText, candidateText] = await Promise.all([
    optional(resolve(directory, "manifest.json")), optional(resolve(directory, "launch-ledger.jsonl")), optional(candidateFile),
  ]);
  const manifest = decodeJson(manifestText);
  const candidate = decodeJson(candidateText);
  const { rows: ledger, errors: ledgerErrors } = decodeJsonl(ledgerText);
  const manifestSha256 = manifestText ? createHash("sha256").update(manifestText).digest("hex") : null;
  const reserved = ledger.filter(({ event }) => event === "launch-reserved");
  const accounting = { consumedSlots: reserved.length, validHeadlines: 0, problems: [...ledgerErrors] };
  if (!ledgerText) accounting.problems.push("Durable launch ledger unavailable");
  const reservationError = reserved.length > 7 || reserved.some(({ slot }, index) =>
    !Number.isInteger(slot) || slot < 1 || slot > 7 || (index > 0 && slot <= reserved[index - 1].slot));
  if (reservationError) accounting.problems.push("The launch ledger exceeds the authorized count, order or uniqueness");
  accounting.problems.push(...await frozenProtocolProblems(manifest));
  const candidateProblems = assessCandidate(candidate, manifest?.builds?.sapifortis);
  const slots = await Promise.all(campaignSlots.map((planned, index) => collectRow(directory, index + 1, planned,
    { ledger, manifest, manifestSha256, candidateProblems })));
  const braveMedianBytes = slots[0].headlineValid && !reservationError && ledgerErrors.length === 0 && BigInt(slots[0].medianBytes) > 0n
    ? slots[0].medianBytes : null;
  const brave = braveMedianBytes ? BigInt(braveMedianBytes) : null;
  accounting.validHeadlines = slots.filter(({ headlineValid }) => headlineValid).length;
  for (const row of slots) {
    const privateBytes = row.medianBytes === null ? null : BigInt(row.medianBytes);
    row.headlineMiB = privateBytes === null ? null : { ...fraction(privateBytes, mib), decimal: decimalTenth(roundTenth(privateBytes, mib)) };
    row.memoryIndex = privateBytes === null || brave === null ? null : {
      ...fraction(100n * privateBytes, brave), decimal: decimalTenth(roundTenth(100n * privateBytes, brave)),
    };
  }
  for (const row of slots.slice(1)) {
    const { absolute, index } = campaignSlots[row.slot - 1];
    row.targets = { absolute: absolute.map(decimalTenth), index: index.map(decimalTenth) };
    const privateBytes = row.medianBytes === null ? null : BigInt(row.medianBytes);
    row.absolute = privateBytes === null ? null : assessBand(privateBytes, mib, absolute);
    row.index = privateBytes === null || brave === null ? null : assessBand(100n * privateBytes, brave, index);
    row.overlap = brave === null ? null : { nominal: overlap(absolute, index, brave, false), rounded: overlap(absolute, index, brave, true) };
    row.combined = !row.absolute || !row.index ? "Unverified" :
      row.absolute.result === "In band" && row.index.result === "In band" ? "Yes" : "No";
  }
  return { candidate, campaign: manifest?.campaign ?? null, manifestPresent: Boolean(manifest), manifestSha256,
    ledgerPresent: Boolean(ledgerText), accounting, braveMedianBytes, slots };
}

async function main() {
  const { values } = parseArgs({ options: {
    "campaign-dir": { type: "string", default: resolve(project, "evidence/tab-inactivity/campaign") },
    candidate: { type: "string", default: resolve(project, "evidence/tab-inactivity-20261206/candidate-r2.json") },
    help: { type: "boolean" },
  } });
  if (values.help) {
    console.log("node benchmarks/tab-inactivity-results.mjs [--campaign-dir path] [--candidate candidate.json]");
    return;
  }
  const directory = resolve(values["campaign-dir"]);
  const candidate = resolve(values.candidate);
  const report = await recomputeCampaign(directory, candidate);
  const markdownPath = resolve(directory, "RESULTS.md");
  const jsonPath = resolve(directory, "results-recomputed.json");
  await mkdir(dirname(markdownPath), { recursive: true });
  await Promise.all([
    writeFile(markdownPath, renderMarkdown(report)), writeFile(jsonPath, JSON.stringify(report, null, 2) + "\n"),
  ]);
  console.log(report.accounting.validHeadlines + "/7 valid headlines, " + report.accounting.consumedSlots +
    "/7 consumed slots. " + relative(project, markdownPath));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
