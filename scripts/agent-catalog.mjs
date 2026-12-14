import { catalog } from '../src/shared/agent-catalog.ts';
import { mkdir,writeFile } from 'node:fs/promises';
const output=new URL('../.cache/agent/',import.meta.url);
const tools=catalog.flatMap(r=>r.tool?[r.tool]:[]);
if (catalog.length!==67 || tools.length!==53 || new Set(tools.map(t=>t.name)).size!==tools.length)
  throw Error('Review the expected operation inventory before exporting the Sapifortis MCP catalog');
await mkdir(output,{recursive:true});
await writeFile(new URL('tools.json',output),JSON.stringify(tools));
