export const releasePage = 'https://github.com/sarpertaze/sapifortis/releases';
const feed = 'https://api.github.com/repos/sarpertaze/sapifortis/releases?per_page=30';
const unavailable = 'Could not check for updates. Try again later.';

function parseVersion(value: string) {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-rc\.(0|[1-9]\d*))?$/.exec(value);
  if (!match) return;
  const numbers = match.slice(1, 4).map(Number);
  const rc = match[4] === undefined ? null : Number(match[4]);
  if (!numbers.every(Number.isSafeInteger) || (rc !== null && !Number.isSafeInteger(rc))) return;
  return { version: value.replace(/^v/, ''), numbers, rc };
}

function compare(left: NonNullable<ReturnType<typeof parseVersion>>, right: NonNullable<ReturnType<typeof parseVersion>>) {
  for (const [index, number] of left.numbers.entries()) {
    if (number !== right.numbers[index]) return number - right.numbers[index];
  }
  return (left.rc ?? Infinity) === (right.rc ?? Infinity) ? 0 : (left.rc ?? Infinity) - (right.rc ?? Infinity);
}

export async function checkBrowserUpdates(installedVersion: string, request = fetch) {
  try {
    const installed = parseVersion(installedVersion);
    if (!installed) throw new Error(unavailable);
    const response = await request(feed, {
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Sapifortis' },
    });
    if (!response.ok) throw new Error(unavailable);
    const releases: unknown = await response.json();
    if (!Array.isArray(releases)) throw new Error(unavailable);
    const eligible = releases.flatMap(release => {
      if (release?.draft !== false || typeof release.tag_name !== 'string') return [];
      const parsed = parseVersion(release.tag_name);
      if (!parsed || (installed.rc === null && (parsed.rc !== null || release.prerelease !== false))) return [];
      const installer = `Sapifortis-Full-Setup-${parsed.version}-x64.exe`;
      const downloadAvailable = Array.isArray(release.assets) &&
        release.assets.some((asset: { name?: string; state?: string; size?: number } | null) =>
          asset?.name === installer && asset.state === 'uploaded' && Number.isSafeInteger(asset.size) && Number(asset.size) > 0);
      return [{ ...parsed, downloadAvailable }];
    });
    const newest = eligible.sort((left, right) => compare(right, left))[0];
    if (!newest) throw new Error(unavailable);
    const delta = compare(newest, installed);
    return {
      status: delta > 0 ? 'available' as const : delta === 0 ? 'current' as const : 'ahead' as const,
      version: newest.version,
      downloadAvailable: newest.downloadAvailable,
    };
  } catch {
    throw new Error(unavailable);
  }
}
