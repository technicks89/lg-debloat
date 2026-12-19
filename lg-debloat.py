#!/usr/bin/env python3
"""Capability-aware LG webOS cleanup over authenticated root SSH. Python 3.9+."""

import argparse
import copy
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shlex
import shutil
import subprocess
import sys
import tempfile

VERSION = "0.2"
HOME_ID = "io.github.technicks89.home"
# Home app installed by lg-debloat 0.2; journals without an "id" refer to it.
LEGACY_HOME_ID = "org.example.minimalhome"
HOME_APP_DIR = "/media/developer/apps/usr/palm/applications/" + HOME_ID
HOME_BOOT_HOOK = "/var/lib/webosbrew/init.d/65-lg-debloat-home"
HOME_BOOT_TARGET = HOME_APP_DIR + "/autostart.sh"
STOCK_HOME_ID = "com.webos.app.home"
HOME_CONFIG = "com.webos.service.config"
HOME_CHAIN = "com.webos.surfacemanager.keyFilters"
HOME_HANDLER = "handleMinimalHome"
HOME_FILTER = "/var/lib/lg-debloat-custom-home.js"
APP_INSTALLER = "com.webos.appInstallService/dev/"
IDLE_SCRIPT = "/var/lib/lg-debloat-idle-off.sh"
IDLE_HOOK = "/var/lib/webosbrew/init.d/66-lg-debloat-idle"
IDLE_CONFIG = "/var/lib/lg-debloat-idle-minutes"
IDLE_DEFAULT = 15
COMPANION_DIR = "/var/lib/lg-debloat-companion"
COMPANION_HOOK = "/var/lib/webosbrew/init.d/67-lg-debloat-companion"
COMPANION_SCRIPT = COMPANION_DIR + "/companion.sh"
COMPANION_PORT = 8686
# Pairings and the remote-control key: written by the server, never journaled.
COMPANION_STATE = "state.json"
COMPANION_PATH = re.compile(r"[a-z0-9][a-z0-9.-]*(/[a-z0-9][a-z0-9.-]*)*")
# Node 8 on the TV reads and writes the companion folder as {relative path: text}.
COMPANION_READ_JS = (
    "var fs=require('fs'),path=require('path'),d=%s,out={};"
    "function walk(rel){fs.readdirSync(path.join(d,rel)).sort().forEach(function(n){"
    "var r=rel?rel+'/'+n:n,p=path.join(d,r),st=fs.lstatSync(p);"
    "if(st.isSymbolicLink())throw new Error('link in companion folder');"
    "if(st.isDirectory())walk(r);else if(r!==%s)out[r]=fs.readFileSync(p,'utf8');});}"
    "walk('');process.stdout.write(JSON.stringify(out));"
)
COMPANION_WRITE_JS = (
    "var fs=require('fs'),path=require('path'),d=%s,t=d+'.new',chunks=[];"
    "process.stdin.on('data',function(c){chunks.push(c);});"
    "process.stdin.on('end',function(){var files=JSON.parse(Buffer.concat(chunks).toString());"
    "fs.mkdirSync(t,493);Object.keys(files).forEach(function(r){"
    "if(!/^[a-z0-9][a-z0-9.-]*(\\/[a-z0-9][a-z0-9.-]*)*$/.test(r))throw new Error('bad path');"
    "var p=path.join(t,r);r.split('/').slice(0,-1).reduce(function(a,b){"
    "a=path.join(a,b);if(!fs.existsSync(a))fs.mkdirSync(a,493);return a;},t);"
    "fs.writeFileSync(p,files[r],{mode:/\\.sh$/.test(r)?493:420});});"
    "fs.renameSync(t,d);});"
)

PROTECTED = {
    STOCK_HOME_ID,
    "com.webos.app.fullhome",
    "com.webos.app.launcher",
    "com.palm.app.settings",
    "com.webos.app.settings",
    "com.webos.app.quicksettings",
    "com.palm.app.firstuse",
    "com.webos.app.firstuse",
    "com.webos.app.eula",
    "com.webos.app.livetv",
    "com.webos.app.inputcommon",
    "com.webos.app.inputlist",
    "com.webos.app.webapphost",
    "com.webos.app.browser",
    "com.webos.app.discovery",
    "com.webos.app.screensaver",
    "org.webosbrew.hbchannel",
    "com.palmdts.devmode",
    HOME_ID,
    LEGACY_HOME_ID,
    "youtube.leanback.v4",
    "cdp-30",
}
HIDE = [
    "com.webos.app.adapp",
    "com.webos.app.brandshop",
    "com.webos.app.store-demo",
    "com.webos.app.sync-demo",
]
EXTRAS = [
    "com.webos.app.amazon-echo",
    "com.webos.app.google-home",
    "com.webos.app.googleassistant",
    "com.webos.app.music",
    "com.webos.app.photovideo",
    "com.webos.app.tvuserguide",
    "com.webos.app.self-diagnosis",
    "com.webos.app.cheeringtv",
    "com.webos.app.sportsteamsettings",
    "com.webos.app.roomconnect",
    "com.webos.app.igallery",
    "com.webos.app.homeconnect",
    "amazon.alexa.view",
]
# Protected by default, hidden only on explicit request: the browser serves some apps'
# sign-in pages, and the Content Store installs and updates LG-store apps.
OPT_IN_HIDE = {
    "store": "com.webos.app.discovery",
    "browser": "com.webos.app.browser",
}
PRELOAD = [
    "com.webos.app.browser",
    "com.webos.app.googleassistant",
    "com.webos.app.tips",
]
SETTINGS = [
    ("general", "homePromotion"),
    ("general", "adCookie"),
    ("general", "welcomeFeature"),
    ("general", "sportsAlarm"),
    ("option", "livePromotion"),
    ("option", "webOSPromotionVideo"),
    ("option", "promotionStreamer"),
    ("option", "livePlus"),
    ("other", "contentRecommendation"),
]
BLOCK_DIRS = {
    "/var/preferences/com.webos.applicationManager/blockedAppList": "blocked_applist",
    "/var/preferences/com.webos.applicationManager/blockedSystemAppList": "blocked_system_applist",
}
PRELOAD_FILE = "/var/preferences/webos-preload-manager-conf.json"
# Homebrew Channel 0.8.0+ also sets this LG setting to the opposite of
# blockUpdates, so its original value is recorded and restored separately.
LG_UPDATE_SETTING = ("support", "softwareUpdateEnable")
# Recognized stock filters that may precede the custom Home filter. webOS 5
# firmware can insert handleHotelmode before handleAccessibility.
HOME_CHAIN_PREFIXES = (
    ["handleScreenSaver", "handleAccessibility"],
    ["handleScreenSaver", "handleHotelmode", "handleAccessibility"],
)
ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]*$")


