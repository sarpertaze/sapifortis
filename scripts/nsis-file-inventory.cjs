const { readdir, writeFile } = require('node:fs/promises');
const { join, relative, sep } = require('node:path');

module.exports = async function collectInstallerPayload({ appOutDir }) {
  const destination = process.env.SAPIFORTIS_NSIS_INVENTORY_PATH;
  const locales = JSON.parse(process.env.SAPIFORTIS_NSIS_CHROMIUM_LOCALES ?? '[]');
  if (!destination || !Array.isArray(locales) || locales.length < 3) {
    throw new Error('Missing package-owned NSIS inventory inputs.');
  }
  const wanted = new Set(locales.map(locale => `locales/${locale}.pak`));
  const paths = [];
  for (const item of await readdir(appOutDir, { withFileTypes: true, recursive: true })) {
    if (item.isDirectory()) continue;
    if (!item.isFile()) throw new Error('The NSIS payload contains a link or unexpected file type.');
    const name = relative(appOutDir, join(item.parentPath, item.name)).split(sep).join('/');
    if (name.startsWith('locales/') && name.endsWith('.pak') && !wanted.has(name)) continue;
    if (!name || name.startsWith('../') || name.length > 480 || /[\p{Cc}\p{Cf}]/u.test(name)) {
      throw new Error('The NSIS payload contains an unsupported path.');
    }
    paths.push(name);
  }
  // This per-machine target injects elevate.exe during NSIS archiving after
  // afterPack. It is also present in final win-unpacked and verified there.
  paths.push('resources/elevate.exe');
  const archive = [...new Set(paths)].sort();
  if (archive.length > 2_048) throw new Error('The NSIS file inventory exceeds the verified display limit.');
  await writeFile(destination, archive.map(name => name.replaceAll('/', '\\')).join('\r\n') + '\r\n', 'utf16le');
};
