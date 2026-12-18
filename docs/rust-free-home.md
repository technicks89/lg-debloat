# Rust-free Home: plan

Goal: one tool. lg-debloat removes LG promotions, then optionally installs a full replacement Home
screen based on Luma's features, with **no Rust anywhere**: not on the TV, not in the build.

- On the TV: a web app (React + TypeScript, compiled to plain JavaScript) plus, from stage 5, a
  webOS JavaScript service running on the TV's built-in Node.js. Root-side work uses shell
  scripts run by lg-debloat over SSH.
- Build tools: Node.js, pnpm, TypeScript, esbuild (Go), ESLint, Prettier, sharp (C/C++ libvips),
  Playwright. No Vite, oxlint, oxfmt, Rolldown, Lightning CSS or SWC (all Rust-built).
- Check before adding any dependency: it must not pull in Rust-built packages. A quick scan:
  `grep -v integrity home/pnpm-lock.yaml | grep -iE "oxc|oxlint|oxfmt|rolldown|lightningcss|swc|biome|napi-rs|rspack"`
  should print nothing (integrity hashes are skipped: their base64 can match by chance).

Source: Luma (https://github.com/ecklf/lg-luma, MIT). Web version 1.1.1 (commit 5eb848473e8e) is
the code base. Later Luma releases are Rust; use them only as a feature reference. Their data
files (translations, SVG icons, weather artwork, wallpapers) are not Rust and may be reused under
the same license, with credits kept in `home/assets.md`.

## Stages

1. **Import and Rust-free toolchain** (done). `home/` holds Luma 1.1.1's web code. Vite replaced by
   an esbuild dev server (`tools/dev.mjs`), oxlint by ESLint, oxfmt by Prettier. Lint, typecheck,
   17 unit tests and the TV build pass.
2. **Make it lg-debloat's Home** (code done; TV check pending). App ID `io.github.technicks89.home`,
   title "Home", version 0.3.0; the 79-line `app/` Home and its photo tools are removed.
   `lg-debloat.py --custom-home` builds the IPK from `home/` (Node.js 22+, pinned pnpm through
   npx) and installs it; the Home-key filter opens it. `--home-on-boot` journals the ported
   `autostart.sh` boot hook, and restore removes it before the app. Journals from 0.2 still
   restore the earlier `org.example.minimalhome`. Lint, typecheck, 17 unit tests, 81 browser tests,
   36 Python tests and the TV build pass. Still to do: install, Home key, long press, boot hook,
   app launches and restore on the reference TV, then a new TV screenshot for the README.
3. **Recents and shortcuts** (code done; TV check pending). Web app only. A toggleable "Recent"
   row on Home (the last 12 opened apps, favorites excluded); an app-drawer sort control (A–Z,
   Recently used, Most used), backed by per-app launch counts; and multi-step automation shortcuts
   (open app, switch input, set volume, set picture mode, wait), run from a Home row and built in
   Settings → Shortcuts. Launch/input steps reuse the app-manager bridge; volume/picture steps go
   through the Homebrew exec path and still need on-TV verification of their luna URIs
   (`luna://audio/setVolume`, `com.webos.settingsservice` picture mode). Lint, typecheck, 26 unit
   tests, 85 browser tests and the TV build pass.
4. **Home layout and photo backgrounds** (code done; TV check pending). Web app only. Settings →
   Layout shows/hides the greeting and clock and reorders the Home sections (Favorites, Recent,
   Shortcuts, Inputs). No crypto/stock widgets (no keyless, CORS-safe, browser-stable price API
   exists, so they were dropped rather than shipped fragile). Settings → Background adds a slideshow
   (toggle + interval) over the bundled wallpapers or a user-pointed Immich album. Immich is reached
   as a network HTTP source like the weather API — no stage 5 file service needed. Auth is a
   read-only shared-album link (key in the URL, scoped, revocable); the app fetches the album's
   asset list once, caches it per share, shuffles client-side (stable across Immich versions), and
   falls back to the bundled wallpapers whenever Immich is unreachable. The packaged CSP is static,
   so it cannot name the user's host: `connect-src` keeps the existing `https: http:` used by
   weather, and photos are fetched as blobs so `img-src` stays `'self' data: blob:`. Immich needs
   CORS headers at the user's reverse proxy (documented in `home/readme.md`). Lint, typecheck, 33
   unit tests, 88 browser tests and the TV build pass. Still to do: slideshow and Immich (with
   CORS) on the reference TV. USB/local-file photos remain a stage 5 concern.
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