class Failure(RuntimeError):
    pass


def protected(app):
    return (
        app in PROTECTED
        or app.startswith("com.webos.app.hdmi")
        or app.startswith("com.webos.app.externalinput.")
    )


def validated_path(path):
    if not re.fullmatch(
        r"/var/preferences/[A-Za-z0-9_./-]+", path
    ) or ".." in path.split("/"):
        raise Failure("Refusing unexpected preference path")
    return path


def luna_command(uri, payload, options):
    return (
        "luna-send "
        + options
        + " "
        + shlex.quote("luna://" + uri)
        + " "
        + shlex.quote(json.dumps(payload, separators=(",", ":")))
    )


def installer_result(output, uri, status):
    for line in output:
        if not line.strip():
            continue
        try:
            result = json.loads(line)
        except ValueError as exc:
            raise Failure("Invalid TV app installer response") from exc
        if not isinstance(result, dict):
            raise Failure("Unexpected TV app installer response")
        details = result.get("details")
        if (
            result.get("returnValue") is False
            or (isinstance(details, dict) and "errorCode" in details)
            or (status == 31 and result.get("statusValue") == 25)
        ):
            raise Failure("TV app installer rejected " + uri)
        if result.get("statusValue") == status:
            return result
    raise Failure("TV app installer did not confirm completion of " + uri)


