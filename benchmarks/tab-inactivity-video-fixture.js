"use strict";

const video = document.querySelector("video");
const player = document.querySelector("#player");
const start = document.querySelector("#play");
const fullscreen = document.querySelector("#fullscreen");
const exit = document.querySelector("#exit-fullscreen");
const state = { firstFrame: null, lastFrame: null, frameCallbacks: 0, frameIntervalsMs: [], mediaIntervalsMs: [],
  waitingIntervalsMs: [], networkStallsMs: [], fullscreenEvents: [], fullscreenError: null, playbackError: null,
  visibilityChanges: [], focusChanges: [], ended: false };
let playRequestedAt;
let waitingAt;

function quality() {
  if (!video.getVideoPlaybackQuality) return null;
  const { totalVideoFrames, droppedVideoFrames, corruptedVideoFrames } = video.getVideoPlaybackQuality();
  return { totalVideoFrames, droppedVideoFrames, corruptedVideoFrames };
}

function elapsed() { return performance.now() - playRequestedAt; }

function closeWaiting() {
  if (waitingAt === undefined) return;
  state.waitingIntervalsMs.push({ startMs: waitingAt, durationMs: elapsed() - waitingAt });
  waitingAt = undefined;
}

function presented(now, metadata) {
  const frame = {
    elapsedMs: now - playRequestedAt, mediaTime: metadata.mediaTime, presentedFrames: metadata.presentedFrames,
    width: metadata.width, height: metadata.height, processingDurationSeconds: metadata.processingDuration ?? null,
  };
  if (!state.firstFrame) state.firstFrame = frame;
  if (state.lastFrame) {
    state.frameIntervalsMs.push(frame.elapsedMs - state.lastFrame.elapsedMs);
    state.mediaIntervalsMs.push((frame.mediaTime - state.lastFrame.mediaTime) * 1000);
  }
  state.lastFrame = frame;
  state.frameCallbacks += 1;
  if (!state.ended) video.requestVideoFrameCallback(presented);
}

start.addEventListener("click", async (event) => {
  if (playRequestedAt !== undefined) return;
  playRequestedAt = performance.now();
  state.play = { trusted: event.isTrusted, visibility: document.visibilityState, focus: document.hasFocus(),
    readyState: video.readyState, initialQuality: quality() };
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(presented);
  try { await video.play(); }
  catch (error) { state.playbackError = String(error); }
});
fullscreen.addEventListener("click", async (event) => {
  state.enterFullscreenTrusted = event.isTrusted;
  try { await player.requestFullscreen(); }
  catch (error) { state.fullscreenError = String(error); }
});
exit.addEventListener("click", async (event) => {
  state.exitFullscreenTrusted = event.isTrusted;
  try { await document.exitFullscreen(); }
  catch (error) { state.fullscreenError = String(error); }
});
document.addEventListener("fullscreenchange", () => state.fullscreenEvents.push({
  elapsedMs: elapsed(), entered: document.fullscreenElement === player, currentTime: video.currentTime,
  paused: video.paused, visibility: document.visibilityState, focus: document.hasFocus(),
}));
document.addEventListener("visibilitychange", () => {
  if (playRequestedAt !== undefined) state.visibilityChanges.push({ elapsedMs: elapsed(), visibility: document.visibilityState });
});
for (const type of ["focus", "blur"]) window.addEventListener(type, () => {
  if (playRequestedAt !== undefined) state.focusChanges.push({ elapsedMs: elapsed(), type });
});
video.addEventListener("waiting", () => {
  if (state.firstFrame && !state.ended && waitingAt === undefined) waitingAt = elapsed();
});
video.addEventListener("stalled", () => {
  if (playRequestedAt !== undefined) state.networkStallsMs.push(elapsed());
});
video.addEventListener("playing", () => {
  if (state.firstPlayingMs === undefined) state.firstPlayingMs = elapsed();
  closeWaiting();
});
video.addEventListener("ended", () => {
  closeWaiting();
  state.ended = true;
  state.endedAtMs = elapsed();
  state.finalQuality = quality();
});
video.addEventListener("error", () => {
  state.playbackError = `${video.error?.code}: ${video.error?.message}`;
});

window.videoProbe = {
  progress() {
    return { firstFrame: Boolean(state.firstFrame), currentTimeSeconds: video.currentTime, ended: state.ended,
      playbackError: state.playbackError, fullscreenError: state.fullscreenError,
      fullscreen: document.fullscreenElement === player };
  },
  read() {
    return { ...state, media: {
      width: video.videoWidth, height: video.videoHeight, durationSeconds: Number.isFinite(video.duration) ? video.duration : null,
      currentTimeSeconds: video.currentTime, playbackRate: video.playbackRate, requestVideoFrameCallback: Boolean(video.requestVideoFrameCallback),
      visibility: document.visibilityState, focus: document.hasFocus(), readyState: video.readyState,
      fullscreen: document.fullscreenElement === player, quality: quality(),
      h264HighSupport: video.canPlayType('video/mp4; codecs="avc1.640034"'),
    } };
  },
};
