import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'acorn';
import { build } from 'esbuild';
import sharp from 'sharp';
import { legacyCss } from './legacy-css.mjs';

const root = path.resolve(import.meta.dirname, '..');
const output = path.join(root, 'dist', 'app');
// This is generated output. Start clean so removed assets and Finder metadata
// cannot accidentally travel into the TV package.
await fs.rm(output, { recursive: true, force: true });
await fs.mkdir(output, { recursive: true });
await fs.cp(path.join(root, 'public'), output, {
  recursive: true,
  filter: (source) => path.basename(source) !== '.DS_Store',
});
// Classic IIFE + relative local assets: no module fetches or file:// CORS issues.
await build({
  entryPoints: [path.join(root, 'src/main.tsx')],
  bundle: true,
  minify: true,
  outfile: path.join(output, 'app.js'),
  format: 'iife',
  target: ['chrome68'],
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.svg': 'dataurl', '.woff2': 'file' },
  external: ['/fonts/*'],
  legalComments: 'eof',
});
// The oldest supported TV (webOS 5) runs Chromium 68. If anything in the bundle needs newer
// syntax, the whole file fails to parse there and the TV shows a blank screen, while desktop
// tests on a modern browser still pass. ES2019 is the closest acorn level Chromium 68 parses.
for (const name of ['app.js', 'boot-error.js', 'compat.js']) {
  const source = await fs.readFile(path.join(output, name), 'utf8');
  try {
    parse(source, { ecmaVersion: name === 'app.js' ? 2019 : 5 });
  } catch (error) {
    throw new Error(`${name} uses syntax too new for webOS 5 (Chromium 68): ${error.message}`);
  }
}
const cssPath = path.join(output, 'app.css');
let css = await fs.readFile(cssPath, 'utf8');
css = css.replaceAll('url(/fonts/', 'url(./fonts/').replaceAll('url("/fonts/', 'url("./fonts/');
await fs.writeFile(cssPath, css);
// Layout properties Chromium 68 silently ignores, with no fallback in legacy.css: a rule
// using one renders without that spacing or size on webOS 5. Write physical properties
// (padding-top, margin-left, …) instead. scroll-*-block only tunes scrolling and is allowed.
const unsupported = css.match(
  /(?<![\w-])(?:padding|margin|border|inset)-(?:block|inline)(?:-start|-end)?\s*:|(?<![\w-])(?:inline|block)-size\s*:|(?<![\w-])(?:aspect-ratio|translate|rotate|scale)\s*:/g,
);
if (unsupported)
  throw new Error(
    `app.css uses properties webOS 5 (Chromium 68) ignores: ${[...new Set(unsupported)].join(' ')}`,
  );
// Fallbacks for CSS Chromium 68 ignores; public/compat.js loads them only where needed.
await fs.writeFile(path.join(output, 'legacy.css'), legacyCss(css) + '\n');
const manifest = JSON.parse(await fs.readFile(path.join(root, 'appinfo.json'), 'utf8'));
await fs.writeFile(path.join(output, 'appinfo.json'), JSON.stringify(manifest, null, 2) + '\n');
await fs.copyFile(path.join(root, 'license'), path.join(output, 'license'));
await fs.copyFile(path.join(root, 'assets.md'), path.join(output, 'assets.md'));
await fs.copyFile(path.join(root, 'tv', 'autostart.sh'), path.join(output, 'autostart.sh'));
await fs.chmod(path.join(output, 'autostart.sh'), 0o755);
for (const [name, size] of [
  [manifest.icon, 80],
  [manifest.largeIcon, 130],
]) {
  // Let webOS supply the tile background/mask. A second painted panel gets its
  // own image clipping radius and looks like a rounded tile inside another tile.
  await sharp(path.join(root, 'public/app-icon.svg'))
    .resize(size, size)
    .png()
    .toFile(path.join(output, name));
}
// CSP: webOS loads apps from file://. Chromium 68 (webOS 5) does not let 'self' match file: URLs,
// so without the explicit file: source it silently blocks app.js, app.css and every local image:
// the TV shows a blank screen while modern desktop browsers work. file: still excludes the network.
await fs.writeFile(
  path.join(output, 'index.html'),
  `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#17191c"><meta http-equiv="Content-Security-Policy" content="default-src 'self' file: data: blob:; script-src 'self' file:; style-src 'self' file: 'unsafe-inline'; img-src 'self' file: data: blob:; font-src 'self' file: data:; connect-src 'self' file: https: http:; object-src 'none'; base-uri 'none'"><title>${manifest.title}</title><link rel="icon" href="./${manifest.icon}"><script src="./compat.js"></script><link rel="stylesheet" href="./app.css"><script src="./boot-error.js"></script></head><body><div id="root"></div><script defer src="./app.js"></script></body></html>\n`,
);
const files = await fs.readdir(output);
const js = await fs.stat(path.join(output, 'app.js'));
console.log(
  `Built ${manifest.title} ${manifest.version}: dist/app (${Math.round(js.size / 1024)} KB JavaScript, ${files.length} top-level files)`,
);
