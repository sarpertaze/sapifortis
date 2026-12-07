import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReleaseChecks } from '../src/main/release-checks';

const releases = 'https://github.com/sarpertaze/sapifortis-releases/releases';

function published(version: string, options = {}) {
  const tag = `v${version}`;
  const name = `Sapifortis-Setup-${version}-x64.exe`;
  return {
    tag_name: tag, draft: false, prerelease: version.includes('-'),
    assets: [{ name, size: 120, state: 'uploaded', browser_download_url: `${releases}/download/${tag}/${name}` }],
    ...options,
  };
}

test('chooses the highest eligible release with a complete installer from the pinned GitHub repository', async () => {
  const forged = published('9.0.0');
  forged.assets[0].browser_download_url = 'https://example.org/fake.exe';
  const payload = [published('0.9.0-beta.9'), published('2.0.0', { draft: true }), published('1.0.1', { assets: [] }),
    published('0.9.0-beta.10'), published('0.9.0-rc.1'), forged, published('0.8.0')];
  const checks = new ReleaseChecks('0.9.0-beta.3', () => {}, async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/sarpertaze/sapifortis-releases/releases?per_page=30');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    return Response.json(payload);
  });
  await checks.check();
  assert.deepEqual(checks.status, { status: 'available', version: '0.9.0-beta.10', tag: 'v0.9.0-beta.10' });
  assert.equal(checks.url, `${releases}/tag/v0.9.0-beta.10`);
});

test('stable builds skip prereleases and a beta still receives a newer stable release', async () => {
  const fetchRelease = async () => Response.json([published('1.0.0-beta.1'), published('0.9.1')]);
  const stable = new ReleaseChecks('0.9.1', () => {}, fetchRelease);
  await stable.check();
  assert.deepEqual(stable.status, { status: 'current' });
  assert.equal(stable.url, undefined);
  const beta = new ReleaseChecks('0.9.0-beta.3', () => {}, async () => Response.json([published('0.9.1')]));
  await beta.check();
  assert.equal(beta.url, `${releases}/tag/v0.9.1`);
});

test('an empty feed shows no update and HTTP failures do not expose a release link', async () => {
  let response = Response.json([]);
  const checks = new ReleaseChecks('0.9.0-beta.3', () => {}, async () => response);
  await checks.check();
  assert.deepEqual(checks.status, { status: 'current' });
  response = new Response(null, { status: 403 });
  await checks.check();
  assert.deepEqual(checks.status, { status: 'unavailable' });
  assert.equal(checks.url, undefined);
});