class SSH:
    def __init__(self, host, identity=None, known_hosts=None):
        host = host.removeprefix("root@")
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.:%_-]*", host):
            raise Failure("Use a hostname, IP address, SSH alias, or root@host; debloat always connects as root")
        self.host = host
        self.temp = tempfile.TemporaryDirectory(prefix="lg-debloat-")
        self.socket = str(Path(self.temp.name) / "ssh.sock")
        self.options = [
            "-o",
            "BatchMode=yes",
            # No -p: it would override a Port set for an SSH alias. Without
            # one, OpenSSH uses the alias's Port or the default, 22.
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "ConnectTimeout=8",
            "-o",
            "ServerAliveInterval=10",
            "-o",
            "ServerAliveCountMax=2",
            "-S",
            self.socket,
        ]
        if identity:
            self.options += [
                "-i",
                str(Path(identity).expanduser()),
                "-o",
                "IdentitiesOnly=yes",
            ]
        if known_hosts:
            self.options += [
                "-o",
                'UserKnownHostsFile="' + str(Path(known_hosts).expanduser()) + '"',
            ]
        self.multiplex = sys.platform != "win32"
        if not self.multiplex:
            self.options = self.options[:self.options.index("-S")] + self.options[self.options.index("-S") + 2:]
        self.target = "root@" + host
        self.binding = None

    def __enter__(self):
        try:
            # A background master can retain stderr. Use a file, not a PIPE,
            # so subprocess.run does not wait for the master's lifetime to end.
            with tempfile.TemporaryFile(mode="w+") as diagnostic:
                result = subprocess.run(
                    ["ssh", "-vv"]
                    + self.options
                    + (["-M", "-o", "ControlPersist=120", "-fnNT", self.target]
                       if self.multiplex else [self.target, "true"]),
                    stdout=subprocess.DEVNULL,
                    stderr=diagnostic,
                    timeout=20,
                )
                diagnostic.seek(0)
                match = re.search(
                    r"Server host key: (\S+ SHA256:\S+)", diagnostic.read()
                )
            if result.returncode or not match:
                raise Failure(
                    "Cannot establish authenticated SSH and verified host-key binding"
                )
            if self.multiplex:
                self._ssh(["-O", "check"])
            else:
                self.pin_host_key(match.group(1))
            if self.run("id -u").strip() != "0":
                raise Failure(
                    "Root SSH is required; Developer Mode SSH is insufficient"
                )
            self.binding = hashlib.sha256(match.group(1).encode()).hexdigest()
            return self
        except Exception:
            self.__exit__(None, None, None)
            raise

    def pin_host_key(self, observed):
        # A no-op probe records the public key through the configured transport.
        # Compare its fingerprint before using this file for any TV operations.
        pinned = Path(self.temp.name) / "known_hosts"
        algorithm = observed.split()[0]
        if algorithm == "ssh-rsa":
            algorithm = "rsa-sha2-512,rsa-sha2-256,ssh-rsa"
        overrides = ["-o", "IgnoreUnknown=KnownHostsCommand",
                     "-o", "HostKeyAlgorithms=" + algorithm,
                     "-o", "KnownHostsCommand=none", "-o", 'UserKnownHostsFile="' + str(pinned) + '"',
                     "-o", "GlobalKnownHostsFile=NUL", "-o", "HostKeyAlias=lg-debloat-pinned",
                     "-o", "UpdateHostKeys=no"]
        with tempfile.TemporaryFile(mode="w+") as diagnostic:
            result = subprocess.run(["ssh", "-vv", "-o", "StrictHostKeyChecking=accept-new"]
                                    + overrides + self.options + [self.target, "true"],
                                    stdout=subprocess.DEVNULL, stderr=diagnostic, timeout=20)
            diagnostic.seek(0)
            match = re.search(r"Server host key: (\S+ SHA256:\S+)", diagnostic.read())
        if result.returncode or not match or match.group(1) != observed or not pinned.is_file():
            raise Failure("Cannot pin the verified TV host key; no changes made")
        self.options = overrides + self.options

    def _ssh(self, extra, data=None):
        result = subprocess.run(
            ["ssh"] + self.options + extra + [self.target],
            input=data,
            text=True,
            capture_output=True,
            timeout=30,
        )
        if result.returncode:
            raise Failure(
                "SSH command failed; check authentication, host trust and connectivity"
            )
        return result.stdout

    def run(self, command, data=None):
        result = subprocess.run(
            ["ssh"] + self.options + [self.target, command],
            input=data,
            text=not isinstance(data, bytes),
            capture_output=True,
            timeout=30,
        )
        if result.returncode:
            raise Failure("Remote command failed: " + command.split()[0])
        return (
            result.stdout if isinstance(result.stdout, str) else result.stdout.decode()
        )

    def __exit__(self, *_):
        if not self.multiplex:
            self.temp.cleanup()
            return
        subprocess.run(
            ["ssh"] + self.options + ["-O", "exit", self.target],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=10,
        )
        self.temp.cleanup()

    def luna(self, uri, payload):
        command = luna_command(uri, payload, "-w 8000 -n 1 -f")
        # Keep an interactive channel's stdin open until Luna exits. Closing it
        # early makes some webOS releases silently discard the response.
        with (
            subprocess.Popen(
                ["ssh", "-tt"] + self.options + [self.target, command],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            ) as process,
            ThreadPoolExecutor(max_workers=2) as pool,
        ):
            output = pool.submit(process.stdout.read)
            errors = pool.submit(process.stderr.read)
            try:
                process.wait(timeout=20)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
                raise Failure("Luna request timed out: " + uri)
            finally:
                process.stdin.close()
            raw = output.result()
            errors.result()
            if process.returncode:
                raise Failure("Luna SSH channel failed: " + uri)
        try:
            value = json.loads(raw)
        except ValueError as exc:
            raise Failure("No valid Luna response for " + uri) from exc
        if not isinstance(value, dict):
            raise Failure("Unexpected Luna response type")
        return value

    def installer_request(self, method, payload, status):
        uri = APP_INSTALLER + method
        command = luna_command(uri, dict(payload, subscribe=True), "-w 60000 -i")
        # Keep stdin open and read past the initial subscription acknowledgment.
        with (
            subprocess.Popen(
                ["ssh", "-tt"] + self.options + [self.target, command],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
            ) as process,
            ThreadPoolExecutor(max_workers=1) as pool,
        ):
            response = pool.submit(installer_result, process.stdout, uri, status)
            try:
                return response.result(timeout=65)
            except FutureTimeout as exc:
                raise Failure("Timed out awaiting TV app installer: " + method) from exc
            finally:
                if process.poll() is None:
                    process.kill()

    def install_home(self, package):
        directory = self.run("mktemp -d /tmp/lg-debloat-home.XXXXXX").strip()
        if not re.fullmatch(r"/tmp/lg-debloat-home\.[A-Za-z0-9]+", directory):
            raise Failure("Unexpected temporary package directory on TV")
        ipk = directory + "/home.ipk"
        try:
            self.run(
                f"set -eu; cat > {ipk}; chmod 644 {ipk}; chmod 755 {directory}",
                package,
            )
            response = self.installer_request(
                "install", {"id": HOME_ID, "ipkUrl": ipk}, 30
            )
            details = response.get("details")
            if not isinstance(details, dict) or details.get("packageId") != HOME_ID:
                raise Failure("TV app installer reported an unexpected package ID")
        finally:
            self.run(f"rm -f {ipk}; rmdir {directory}")

    def read_home_filter(self):
        result = self.run(
            f'set -eu; p={HOME_FILTER}; test ! -L "$p"; '
            'if [ -e "$p" ]; then test -f "$p"; printf "file\\n"; cat "$p"; fi'
        )
        return result.removeprefix("file\n") if result else None

    def write_home_filter(self, value):
        if value is None:
            self.run(f"rm -f {HOME_FILTER}")
        else:
            self.run(
                f'set -eu; p={HOME_FILTER}; t=$(mktemp "$p.XXXXXX"); '
                'trap \'rm -f "$t"\' EXIT; cat > "$t"; chmod 644 "$t"; '
                'test ! -e "$p"; test ! -L "$p"; ln "$t" "$p"',
                value,
            )

    def read_boot_hook(self):
        result = self.run(
            f'set -eu; h={HOME_BOOT_HOOK}; if [ -L "$h" ]; then printf "link\\n"; '
            'readlink "$h"; elif [ -e "$h" ]; then printf "other\\n"; fi'
        ).strip()
        if not result:
            return None
        kind, _, target = result.partition("\n")
        if kind != "link" or not target:
            raise Failure(HOME_BOOT_HOOK + " exists and is not a boot-hook link")
        return target

    def write_boot_hook(self, target):
        if target is None:
            self.run(f'set -eu; h={HOME_BOOT_HOOK}; test -L "$h"; rm -f "$h"')
        else:
            self.run(
                f"set -eu; h={HOME_BOOT_HOOK}; t={shlex.quote(target)}; "
                'test -f "$t"; chmod 755 "$t"; mkdir -p "$(dirname "$h")"; '
                'test ! -e "$h"; test ! -L "$h"; ln -s "$t" "$h"'
            )

    def read_idle_script(self):
        result = self.run(
            f'set -eu; p={IDLE_SCRIPT}; test ! -L "$p"; '
            'if [ -e "$p" ]; then test -f "$p"; printf "file\\n"; cat "$p"; fi'
        )
        return result.removeprefix("file\n") if result else None

    def write_idle_script(self, value, minutes=IDLE_DEFAULT):
        if value is None:
            self.run(f"rm -f {IDLE_SCRIPT} {IDLE_CONFIG}")
            return
        # The minutes file belongs to the user once installed (Home's Settings
        # changes it), so it is written here but never journaled or compared.
        self.run(
            f'set -eu; p={IDLE_SCRIPT}; t=$(mktemp "$p.XXXXXX"); '
            'trap \'rm -f "$t"\' EXIT; cat > "$t"; chmod 755 "$t"; '
            'test ! -e "$p"; test ! -L "$p"; ln "$t" "$p"; '
            f"printf '%s\\n' {int(minutes)} > {IDLE_CONFIG}; chmod 644 {IDLE_CONFIG}",
            value,
        )

    def read_idle_hook(self):
        result = self.run(
            f'set -eu; h={IDLE_HOOK}; if [ -L "$h" ]; then printf "link\\n"; '
            'readlink "$h"; elif [ -e "$h" ]; then printf "other\\n"; fi'
        ).strip()
        if not result:
            return None
        kind, _, target = result.partition("\n")
        if kind != "link" or not target:
            raise Failure(IDLE_HOOK + " exists and is not a boot-hook link")
        return target

    def write_idle_hook(self, target):
        if target is None:
            # Stop the running watcher first; it would also exit on its own.
            self.run(
                f'set -eu; h={IDLE_HOOK}; test -L "$h"; '
                f'if [ -f {IDLE_SCRIPT} ]; then sh {IDLE_SCRIPT} stop; fi; rm -f "$h"'
            )
        else:
            self.run(
                f"set -eu; h={IDLE_HOOK}; t={shlex.quote(target)}; "
                'test -f "$t"; mkdir -p "$(dirname "$h")"; '
                'test ! -e "$h"; test ! -L "$h"; ln -s "$t" "$h"; sh "$t" start'
            )

    def read_companion(self):
        result = self.run(
            f'set -eu; d={COMPANION_DIR}; test ! -L "$d"; if [ -e "$d" ]; then '
            "printf 'dir\\n'; /usr/bin/node -e "
            + shlex.quote(
                COMPANION_READ_JS % (json.dumps(COMPANION_DIR), json.dumps(COMPANION_STATE))
            )
            + "; fi"
        )
        if not result:
            return None
        return json.loads(result.removeprefix("dir\n"))

    def write_companion(self, files):
        if files is None:
            # Pairings go too: a restored TV keeps nothing of the companion.
            self.run(f'set -eu; test ! -e {COMPANION_HOOK}; rm -rf {COMPANION_DIR}')
            return
        for name in files:
            if not COMPANION_PATH.fullmatch(name) or name == COMPANION_STATE:
                raise Failure("Unexpected companion file name: " + name)
        self.run(
            f'set -eu; d={COMPANION_DIR}; test ! -e "$d"; test ! -L "$d"; rm -rf "$d.new"; '
            "/usr/bin/node -e "
            + shlex.quote(COMPANION_WRITE_JS % json.dumps(COMPANION_DIR)),
            json.dumps(files),
        )

    def read_companion_hook(self):
        result = self.run(
            f'set -eu; h={COMPANION_HOOK}; if [ -L "$h" ]; then printf "link\\n"; '
            'readlink "$h"; elif [ -e "$h" ]; then printf "other\\n"; fi'
        ).strip()
        if not result:
            return None
        kind, _, target = result.partition("\n")
        if kind != "link" or not target:
            raise Failure(COMPANION_HOOK + " exists and is not a boot-hook link")
        return target

    def write_companion_hook(self, target):
        if target is None:
            self.run(
                f'set -eu; h={COMPANION_HOOK}; test -L "$h"; rm -f "$h"; '
                f"if [ -f {COMPANION_SCRIPT} ]; then sh {COMPANION_SCRIPT} stop; fi"
            )
        else:
            self.run(
                f"set -eu; h={COMPANION_HOOK}; t={shlex.quote(target)}; "
                'test -f "$t"; mkdir -p "$(dirname "$h")"; '
                'test ! -e "$h"; test ! -L "$h"; ln -s "$t" "$h"; sh "$t" start'
            )

    def read_file(self, path):
        path = validated_path(path)
        raw = self.run(
            "if [ -f "
            + shlex.quote(path)
            + " ]; then cat "
            + shlex.quote(path)
            + "; fi"
        )
        if not raw:
            return None
        try:
            value = json.loads(raw)
        except ValueError as exc:
            raise Failure("Malformed JSON in " + path) from exc
        if not isinstance(value, dict):
            raise Failure("Expected JSON object in " + path)
        return value

    def list_blocks(self):
        paths = " ".join(shlex.quote(p) for p in BLOCK_DIRS)
        # Only discover existing layouts; never invent a region or a new schema.
        return self.run(
            "for d in " + paths + '; do if [ -d "$d" ]; then '
            'for f in "$d"/*.json; do [ ! -f "$f" ] || printf "%s\\n" "$f"; '
            "done; fi; done"
        ).splitlines()

    def write_file(self, path, value):
        path = validated_path(path)
        # Existing regular files only; preserve ownership/mode and replace atomically.
        command = (
            "set -eu; p=" + shlex.quote(path) + '; test -f "$p"; test ! -L "$p"; '
            'mode=$(stat -c %a "$p"); owner=$(stat -c %u:%g "$p"); '
            't=$(mktemp "$p.lgdebloat.XXXXXX"); trap \'rm -f "$t"\' EXIT; '
            'cat > "$t"; chmod "$mode" "$t"; chown "$owner" "$t"; mv "$t" "$p"'
        )
        self.run(command, json.dumps(value, indent=2) + "\n")


