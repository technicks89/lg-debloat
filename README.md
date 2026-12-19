# LG webOS Debloat

Reduce LG promotions and unnecessary app preloading on a rooted LG TV. Keep Plex, YouTube, TV inputs, Settings and Homebrew. Optionally install a replacement Home screen.

For basic steps EVERYONE can take use <https://cleanyour.tv/> - It has fantastic step by step features to remove off ANY AND ALL TVS!

No firmware flashing, app-directory deletion, or third-party in-stream ad blocking. Changes are limited to recognized capabilities and recorded for restore.

![Custom Home (desktop preview): favorites and inputs over a wallpaper](home/docs/home.png)

## 1. Requirements

Before starting, sign up for a free LG Developer Account: [https://webostv.developer.lge.com/](https://webostv.developer.lge.com/)

<img width="451" height="353" alt="image" src="https://github.com/user-attachments/assets/01f68b19-49f9-4cb7-ab48-1a80a066ac37" />

_Note: Click login then look for the signup link below the login button_

### Quick install requirements

Download this repository (Code > Download ZIP), extract it, and open a terminal
in that folder. Replace `tv` below with your TV's IP address or SSH alias.
If Git is already installed, you can clone it instead:

```sh
git clone https://github.com/ChrisTitusTech/lg-debloat.git
cd lg-debloat
```

**Windows** (Administrator PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File .\requirements.ps1 --host tv
```

**Linux:** Debian/Ubuntu, Fedora, Arch or openSUSE (sudo/root required):

```sh
sh requirements.sh --host tv
```

Both install Python 3.9+, Git, OpenSSH client, Node.js/npm and webOS CLI, then
launch the TV setup wizard. Windows requires winget (Microsoft App Installer).
On Linux x64/ARM64, a distro Node older than 22 gets a checksum-verified Node 24
installation under `~/.local/share/lg-debloat/node`; follow the printed PATH
command for later custom Home builds. Run `sh requirements.sh` as your normal
user; it requests sudo only for system packages.
Add `--custom-home` to check the tools that build custom Home. The Python wizard remains available
as `python3 requirements.py --host tv` for computers already set up.

For initial Developer Mode access, the wizard can run `ares-setup-device` and
`ares-novacom --device DEVICE --getkey`. Follow the prompts to configure
`prisoner` on port `9922`, enable Key Server in the TV app, and enter the TV
passphrase directly into the LG CLI. See [LG's setup instructions](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app).
Already rooted TVs skip this step. The Developer Mode key does not grant
Homebrew root access. After rooting, enable SSH in Homebrew Settings. If the
root connection fails, choose `setup` in the wizard: it creates a separate key,
asks SSH to verify the TV host fingerprint and prompt for the initial password
(default `alpine`), then adds the public key without removing existing keys.
It verifies root access and prints the next command with the correct key path.
Choose `retry` after fixing TV/network settings or `quit` to stop. Keep the key
on your computer; never share its private file. `--check-only` on the Python wizard skips setup; the platform installers still install packages.

The wizard checks computer tools and trusted root SSH. If the TV is not rooted,
it opens the upstream [rooting guide](https://www.webosbrew.org/rooting/).
Check your exact model and firmware at [Can I Root My TV?](https://cani.rootmy.tv/).
Rooting and Homebrew installation may require TV/USB steps; webOS 2+ does not
guarantee compatibility. Developer Mode alone is insufficient.

You need Python 3.9+, Git, OpenSSH, and a rooted TV with Homebrew and
key-authenticated root SSH. [webOS CLI](https://webostv.developer.lge.com/develop/tools/cli-installation)
is included for Developer Mode key retrieval and custom Home. Use `--check-only` to skip prompts/browser
opening, or `--identity` / `--known-hosts` for explicit SSH files.

Replace `tv` in all commands with your TV's SSH alias or LAN address.
The debloat script always logs in as root; `--host root@TV_IP` also works. Verify the TV's host key before connecting.

```sh
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes root@tv id
python3 lg-debloat.py --version
```

Use the key path printed by the wizard with `ssh -i KEY_PATH` and append
`--identity KEY_PATH` to every debloat command below. On Windows, replace
`python3` with `py -3`. The SSH command must report UID 0. For connection troubleshooting, see the [reference guide](docs/reference.md#access-and-backups).

## 2. Choose and preview your cleanup

```sh
python3 lg-debloat.py plan --host tv
```

The default profile hides installed advertising, Brand Shop and demo tiles, disables supported promotion/ACR settings, and adjusts selected preload policies. It does not lock or uninstall apps. Unsupported settings are skipped.

For a leaner setup with more built-in tiles hidden:

```sh
python3 lg-debloat.py plan --host tv --profile minimal
python3 lg-debloat.py apply --host tv --profile minimal --dry-run
```

`minimal` also hides Music, Photo & Video, User Guide, Quick Help, Sports Alert, Room to Room
Share, Art Gallery and Home Dashboard, plus voice-assistant linking tiles. On webOS 5 the remote's
Input button opens Home Dashboard; switch inputs from custom Home or by HDMI-CEC instead. The LG
Content Store and Web Browser stay visible unless you add `--hide-store` and/or `--hide-browser`.

### Optional: custom Home

Custom Home is a full launcher built from [Luma](https://github.com/ecklf/lg-luma) 1.1.1: your installed apps with favorites you can reorder or hide, an app library, connected inputs, a clock, optional weather and a choice of wallpapers. Preview it with the cleanup:

```sh
python3 lg-debloat.py plan --host tv --profile minimal --custom-home
```

Apply builds the app on this computer from `home/`, which needs Node.js 22 or newer. The first build downloads its locked build tools from npm (several hundred MB, kept in `home/node_modules`); nothing is downloaded on the TV. On the TV, Home reads the app list through Homebrew Channel, which must be version 0.8.0 or newer with root status OK. Weather is off until you choose a location in Home's settings; then it contacts Open-Meteo.

Short-press Home opens custom Home; hold Home for at least 1.5 seconds to open LG Home. The existing LG Home stays installed. Add `--home-on-boot` to also open custom Home once, about 25 seconds after a full boot (not after waking from standby).

The script refuses an unfamiliar key-filter chain, an existing custom Home or boot hook, or the earlier lg-debloat 0.2 Home (`org.example.minimalhome`): restore that with its original journal first. It recognizes the webOS 5 chain that includes a hotel-mode filter, and places custom Home after it. The long-press fallback is model-dependent.

Custom Home keeps its own list of LG extras out of its app library, so they stay out of custom Home even where LG Home brings them back (see section 4). webOS deletes custom Home's saved settings (favorites, wallpaper, weather location, layout) when the app is removed, so Home also keeps a root-only copy in `/var/lib/lg-debloat-home-preferences.json` and reads it back after a restore and reinstall. Restore leaves that file in place for this reason; delete it to start from defaults. It can hold an Immich share link, so treat it as private.

### Optional: turn off when not in use

```sh
python3 lg-debloat.py plan --host tv --profile none --idle-off
python3 lg-debloat.py apply --host tv --profile none --idle-off --state private/idle-state.json
```

The TV goes to standby after 15 minutes (or `--idle-off MINUTES`, 1 to 1440) with no remote or button press while nothing is playing. A notice appears one minute before; any button cancels it. Playing means: an HDMI input, Live TV, Screen Share or AirPlay is in front; the app in front is playing media; any audio is playing; or the screen is already off. A device on HDMI therefore keeps the TV on while it sends a picture. When it sleeps, LG's own "No signal" auto-off takes over (plan warns if that is disabled). The countdown restarts when playback stops.

With custom Home installed, change the time in Home → Settings → General → Turn off when not in use (Off, 15 or 30 minutes, 1, 2 or 4 hours). Otherwise write the minutes (0 = off) to `/var/lib/lg-debloat-idle-minutes`. A small shell script (`tv/idle/idle-off.sh`) runs from a Homebrew boot hook; restore stops it and removes it. `--profile none` with its own `--state` keeps it in a separate journal, so it can be added or removed without touching the rest of the setup.

### Optional: phone and computer companion

```sh
python3 lg-debloat.py plan --host tv --profile none --companion
python3 lg-debloat.py apply --host tv --profile none --companion --state private/companion-state.json
```

This serves a small page from the TV at `http://<TV IP address>:8686`: a remote (arrows, OK, Back, Home, volume, play and pause), a touchpad for the TV's pointer, typing into the TV's text fields, a live preview of the screen, and Turn TV off. It is for your local network only and needs no internet:

- It answers only private and link-local addresses, and only when the page is opened by the TV's IP address, so a web page elsewhere cannot reach it through your browser.
- Each phone or computer pairs once with a 6-digit code that the TV shows for two minutes (five tries). Paired devices are listed on the page and can be removed there.
- The first time it starts, the TV asks once to allow remote control: press Allow. Its pairing request is written for this project and asks only for the controls the page uses.

The server is plain Node.js on the TV's own Node (`tv/companion/`), started from a Homebrew boot hook. Restore stops it and removes the folder, including its pairings. Firewall rules that let your devices reach the TV need TCP port 8686.

## 3. Apply

Review the plan, then apply using the **same options**. For the default profile:

```sh
python3 lg-debloat.py apply --host tv
```

If you planned the minimal/custom Home setup, append `--profile minimal` or `--profile minimal --custom-home` (plus `--home-on-boot` if you planned it) to the apply command.

Keep `private/universal-state.json`: the script records original values before changing anything and verifies each write. The journal is private, tied to the TV's verified SSH host key, and never overwritten by a new apply.

## 4. Verify and undo

```sh
python3 lg-debloat.py status --host tv
```

Test Plex, YouTube, Settings, the inputs you use and both Home-button actions (if custom Home was installed). Reboot when ready, then run status again. Some preload policies are runtime-only and may reset on reboot. Firmware can also restore hidden apps at boot. On webOS 5.6 (tested on the reference TV) the app manager rewrites its block list at every boot and only reads it then, so hidden apps return to LG Home after each reboot and `reapply` cannot hide them again until the next boot resets it. Custom Home still leaves them out. If status reports DRIFT for changes that are back at their original values, re-apply them without touching the journal:

```sh
python3 lg-debloat.py reapply --host tv --dry-run
python3 lg-debloat.py reapply --host tv
```

`reapply` only rewrites changes that are back exactly at their recorded original value. If anything else changed a value, it changes nothing and names the setting.

To preview and restore the original state:

```sh
python3 lg-debloat.py restore --host tv --dry-run
python3 lg-debloat.py restore --host tv
python3 lg-debloat.py status --host tv
```

The journal is retained after restore. Use a new `--state` path for a later apply; do not delete your only recovery record. If a write or restore fails, keep the journal, resolve the error and retry restore.

## Other options

| Option | Purpose |
| --- | --- |
| `--dry-run` | Preview apply, reapply or restore without changes. |
| `--hide-store` | Also hide LG Content Store. LG-store apps can no longer be installed or updated; Homebrew Channel apps are unaffected. |
| `--hide-browser` | Also hide the Web Browser. Sign-in pages that open it stop working. |
| `--idle-off [MINUTES]` | Turn the TV off after MINUTES (default 15) without remote use while nothing plays. See "Optional: turn off when not in use". |
| `--companion` | Serve the local-network phone and computer companion on port 8686. See "Optional: phone and computer companion". |
| `--profile none` | Plan only the options named on the command line (no default hiding, preloads or settings), e.g. to keep `--idle-off` in its own journal. |
| `--keep APP_ID` | Preserve the selected app's visibility/preload policy; repeat as needed. |
| `--state private/other-tv.json` | Separate journals for different TVs or runs; use the same path for status/restore. |
| `--identity PATH`, `--known-hosts PATH` | Use explicit SSH key and trusted-host files. |
| `--region REGION_NAME` | Choose a verified existing regional block-list file when discovery finds several. |
| `--home-on-boot` | With `--custom-home`: open custom Home once after each full boot. Restore removes the boot hook. |
| `--disable-auto-power-sync` | Disable HDMI-linked power control (all HDMI devices), without changing SIMPLINK. |
| `--block-updates` | Optional Homebrew update-host blocking on reboot; if requested, verified last. Also prevents normal firmware security fixes. Homebrew 0.8.0+ also turns off LG's automatic software updates; the original setting is recorded and put back by restore. |

```sh
python3 lg-debloat.py --help
```

The [standalone v0.1 release](https://github.com/ChrisTitusTech/lg-debloat/releases/tag/v0.1) supports cleanup without custom Home. The [v0.2 release](https://github.com/ChrisTitusTech/lg-debloat/releases/tag/v0.2) includes the setup installers and optional custom Home; use its full source archive for setup.

## Testing and reference

```sh
sh tools/check.sh
```

The checks use local fixtures. Once `home/node_modules` exists (run `npx pnpm@10.34.5 install` in `home/`), they also lint, typecheck and unit-test Home and build its IPK. See the [development requirements](docs/reference.md#development-and-privacy).

Validated on a 2019-era webOS 4.x TV. Some changes reset after reboot;
full live restore and installing the Luma-based custom Home on a TV remain unverified.
No measured speedup or universal compatibility is claimed.

See the single [reference guide](docs/reference.md) for manual firmware-specific overlays, AirPlay/optional apps, updates, backups, build steps, recovery and observed results.

[MIT license](LICENSE) | [Photo credits and licensing](NOTICE)
