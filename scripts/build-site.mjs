#!/usr/bin/env node
// Assembles the static demo site into dist/site: the bundled demo entry,
// the page, the preloaded Rust file and .nojekyll. Needs no cargo.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'dist/site');
mkdirSync(out, { recursive: true });

await build({
  absWorkingDir: root,
  entryPoints: ['src/web/demo.ts'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  outfile: resolve(out, 'demo.js'),
  logLevel: 'warning',
});
for (const file of ['index.html', 'camera.rs']) copyFileSync(resolve(root, 'web-demo', file), resolve(out, file));
const echoOut = resolve(out, 'echo');
mkdirSync(echoOut, { recursive: true });
for (const file of ['warp_wasm.js', 'warp_wasm_bg.wasm', 'manifest.json']) {
  copyFileSync(resolve(root, 'web-demo/vendor/echo', file), resolve(echoOut, file));
}
writeFileSync(resolve(out, '.nojekyll'), '');
console.log(`site written to ${out}`);
