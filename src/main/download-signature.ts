import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const activeExtensions = new Set(['exe', 'msi', 'com', 'bat', 'cmd', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse',
  'wsf', 'wsh', 'hta', 'scr', 'cpl', 'dll', 'sys', 'msc', 'lnk', 'reg', 'jar', 'msp', 'msix', 'msixbundle', 'appx', 'appxbundle']);

export function riskyExtension(filename: string): string | undefined {
  const extension = extname(filename).slice(1).toLowerCase();
  return activeExtensions.has(extension) ? extension : undefined;
}

export async function verifiedDownloadPublisher(path: string): Promise<string | undefined> {
  if (process.platform !== 'win32' || !process.env.SystemRoot || !/^[A-Za-z]:\\/u.test(path)) return undefined;
  const before = await lstat(path);
  if (!before.isFile()) return undefined;
  const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = '$ErrorActionPreference="Stop"; [Console]::OutputEncoding=[Text.UTF8Encoding]::new(); ' +
    '$env:PSModulePath=Join-Path $PSHOME "Modules"; Import-Module Microsoft.PowerShell.Security; ' +
    '$signature=Get-AuthenticodeSignature -LiteralPath $env:SAPIFORTIS_SIGNATURE_FILE; ' +
    'if ($signature.Status -eq "Valid" -and $signature.SignerCertificate) { ' +
    '$signature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) }';
  const { stdout } = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, SAPIFORTIS_SIGNATURE_FILE: path }, windowsHide: true, timeout: 8_000, maxBuffer: 16_384,
  });
  const after = await lstat(path);
  if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) return undefined;
  return stdout.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, '').trim().slice(0, 256) || undefined;
}
