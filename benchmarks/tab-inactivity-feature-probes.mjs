import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { featureMedia, fingerprint, fixtureDurationSeconds } from "./tab-inactivity-feature-media.mjs";

export const featureProbeProtocol = {
  order: ["webgl", "webgpu", "video"],
  game: { canvas: [960, 540], bodies: 192, durationMs: 6000, steeringAtMs: [750, 2250, 3750], timeoutMs: 15000 },
  video: { codec: "H.264 High, 8-bit 4:2:0", sourceFps: 60, durationSeconds: fixtureDurationSeconds,
    enterFullscreenAtSeconds: 3, exitFullscreenAtSeconds: 8, timeoutMs: 40000 },
};

const gamesScript = new URL("./tab-inactivity-game-fixture.js", import.meta.url);
const videoScript = new URL("./tab-inactivity-video-fixture.js", import.meta.url);
const style = `
  body { background: #111c2a; color: #f2f4f7; font: 16px system-ui; margin: 20px; }
  canvas, video { display: block; background: #000; max-width: 100%; max-height: 70vh; }
  button { padding: 8px 14px; margin: 8px 8px 0 0; }
  #player:fullscreen { background: #111c2a; display: grid; place-items: center; }
  #player:fullscreen video { max-height: calc(100vh - 58px); max-width: 100vw; }
  #player:not(:fullscreen) #exit-fullscreen, #player:fullscreen #fullscreen { display: none; }
`;

