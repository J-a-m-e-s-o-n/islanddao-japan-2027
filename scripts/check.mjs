#!/usr/bin/env node
/**
 * The one command to run before opening a PR, and what CI runs on every PR.
 *
 * A production build, plus: any `[itinerary]` or `[plan]` warning is a
 * failure. A plain build only WARNS when a place names a city that isn't on
 * the itinerary, and such a place renders nowhere — easy to miss in a log, and
 * with several people adding files, the most likely mistake.
 */

import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Astro's own content cache, which otherwise outlives a deleted or renamed
// file. (.astro is left alone — clearing it under a running dev server
// corrupts that server's data store.)
await rm(resolve(ROOT, 'node_modules/.astro/data-store.json'), { force: true });

const child = spawn('pnpm', ['exec', 'astro', 'build'], {
  cwd: ROOT,
  shell: process.platform === 'win32',
});
let output = '';
for (const [from, to] of [
  [child.stdout, process.stdout],
  [child.stderr, process.stderr],
]) {
  from.on('data', (chunk) => {
    output += chunk;
    to.write(chunk);
  });
}

const code = await new Promise((done) => child.on('close', done));
if (code !== 0) {
  console.error('\n✗ Build failed — the error is above.');
  process.exit(1);
}

const problems = [
  ...new Set(output.split('\n').filter((l) => /\[(itinerary|plan)\]/.test(l))),
];
if (problems.length > 0) {
  console.error(`\n✗ ${problems.length} content problem(s):\n`);
  for (const p of problems) console.error(`  ${p.trim()}`);
  process.exit(1);
}
console.log('\n✓ Content checks passed.');