def success(response, operation):
    if response.get("returnValue") is not True:
        raise Failure(operation + " rejected by TV")
    return response


class Device:
    def __init__(self, remote):
        self.remote = remote
        self.sam = None
        self.home_package = None

    def apps(self):
        for service in [
            "com.webos.applicationManager",
            "com.webos.service.applicationmanager",
        ]:
            result = self.remote.luna(service + "/listApps", {})
            if result.get("returnValue") is True and isinstance(
                result.get("apps"), list
            ):
                self.sam = service
                return {
                    a["id"]: a for a in result["apps"] if isinstance(a.get("id"), str)
                }
        raise Failure("No supported full application inventory API")

    def preloads(self):
        r = self.remote.luna("com.webos.service.preloadmanager/getPreloadPolicy", {})
        if r.get("returnValue") is not True:
            return None
        return {
            a["id"]: a["isEnabled"]
            for a in r.get("applications", [])
            if isinstance(a.get("isEnabled"), bool) and isinstance(a.get("id"), str)
        }

    def setting(self, category, key):
        r = self.remote.luna(
            "com.webos.settingsservice/getSystemSettings",
            {"category": category, "keys": [key]},
        )
        return r.get("settings", {}).get(key) if r.get("returnValue") is True else None

    def home_chain(self):
        response = success(
            self.remote.luna(
                HOME_CONFIG + "/getConfigs", {"configNames": [HOME_CHAIN]}
            ),
            "Read Home key filters",
        )
        configs = response.get("configs")
        chain = configs.get(HOME_CHAIN) if isinstance(configs, dict) else None
        if not isinstance(chain, list) or not all(
            isinstance(entry, dict) and isinstance(entry.get("handler"), str)
            for entry in chain
        ):
            raise Failure("Unsupported Home key filter configuration")
        return chain

    def check_home_unrouted(self):
        if any(custom_home_filter(entry) for entry in self.home_chain()):
            raise Failure(
                "Restore Home key routing before removing custom Home or its filter"
            )

    def read(self, change):
        kind = change["kind"]
        if kind == "file":
            return self.remote.read_file(change["path"])
        if kind == "setting":
            return self.setting(change["category"], change["key"])
        if kind == "preload":
            policies = self.preloads()
            return policies.get(change["id"]) if policies is not None else None
        if kind == "updates":
            r = self.remote.luna("org.webosbrew.hbchannel.service/getConfiguration", {})
            return r.get("blockUpdates") if r.get("returnValue") is True else None
        if kind == "home-app":
            home = self.apps().get(change.get("id", LEGACY_HOME_ID))
            if home is None:
                return None
            if not isinstance(home.get("version"), str):
                raise Failure("Cannot verify installed custom Home version")
            return home["version"]
        if kind == "home-filter":
            return self.remote.read_home_filter()
        if kind == "home-routing":
            return self.home_chain()
        if kind == "home-boot":
            return self.remote.read_boot_hook()
        if kind == "idle-script":
            return self.remote.read_idle_script()
        if kind == "idle-boot":
            return self.remote.read_idle_hook()
        if kind == "companion-files":
            return self.remote.read_companion()
        if kind == "companion-boot":
            return self.remote.read_companion_hook()
        raise Failure("Unknown operation kind")

    def write(self, change, value):
        kind = change["kind"]
        if kind == "file":
            self.remote.write_file(change["path"], value)
            return
        if kind == "home-app":
            app_id = change.get("id", LEGACY_HOME_ID)
            if value is None:
                self.check_home_unrouted()
                if self.remote.read_boot_hook() is not None:
                    raise Failure("Remove the custom Home boot hook before removing Home")
                self.remote.installer_request("remove", {"id": app_id}, 31)
            elif app_id != HOME_ID:
                raise Failure(
                    "This journal installed an earlier custom Home; restore it, "
                    "then apply --custom-home again"
                )
            elif self.home_package is None:
                raise Failure("Custom Home package is missing")
            else:
                self.remote.install_home(self.home_package)
            return
        if kind == "home-filter":
            if value is None:
                self.check_home_unrouted()
            self.remote.write_home_filter(value)
            return
        if kind == "home-boot":
            self.remote.write_boot_hook(value)
            return
        if kind == "idle-script":
            if value is None and self.remote.read_idle_hook() is not None:
                raise Failure("Remove the idle power-off boot hook before its script")
            self.remote.write_idle_script(value, change.get("minutes", IDLE_DEFAULT))
            return
        if kind == "idle-boot":
            self.remote.write_idle_hook(value)
            return
        if kind == "companion-files":
            if value is None and self.remote.read_companion_hook() is not None:
                raise Failure("Remove the companion boot hook before its files")
            self.remote.write_companion(value)
            return
        if kind == "companion-boot":
            self.remote.write_companion_hook(value)
            return
        if kind == "setting":
            uri = "com.webos.settingsservice/setSystemSettings"
            payload = {
                "category": change["category"],
                "settings": {change["key"]: value},
            }
        elif kind == "preload":
            uri = "com.webos.service.preloadmanager/setPreloadPolicy"
            payload = {"application": {"id": change["id"], "isEnabled": value}}
        elif kind == "updates":
            uri = "org.webosbrew.hbchannel.service/setConfiguration"
            payload = {"blockUpdates": value}
        elif kind == "home-routing":
            uri = HOME_CONFIG + "/setConfigs"
            payload = {"configs": {HOME_CHAIN: value}}
        else:
            raise Failure("Unknown operation kind")
        success(self.remote.luna(uri, payload), change["label"])


