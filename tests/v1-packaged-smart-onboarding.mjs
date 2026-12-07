import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fixtureServer, until } from './browser-fixture.mjs';
import { launchPackagedFixture } from './packaged-fixture.mjs';

const [executable, evidenceArg, expectedProfile = 'smart'] = process.argv.slice(2);
assert.ok(executable && evidenceArg && ['core', 'smart'].includes(expectedProfile),
  'Provide the Core or Smart win-unpacked executable, evidence path, and optional profile name (default smart).');
const fixture = await fixtureServer();
let browser;
try {
  browser = await launchPackagedFixture(executable, ['--proxy-server=http://127.0.0.1:9']);
  const resources = join(dirname(browser.executable), 'resources');
  const profile = JSON.parse(await readFile(join(resources, 'distribution-profile.json'), 'utf8'));
  assert.equal(profile.profile, expectedProfile);
  assert.deepEqual(profile.displayLocales, ['en-US', 'tr', 'sv']);
  assert.deepEqual(profile.bundledModels, []);

  const invoke = action => browser.evaluate(`window.sapifortis.invoke(${JSON.stringify(action)})`);
  const read = () => browser.evaluate('window.sapifortis.getState()');
  await until(async () => (await read()).windowVisible, 'setup window in the owned test desktop');
  assert.ok((await invoke({ type: 'language:select', locale: 'en-US' })).ok);
  const initial = await read();
  assert.equal(initial.ai.enabled, false);
  assert.equal(initial.ai.onboarded, false);
  assert.equal(initial.research.mode, 'offline');
  assert.equal(initial.languages.trustAvailable, false);
  assert.deepEqual(initial.languages.packs.filter(pack => pack.verified).map(pack => pack.id), ['en-US', 'tr', 'sv']);
  assert.equal(initial.languages.packs.filter(pack => pack.source === 'unavailable').length, 7);
  const modelPath = join(browser.profile, 'ai', 'models');
  await assert.rejects(stat(modelPath), { code: 'ENOENT' });

  assert.ok((await invoke({ type: 'panel', panel: 'languages' })).ok);
  const optional = await invoke({ type: 'language:select', locale: 'de' });
  assert.equal(optional.ok, false);
  assert.equal((await read()).languages.displayLocale, 'en-US');
  assert.ok((await invoke({ type: 'panel', panel: 'browse' })).ok);

  const clickSetup = label => browser.evaluate(`(() => {
    const section = document.querySelector('section[aria-label="Sapifortis setup"]');
    const button = [...(section?.querySelectorAll('button') ?? [])].find(item => item.textContent.trim() === ${JSON.stringify(label)});
    if (!button || button.disabled) return false;
    button.click();
    return true;
  })()`);
  await until(() => clickSetup('Set up Sapifortis'), 'normal onboarding entrance');
  const controls = await until(() => browser.evaluate(`(() => {
    const setup = document.querySelector('section[aria-label="Sapifortis setup"]');
    const inputs = [...(setup?.querySelectorAll('.ai-onboarding-model input') ?? [])];
    return inputs.length === 4 ? {
      selected: inputs.filter(item => item.checked).length,
      options: [...setup.querySelector('select').options].map(option => option.value),
      buttonDisabled: [...setup.querySelectorAll('button')].find(item => item.textContent.includes('Download selected models'))?.disabled,
    } : null;
  })()`), 'four optional model choices');
  assert.deepEqual(controls, { selected: 0, options: ['en-US', 'tr', 'sv'], buttonDisabled: true });
  assert.ok(await browser.evaluate(`(() => {
    const input = document.querySelector('section[aria-label="Sapifortis setup"] .ai-onboarding-model input');
    input?.click();
    return input?.checked === true;
  })()`));
  await until(() => browser.evaluate(`Boolean(document.querySelector('section[aria-label="Sapifortis setup"] [role=status]')?.textContent.includes('Selected download size'))`), 'clear optional model download total');
  assert.ok(await clickSetup('Configure later'));
  const complete = await until(async () => {
    const state = await read();
    return state.ai.onboarded && state;
  }, 'onboarding completed without optional acquisition');
  assert.equal(complete.ai.enabled, false);
  assert.equal(complete.research.mode, 'offline');
  assert.ok(complete.ai.models.every(model => model.state === 'not-installed'));
  await assert.rejects(stat(modelPath), { code: 'ENOENT' });
  const fixturePath = `/${expectedProfile}-offline-fixture`;
  assert.ok((await invoke({ type: 'navigate', input: `${fixture.origin}${fixturePath}` })).ok);
  await until(() => fixture.requests.some(item => item.url === fixturePath), 'ordinary browser navigation after setup');

  const sha256 = async file => {
    const hash = createHash('sha256');
    for await (const data of createReadStream(file)) hash.update(data);
    return hash.digest('hex');
  };
  const output = resolve(evidenceArg);
  const report = {
    executable: browser.executable, executableSha256: await sha256(browser.executable),
    asarSha256: await sha256(join(resources, 'app.asar')), runtime: browser.runtime, profile, controls,
    unsignedOptionalPackUnavailable: true, setupAbandonedSelectedModelSafely: true, localFixtureNavigation: true,
  };
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(`PASS ${expectedProfile} offline base, optional selection, signed-pack unavailability, setup deferral, and ordinary navigation.`);
} finally {
  await browser?.close();
  await fixture.close();
}