function html(body, script, title) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title><link rel="stylesheet" href="/fixture.css"><body>${body}<script src="/${script}" defer></script></body></html>`;
}

function sendMedia(request, response, asset) {
  const range = request.headers.range;
  let start = 0;
  let end = asset.bytes - 1;
  const headers = { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Cache-Control": "no-store" };
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(Number(match[2]), end);
    } else if (match?.[2]) start = Math.max(0, asset.bytes - Number(match[2]));
    else start = asset.bytes;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) {
      response.writeHead(416, { ...headers, "Content-Range": `bytes */${asset.bytes}` }).end();
      return;
    }
    headers["Content-Range"] = `bytes ${start}-${end}/${asset.bytes}`;
  }
  response.writeHead(range ? 206 : 200, { ...headers, "Content-Length": end - start + 1 });
  if (request.method === "HEAD") { response.end(); return; }
  const stream = createReadStream(asset.path, { start, end });
  stream.on("error", (error) => response.destroy(error));
  response.on("close", () => stream.destroy());
  stream.pipe(response);
}

export async function startFeatureProbeServer(assetDirectory) {
  const mediaManifest = JSON.parse(await readFile(join(assetDirectory, "media-manifest.json"), "utf8"));
  const assets = new Map();
  const videoPages = new Map();
  for (const [mode, definition] of Object.entries(featureMedia)) {
    const expected = mediaManifest.assets?.[mode];
    const path = join(assetDirectory, definition.name);
    const recorded = await fingerprint(path);
    if (expected?.name !== definition.name || expected.width !== definition.width || expected.height !== definition.height ||
        expected.bytes !== recorded.bytes || expected.sha256 !== recorded.sha256) {
      throw new Error(`Feature media does not match the manifest: ${definition.name}`);
    }
    assets.set(`/media/${definition.name}`, { ...recorded, path });
    videoPages.set(`/video/${mode}`, html(`<h1>${definition.width} × ${definition.height} playback fixture</h1>
      <section id="player"><video muted playsinline preload="none" src="/media/${definition.name}"></video>
      <div><button id="play">Play</button><button id="fullscreen">Fullscreen</button>
      <button id="exit-fullscreen">Exit fullscreen</button></div></section>`, "video.js", "Video probe"));
  }
  const files = new Map([
    ["/game", ["text/html", html(`<h1>Graphics workload</h1><canvas width="960" height="540"></canvas>
      <button id="steer">Steer</button>`, "game.js", "Graphics probe")]],
    ["/fixture.css", ["text/css", style]],
    ["/game.js", ["text/javascript", await readFile(gamesScript, "utf8")]],
    ["/video.js", ["text/javascript", await readFile(videoScript, "utf8")]],
    ...Array.from(videoPages, ([url, body]) => [url, ["text/html", body]]),
  ]);
  const server = createServer((request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") { response.writeHead(405).end(); return; }
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    const asset = assets.get(path);
    if (asset) { sendMedia(request, response, asset); return; }
    const file = files.get(path);
    if (!file) { response.writeHead(404).end(); return; }
    response.writeHead(200, {
      "Content-Type": `${file[0]}; charset=utf-8`, "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; media-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      "X-Content-Type-Options": "nosniff",
    }).end(request.method === "HEAD" ? undefined : file[1]);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    urls: { game: `${origin}/game`, video: Object.fromEntries(Object.keys(featureMedia).map((mode) => [mode, `${origin}/video/${mode}`])) },
    mediaManifest,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

async function waitFor(read, predicate, deadline, label) {
  do {
    const state = await read();
    if (predicate(state)) return state;
    await delay(100);
  } while (performance.now() < deadline);
  throw new Error(`Timed out waiting for ${label}`);
}

function frameStatistics(intervals) {
  if (!intervals?.length) return null;
  const sorted = [...intervals].sort((a, b) => a - b);
  const percentile = (part) => sorted[Math.ceil(sorted.length * part) - 1];
  return { count: sorted.length, medianMs: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99),
    maximumMs: sorted.at(-1), framesOver33Ms: sorted.filter((interval) => interval > 1000 / 30).length };
}

function unverified(reason, extra = {}) { return { status: "unverified", reason: String(reason), ...extra }; }

async function foregroundSample(foreground) {
  if (!foreground) return null;
  try { return await foreground(); }
  catch (error) { return { error: String(error) }; }
}

async function gameProbe(api, url, navigate, foreground) {
  let page;
  const startedAt = new Date().toISOString();
  const observedForeground = { before: null, after: null };
  try {
    page = await navigate(`${url}?api=${api}`);
    await page.click("#steer", { timeout: 5000 });
    observedForeground.before = await foregroundSample(foreground);
    const deadline = performance.now() + featureProbeProtocol.game.timeoutMs;
    const read = () => page.evaluate(() => window.gameProbe.read());
    await page.evaluate(({ api, durationMs }) => window.gameProbe.start(api, durationMs), {
      api, durationMs: featureProbeProtocol.game.durationMs,
    });
    for (const mark of featureProbeProtocol.game.steeringAtMs) {
      const state = await waitFor(read, (value) => value.result || value.elapsedMs >= mark, deadline, `steering at ${mark} ms`);
      if (state.result) break;
      await page.click("#steer", { timeout: 2000 });
    }
    const { result } = await waitFor(read, (value) => value.result, deadline, `${api} completion`);
    observedForeground.after = await foregroundSample(foreground);
    const browserVisible = result.visibleDuring?.initialVisibility === "visible" && result.visibleDuring.initialFocus &&
      !result.visibleDuring.visibilityChanges.includes("hidden") && !result.visibleDuring.focusChanges.includes("blur");
    const foregroundConfirmed = observedForeground.before !== false && observedForeground.after !== false;
    return { ...result, ...(!browserVisible || !foregroundConfirmed ? {
      status: "unverified", reason: result.reason || "The active fixture did not remain focused and visible",
    } : {}), startedAt, finishedAt: new Date().toISOString(), observedForeground,
    frameStatistics: frameStatistics(result.frameIntervalsMs) };
  } catch (error) {
    return unverified(error, { startedAt, finishedAt: new Date().toISOString(), observedForeground });
  }
}

const mediaProperties = new Set([
  "kVideoDecoderName", "kIsPlatformVideoDecoder", "kVideoDecoderConfig", "kVideoAccelerationSupported",
  "kVideoTracks", "kResolution", "kFrameRate", "kRendererName", "kMaxFrameRate", "kPlaybackRoughness",
]);

async function observeDecoder(page) {
  const players = new Map();
  let session;
  let unavailable = null;
  const player = (id) => {
    if (!players.has(id)) players.set(id, { properties: {}, errors: [] });
    return players.get(id);
  };
  try {
    session = await page.context().newCDPSession(page);
    session.on("Media.playerPropertiesChanged", ({ playerId, properties }) => {
      const kept = player(playerId).properties;
      for (const { name, value } of properties) if (mediaProperties.has(name)) kept[name] = value;
    });
    session.on("Media.playerErrorsRaised", ({ playerId, errors }) => {
      player(playerId).errors.push(...errors.map(({ errorType, code }) => ({ errorType, code })));
    });
    await session.send("Media.enable");
  } catch (error) { unavailable = String(error); }
  return {
    async finish() {
      if (session) await Promise.resolve().then(() => session.detach()).catch(() => {});
      return { unavailable, players: Object.fromEntries(players) };
    },
  };
}

function summarizeVideo(record, expected) {
  const { firstFrame, lastFrame, media, play, finalQuality, fullscreenEvents } = record;
  const counters = {};
  for (const name of ["totalVideoFrames", "droppedVideoFrames", "corruptedVideoFrames"]) {
    const last = finalQuality?.[name];
    const initial = play?.initialQuality?.[name];
    counters[name] = Number.isFinite(last) && Number.isFinite(initial) ? last - initial : null;
  }
  const firstToLastMs = lastFrame && firstFrame ? lastFrame.elapsedMs - firstFrame.elapsedMs : null;
  const outputFrameRate = firstToLastMs > 0 ? 1000 * (lastFrame.presentedFrames - firstFrame.presentedFrames) / firstToLastMs : null;
  const sourceSpan = lastFrame && firstFrame ? lastFrame.mediaTime - firstFrame.mediaTime : null;
  const mediaChecks = {
    trustedInput: play?.trusted === true && record.enterFullscreenTrusted === true && record.exitFullscreenTrusted === true,
    foreground: play?.visibility === "visible" && play.focus && !record.visibilityChanges.some(({ visibility }) => visibility === "hidden"),
    fullResolution: media.width === expected.width && media.height === expected.height &&
      firstFrame?.width === expected.width && firstFrame.height === expected.height &&
      lastFrame?.width === expected.width && lastFrame.height === expected.height,
    completePlayback: record.ended && media.currentTimeSeconds >= fixtureDurationSeconds && media.playbackRate === 1,
    frameCounters: Object.values(counters).every((count) => count !== null && count >= 0) && outputFrameRate !== null,
    fullscreenRoundTrip: fullscreenEvents.length === 2 && fullscreenEvents[0].entered && !fullscreenEvents[1].entered &&
      fullscreenEvents[1].currentTime > fullscreenEvents[0].currentTime && fullscreenEvents.every((event) => !event.paused) &&
      record.fullscreenError === null && media.focus,
  };
  return { mediaChecks, firstFrameMs: firstFrame?.elapsedMs ?? null, firstToLastMs, sourceSpanSeconds: sourceSpan, outputFrameRate,
    counters, rebufferCount: record.waitingIntervalsMs.length,
    rebufferMs: record.waitingIntervalsMs.reduce((sum, interval) => sum + interval.durationMs, 0),
    frameStatistics: frameStatistics(record.frameIntervalsMs),
    status: Object.values(mediaChecks).every(Boolean) ? "measured" : "unverified",
  };
}

async function videoProbe(mode, url, navigate, foreground) {
  const startedAt = new Date().toISOString();
  const expected = featureMedia[mode];
  const observedForeground = { before: null, after: null };
  let page;
  let reason = null;
  let decoderObserver;
  let record;
  try {
    page = await navigate(url);
    decoderObserver = await observeDecoder(page);
    observedForeground.before = await foregroundSample(foreground);
    const { enterFullscreenAtSeconds, exitFullscreenAtSeconds, timeoutMs } = featureProbeProtocol.video;
    const read = () => page.evaluate(() => window.videoProbe.progress());
    const failed = (snapshot) => snapshot.playbackError || snapshot.ended;
    const deadline = performance.now() + timeoutMs;
    await page.click("#play", { timeout: 5000 });
    const ready = await waitFor(read, (value) => failed(value) || value.currentTimeSeconds >= enterFullscreenAtSeconds,
      deadline, "video play and initial three seconds");
    if (!failed(ready)) {
      try {
        await page.click("#fullscreen", { timeout: 3000 });
        const entered = await waitFor(read, (value) => failed(value) || value.fullscreen || value.fullscreenError,
          Math.min(deadline, performance.now() + 3000), "video fullscreen entry");
        if (entered.fullscreen) {
          const exitReady = await waitFor(read, (value) => failed(value) || value.currentTimeSeconds >= exitFullscreenAtSeconds,
            deadline, "fullscreen playback before exit");
          if (!failed(exitReady)) {
            await page.click("#exit-fullscreen", { timeout: 3000 });
            await waitFor(read, (value) => !value.fullscreen || value.fullscreenError,
              Math.min(deadline, performance.now() + 3000), "return from fullscreen");
          }
        }
      } catch (error) { reason = String(error); }
    }
    await waitFor(read, failed, deadline, "video playback completion");
  } catch (error) { reason = String(error); }
  if (page) {
    try { record = await page.evaluate(() => window.videoProbe.read()); }
    catch (error) { reason ||= String(error); }
  }
  observedForeground.after = await foregroundSample(foreground);
  const decoder = await decoderObserver?.finish() ?? null;
  const timings = { startedAt, finishedAt: new Date().toISOString() };
  if (!record) return unverified(reason || "The fixture did not return video data", { ...timings, expected, decoder, observedForeground });
  const summary = summarizeVideo(record, expected);
  if (observedForeground.before === false || observedForeground.after === false) reason ||= "OS foreground was lost";
  return { ...summary, ...(reason ? { status: "unverified" } : {}), ...timings, expected, record, decoder, observedForeground,
    reason: reason || record.playbackError || record.fullscreenError || Object.entries(summary.mediaChecks)
      .filter(([, passed]) => !passed).map(([check]) => check).join(", ") || null };
}

export async function runHeavyFeatureProbes({ mode, urls, navigate, gpuInfo, foreground }) {
  if (!Object.hasOwn(featureMedia, mode)) throw new Error(`No feature workload is defined for ${mode}`);
  const startedAt = new Date().toISOString();
  const webgl = await gameProbe("webgl", urls.game, navigate, foreground);
  const webgpu = await gameProbe("webgpu", urls.game, navigate, foreground);
  const video = await videoProbe(mode, urls.video[mode], navigate, foreground);
  let gpu = null;
  try { if (gpuInfo) gpu = await gpuInfo(); }
  catch (error) { gpu = { unavailable: String(error) }; }
  return { mode, startedAt, finishedAt: new Date().toISOString(), webgl, webgpu, video, gpu };
}