def custom_home_filter(entry):
    return entry.get("handler") == HOME_HANDLER or entry.get("file") == HOME_FILTER


def checkout_path():
    return Path(__file__).resolve().parent


def plan_home(device, apps, on_boot=False):
    if HOME_ID in apps:
        raise Failure(
            "Custom Home is already installed; use its original journal or manual rollback"
        )
    if LEGACY_HOME_ID in apps:
        raise Failure(
            "The earlier custom Home (" + LEGACY_HOME_ID + ") is installed; "
            "restore it with its original journal first"
        )
    if STOCK_HOME_ID not in apps:
        raise Failure(
            "Custom Home requires the recognized LG Home app for the long-press fallback"
        )
    chain = device.home_chain()
    if any(custom_home_filter(entry) for entry in chain):
        raise Failure(
            "Existing custom Home key routing found; use its original rollback before installing"
        )
    handlers = [entry["handler"] for entry in chain]
    prefix = next(
        (len(p) for p in HOME_CHAIN_PREFIXES if handlers[: len(p)] == p), None
    )
    if prefix is None:
        raise Failure("Unfamiliar Home key filter order; no changes made")
    if device.remote.read_home_filter() is not None:
        raise Failure(
            "Custom Home filter file already exists; use its original recovery journal"
        )
    if on_boot and device.remote.read_boot_hook() is not None:
        raise Failure(HOME_BOOT_HOOK + " already exists; no changes made")

    root = checkout_path()
    try:
        app = json.loads((root / "home/appinfo.json").read_text())
        package = json.loads((root / "home/package.json").read_text())
        filter_source = (root / "tv/home/home-keyfilter.js").read_text()
    except FileNotFoundError as exc:
        raise Failure(
            "--custom-home requires the full lg-debloat repository checkout"
        ) from exc
    version = app.get("version")
    if (
        app.get("id") != HOME_ID
        or not isinstance(version, str)
        or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version)
        or package.get("version") != version
        or "'" + HOME_ID + "'" not in filter_source
    ):
        raise Failure("Unexpected custom Home app metadata")
    entry = {"file": HOME_FILTER, "handler": HOME_HANDLER}
    changes = [
        dict(
            kind="home-app",
            id=HOME_ID,
            before=None,
            after=version,
            label="Install custom Home app",
        )
    ]
    if on_boot:
        changes.append(
            dict(
                kind="home-boot",
                before=None,
                after=HOME_BOOT_TARGET,
                label="Open custom Home once after a full boot",
            )
        )
    return changes + [
        dict(
            kind="home-filter",
            before=None,
            after=filter_source,
            label="Install custom Home key filter",
        ),
        dict(
            kind="home-routing",
            before=chain,
            after=chain[:prefix] + [entry] + chain[prefix:],
            label="Route short Home press to custom Home and hold to LG Home",
        ),
    ]


def plan_idle(device, minutes):
    if not 1 <= minutes <= 1440:
        raise Failure("--idle-off takes 1 to 1440 minutes")
    if device.remote.read_idle_hook() is not None:
        raise Failure(IDLE_HOOK + " already exists; no changes made")
    if device.remote.read_idle_script() is not None:
        raise Failure(IDLE_SCRIPT + " already exists; no changes made")
    try:
        source = (checkout_path() / "tv/idle/idle-off.sh").read_text()
    except FileNotFoundError as exc:
        raise Failure("--idle-off requires the full lg-debloat repository checkout") from exc
    if IDLE_HOOK not in source or IDLE_CONFIG not in source:
        raise Failure("Unexpected idle power-off script")
    return [
        dict(
            kind="idle-script",
            before=None,
            after=source,
            minutes=minutes,
            label=f"Install idle power-off watcher ({minutes} min)",
        ),
        dict(
            kind="idle-boot",
            before=None,
            after=IDLE_SCRIPT,
            label="Start idle power-off watcher now and at every boot",
        ),
    ]


