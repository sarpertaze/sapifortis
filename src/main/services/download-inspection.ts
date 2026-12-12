import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat, readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { riskName } from '../platform/security-policy';

export async function inspectDownload(file: string) {
  const before = await stat(file);
  if (!before.isFile()) throw Error('File unavailable');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  let signature = 'Unknown',
    publisher = '',
    marked = false;
  if (process.platform === 'win32') {
    marked = await readFile(file + ':Zone.Identifier', 'utf8').then(
      (text) => /^ZoneId=[34]\s*$/m.test(text),
      () => false,
    );
    try {
      // Never interpolate an untrusted filename into the PowerShell program.
      const exe = path.join(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      );
      const { stdout } = await promisify(execFile)(
        exe,
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '[Console]::OutputEncoding=[Text.Encoding]::UTF8; $s=Get-AuthenticodeSignature -LiteralPath $env:SAPIFORTIS_INSPECT; if ($s) { @{status=$s.Status.ToString();issuer=$s.SignerCertificate.Subject} | ConvertTo-Json -Compress }',
        ],
        {
          env: { ...process.env, PSModulePath: path.join(path.dirname(exe), 'Modules'), SAPIFORTIS_INSPECT: file },
          windowsHide: true,
          timeout: 15000,
        },
      );
      const result = JSON.parse(stdout);
      signature = result.status;
      publisher = result.issuer ?? '';
    } catch {
      /* No signature verdict if Windows inspection fails. */
    }
  }
  const after = await stat(file);
  if (before.ino !== after.ino || before.mtimeMs !== after.mtimeMs || before.size !== after.size)
    throw Error('File changed');
  return {
    ...riskName(path.basename(file)),
    extension: path.extname(file),
    signature,
    publisher,
    marked,
    sha256: hash.digest('hex'),
  };
}
