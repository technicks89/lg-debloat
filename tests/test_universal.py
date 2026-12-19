import copy
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("debloat", "lg-debloat.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class Remote:
    def __init__(self, schema="legacy"):
        self.files = {}
        directory, key = list(m.BLOCK_DIRS.items())[0 if schema == "legacy" else 1]
        self.block = directory + "/TEST.json"
        self.files[self.block] = {key: ["com.example.existing"], "untouched": 7}
        self.files[m.PRELOAD_FILE] = {
            "allowedApps": {"com.webos.app.browser": True},
            "other": 9,
        }
        self.policies = {
            "com.webos.app.browser": True,
            "com.webos.app.googleassistant": False,
            "youtube.leanback.v4": True,
        }
        self.settings = {
            ("general", "homePromotion"): "on",
            ("option", "livePlus"): "off",
            ("other", "simplinkAutoPowerOn"): "on",
            ("other", "simplinkEnable"): "on",
            # Off before lg-debloat runs, so restore must not turn it back on.
            m.LG_UPDATE_SETTING: False,
        }
        self.flag = False
        self.extra_apps = []
        self.idle_script = None
        self.idle_hook = None
        self.idle_minutes = None
        self.companion = None
        self.companion_hook = None
        self.writes = []
        self.fail_setting = False

    def list_blocks(self):
        return [p for p in self.files if p != m.PRELOAD_FILE]

    def read_idle_script(self):
        return self.idle_script

    def write_idle_script(self, value, minutes=m.IDLE_DEFAULT):
        self.writes.append("idle-script")
        self.idle_script = value
        self.idle_minutes = None if value is None else minutes

    def read_idle_hook(self):
        return self.idle_hook

    def write_idle_hook(self, target):
        self.writes.append("idle-hook")
        self.idle_hook = target

    def read_companion(self):
        return copy.deepcopy(self.companion)

    def write_companion(self, files):
        self.writes.append("companion-files")
        self.companion = copy.deepcopy(files)

    def read_companion_hook(self):
        return self.companion_hook

    def write_companion_hook(self, target):
        self.writes.append("companion-hook")
        self.companion_hook = target

    def read_file(self, path):
        return copy.deepcopy(self.files.get(path))

    def write_file(self, path, value):
        self.writes.append(("file", path))
        self.files[path] = copy.deepcopy(value)

    def luna(self, uri, payload):
        method = uri.rsplit("/", 1)[1]
        if method == "listApps":
            return {
                "returnValue": True,
                "apps": [
                    {"id": x}
                    for x in [
                        "com.webos.app.adapp",
                        "com.webos.app.browser",
                        "com.webos.app.googleassistant",
                        "youtube.leanback.v4",
                        "com.webos.app.fullhome",
                    ]
                    + self.extra_apps
                ],
            }
        if method == "getPreloadPolicy":
            return {
                "returnValue": True,
                "applications": [
                    {"id": k, "isEnabled": v} for k, v in self.policies.items()
                ],
            }
        if method == "getSystemSettings":
            key = payload["keys"][0]
            value = self.settings.get((payload["category"], key))
            return {"returnValue": value is not None, "settings": {key: value}}
        if method == "getConfiguration":
            return {"returnValue": True, "blockUpdates": self.flag}
        self.writes.append((method, copy.deepcopy(payload)))
        if method == "setPreloadPolicy":
            self.policies[payload["application"]["id"]] = payload["application"][
                "isEnabled"
            ]
        elif method == "setSystemSettings":
            if self.fail_setting:
                return {"returnValue": False}
            for k, v in payload["settings"].items():
                self.settings[payload["category"], k] = v
        elif method == "setConfiguration":
            self.flag = payload["blockUpdates"]
            # Homebrew Channel 0.8.0+ side effect on LG's own update setting.
            if m.LG_UPDATE_SETTING in self.settings:
                self.settings[m.LG_UPDATE_SETTING] = not self.flag
        else:
            raise AssertionError(method)
        return {"returnValue": True}


class HomeRemote(Remote):
    def __init__(self):
        super().__init__()
        self.home_version = None
        self.home_id = m.HOME_ID
        self.filter_source = None
        self.boot_hook = None
        self.chain = [
            {"handler": "handleScreenSaver", "file": "/stock/screen.js"},
            {"handler": "handleAccessibility", "file": "/stock/access.js"},
            {"handler": "handleSystemKeys", "file": "/stock/system.js", "extra": True},
        ]

    def luna(self, uri, payload):
        if uri.endswith("/listApps"):
            result = super().luna(uri, payload)
            result["apps"].append({"id": m.STOCK_HOME_ID})
            if self.home_version is not None:
                result["apps"].append({"id": self.home_id, "version": self.home_version})
            return result
        if uri == m.HOME_CONFIG + "/getConfigs":
            return {
                "returnValue": True,
                "configs": {m.HOME_CHAIN: copy.deepcopy(self.chain)},
            }
        if uri == m.HOME_CONFIG + "/setConfigs":
            self.writes.append("routing")
            self.chain = copy.deepcopy(payload["configs"][m.HOME_CHAIN])
            return {"returnValue": True}
        return super().luna(uri, payload)

    def read_home_filter(self):
        return self.filter_source

    def write_home_filter(self, value):
        self.writes.append("filter")
        self.filter_source = value

    def read_boot_hook(self):
        return self.boot_hook

    def write_boot_hook(self, target):
        self.writes.append("boot")
        self.boot_hook = target

    def install_home(self, package):
        self.writes.append("install")
        self.home_id = m.HOME_ID
        self.home_version = package.decode()

    def installer_request(self, method, payload, status):
        if (method, payload, status) != ("remove", {"id": self.home_id}, 31):
            raise AssertionError((method, payload, status))
        self.writes.append("remove")
        self.home_version = None


class Universal(unittest.TestCase):
    def test_walkthrough_plan_apply_status_restore(self):
        from contextlib import nullcontext, redirect_stdout
        import io
        from unittest.mock import patch

        for flags in (
            [],
            ["--profile", "minimal", "--custom-home"],
            ["--custom-home", "--home-on-boot"],
            ["--disable-auto-power-sync", "--block-updates"],
        ):
            with self.subTest(flags=flags), tempfile.TemporaryDirectory() as temp:
                r = HomeRemote()
                r.binding = "fixture"
                before = copy.deepcopy((r.files, r.policies, r.settings, r.chain, r.flag))
                journal = Path(temp) / "private/universal-state.json"

                def invoke(action, *options):
                    output = io.StringIO()
                    with (
                        patch.object(m, "SSH", return_value=nullcontext(r)),
                        patch.object(
                            m.sys,
                            "argv",
                            [
                                "lg-debloat.py", action, "--host", "example-tv",
                                "--state", str(journal), *options,
                            ],
                        ),
                        redirect_stdout(output),
                    ):
                        m.main()
                    return output.getvalue()

                preview = invoke("plan", *flags)
                self.assertIn("Planned operations:", preview)
                self.assertFalse(r.writes)
                self.assertFalse(journal.exists())
                with patch.object(m, "build_home", side_effect=str.encode):
                    applied = invoke("apply", *flags)
                self.assertTrue(applied.startswith(preview))
                self.assertIn("Applied and verified.", applied)
                count = len(json.loads(journal.read_text())["changes"])
                self.assertGreater(count, 0)
                self.assertEqual(invoke("status").count("MATCH "), count)
                recorded = journal.read_bytes()
                writes = copy.deepcopy(r.writes)
                self.assertIn("Restore preview complete.", invoke("restore", "--dry-run"))
                self.assertEqual(r.writes, writes)
                self.assertEqual(journal.read_bytes(), recorded)
                self.assertIn("Restored;", invoke("restore"))
                self.assertEqual(invoke("status").count("MATCH "), count)
                self.assertEqual(before, (r.files, r.policies, r.settings, r.chain, r.flag))
                self.assertIsNone(r.home_version)
                self.assertIsNone(r.filter_source)
                self.assertIsNone(r.boot_hook)
                self.assertTrue(journal.exists())

    @unittest.skipUnless(
        (m.checkout_path() / "home/node_modules").is_dir()
        and shutil.which("node")
        and (shutil.which("pnpm") or shutil.which("npx")),
        "home/ build tools not installed",
    )
    def test_package_build_from_checkout(self):
        import gzip
        import io
        import tarfile

        root = m.checkout_path()
        version = json.loads((root / "home/appinfo.json").read_text())["version"]
        ipk = m.build_home(version)
        self.assertTrue(ipk.startswith(b"!<arch>\n"))
        members, offset = {}, 8
        while offset + 60 <= len(ipk):
            name = ipk[offset : offset + 16].decode().strip().rstrip("/")
            size = int(ipk[offset + 48 : offset + 58])
            members[name] = ipk[offset + 60 : offset + 60 + size]
            offset += 60 + size + size % 2
        with tarfile.open(fileobj=io.BytesIO(members["control.tar.gz"])) as tar:
            control = next(
                tar.extractfile(e).read().decode()
                for e in tar.getmembers()
                if e.name.endswith("control")
            )
        self.assertIn(f"Package: {m.HOME_ID}", control)
        self.assertIn(f"Version: {version}", control)
        data = tarfile.open(fileobj=io.BytesIO(gzip.decompress(members["data.tar.gz"])))
        app = f"usr/palm/applications/{m.HOME_ID}/"
        names = {e.name.lstrip("./"): e for e in data.getmembers()}
        info = json.loads(data.extractfile(names[app + "appinfo.json"]).read())
        self.assertEqual((info["id"], info["title"]), (m.HOME_ID, "Home"))
        self.assertEqual(names[app + "autostart.sh"].mode & 0o777, 0o755)
        self.assertEqual(
            m.HOME_BOOT_TARGET,
            "/media/developer/apps/" + app + "autostart.sh",
        )
        self.assertIn(m.HOME_BOOT_HOOK, (root / "home/tv/autostart.sh").read_text())

    def test_home_opt_in_and_restore_order(self):
        r = HomeRemote()
        device = m.Device(r)
        self.assertFalse(any(c["kind"].startswith("home-") for c in m.plan(device)[0]))
        changes, _ = m.plan(device, custom_home=True)
        home = changes[:3]
        self.assertEqual(
            [c["kind"] for c in home], ["home-app", "home-filter", "home-routing"]
        )
        original = copy.deepcopy(r.chain)
        self.assertFalse(r.writes)

        device.home_package = home[0]["after"].encode()
        with tempfile.TemporaryDirectory() as directory:
            journal = Path(directory) / "state.json"
            state = m.apply(device, home, journal, "fixture")
            self.assertEqual(r.writes, ["install", "filter", "routing"])
            self.assertEqual(r.chain[:2] + r.chain[3:], original)
            r.chain[-1]["external"] = True
            with self.assertRaises(m.Failure):
                m.restore(device, state, journal)
            self.assertEqual(r.writes, ["install", "filter", "routing"])
            del r.chain[-1]["external"]
            m.restore(device, state, journal)
            self.assertEqual(r.writes[3:], ["routing", "filter", "remove"])
            self.assertEqual(r.chain, original)
            self.assertIsNone(r.filter_source)
            self.assertIsNone(r.home_version)

    def test_custom_home_refuses_existing_or_unfamiliar_routing(self):
        r = HomeRemote()
        r.chain.append({"handler": m.HOME_HANDLER, "file": "/old/home.js"})
        with self.assertRaisesRegex(m.Failure, "Existing custom Home"):
            m.plan(m.Device(r), custom_home=True)
        r.chain.pop()
        r.chain.reverse()
        with self.assertRaisesRegex(m.Failure, "Unfamiliar Home key filter order"):
            m.plan(m.Device(r), custom_home=True)
        self.assertFalse(r.writes)

    def test_custom_home_accepts_webos5_hotel_mode_filter(self):
        r = HomeRemote()
        hotel = {"handler": "handleHotelmode", "file": "/stock/hotel.js"}
        r.chain.insert(1, hotel)
        original = copy.deepcopy(r.chain)
        changes, _ = m.plan(m.Device(r), custom_home=True)
        routing = next(c for c in changes if c["kind"] == "home-routing")
        self.assertEqual(
            [e["handler"] for e in routing["after"][:4]],
            ["handleScreenSaver", "handleHotelmode", "handleAccessibility", m.HOME_HANDLER],
        )
        self.assertEqual(routing["after"][:3] + routing["after"][4:], original)
        self.assertFalse(r.writes)

    def test_home_on_boot_is_journaled_and_removed_before_the_app(self):
        r = HomeRemote()
        device = m.Device(r)
        changes, notes = m.plan(device, custom_home=True, home_on_boot=True)
        home = [c for c in changes if c["kind"].startswith("home-")]
        self.assertEqual(
            [c["kind"] for c in home],
            ["home-app", "home-boot", "home-filter", "home-routing"],
        )
        self.assertEqual(home[0]["id"], m.HOME_ID)
        self.assertEqual(home[1]["after"], m.HOME_BOOT_TARGET)
        self.assertTrue(any("full boot" in note for note in notes))
        device.home_package = home[0]["after"].encode()
        with tempfile.TemporaryDirectory() as directory:
            journal = Path(directory) / "state.json"
            state = m.apply(device, home, journal, "fixture")
            self.assertEqual(r.writes, ["install", "boot", "filter", "routing"])
            self.assertEqual(r.boot_hook, m.HOME_BOOT_TARGET)
            m.restore(device, state, journal)
            self.assertEqual(r.writes[4:], ["routing", "filter", "boot", "remove"])
            self.assertIsNone(r.boot_hook)

    def test_home_on_boot_refuses_an_existing_hook(self):
        r = HomeRemote()
        r.boot_hook = "/somewhere/else.sh"
        with self.assertRaisesRegex(m.Failure, "already exists"):
            m.plan(m.Device(r), custom_home=True, home_on_boot=True)
        m.plan(m.Device(r), custom_home=True)  # Without the flag, the hook is not ours to check.
        self.assertFalse(r.writes)

    def test_app_removal_refuses_while_boot_hook_remains(self):
        r = HomeRemote()
        r.home_version, r.boot_hook = "1.0.0", m.HOME_BOOT_TARGET
        change = dict(kind="home-app", id=m.HOME_ID, label="Install custom Home app")
        with self.assertRaisesRegex(m.Failure, "boot hook"):
            m.Device(r).write(change, None)
        self.assertFalse(r.writes)

    def test_earlier_home_journal_restores_the_earlier_app(self):
        r = HomeRemote()
        r.home_id, r.home_version = m.LEGACY_HOME_ID, "1.0.0"
        device = m.Device(r)
        with self.assertRaisesRegex(m.Failure, "earlier custom Home"):
            m.plan(device, custom_home=True)
        # lg-debloat 0.2 journals carry no "id": it was always the earlier Home.
        change = dict(
            kind="home-app", before=None, after="1.0.0",
            label="Install custom Home app", status="applied",
        )
        state = {"version": 1, "binding": "fixture", "changes": [change]}
        with self.assertRaisesRegex(m.Failure, "earlier custom Home"):
            m.Device(r).write(change, "1.0.0")
        r.home_version = None
        with self.assertRaisesRegex(m.Failure, "earlier custom Home"):
            m.reapply(device, state, build=lambda version: b"unused")
        r.home_version = "1.0.0"
        with tempfile.TemporaryDirectory() as directory:
            m.restore(device, state, Path(directory) / "state.json")
        self.assertEqual(r.writes, ["remove"])
        self.assertIsNone(r.home_version)

    def test_idle_off_is_journaled_started_and_removed_hook_first(self):
        r = Remote()
        device = m.Device(r)
        changes, notes = m.plan(device, idle_off=30)
        idle = [c for c in changes if c["kind"].startswith("idle-")]
        self.assertEqual([c["kind"] for c in idle], ["idle-script", "idle-boot"])
        self.assertEqual(idle[0]["minutes"], 30)
        self.assertIn(m.IDLE_HOOK, idle[0]["after"])
        self.assertEqual(idle[1]["after"], m.IDLE_SCRIPT)
        self.assertTrue(any("30 minutes" in note for note in notes))
        self.assertFalse(r.writes)
        with tempfile.TemporaryDirectory() as directory:
            journal = Path(directory) / "state.json"
            state = m.apply(device, idle, journal, "fixture")
            self.assertEqual(r.writes, ["idle-script", "idle-hook"])
            self.assertEqual(r.idle_minutes, 30)
            with self.assertRaisesRegex(m.Failure, "boot hook before its script"):
                device.write(idle[0], None)
            m.restore(device, state, journal)
            self.assertEqual(r.writes[2:], ["idle-hook", "idle-script"])
            self.assertIsNone(r.idle_hook)
            self.assertIsNone(r.idle_minutes)

    def test_profile_none_plans_only_named_options(self):
        r = Remote()
        changes, _ = m.plan(m.Device(r), profile="none", idle_off=15)
        self.assertEqual([c["kind"] for c in changes], ["idle-script", "idle-boot"])
        self.assertEqual(m.plan(m.Device(r), profile="none")[0], [])
        hidden, _ = self.hidden_by(r, profile="none", hide_browser=True)
        self.assertEqual(hidden, {"com.webos.app.browser"})
        self.assertFalse(r.writes)

    def test_idle_off_refuses_existing_files_and_bad_minutes(self):
        r = Remote()
        r.idle_hook = "/somewhere/else.sh"
        with self.assertRaisesRegex(m.Failure, "already exists"):
            m.plan(m.Device(r), idle_off=15)
        r.idle_hook, r.idle_script = None, "#!/bin/sh\n"
        with self.assertRaisesRegex(m.Failure, "already exists"):
            m.plan(m.Device(r), idle_off=15)
        with self.assertRaisesRegex(m.Failure, "1 to 1440"):
            m.plan(m.Device(Remote()), idle_off=0)
        m.plan(m.Device(r))  # Without the flag, existing files are not ours to check.
        self.assertFalse(r.writes)

    def test_companion_is_journaled_started_and_removed_hook_first(self):
        r = Remote()
        device = m.Device(r)
        changes, notes = m.plan(device, profile="none", companion=True)
        self.assertEqual([c["kind"] for c in changes], ["companion-files", "companion-boot"])
        files = changes[0]["after"]
        self.assertIn("server.js", files)
        self.assertIn("page/index.html", files)
        self.assertNotIn(m.COMPANION_STATE, files)
        self.assertEqual(changes[1]["after"], m.COMPANION_SCRIPT)
        self.assertTrue(any(str(m.COMPANION_PORT) in note for note in notes))
        self.assertFalse(r.writes)
        with tempfile.TemporaryDirectory() as directory:
            journal = Path(directory) / "state.json"
            state = m.apply(device, changes, journal, "fixture")
            self.assertEqual(r.writes, ["companion-files", "companion-hook"])
            with self.assertRaisesRegex(m.Failure, "boot hook before its files"):
                device.write(changes[0], None)
            m.restore(device, state, journal)
            self.assertEqual(r.writes[2:], ["companion-hook", "companion-files"])
            self.assertIsNone(r.companion)
            self.assertIsNone(r.companion_hook)

    def test_companion_refuses_existing_install(self):
        r = Remote()
        r.companion_hook = "/somewhere/else.sh"
        with self.assertRaisesRegex(m.Failure, "already exists"):
            m.plan(m.Device(r), companion=True)
        r.companion_hook, r.companion = None, {"server.js": ""}
        with self.assertRaisesRegex(m.Failure, "already exists"):
            m.plan(m.Device(r), companion=True)
        self.assertFalse(r.writes)

    def test_idle_off_warns_when_no_signal_auto_off_is_disabled(self):
        r = Remote()
        r.settings[("time", "noSignalAutoOff")] = "off"
        _, notes = m.plan(m.Device(r), idle_off=15)
        self.assertTrue(any("No signal" in note for note in notes))
        r.settings[("time", "noSignalAutoOff")] = "on"
        _, notes = m.plan(m.Device(r), idle_off=15)
        self.assertFalse(any("No signal" in note for note in notes))

    def test_idle_off_only_with_plan_or_apply(self):
        from contextlib import redirect_stderr
        import io
        from unittest.mock import patch

        argv = ["lg-debloat.py", "status", "--host", "tv", "--idle-off", "20"]
        with patch.object(m.sys, "argv", argv), redirect_stderr(io.StringIO()) as err:
            with self.assertRaises(SystemExit):
                m.main()
        self.assertIn("--idle-off is only used with plan or apply", err.getvalue())

    def test_home_on_boot_requires_custom_home(self):
        from contextlib import redirect_stderr
        import io
        from unittest.mock import patch

        argv = ["lg-debloat.py", "plan", "--host", "tv", "--home-on-boot"]
        with patch.object(m.sys, "argv", argv), redirect_stderr(io.StringIO()) as err:
            with self.assertRaises(SystemExit):
                m.main()
        self.assertIn("--home-on-boot requires --custom-home", err.getvalue())

    def test_reapply_rewrites_only_reverted_changes_and_keeps_journal(self):
        r = Remote()
        d = m.Device(r)
        changes, _ = m.plan(d)
        with tempfile.TemporaryDirectory() as t:
            path = Path(t) / "journal.json"
            m.apply(d, changes, path, "fixture")
            saved = path.read_bytes()
            state = json.loads(saved)
            self.assertEqual(m.reapply(d, state), 0)
            # Simulate a reboot reverting the block list and runtime preload.
            block = next(c for c in changes if c["kind"] == "file" and c["path"] == r.block)
            r.files[r.block] = copy.deepcopy(block["before"])
            r.policies["com.webos.app.browser"] = True
            writes = len(r.writes)
            self.assertEqual(m.reapply(d, state, dry_run=True), 2)
            self.assertEqual(len(r.writes), writes)
            self.assertEqual(m.reapply(d, state), 2)
            self.assertEqual(r.files[r.block], block["after"])
            self.assertFalse(r.policies["com.webos.app.browser"])
            self.assertEqual(path.read_bytes(), saved)
            # A value changed by something else is never overwritten.
            r.files[r.block] = dict(block["before"], external=True)
            r.policies["com.webos.app.browser"] = True
            writes = len(r.writes)
            with self.assertRaisesRegex(m.Failure, "Changed outside"):
                m.reapply(d, state)
            self.assertEqual(len(r.writes), writes)
            self.assertTrue(r.files[r.block]["external"])

    def test_restore_keeps_lg_update_setting_and_old_journals_warn(self):
        from contextlib import redirect_stdout
        import io

        for recorded in (True, False):
            with self.subTest(recorded=recorded), tempfile.TemporaryDirectory() as t:
                r = Remote()
                d = m.Device(r)
                changes, _ = m.plan(d, block_updates=True)
                if not recorded:
                    del changes[-1]["lg_update_setting"]
                path = Path(t) / "journal.json"
                state = m.apply(d, changes, path, "fixture")
                self.assertIs(r.settings[m.LG_UPDATE_SETTING], False)
                output = io.StringIO()
                with redirect_stdout(output):
                    m.restore(d, state, path)
                self.assertFalse(r.flag)
                if recorded:
                    self.assertIs(r.settings[m.LG_UPDATE_SETTING], False)
                    self.assertNotIn("NOTE", output.getvalue())
                else:
                    # Homebrew turned it on; without a record, only warn.
                    self.assertIs(r.settings[m.LG_UPDATE_SETTING], True)
                    self.assertIn("predates recording", output.getvalue())

    def test_installer_waits_for_the_terminal_reply(self):
        ack = '{"returnValue":true,"subscribed":true}'
        done = '{"statusValue":30,"details":{"packageId":"io.github.technicks89.home"}}'
        self.assertEqual(
            m.installer_result([ack, done], "install", 30), json.loads(done)
        )
        with self.assertRaisesRegex(m.Failure, "did not confirm completion"):
            m.installer_result([ack], "install", 30)
        with self.assertRaisesRegex(m.Failure, "rejected"):
            m.installer_result([ack, '{"statusValue":25}'], "remove", 31)

    def test_remote_paths_are_posix_on_windows(self):
        from pathlib import PureWindowsPath
        from unittest.mock import patch
        for schema in ('legacy', 'modern'):
            remote = Remote(schema)
            with patch.object(m, 'Path', PureWindowsPath):
                changes, _ = m.plan(m.Device(remote), region='TEST')
            self.assertTrue(changes)
            self.assertEqual(remote.writes, [])

    def test_root_prefix_and_non_root_user(self):
        for host in ('tv', 'root@tv'):
            ssh = m.SSH(host)
            try:
                self.assertEqual(ssh.target, 'root@tv')
                self.assertEqual(ssh.host, 'tv')
                # A Port from the user's SSH alias must not be overridden.
                self.assertNotIn('-p', ssh.options)
            finally:
                ssh.temp.cleanup()
        with self.assertRaises(m.Failure):
            m.SSH('prisoner@tv')

    def test_both_schemas_plan_has_no_writes_and_preserves_other_fields(self):
        for schema in ["legacy", "modern"]:
            r = Remote(schema)
            changes, _ = m.plan(m.Device(r))
            self.assertFalse(r.writes)
            block = changes[0]
            self.assertEqual(block["after"]["untouched"], 7)
            self.assertNotEqual(block["after"], block["before"])
            self.assertFalse(any(c.get("id") == "youtube.leanback.v4" for c in changes))
            self.assertFalse(
                any(c.get("id") == "com.webos.app.googleassistant" for c in changes)
            )

    def test_unsupported_preload_persistence_runtime_only(self):
        r = Remote()
        del r.files[m.PRELOAD_FILE]
        changes, notes = m.plan(m.Device(r))
        self.assertTrue(any("runtime-only" in n for n in notes))
        self.assertFalse(any(c.get("path") == m.PRELOAD_FILE for c in changes))

    def test_ambiguous_region_refuses(self):
        r = Remote()
        r.files[r.block.replace("TEST", "OTHER")] = copy.deepcopy(r.files[r.block])
        with self.assertRaises(m.Failure):
            m.plan(m.Device(r))
        m.plan(m.Device(r), region="TEST")
        self.assertFalse(r.writes)

    def test_schema_rejects_wrong_key(self):
        r = Remote()
        r.files[r.block] = {"unexpected": []}
        with self.assertRaises(m.Failure):
            m.plan(m.Device(r))
        self.assertFalse(r.writes)

    def test_keep_applies_to_hiding_and_preloads(self):
        r = Remote()
        changes, _ = m.plan(
            m.Device(r), keep=["com.webos.app.adapp", "com.webos.app.browser"]
        )
        self.assertFalse(any(c["kind"] in ["file", "preload"] for c in changes))

    def hidden_by(self, remote, **options):
        changes, notes = m.plan(m.Device(remote), **options)
        hide = [c for c in changes if c["kind"] == "file"]
        if not hide:
            return set(), notes
        key = list(hide[0]["after"])[0]
        return set(hide[0]["after"][key]) - set(hide[0]["before"][key]), notes

    def test_store_and_browser_hidden_only_on_request(self):
        r = Remote()
        r.extra_apps = ["com.webos.app.discovery", "com.webos.app.homeconnect"]
        hidden, _ = self.hidden_by(r, profile="minimal")
        self.assertIn("com.webos.app.homeconnect", hidden)
        self.assertNotIn("com.webos.app.discovery", hidden)
        self.assertNotIn("com.webos.app.browser", hidden)
        hidden, notes = self.hidden_by(r, profile="minimal", hide_store=True, hide_browser=True)
        self.assertTrue({"com.webos.app.discovery", "com.webos.app.browser"} <= hidden)
        self.assertTrue(any("Content Store" in n for n in notes))
        self.assertTrue(any("Input button" in n for n in notes))
        # --keep still wins over an opt-in.
        hidden, _ = self.hidden_by(r, hide_browser=True, keep=["com.webos.app.browser"])
        self.assertNotIn("com.webos.app.browser", hidden)

    def test_conservative_profile_leaves_minimal_extras(self):
        r = Remote()
        r.extra_apps = ["com.webos.app.homeconnect", "com.webos.app.igallery"]
        hidden, _ = self.hidden_by(r)
        self.assertFalse(hidden & {"com.webos.app.homeconnect", "com.webos.app.igallery"})

    def test_round_trip_and_immutable_backup(self):
        r = Remote()
        d = m.Device(r)
        before = copy.deepcopy((r.files, r.policies, r.settings, r.flag))
        changes, _ = m.plan(
            d, block_updates=True, disable_auto_power_sync=True
        )
        self.assertEqual(changes[-1]["kind"], "updates")
        self.assertEqual(changes[-2]["key"], "simplinkAutoPowerOn")
        with tempfile.TemporaryDirectory() as t:
            path = Path(t) / "journal.json"
            state = m.apply(d, changes, path, "fixture")
            self.assertEqual(r.settings["other", "simplinkAutoPowerOn"], "off")
            self.assertEqual(r.settings["other", "simplinkEnable"], "on")
            self.assertEqual(r.writes[-1], ("setConfiguration", {"blockUpdates": True}))
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertTrue(all(c["status"] == "applied" for c in state["changes"]))
            with self.assertRaises(m.Failure):
                m.apply(d, changes, path, "fixture")
            m.restore(d, state, path)
            self.assertEqual(before, (r.files, r.policies, r.settings, r.flag))
            self.assertTrue(path.exists())

    def test_auto_power_sync_is_opt_in_and_already_disabled_is_a_noop(self):
        r = Remote()
        d = m.Device(r)
        changes, _ = m.plan(d)
        self.assertFalse(any(c.get("key") == "simplinkAutoPowerOn" for c in changes))
        self.assertFalse(any(c["kind"] == "updates" for c in changes))
        r.settings["other", "simplinkAutoPowerOn"] = "off"
        r.flag = True
        changes, notes = m.plan(d, disable_auto_power_sync=True, block_updates=True)
        self.assertFalse(any(c.get("key") == "simplinkAutoPowerOn" for c in changes))
        self.assertFalse(any(c["kind"] == "updates" for c in changes))
        self.assertIn("HDMI Auto Power Sync is already disabled.", notes)
        self.assertIn("Homebrew update-host blocking is already enabled.", notes)
        self.assertFalse(r.writes)

    def test_requested_auto_power_sync_requires_recognized_setting(self):
        for value in (None, True, "unknown"):
            with self.subTest(value=value):
                r = Remote()
                r.settings["other", "simplinkAutoPowerOn"] = value
                with self.assertRaisesRegex(m.Failure, "Auto Power Sync.*unsupported"):
                    m.plan(m.Device(r), disable_auto_power_sync=True)
                self.assertFalse(r.writes)

    def test_failed_cleanup_does_not_reach_final_update_step(self):
        r = Remote()
        device = m.Device(r)
        changes, _ = m.plan(device, block_updates=True)
        r.fail_setting = True
        with tempfile.TemporaryDirectory() as temp:
            journal = Path(temp) / "state.json"
            with self.assertRaises(m.Failure):
                m.apply(device, changes, journal, "fixture")
            self.assertFalse(r.flag)
            self.assertFalse(any(write[0] == "setConfiguration" for write in r.writes))
            self.assertTrue(journal.exists())

    def test_failed_restore_retains_retryable_journal(self):
        r = Remote()
        d = m.Device(r)
        changes, _ = m.plan(d)
        with tempfile.TemporaryDirectory() as t:
            path = Path(t) / "journal.json"
            state = m.apply(d, changes, path, "fixture")
            r.fail_setting = True
            with self.assertRaises(m.Failure):
                m.restore(d, state, path)
            self.assertTrue(
                any(
                    c["status"] == "applied"
                    for c in json.loads(path.read_text())["changes"]
                )
            )
            r.fail_setting = False
            m.restore(d, state, path)
            self.assertEqual(r.settings["general", "homePromotion"], "on")

    def test_pending_write_restored_after_lost_reply(self):
        r = Remote()
        d = m.Device(r)
        changes, _ = m.plan(d)
        original = d.write

        def write_then_fail(c, v):
            original(c, v)
            raise m.Failure("lost response")

        with tempfile.TemporaryDirectory() as t:
            path = Path(t) / "journal.json"
            d.write = write_then_fail
            with self.assertRaises(m.Failure):
                m.apply(d, changes, path, "fixture")
            state = json.loads(path.read_text())
            self.assertEqual(state["changes"][0]["status"], "pending")
            d.write = original
            m.restore(d, state, path)
            self.assertEqual(r.files[r.block], changes[0]["before"])

    def test_external_change_is_preserved_and_dry_restore_never_writes(self):
        r = Remote()
        d = m.Device(r)
        changes, _ = m.plan(d)
        with tempfile.TemporaryDirectory() as t:
            path = Path(t) / "journal.json"
            state = m.apply(d, changes, path, "fixture")
            saved = path.read_bytes()
            writes = len(r.writes)
            m.restore(d, state, path, dry_run=True)
            self.assertEqual(path.read_bytes(), saved)
            self.assertEqual(len(r.writes), writes)
            r.files[r.block]["external"] = True
            with self.assertRaises(m.Failure):
                m.restore(d, state, path)
            self.assertTrue(r.files[r.block]["external"])

    def test_protected_ids_and_paths(self):
        for a in [
            "com.webos.app.fullhome",
            "com.webos.app.hdmi4",
            "com.webos.app.externalinput.av1",
            "cdp-30",
        ]:
            self.assertTrue(m.protected(a))
        for p in [
            "/etc/hosts",
            "/var/preferences/../etc/hosts",
            "/var/preferences/a;bad",
        ]:
            with self.assertRaises(m.Failure):
                m.validated_path(p)

    def test_help_does_not_require_connection(self):
        self.assertEqual(
            subprocess.run(
                ["python3", "lg-debloat.py", "--help"], capture_output=True
            ).returncode,
            0,
        )

    def test_cli_apply_dry_run_creates_no_journal(self):
        from unittest.mock import patch
        from contextlib import nullcontext, redirect_stdout
        import io

        r = HomeRemote()
        r.binding = "fixture"
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "new-directory/journal.json"
            with (
                patch.object(m, "SSH", return_value=nullcontext(r)),
                patch.object(m, "build_home") as build,
                patch.object(
                    m.sys,
                    "argv",
                    [
                        "lg-debloat.py",
                        "apply",
                        "--host",
                        "example-tv",
                        "--dry-run",
                        "--custom-home",
                        "--disable-auto-power-sync",
                        "--block-updates",
                        "--state",
                        str(p),
                    ],
                ),
            ):
                with redirect_stdout(io.StringIO()):
                    m.main()
            build.assert_not_called()
            self.assertFalse(p.parent.exists())
            self.assertFalse(r.writes)

    def test_windows_host_key_pin_rejects_different_key(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        observed = 'ssh-ed25519 SHA256:fixture'
        ssh = m.SSH('tv', known_hosts='trusted-hosts')
        try:
            def run(command, **kwargs):
                self.assertIn('StrictHostKeyChecking=accept-new', command)
                self.assertIn(ssh.target, command)
                self.assertEqual(command[-1], 'true')
                (Path(ssh.temp.name) / 'known_hosts').write_text('fixture')
                kwargs['stderr'].write('Server host key: ' + observed)
                return SimpleNamespace(returncode=0)
            with patch.object(m.subprocess, 'run', side_effect=run):
                ssh.pin_host_key(observed)
            self.assertIn('HostKeyAlias=lg-debloat-pinned', ssh.options)
            self.assertTrue(any(option.startswith('UserKnownHostsFile="') for option in ssh.options))
            self.assertIn('HostKeyAlgorithms=ssh-ed25519', ssh.options)
            parsed = subprocess.run(['ssh', '-G'] + ssh.options + [ssh.target], capture_output=True, text=True)
            self.assertEqual(parsed.returncode, 0, parsed.stderr)
            self.assertIn('hostname tv', parsed.stdout)
            with patch.object(m.subprocess, 'run', side_effect=run):
                with self.assertRaises(m.Failure):
                    ssh.pin_host_key('ssh-ed25519 SHA256:wrong')
        finally:
            ssh.temp.cleanup()

    def test_windows_ssh_does_not_request_unsupported_multiplexing(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        commands = []

        def run(command, **kwargs):
            commands.append(command)
            if '-vv' in command:
                kwargs['stderr'].write('debug1: Server host key: ssh-ed25519 SHA256:fixture\n')
            return SimpleNamespace(returncode=0, stdout='0\n')

        with patch.object(m.sys, 'platform', 'win32'), patch.object(m.subprocess, 'run', side_effect=run), patch.object(m.SSH, 'pin_host_key') as pin:
            with m.SSH('tv') as connection:
                self.assertTrue(connection.binding)
        pin.assert_called_once_with('ssh-ed25519 SHA256:fixture')
        self.assertTrue(all('-S' not in command and '-M' not in command and '-O' not in command for command in commands))

    def test_ssh_master_uses_file_for_background_diagnostics(self):
        from unittest.mock import patch
        from types import SimpleNamespace

        commands = []

        def run(command, **kwargs):
            commands.append(command)
            if "-vv" in command:
                self.assertNotEqual(kwargs["stderr"], subprocess.PIPE)
                kwargs["stderr"].write(
                    "debug1: Server host key: ssh-ed25519 SHA256:fixture\n"
                )
                kwargs["stderr"].flush()
            return SimpleNamespace(returncode=0, stdout="0\n", stderr="")

        with patch.object(m.subprocess, "run", side_effect=run):
            with m.SSH("example-tv") as connection:
                self.assertTrue(connection.binding)
        self.assertEqual(sum("-M" in c for c in commands), 1)
        self.assertTrue(any("exit" in c for c in commands))
