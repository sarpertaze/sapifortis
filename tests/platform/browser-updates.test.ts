import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBrowserUpdates } from '../../src/main/browser-updates';

function release(version: string, overrides = {}) {
  return {
    tag_name: `v${version}`, draft: false, prerelease: version.includes('-'),
    assets: [{ name: `Sapifortis-Full-Setup-${version}-x64.exe`, state: 'uploaded', size: 100 }],
    ...overrides,
  };
}

test('update checks compare release versions, never offer a downgrade, and keep stable installs on stable', async () => {
  const request: typeof fetch = async (url, options) => {
    assert.equal(String(url), 'https://api.github.com/repos/sarpertaze/sapifortis/releases?per_page=30');
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.redirect, 'error');
    return Response.json([release('1.1.0-rc.5'), release('1.0.0'), release('1.1.0-rc.10'), release('2.0.0', { draft: true })]);
  };
  assert.deepEqual(await checkBrowserUpdates('1.1.0-rc.5', request), {
    status: 'available', version: '1.1.0-rc.10', downloadAvailable: true,
  });
  assert.deepEqual(await checkBrowserUpdates('1.1.0-rc.10', request), {
    status: 'current', version: '1.1.0-rc.10', downloadAvailable: true,
  });
  assert.deepEqual(await checkBrowserUpdates('1.1.0', request), {
    status: 'ahead', version: '1.0.0', downloadAvailable: true,
  });
  assert.equal((await checkBrowserUpdates('1.1.0-rc.10',
    async () => Response.json([release('1.1.0-rc.10'), release('1.1.0')]))).version, '1.1.0');
});

test('update checks distinguish missing Full installers and unavailable release data', async () => {
  assert.deepEqual(await checkBrowserUpdates('1.1.0-rc.5',
    async () => Response.json([release('1.1.0', { assets: [] })])),
  { status: 'available', version: '1.1.0', downloadAvailable: false });
  await assert.rejects(checkBrowserUpdates('1.1.0-rc.5', async () => new Response(null, { status: 403 })),
    /Could not check for updates/);
  await assert.rejects(checkBrowserUpdates('1.1.0-rc.5', async () => Response.json([{ tag_name: 'invalid' }])),
    /Could not check for updates/);
});
