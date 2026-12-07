import type { DownloadItem } from 'electron';
import type { SadeDownloadProgress, SadeSegmentProgress } from '../shared/contracts';

const bridgeVersion = '1';
const maxRequests = 32;

type NativeDownloadItem = DownloadItem & {
  setSadeEnabled?: (enabled: boolean) => boolean;
  getSadeState?: () => unknown;
};

export function supportsSadeDownloads(): boolean {
  return process.versions.sapifortisSade === bridgeVersion;
}

export function enableSadeDownload(item: DownloadItem): boolean {
  const native = item as NativeDownloadItem;
  if (!supportsSadeDownloads() || typeof native.getSadeState !== 'function') return false;
  try { return native.setSadeEnabled?.(true) === true; }
  catch { return false; }
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function byteCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function parseSadeDownloadState(value: unknown): SadeDownloadProgress | undefined {
  const state = object(value);
  if (state?.adaptive !== true || !Array.isArray(state.segments) || state.segments.length > maxRequests) return undefined;
  const { activeRequests } = state;
  if (activeRequests !== null && (!byteCount(activeRequests) || activeRequests > maxRequests)) return undefined;
  const segments: SadeSegmentProgress[] = [];
  for (const entry of state.segments) {
    const slice = object(entry);
    if (!slice) return undefined;
    const { offset, received, total } = slice;
    if (!byteCount(offset) || !byteCount(received) || (total !== null && (!byteCount(total) || total === 0 || total < received)) ||
        !Number.isSafeInteger(offset + (total ?? received))) return undefined;
    segments.push({ offset, received, total });
  }
  segments.sort((first, second) => first.offset - second.offset);
  for (let i = 1; i < segments.length; i++) {
    const previous = segments[i - 1];
    if (segments[i].offset < previous.offset + Math.max(1, previous.received)) return undefined;
  }
  return { activeRequests, segments };
}

export function readSadeDownloadState(item: DownloadItem): SadeDownloadProgress | undefined {
  try { return parseSadeDownloadState((item as NativeDownloadItem).getSadeState?.()); }
  catch { return undefined; }
}