def companion_files():
    """The companion folder from the checkout, as {relative path: text}."""
    root = checkout_path() / "tv" / "companion"
    if not (root / "server.js").is_file():
        raise Failure("--companion requires the full lg-debloat repository checkout")
    files = {}
    for path in sorted(root.rglob("*")):
        if path.is_file():
            name = path.relative_to(root).as_posix()
            if not COMPANION_PATH.fullmatch(name) or name == COMPANION_STATE:
                raise Failure("Unexpected file in tv/companion: " + name)
            files[name] = path.read_text()
    if COMPANION_HOOK not in files.get("companion.sh", "") or str(COMPANION_PORT) not in files[
        "server.js"
    ]:
        raise Failure("Unexpected companion files")
    return files


def plan_companion(device):
    if device.remote.read_companion_hook() is not None:
        raise Failure(COMPANION_HOOK + " already exists; no changes made")
    if device.remote.read_companion() is not None:
        raise Failure(COMPANION_DIR + " already exists; no changes made")
    files = companion_files()
    return [
        dict(
            kind="companion-files",
            before=None,
            after=files,
            label=f"Install the phone and computer companion ({len(files)} files)",
        ),
        dict(
            kind="companion-boot",
            before=None,
            after=COMPANION_SCRIPT,
            label=f"Start the companion on port {COMPANION_PORT} now and at every boot",
        ),
    ]


def home_build_command(home):
    """The pinned pnpm: from PATH when it is that version, else through npx."""
    manager = json.loads((home / "package.json").read_text()).get("packageManager")
    match = re.fullmatch(r"pnpm@([0-9]+\.[0-9]+\.[0-9]+)", manager or "")
    if not match:
        raise Failure("Unexpected package manager in home/package.json")
    pnpm = shutil.which("pnpm")
    if pnpm:
        found = subprocess.run(
            [pnpm, "--version"], capture_output=True, text=True, timeout=60
        )
        if found.returncode == 0 and found.stdout.strip() == match[1]:
            return [pnpm]
    npx = shutil.which("npx")
    if npx is None:
        raise Failure("Install Node.js 22+ with npm to build custom Home")
    return [npx, "--yes", "pnpm@" + match[1]]


def build_home(version):
    """Build the Home IPK from home/ with its locked Rust-free toolchain."""
    node = shutil.which("node")
    if node is None:
        raise Failure("Install Node.js 22+ to build custom Home")
    found = subprocess.run(
        [node, "-p", "process.versions.node"], capture_output=True, text=True, timeout=30
    )
    major = found.stdout.strip().split(".")[0]
    if found.returncode or not major.isdigit() or int(major) < 22:
        raise Failure("Custom Home needs Node.js 22 or newer")
    home = checkout_path() / "home"
    package = home / "dist" / f"{HOME_ID}_{version}_all.ipk"
    package.unlink(missing_ok=True)
    steps = [
        ("install build tools", home_build_command(home) + ["install", "--frozen-lockfile"], 900),
        ("build", [node, "tools/build.mjs"], 300),
        ("package", [node, "tools/package.mjs"], 300),
    ]
    for name, command, timeout in steps:
        print("Custom Home:", name + "...", flush=True)
        result = subprocess.run(
            command, cwd=home, capture_output=True, text=True, timeout=timeout
        )
        if result.returncode:
            detail = (result.stderr.strip() or result.stdout.strip())[-2000:]
            raise Failure(f"Custom Home {name} failed: {detail}")
    if not package.is_file():
        raise Failure("Custom Home build produced no IPK")
    return package.read_bytes()


