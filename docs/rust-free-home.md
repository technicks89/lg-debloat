# Rust-free Home: plan

Goal: one tool. lg-debloat removes LG promotions, then optionally installs a full replacement Home
screen based on Luma's features, with **no Rust anywhere**: not on the TV, not in the build.

- On the TV: a web app (React + TypeScript, compiled to plain JavaScript) plus, from stage 5, a
  webOS JavaScript service running on the TV's built-in Node.js. Root-side work uses shell
  scripts run by lg-debloat over SSH.
- Build tools: Node.js, pnpm, TypeScript, esbuild (Go), ESLint, Prettier, sharp (C/C++ libvips),
  Playwright. No Vite, oxlint, oxfmt, Rolldown, Lightning CSS or SWC (all Rust-built).
- Check before adding any dependency: it must not pull in Rust-built packages. A quick scan:
  `grep -iE "oxc|oxlint|oxfmt|rolldown|lightningcss|swc|biome|napi-rs|rspack" home/pnpm-lock.yaml`
  should print nothing.

Source: Luma (https://github.com/ecklf/lg-luma, MIT). Web version 1.1.1 (commit 5eb848473e8e) is
the code base. Later Luma releases are Rust; use them only as a feature reference. Their data
files (translations, SVG icons, weather artwork, wallpapers) are not Rust and may be reused under
the same license, with credits kept in `home/assets.md`.

## Stages

1. **Import and Rust-free toolchain** (done). `home/` holds Luma 1.1.1's web code. Vite replaced by
   an esbuild dev server (`tools/dev.mjs`), oxlint by ESLint, oxfmt by Prettier. Lint, typecheck,
   17 unit tests and the TV build pass. Browser (Playwright) tests not yet run.
2. **Make it lg-debloat's Home.** Own app ID and name instead of `com.luma.launcher`; replace the
   79-line `app/` Home; `lg-debloat.py --custom-home` builds and installs it; the Home-key filter
   opens it; restore removes it cleanly. Port `tv/autostart.sh`. Verify on the TV.
3. **Recents and shortcuts.** Recent-app switching, app drawer customization, automation shortcuts.
   Web app only.
4. **Widgets and photo backgrounds.** Movable greeting, stock and crypto widgets (choose keyless
   APIs and add them to the Content Security Policy), your own photos as rotating backgrounds.
   Photos from USB or upload need the stage 5 service for file access.
5. **Phone/computer companion.** A webOS JavaScript service serving the pairing page, remote
   control, TV preview, wallpaper upload and tile editor on the home network. Pairing and a
   trusted-network warning as in Luma. The live preview needs a screen capture method that works
   without Rust: verify on the TV before building the page.
6. **Self-update from Settings.** The service downloads this project's release package, verifies
   its SHA-256 checksum, and installs it through Homebrew. Release feed comes from this repository.
7. **Translations.** Bring the 1.1.1 strings up to Luma's 17 languages, reusing its translation
   data files.

Each stage ends with lint, typecheck, unit and browser tests, a TV build, and a check on the
reference TV. Desktop checks alone do not prove TV behavior.
