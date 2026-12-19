# Custom Home

lg-debloat's replacement Home screen for rooted LG webOS TVs. It is based on
[Luma](https://github.com/ecklf/lg-luma) 1.1.1, the last version of Luma written as a web app, and
has no Rust in the app or its build.

- App ID: `io.github.technicks89.home`, title **Home**.
- Installed, routed to the Home button and removed by
  `lg-debloat.py --custom-home`. See the [main README](../README.md#optional-custom-home).
- Not yet verified on a TV. Luma 1.1.1 was tested on an LG OLED55C57 with webOS 26.

<table>
  <tr>
    <td width="50%" align="center">
      <strong>Home</strong><br>
      <img src="docs/home.png" alt="Home screen, desktop preview">
    </td>
    <td width="50%" align="center">
      <strong>Apps</strong><br>
      <img src="docs/apps.png" alt="Apps library, desktop preview">
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>Settings</strong><br>
      <img src="docs/settings.png" alt="Settings, desktop preview">
    </td>
    <td width="50%" align="center">
      <strong>Inputs</strong><br>
      <img src="docs/inputs.png" alt="Input settings, desktop preview">
    </td>
  </tr>
</table>

The screenshots come from Luma 1.1.1 and show its layout. The Settings header now reads "Home
settings".

## Recents, sorting and shortcuts

- **Recent apps**: a "Recent" row on Home lists the apps you opened most recently. Turn it off in
  **Settings → General → Recent apps row**.
- **Sort the drawer**: the Apps page has a sort control, **A–Z**, **Recently used** or **Most
  used** (by how often you open each app).
- **Shortcuts**: build multi-step shortcuts in **Settings → Shortcuts** and run them from the Home
  screen. A step can open an app, switch an input, set the volume, set a picture mode, or wait.
  Open-app and switch-input steps use the normal launch path; volume and picture-mode steps run
  through Homebrew Channel and are still being verified on hardware.

## Layout and backgrounds

- **Show/hide**: turn the greeting and the header clock on or off in **Settings → Layout** (the
  weather widget and Recent row have their own toggles too).
- **Reorder Home**: in **Settings → Layout → Home sections**, move Favorites, Recent, Shortcuts and
  Inputs up or down to change the order they appear in.
- **Background slideshow**: in **Settings → Background**, turn on **Slideshow** to rotate the
  background on an interval. Photos come from the bundled wallpapers, or from an Immich album.
- **Immich albums**: choose **Photos from → Immich** and paste a read-only **shared-album link**
  from your Immich server (`…/share/<key>`). The app only ever reads that one album, caches the
  listing, and falls back to the bundled wallpapers whenever Immich can't be reached.
  - Immich must allow the TV app to call it from another origin. Add CORS headers at your reverse
    proxy, e.g. `Access-Control-Allow-Origin: *` (or, better, your app's exact origin) on the
    `/api/` routes. Without them the slideshow silently falls back to wallpapers.
  - The packaged app's CSP allows connecting to any `http(s)` host (so you can point it at your own
    Immich); images are fetched as blobs, so `img-src` stays locked to `self`/`blob:`.

## Inputs on Home

Open **Settings → Inputs** and select an input to choose when it appears on Home:

- **On**: always show it.
- **Off**: never show it.
- **Auto**: show it only when the TV reports it connected (the default).

Choices are saved per input. Hidden and disconnected inputs remain available in Settings, and
**Refresh inputs** updates the detected devices and their connection states.

## Open at boot

`lg-debloat.py apply --custom-home --home-on-boot` links
`/var/lib/webosbrew/init.d/65-lg-debloat-home` to this app's `autostart.sh`. After a full boot
(not after waking from standby), Home opens once after 25 seconds. `restore` removes the link
before it removes the app.

To use the hook without lg-debloat, run this in the TV's root shell, and disable it before
uninstalling:

```sh
sh /media/developer/apps/usr/palm/applications/io.github.technicks89.home/autostart.sh enable
sh /media/developer/apps/usr/palm/applications/io.github.technicks89.home/autostart.sh disable
```

## Troubleshooting

### Denied exec method

Home reads the app and input lists through Homebrew Channel's elevated `exec` service. Homebrew
Channel 0.8.0 or newer provides the `lunabus.query` permission mapping this needs
([upstream fix](https://github.com/webosbrew/webos-homebrew-channel/pull/233)). Update Homebrew
Channel if Home reports `Denied method call "exec" for category "/"`. If the denial persists after
reopening Home, perform a full TV reboot. If it still occurs, inspect the installed caller
permissions and the Homebrew service mapping from the root SSH shell:

```sh
cat /var/luna-service2*/client-permissions.d/io.github.technicks89.home*.json
cat /var/luna-service2*/api-permissions.d/org.webosbrew.hbchannel.service.api.lunabus.query.json
```

The caller needs `lunabus.query`, and Homebrew's mapping should contain
`{"lunabus.query":["org.webosbrew.hbchannel.service/*"]}`. Homebrew Channel must also be elevated.
Home itself does not need to be elevated.

## Compatibility and privacy

- Runs on webOS 5 (Chromium 68) and newer; the reference TV is webOS 5.6. The build lowers syntax to
  Chromium 68 and fails if `app.js` does not parse as ES2019; `src/polyfills.ts` adds the few newer
  built-ins the app uses. Desktop browser tests run on a modern Chromium, so check layout and
  behavior on a TV too. The packaged CSP lists `file:` next to `'self'`: Chromium 68 does not match
  `'self'` to `file://` apps and would otherwise block every script and stylesheet. Graphics are
  packaged at 1920 × 1080, the webOS app plane on 4K models too, and scale for desktop preview.
- If Home fails to start, `boot-error.js` replaces the blank screen with an error and the
  hold-Home hint. Launching with `{"debug": true}` in the launch parameters adds a diagnostic
  overlay.
- App/input discovery uses Homebrew Channel's elevated `exec` service. Fixed inventory commands
  read only app and physical-input lists.
- App launches use the public application manager API with the `application.launcher` and
  `application.query` ACGs. No service permissions are rewritten.
- All app names and IDs come from inventory on the TV. A failure never substitutes desktop sample
  apps.
- Preferences, recent launches, weather location, and cached readings stay in this app's local
  storage. Forecast requests require an enabled widget and a configured location; city searches
  are sent only when you press Search. The packaged Content Security Policy limits network
  connections to Open-Meteo's weather and geocoding APIs.

## Development

Use Node.js 22+ and the pinned pnpm, from this `home/` folder. Without a global pnpm, prefix each
command with `npx pnpm@10.34.5` instead of `pnpm`.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open **http://127.0.0.1:5173**. The browser preview uses sample apps and inputs; TV actions show a
preview message. On a TV, Home loads the actual inventory.

| Command                       | Does                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`                  | ESLint and TypeScript                                                                                               |
| `pnpm test`                   | Unit tests                                                                                                          |
| `pnpm test:browser`           | Playwright tests (run `pnpm exec playwright install chromium` once)                                                 |
| `pnpm run package`            | Checks, builds `dist/app/`, and packages `dist/io.github.technicks89.home_<version>_all.ipk` with `dist/sha256sums` |
| `pnpm run deploy --device tv` | Package, then install and launch with a registered `ares-setup-device` profile                                      |

Toolchain: esbuild, ESLint, Prettier, TypeScript, sharp and Playwright. Do not add Rust-built
tools (Vite, oxlint, oxfmt, Rolldown, Lightning CSS, SWC, Biome, Rspack); see
[the plan](../docs/rust-free-home.md). Keep the version in `package.json` and `appinfo.json` the
same.

Photographs, fonts, and app-logo SVGs are bundled locally. `pnpm assets` prepares them again if
deliberately removed; normal builds and TV use need no asset downloads.

## License

MIT, for both Luma's source (see [license](license)) and this project's changes. See
[assets.md](assets.md) for artwork, font, icon, and integration references.
