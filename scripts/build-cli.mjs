// Build the command for installs (npx github:…, npm pack): Node won't strip
// TypeScript under node_modules, so copy src/ and the shared core into dist/
// as plain JavaScript, with Node's own stripper. No dependencies.
import { stripTypeScriptTypes } from 'node:module';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const OUT = 'dist';
const DIRS = ['src', 'src/oracles', 'extension/ui/core'];

await rm(OUT, { recursive: true, force: true });
for (const dir of DIRS) {
  for (const name of await readdir(dir)) {
    if (!name.endsWith('.ts')) continue;
    const ts = await readFile(join(dir, name), 'utf8');
    const js = stripTypeScriptTypes(ts, { mode: 'strip' }).replace(/((?:from|import)\s*\(?\s*['"][^'"]+)\.ts(['"])/g, '$1.js$2');
    const out = join(OUT, dir, name.replace(/\.ts$/, '.js'));
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, js);
  }
}
console.log(`built ${OUT}/`);
