import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Sapifortis MCP requires Windows x64');
const root = fileURLToPath(new URL('..', import.meta.url));
const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const cache = path.join(root, '.cache/agent');
const resource = path.join(cache, 'tools.json');
const output = path.join(cache, 'SapifortisMCP.exe');
const receipt = path.join(cache, 'helper.json');
const sources = ['Peer.cs', 'Bridge.cs', 'Mcp.cs'].map(file => path.join(root, 'integration/mcp', file));
const logo = path.join(root, 'assets/branding/sapifortis.ico');
const tools = JSON.parse(readFileSync(resource, 'utf8'));
if (!Array.isArray(tools) || !tools.length || new Set(tools.map(t => t.name)).size !== tools.length ||
    tools.some(t => !/^[a-z][a-z0-9_]{0,63}$/.test(t.name) || t.inputSchema?.type !== 'object')) {
  throw new Error('Generate a valid browser tool catalog before compiling Sapifortis MCP');
}
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
if (!/^[0-9a-z.+-]+$/i.test(version)) throw new Error('Invalid browser version');
const stamp = path.join(cache, 'Version.cs');
writeFileSync(stamp, '[assembly:System.Reflection.AssemblyInformationalVersion("' + version + '")]\n');
// Windows Framework csc generates a fresh module ID for each build. Reuse a verified
// output for unchanged inputs so separately staged plugin and browser copies match.
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const inputs = [fileURLToPath(import.meta.url), compiler, logo, resource, stamp, ...sources].map(hash);
const previous = existsSync(receipt) && JSON.parse(readFileSync(receipt, 'utf8'));
if (!existsSync(output) || JSON.stringify(previous.inputs) !== JSON.stringify(inputs) || previous.sha256 !== hash(output)) {
  execFileSync(compiler, ['/nologo', '/platform:x64', '/optimize+', '/warnaserror+', '/target:exe',
    '/reference:System.Web.Extensions.dll', '/win32icon:' + logo, '/resource:' + resource + ',tools.json',
    '/out:' + output, stamp, ...sources], { cwd: root, windowsHide: true, stdio: 'inherit' });
  writeFileSync(receipt, JSON.stringify({ inputs, sha256: hash(output) }, null, 2));
}
console.log('Sapifortis MCP x64', version, tools.length, 'tools', hash(output));
