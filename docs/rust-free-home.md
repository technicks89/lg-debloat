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
2. **Make it lg-debloat's Home** (done; checked on the reference TV). App ID `io.github.technicks89.home`,
   title "Home", version 0.3.0; the 79-line `app/` Home and its photo tools are removed.
   `lg-debloat.py --custom-home` builds the IPK from `home/` (Node.js 22+, pinned pnpm through
   npx) and installs it; the Home-key filter opens it. `--home-on-boot` journals the ported
   `autostart.sh` boot hook, and restore removes it before the app. Journals from 0.2 still
   restore the earlier `org.example.minimalhome`. Lint, typecheck, 17 unit tests, 81 browser tests,
   36 Python tests and the TV build pass. On the reference TV (webOS 5.6): install, short Home,
   1.5 s long press to LG Home, boot hook, app and input launches, and restore (twice) work; see
   "Reference TV results". Still to do: a TV screenshot for the README (capture works, below).
3. **Recents and shortcuts** (code done; TV check partly done). Web app only. A toggleable "Recent"
   row on Home (the last 12 opened apps, favorites excluded); an app-drawer sort control (A–Z,
   Recently used, Most used), backed by per-app launch counts; and multi-step automation shortcuts
   (open app, switch input, set volume, set picture mode, wait), run from a Home row and built in
   Settings → Shortcuts. Launch/input steps reuse the app-manager bridge; volume/picture steps go
   through the Homebrew exec path and still need on-TV verification of their luna URIs
   (`luna://audio/setVolume`, `com.webos.settingsservice` picture mode). Lint, typecheck, 26 unit
   tests, 85 browser tests and the TV build pass. On the TV, the favorite-app and input buttons
   work. Still to do: the Recent row, app sort, and the volume/picture steps.
4. **Home layout and photo backgrounds** (code done; TV check partly done). Web app only. Settings →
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
   unit tests, 88 browser tests and the TV build pass. On the TV, Settings and the wallpaper gallery
   render correctly after the webOS 5 fixes below. Still to do: Layout show/hide and reorder, the
   slideshow, and Immich (with CORS) on the reference TV. USB/local-file photos remain a stage 5
   concern.
5. **Phone/computer companion (local network only).** A service on the TV serving the pairing
   page, remote control, TV preview, wallpaper upload and tile editor to phones and computers on
   the home network. Pairing and a trusted-network warning as in Luma. Local only: it answers only
   private-address clients (10/8, 172.16/12, 192.168/16, link-local), sends no traffic to the
   internet, and bundles every asset (no CDNs, web fonts or analytics). The live preview needs a screen capture method that works
   without Rust: verified on webOS 5.6. `luna://com.webos.service.capture/executeOneShot`
   (`{"path","method":"DISPLAY","format":"PNG","width","height"}`, root) writes a PNG of the
   app plane at 1280x720 or 1920x1080 in about a second.
6. **Updates pushed from the computer.** The TV gets no internet access, so it never downloads
   updates itself. lg-debloat (or the companion page) sends a release package from the computer,
   the TV verifies its SHA-256 checksum, and installs it through Homebrew.
7. **Translations.** Bring the 1.1.1 strings up to Luma's 17 languages, reusing its translation
   data files.

**Local network only.** The TV is meant to reach only the local network, never the internet (it
runs webOS 5.6, Chromium 68 and kernel 4.4 with updates blocked). Media comes from a local server:
Jellyfin works fully offline; Plex's TV app normally signs in through plex.tv, so whether it
works without internet must be tested on the TV. The firewall then needs only TV to media server
(Jellyfin 8096, Plex 32400) and the companion's clients to TV. Home's weather widget needs the
internet (Open-Meteo), so it stays off on such a TV; Immich works from a local server.

Each stage ends with lint, typecheck, unit and browser tests, a TV build, and a check on the
reference TV. Desktop checks alone do not prove TV behavior.

## Reference TV results (webOS 5.6, 2026-12-18)

The reference TV is webOS 5.6.0 with Chromium 68 (WebAppManager, 1920x1080 app plane). Luma's
code targeted Chromium 108+, so Home first showed a blank screen. Fixes, now part of the build:

- esbuild targets `chrome68`, and the build parse-checks `app.js` as ES2019 (and the two boot
  scripts as ES5) so too-new syntax fails the build instead of blanking the TV.
- `src/polyfills.ts` adds flatMap, Object.fromEntries, Promise.allSettled, queueMicrotask and
  replaceAll. The CSP lists `file:`, since Chromium 68's `'self'` does not match `file://`.
- `public/boot-error.js` shows startup errors on screen (and a debug overlay with
  `{"params":{"debug":true}}`) instead of a blank page.
- CSS: Chromium 68 ignores flex `gap`, `:focus-visible` and `clamp()`. `tools/legacy-css.mjs`
  generates `legacy.css` (margins, `:focus` and resolved values), which `public/compat.js` loads
  only where flex gap is missing. Logical properties (`padding-block`, `margin-inline`, …),
  `aspect-ratio` and `translate:` are written as physical properties; the build now fails if
  `app.css` uses them. Buttons are flex-centred instead of grid, and a `<button>` grid item needs
  `width: 100%` and `align-items: stretch` for percentage-sized content.
- `PalmServiceBridge` and the Homebrew exec path work; the real app inventory loads.

Other results:

- Inputs: webOS 5 reports a port it has seen as `connected` after the cable is gone; Home now
  uses `hdmiPlugIn`. LG sample apps (`com.webos.exampleapp.*`) and the LG extras of the minimal
  profile are kept out of Home's library.
- Hiding in LG Home does not survive a reboot: the app manager rewrites
  `blockedAppList/USA.json` at boot and reads it only then, so `reapply` has no effect until the
  next boot resets it. `lockApp` accepts only `com.webos.appInstallService` as caller, and stub
  `appinfo.json` overlays are ignored (manifests are cached). Unsolved; custom Home is unaffected.
- Idle power-off (added alongside these stages): `--idle-off` installs `tv/idle/idle-off.sh` from
  a Homebrew boot hook; Home → Settings → General sets the time. On the TV: an HDMI input in front
  keeps it on, the one-minute notice appears and a button press cancels it, power-off works
  (`tvpower/power/powerOff`, reason `autoOff`), the watcher restarts after a full boot, and
  restore stops it cleanly. Not yet seen: media playing in an app (no streaming apps installed).
- Settings backup: webOS deletes an app's web storage on uninstall, so the reinstall reset Home's
  settings. Home now mirrors them (3 s after a change) to `/var/lib/lg-debloat-home-preferences.json`
  (root, mode 600) through the Homebrew exec path, and reads that copy back only when its own
  storage is empty; backups wait for that check so defaults never overwrite it. Verified on the
  TV by clearing Home's storage and reloading.
- Remote debugging: the TV's DevTools endpoint (`http://TV:9998/json`) lets the workstation inspect
  and test Home's live page, and the capture call above replaces photos of the screen.
- Checks: lint, typecheck, 37 unit tests, 91 browser tests, 40 lg-debloat Python tests and the TV
  build pass. Two browser tests (`launcher.spec.ts` nested language menu, `weather.spec.ts`
  temperature units) fail now and then under full-suite load and pass when repeated alone.
