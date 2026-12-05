#!/usr/bin/env node
// The command. In a clone, it runs the TypeScript in src/ directly (Node 22.18+
// strips the types). Installed under node_modules, where Node won't strip
// types, it runs the copy `npm run prepare` built into dist/.
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);
const cli = here.split(/[\\/]/).includes('node_modules') ? '../dist/src/cli.js' : '../src/cli.ts';
const { run } = await import(cli);
run(process.argv.slice(2), { out: (t) => console.log(t), err: (t) => console.error(t) }).then(
  (code) => process.exit(code),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
