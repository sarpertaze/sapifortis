import { lstat, open, unlink } from 'node:fs/promises';

export type PasswordCsvRow = { url: string; username: string; password: string };
export const maxPasswordCsvBytes = 12 * 1024 * 1024;
export const maxPasswordRows = 10_000;

function csvRows(contents: string, separator: string) {
  let columns: string[] = [];
  let field = '';
  let state: 'start' | 'plain' | 'quoted' | 'closed' | 'invalid' = 'start';
  const records: (string[] | null)[] = [];
  function record() {
    if (state === 'invalid' || state === 'quoted') records.push(null);
    else if (columns.length || field.trim()) records.push([...columns, field]);
    if (records.length > maxPasswordRows + 1) throw new Error('The password CSV has too many rows.');
    columns = [];
    field = '';
    state = 'start';
  }
  for (let index = 0; index < contents.length; ++index) {
    const char = contents[index];
    if (state === 'quoted') {
      if (char !== '"') field += char;
      else if (contents[index + 1] === '"') { field += '"'; ++index; }
      else state = 'closed';
      continue;
    }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && contents[index + 1] === '\n') ++index;
      record();
      continue;
    }
    if (state === 'invalid') continue;
    if (char === separator) {
      columns.push(field);
      field = '';
      state = columns.length < 64 ? 'start' : 'invalid';
    } else if (char === '"' && state === 'start') {
      state = 'quoted';
    } else if (char === '"' || state === 'closed') {
      state = 'invalid';
    } else {
      field += char;
      state = 'plain';
    }
  }
  record();
  return records;
}

export function parsePasswordCsv(bytes: Uint8Array) {
  if (bytes.byteLength > maxPasswordCsvBytes) throw new Error('The password CSV exceeds 12 MiB.');
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' :
    bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  let contents: string;
  try { contents = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
  catch { throw new Error('Select a UTF-8 or BOM-marked UTF-16 password CSV file.'); }
  const directive = /^[ \t]*sep=([,;\t])(?:\r\n?|\n)/iu.exec(contents);
  if (directive) contents = contents.slice(directive[0].length);
  contents = contents.replace(/^(?:[ \t]*(?:\r\n?|\n))+/u, '');
  const line = contents.split(/[\r\n]/u, 1)[0];
  // Infer only from the header. Never guess from delimiters inside a password.
  const aliases = [
    ['url', 'website', 'websiteurl', 'site', 'origin', 'loginuri', 'loginurl', 'websitesi', 'webadresi', 'webbplats'],
    ['username', 'loginusername', 'kullaniciadi', 'anvandarnamn'],
    ['password', 'loginpassword', 'parola', 'sifre', 'losenord'],
  ];
  const matches = (directive ? [directive[1]] : [',', ';', '\t']).flatMap(separator => {
    const header = csvRows(line, separator)[0]?.map(column => column.toLowerCase().normalize('NFD')
      .replace(/\p{M}/gu, '').replace(/\u0131/gu, 'i').replace(/[\s_-]/gu, '')) ?? [];
    const indexes = aliases.map(names => header.flatMap((name, index) => names.includes(name) ? [index] : []));
    if (indexes.some(group => group.length !== 1)) return [];
    return [{ separator, header, indexes: indexes.flat() }];
  });
  if (matches.length !== 1) throw new Error('The CSV needs URL, username and password columns.');
  const [{ separator, header, indexes: [url, username, password] }] = matches;
  const rows = csvRows(contents, separator);
  rows.shift();
  const entries: PasswordCsvRow[] = [];
  let invalid = 0;
  for (const item of rows) {
    if (!item || item.length > header.length || item.length <= Math.max(url, username, password) ||
        header.slice(item.length).some(name => !['note', 'notes', ''].includes(name))) ++invalid;
    else entries.push({ url: item[url], username: item[username], password: item[password] });
  }
  return { entries, invalid };
}

export function formatPasswordCsv(entries: PasswordCsvRow[]) {
  const lines = ['name,url,username,password'];
  for (const { url, username, password } of entries) {
    const columns = [new URL(url).hostname, url, username, password];
    lines.push(columns.map(value => '"' + value.replaceAll('"', '""') + '"').join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

export async function readPasswordCsv(filename: string) {
  const prior = await lstat(filename).catch(() => { throw new Error('The selected password CSV could not be opened.'); });
  if (!prior.isFile() || prior.size > maxPasswordCsvBytes) throw new Error('Choose a regular password CSV file up to 12 MiB.');
  const handle = await open(filename, 'r').catch(() => { throw new Error('The selected password CSV could not be opened.'); });
  try {
    const current = await handle.stat();
    if (!current.isFile() || current.dev !== prior.dev || current.ino !== prior.ino ||
        current.size !== prior.size || current.mtimeMs !== prior.mtimeMs) throw new Error('The selected CSV file changed.');
    const bytes = Buffer.alloc(current.size);
    try {
      for (let offset = 0; offset < bytes.length;) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) throw new Error('The selected CSV file changed.');
        offset += bytesRead;
      }
      const after = await handle.stat();
      if (current.size !== after.size || current.mtimeMs !== after.mtimeMs) throw new Error('The selected CSV file changed.');
      return parsePasswordCsv(bytes);
    } finally { bytes.fill(0); }
  } finally { await handle.close(); }
}

export async function writePasswordCsv(filename: string, entries: PasswordCsvRow[]) {
  const handle = await open(filename, 'wx', 0o600).catch((failure: NodeJS.ErrnoException) => {
    if (failure.code === 'EEXIST') throw new Error('Choose a new CSV file name.');
    throw new Error('The password CSV could not be created.');
  });
  let identity: { dev: number; ino: number } | undefined;
  try {
    identity = await handle.stat();
    const bytes = Buffer.from(formatPasswordCsv(entries), 'utf8');
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { bytes.fill(0); }
  } catch {
    await handle.close().catch(() => {});
    const partial = await lstat(filename).catch(() => undefined);
    if (identity && partial?.isFile() && partial.dev === identity.dev && partial.ino === identity.ino) {
      await unlink(filename).catch(() => {});
    }
    throw new Error('The password CSV could not be saved.');
  }
  await handle.close();
}
