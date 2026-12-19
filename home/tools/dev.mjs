// Browser preview at http://127.0.0.1:5173, rebuilt on every change. Uses esbuild (written in Go)
// so the project has no Rust-built tools. Playwright's webServer starts this through `pnpm dev`.
import fs from 'node:fs/promises';
import path from 'node:path';
import { context } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, '.build', 'dev');
await fs.rm(output, { recursive: true, force: true });
await fs.mkdir(output, { recursive: true });
await fs.cp(path.join(root, 'public'), output, {
  recursive: true,
  filter: (source) => path.basename(source) !== '.DS_Store',
});
await fs.writeFile(
  path.join(output, 'index.html'),
  `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#17171b"><title>Home</title><link rel="icon" type="image/svg+xml" href="./mark.svg"><link rel="stylesheet" href="./app.css"><script src="./boot-error.js"></script></head><body><div id="root"></div><script defer src="./app.js"></script></body></html>\n`,
);

// Same settings as tools/build.mjs, without minifying, so previews match the TV build.
const ctx = await context({
  entryPoints: [path.join(root, 'src/main.tsx')],
  bundle: true,
  sourcemap: true,
  outfile: path.join(output, 'app.js'),
  format: 'iife',
  target: ['chrome68'],
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"development"' },
  loader: { '.svg': 'dataurl', '.woff2': 'file' },
  external: ['/fonts/*'],
});
await ctx.watch();
const { hosts, port } = await ctx.serve({ host: '127.0.0.1', port: 5173, servedir: output });
console.log(`Home preview: http://${hosts[0]}:${port}`);
