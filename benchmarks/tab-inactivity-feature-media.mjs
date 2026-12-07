import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

export const featureMedia = {
  fast: { name: "synthetic-1440p60.mp4", width: 2560, height: 1440 },
  "ultra-fast": { name: "synthetic-4k60.mp4", width: 3840, height: 2160 },
};
export const fixtureDurationSeconds = 20;

export async function fingerprint(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { bytes: (await stat(path)).size, sha256: hash.digest("hex") };
}

function call(executable, args) {
  const result = spawnSync(executable, args, { encoding: "utf8", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${executable} exited ${result.status}: ${result.stderr}`);
  return result.stdout;
}

export async function prepareFeatureMedia(directory) {
  await mkdir(directory, { recursive: true });
  const ffmpegVersion = call("ffmpeg", ["-version"]).split(/\r?\n/, 1)[0];
  const ffprobeVersion = call("ffprobe", ["-version"]).split(/\r?\n/, 1)[0];
  const assets = {};
  for (const [mode, asset] of Object.entries(featureMedia)) {
    const encodingArguments = [
      "-hide_banner", "-nostdin", "-loglevel", "error", "-n",
      "-f", "lavfi", "-i", `testsrc2=size=${asset.width}x${asset.height}:rate=60`,
      "-t", String(fixtureDurationSeconds), "-an", "-c:v", "libx264", "-preset", "veryfast",
      "-crf", "29", "-pix_fmt", "yuv420p", "-profile:v", "high", "-level:v", "5.2",
      "-g", "60", "-keyint_min", "60", "-sc_threshold", "0", "-threads", "4",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
      "-flags", "+bitexact", "-map_metadata", "-1", "-movflags", "+faststart", asset.name,
    ];
    const path = join(directory, asset.name);
    call("ffmpeg", [...encodingArguments.slice(0, -1), path]);
    const ffprobe = JSON.parse(call("ffprobe", [
      "-v", "error", "-show_entries",
      "stream=width,height,codec_name,profile,pix_fmt,avg_frame_rate,r_frame_rate,nb_frames,duration,bit_rate:format=format_name,duration",
      "-of", "json", path,
    ]));
    const [stream] = ffprobe.streams;
    if (ffprobe.streams.length !== 1 || stream.codec_name !== "h264" || stream.width !== asset.width ||
        stream.height !== asset.height || stream.avg_frame_rate !== "60/1" ||
        Number(stream.nb_frames) !== 60 * fixtureDurationSeconds || Number(stream.duration) !== fixtureDurationSeconds) {
      throw new Error(`Unexpected ffprobe values for ${asset.name}: ${JSON.stringify(ffprobe)}`);
    }
    assets[mode] = { ...asset, ...await fingerprint(path), encodingArguments, ffprobe };
  }
  const manifest = { ffmpegVersion, ffprobeVersion, assets };
  await writeFile(join(directory, "media-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
  return manifest;
}