def plan(
    device,
    profile="conservative",
    region=None,
    keep=(),
    block_updates=False,
    custom_home=False,
    disable_auto_power_sync=False,
    home_on_boot=False,
    hide_store=False,
    hide_browser=False,
    idle_off=None,
    companion=False,
):
    apps = device.apps()
    changes, notes = [], []
    if companion:
        changes.extend(plan_companion(device))
        notes.append(
            f"Open http://<TV IP address>:{COMPANION_PORT} on a phone or computer on your"
            " local network and pair it with the code the TV shows. Only local addresses"
            " are answered; the first use asks once on the TV to allow remote control."
        )
    if idle_off is not None:
        changes.extend(plan_idle(device, idle_off))
        notes.append(
            f"The TV turns off after {idle_off} minutes without remote use while nothing"
            " plays; an input device's picture counts as playing. Change the time in custom"
            " Home's Settings or in " + IDLE_CONFIG + " (0 = off)."
        )
        if device.setting("time", "noSignalAutoOff") == "off":
            notes.append(
                "LG's 'No signal' auto-off is disabled, so an input whose device sleeps"
                " keeps the TV on. Turn it on in the TV's power settings."
            )
    if custom_home:
        changes.extend(plan_home(device, apps, home_on_boot))
        notes.append(
            "Custom Home opens with the Home button; hold Home for LG Home."
            + (
                " It also opens once, about 25 seconds after a full boot (not after standby)."
                if home_on_boot
                else " Add --home-on-boot to also open it after a full boot."
            )
        )
        notes.append(
            "Custom Home lists apps through Homebrew Channel 0.8.0 or newer with root."
        )
    opted = {OPT_IN_HIDE[k] for k, on in (("store", hide_store), ("browser", hide_browser)) if on}
    # Profile "none" plans only what was asked for by name (separate journals).
    base = [] if profile == "none" else HIDE + (EXTRAS if profile == "minimal" else [])
    targets = base + sorted(opted)
    targets = [
        a
        for a in targets
        if a in apps and a not in keep and (a in opted or not protected(a))
    ]
    if "com.webos.app.homeconnect" in targets:
        notes.append(
            "Home Dashboard (com.webos.app.homeconnect) will be hidden; on webOS 5 the remote's"
            " Input button opens it. Switch inputs from custom Home or by HDMI-CEC instead."
        )
    if OPT_IN_HIDE["store"] in targets:
        notes.append("LG Content Store will be hidden: LG-store apps cannot be installed or updated.")
    if OPT_IN_HIDE["browser"] in targets:
        notes.append("Web Browser will be hidden: sign-in pages that open it will not work.")
    files = device.remote.list_blocks() if targets else []
    if region:
        if not ID.fullmatch(region):
            raise Failure("Invalid region name")
        files = [f for f in files if PurePosixPath(f).stem == region]
    if len(files) == 1:
        path = files[0]
        key = BLOCK_DIRS.get(str(PurePosixPath(path).parent))
        original = device.remote.read_file(path)
        if (
            not key
            or not isinstance(original, dict)
            or not isinstance(original.get(key), list)
            or not all(isinstance(x, str) for x in original[key])
        ):
            raise Failure("Unrecognized app-block schema; no changes made")
        updated = copy.deepcopy(original)
        updated[key] += [a for a in targets if a not in updated[key]]
        if updated != original:
            changes.append(
                dict(
                    kind="file",
                    path=path,
                    before=original,
                    after=updated,
                    label="Hide installed app entries ("
                    + key
                    + "): "
                    + ", ".join(a for a in targets if a not in original[key]),
                )
            )
    elif len(files) > 1:
        raise Failure(
            "Multiple block lists discovered; choose an explicit --region or inspect layouts"
        )
    elif targets:
        notes.append(
            "App hiding skipped: no single existing regional block-list file found."
        )
    policies = {} if profile == "none" else device.preloads()
    if policies is None:
        notes.append("Preloads skipped: API unavailable or rejected.")
    else:
        selected = [
            a
            for a in PRELOAD
            if a in apps and a not in keep and policies.get(a) is True
        ]
        config = device.remote.read_file(PRELOAD_FILE)
        allowed = config.get("allowedApps") if config else None
        if config is not None and not isinstance(allowed, dict):
            raise Failure("Unknown persistent preload schema; no changes made")
        updated = copy.deepcopy(config)
        for app in selected:
            if allowed is not None and isinstance(allowed.get(app), bool):
                updated["allowedApps"][app] = False
            else:
                notes.append(
                    app
                    + ": preload change is runtime-only; persistence not established."
                )
        if updated != config:
            changes.append(
                dict(
                    kind="file",
                    path=PRELOAD_FILE,
                    before=config,
                    after=updated,
                    label="Persist recognized preload policy entries",
                )
            )
        for app in selected:
            changes.append(
                dict(
                    kind="preload",
                    id=app,
                    before=True,
                    after=False,
                    label="Disable preload: " + app,
                )
            )
    for category, key in [] if profile == "none" else SETTINGS:
        value = device.setting(category, key)
        if value == "on":
            changes.append(
                dict(
                    kind="setting",
                    category=category,
                    key=key,
                    before=value,
                    after="off",
                    label="Disable setting: " + category + "/" + key,
                )
            )
        elif value != "off":
            notes.append(
                "Setting skipped (unsupported or unexpected value): "
                + category
                + "/"
                + key
            )
    if disable_auto_power_sync:
        category, key = "other", "simplinkAutoPowerOn"
        value = device.setting(category, key)
        if value == "on":
            changes.append(
                dict(
                    kind="setting",
                    category=category,
                    key=key,
                    before="on",
                    after="off",
                    label="Disable HDMI Auto Power Sync",
                )
            )
        elif value == "off":
            notes.append("HDMI Auto Power Sync is already disabled.")
        else:
            raise Failure(
                "Requested Auto Power Sync setting is unsupported; no changes made"
            )
        notes.append(
            "Auto Power Sync affects all HDMI devices; the SIMPLINK setting is unchanged."
        )
    if block_updates:
        change = dict(kind="updates", label="Enable Homebrew update-host blocking")
        value = device.read(change)
        if not isinstance(value, bool):
            raise Failure("Requested update blocking is unsupported; no changes made")
        if not value:
            # None means this firmware has no such setting; nothing to restore.
            lg_value = device.setting(*LG_UPDATE_SETTING)
            changes.append(
                dict(change, before=False, after=True, lg_update_setting=lg_value)
            )
        else:
            notes.append("Homebrew update-host blocking is already enabled.")
        notes.append(
            "Homebrew update-host blocking takes effect on reboot. See the reference guide for scope and limitations."
        )
    return changes, notes


def save(path, state):
    path = Path(path)
    fd, name = tempfile.mkstemp(prefix=path.name + ".", dir=path.parent)
    temporary = Path(name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(state, stream, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def apply(device, changes, path, binding):
    path = Path(path)
    if path.exists():
        raise Failure(
            "State file already exists; use status/restore, never overwrite a backup"
        )
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    # Exclusive creation prevents a concurrent invocation from replacing a journal.
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    os.close(fd)
    state = {"version": 1, "binding": binding, "changes": copy.deepcopy(changes)}
    save(path, state)  # Entire original state committed before the first TV write.
    for change in state["changes"]:
        if device.read(change) != change["before"]:
            raise Failure("State changed since planning: " + change["label"])
        change["status"] = "pending"
        save(path, state)  # Pending also covers a lost reply after a successful write.
        device.write(change, change["after"])
        if device.read(change) != change["after"]:
            raise Failure("Readback failed: " + change["label"])
        change["status"] = "applied"
        save(path, state)
    return state


def restore_lg_update_setting(device, change, dry_run):
    """Undo Homebrew 0.8.0+'s side effect on LG's own software-update setting."""
    if "lg_update_setting" not in change:
        print(
            "NOTE: This journal predates recording LG's software update setting;"
            " check it in the TV's Settings > Support > Software Update."
        )
        return
    original = change["lg_update_setting"]
    if original is None or device.setting(*LG_UPDATE_SETTING) == original:
        return
    if dry_run:
        print("Would restore: LG automatic software update setting")
        return
    category, key = LG_UPDATE_SETTING
    success(
        device.remote.luna(
            "com.webos.settingsservice/setSystemSettings",
            {"category": category, "settings": {key: original}},
        ),
        "Restore LG software update setting",
    )
    if device.setting(*LG_UPDATE_SETTING) != original:
        raise Failure("Restore readback failed: LG software update setting")


def restore(device, state, path, dry_run=False):
    errors = []
    for change in reversed(state["changes"]):
        if change.get("status") not in ("pending", "applied"):
            continue
        try:
            current = device.read(change)
            if current != change["before"]:
                if current != change["after"]:
                    raise Failure(
                        "Concurrent change; refusing to overwrite: " + change["label"]
                    )
                if dry_run:
                    print("Would restore:", change["label"])
                else:
                    device.write(change, change["before"])
                    if device.read(change) != change["before"]:
                        raise Failure("Restore readback failed: " + change["label"])
            if change["kind"] == "updates":
                restore_lg_update_setting(device, change, dry_run)
            if not dry_run:
                change["status"] = "restored"
                save(path, state)
        except Failure as exc:
            errors.append(str(exc))
    if errors:
        raise Failure(
            "; ".join(errors)
            + ". Recovery journal retained; correct the issue and retry."
        )


def reapply(device, state, dry_run=False, build=None):
    """Write recorded values again where firmware has reverted them.

    Only changes whose current value is exactly the recorded original are
    rewritten, so the journal and its original values stay valid for restore.
    """
    reverted, refused = [], []
    for change in state["changes"]:
        if change.get("status") != "applied":
            continue
        current = device.read(change)
        if current == change["after"]:
            continue
        if current == change["before"]:
            reverted.append(change)
        else:
            refused.append(change["label"])
    if refused:
        raise Failure(
            "Changed outside lg-debloat; no changes made: " + "; ".join(refused)
        )
    for change in reverted:
        if dry_run:
            print("Would reapply:", change["label"])
            continue
        if change["kind"] == "home-app" and change.get("id", LEGACY_HOME_ID) != HOME_ID:
            raise Failure(
                "This journal installed an earlier custom Home; restore it, "
                "then apply --custom-home again"
            )
        if change["kind"] == "home-app" and device.home_package is None:
            device.home_package = build(change["after"])
        if device.read(change) != change["before"]:
            raise Failure("State changed during reapply: " + change["label"])
        device.write(change, change["after"])
        if device.read(change) != change["after"]:
            raise Failure("Reapply readback failed: " + change["label"])
        print("Reapplied:", change["label"])
    return len(reverted)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", action="version", version="%(prog)s " + VERSION)
    parser.add_argument("action", choices=["plan", "apply", "status", "restore", "reapply"])
    parser.add_argument(
        "--host", required=True, help="Trusted root SSH hostname/IP/alias (root@ prefix optional)"
    )
    parser.add_argument("--identity")
    parser.add_argument("--known-hosts")
    parser.add_argument("--state", default="private/universal-state.json")
    parser.add_argument(
        "--profile",
        choices=["conservative", "minimal", "none"],
        default="conservative",
        help="none: only the options named on the command line",
    )
    parser.add_argument(
        "--region", help="Select an existing regional JSON basename; never guessed"
    )
    parser.add_argument("--keep", action="append", default=[], metavar="APP_ID")
    parser.add_argument(
        "--block-updates",
        action="store_true",
        help="Opt in to Homebrew update-host blocking",
    )
    parser.add_argument(
        "--custom-home",
        action="store_true",
        help="Install this checkout's Home launcher and remap a short Home-button press",
    )
    parser.add_argument(
        "--home-on-boot",
        action="store_true",
        help="With --custom-home: also open it once after a full boot",
    )
    parser.add_argument(
        "--disable-auto-power-sync",
        action="store_true",
        help="Disable linked HDMI power control without changing SIMPLINK",
    )
    parser.add_argument(
        "--hide-store",
        action="store_true",
        help="Also hide LG Content Store (no LG-store installs or updates)",
    )
    parser.add_argument(
        "--hide-browser",
        action="store_true",
        help="Also hide the Web Browser (breaks sign-in pages that open it)",
    )
    parser.add_argument(
        "--idle-off",
        nargs="?",
        type=int,
        const=IDLE_DEFAULT,
        metavar="MINUTES",
        help=f"Turn the TV off after MINUTES (default {IDLE_DEFAULT}) without remote use"
        " while nothing plays",
    )
    parser.add_argument(
        "--companion",
        action="store_true",
        help=f"Serve a local-network remote, typing and screen-preview page on port {COMPANION_PORT}",
    )
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    if args.custom_home and args.action not in ("plan", "apply"):
        parser.error("--custom-home is only used with plan or apply")
    if args.home_on_boot and not args.custom_home:
        parser.error("--home-on-boot requires --custom-home")
    if args.disable_auto_power_sync and args.action not in ("plan", "apply"):
        parser.error("--disable-auto-power-sync is only used with plan or apply")
    if (args.hide_store or args.hide_browser) and args.action not in ("plan", "apply"):
        parser.error("--hide-store and --hide-browser are only used with plan or apply")
    if args.idle_off is not None and args.action not in ("plan", "apply"):
        parser.error("--idle-off is only used with plan or apply")
    if args.companion and args.action not in ("plan", "apply"):
        parser.error("--companion is only used with plan or apply")
    os.umask(0o077)
    with SSH(args.host, args.identity, args.known_hosts) as remote:
        device = Device(remote)
        if args.action in ("plan", "apply"):
            changes, notes = plan(
                device,
                args.profile,
                args.region,
                args.keep,
                args.block_updates,
                custom_home=args.custom_home,
                disable_auto_power_sync=args.disable_auto_power_sync,
                home_on_boot=args.home_on_boot,
                hide_store=args.hide_store,
                hide_browser=args.hide_browser,
                idle_off=args.idle_off,
                companion=args.companion,
            )
            for change in changes:
                print("PLAN:", change["label"])
            for note in notes:
                print("NOTE:", note)
            print("Planned operations:", len(changes))
            if args.action == "apply" and not args.dry_run and changes:
                if args.custom_home:
                    version = next(
                        change["after"]
                        for change in changes
                        if change["kind"] == "home-app"
                    )
                    device.home_package = build_home(version)
                apply(device, changes, args.state, remote.binding)
                print(
                    "Applied and verified. Keep the private recovery journal:",
                    args.state,
                )
        else:
            state = json.loads(Path(args.state).read_text())
            if state.get("version") != 1 or state.get("binding") != remote.binding:
                raise Failure("Journal version or verified TV host key does not match")
            if args.action == "reapply":
                count = reapply(device, state, args.dry_run, build_home)
                if not count:
                    print("Nothing to reapply; all applied changes are in place.")
                elif args.dry_run:
                    print("Reapply preview complete.")
                else:
                    print("Reapplied and verified; recovery journal unchanged.")
            elif args.action == "restore":
                restore(device, state, args.state, args.dry_run)
                print(
                    "Restore preview complete."
                    if args.dry_run
                    else "Restored; recovery journal retained."
                )
            else:
                drift = False
                for change in state["changes"]:
                    expected = (
                        change["after"]
                        if change.get("status") == "applied"
                        else change["before"]
                    )
                    matches = device.read(change) == expected
                    print("MATCH" if matches else "DRIFT", change["label"])
                    drift |= not matches
                if drift:
                    raise Failure("Some recorded state no longer matches the TV")


if __name__ == "__main__":
    try:
        main()
    except (Failure, OSError, ValueError, KeyError, subprocess.TimeoutExpired) as exc:
        raise SystemExit("ERROR: " + str(exc))
