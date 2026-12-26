"""Run with `.venv/bin/python -I -B test_worker.py`. Every fixture is synthetic."""

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from importlib import metadata
from pathlib import Path

WORKER = Path(__file__).resolve().with_name("worker.py")
NAME = "synthetic_user"
BIG_ID = "7123456789012345678"
URLS = {
    "github": "https://api.github.com/users/{}",
    "pinterest": "https://www.pinterest.com/{}/",
    "tiktok": "https://www.tiktok.com/@{}",
    "vsco": "https://vsco.co/{}",
    "instagram": "https://www.instagram.com/{}/",
}
EMPTY = {"status": "empty", "handle": None, "native": None}
BLOCKED = {**EMPTY, "status": "blocked"}
FAILED = {**EMPTY, "status": "failed"}
UNSUPPORTED = {**EMPTY, "status": "unsupported"}


def complete(handle, native=None):
    return {"status": "complete", "handle": handle, "native": native}


def execute(payload, worker=WORKER, args=(), prefix=()):
    raw = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
    command = [sys.executable, "-I", "-B", "-u", *(prefix or [str(worker)]), *args]
    return subprocess.run(command, input=raw, capture_output=True, timeout=60, check=False)


def request(tool, site, body, handle=NAME, **changes):
    url = URLS[site].format(handle)
    base = {"tool": tool, "site": site, "handle": handle, "url": url, "status": 200, "body": body}
    return {**base, **changes}


def github(login="synthetic-user", uid=int(BIG_ID), **extra):
    marks = {"gists_url": "x", "received_events_url": "x", "email": "private@example.invalid"}
    return json.dumps({"login": login, "id": uid, **marks, **extra})


def pinterest(name=NAME, extra=""):
    user = {"id": BIG_ID, "username": name, "full_name": "Private Name"}
    state = json.dumps({"resourceResponses": [{"response": {"data": {"user": user}}}]})
    return (
        f'<title>Synthetic</title><link rel="canonical" href="https://www.pinterest.com/{name}/">'
        '<meta name="app" content="Pinterest"><script src="https://s.pinimg.com/webapp/a"></script>'
        f'<script id="initial-state" type="application/json">{state}</script>'
        f"{extra}<div>5<!-- --> followers</div>"
    )


def tiktok(name=NAME, uid=BIG_ID):
    user = {"id": uid, "uniqueId": name, "nickname": "Private Name"}
    state = {
        "UserPage": {"uniqueId": name},
        "UserModule": {"users": {name: user}, "stats": {name: {}}},
    }
    text = json.dumps(state, separators=(",", ":"))
    return f'tiktokcdn.com<script id="SIGI_STATE" type="application/json">{text}</script>'


def tiktok_modern(name=NAME):
    user = {"id": BIG_ID, "uniqueId": name, "nickname": "Private Name"}
    state = {"__DEFAULT_SCOPE__": {"webapp.user-detail": {"userInfo": {"user": user}}}}
    text = json.dumps(state, separators=(",", ":"))
    return f'<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{text}</script>'


def vsco(name=NAME):
    state = json.dumps({"sites": {"siteByUsername": {name: {"site": {"id": 12}}}}})
    state = state[:-1] + ',"next":undefined}'
    return f"<title>Synthetic</title><script>window.__PRELOADED_STATE__ = {state}</script>"


def instagram(name=NAME, uid=int(BIG_ID)):
    user = {"pk": uid, "username": name, "profile_pic_url": "x", "email": "private@example.invalid"}
    return json.dumps({"user": user}, separators=(",", ":"))


class WorkerCase(unittest.TestCase):
    def check(self, payload, expected, **options):
        done = execute(payload, **options)
        self.assertEqual(done.returncode, 0)
        self.assertEqual(done.stderr, b"")
        self.assertEqual(done.stdout.count(b"\n"), 1)
        self.assertEqual(json.loads(done.stdout), expected)

    def check_all(self, cases):
        for label, payload, expected in cases:
            with self.subTest(label):
                self.check(payload, expected)


class WorkerTest(WorkerCase):
    def test_maigret_accepts_matching_profiles(self):
        login = "synthetic-user"
        self.check_all([
            ("github", request("maigret", "github", github(), login), complete(login)),
            ("pinterest", request("maigret", "pinterest", pinterest()), complete(NAME)),
            ("tiktok", request("maigret", "tiktok", tiktok()), complete(NAME)),
            ("tiktok modern", request("maigret", "tiktok", tiktok_modern()), complete(NAME)),
            ("vsco", request("maigret", "vsco", vsco()), complete(NAME)),
            ("letter case", request("maigret", "vsco", vsco(NAME.upper())), complete(NAME)),
        ])

    def test_maigret_needs_the_intended_identity(self):
        other = '<meta property="og:url" content="https://www.pinterest.com/other/">'
        echoed = f"<title>Synthetic</title><p>https://vsco.co/{NAME}</p>"
        self.check_all([
            ("github", request("maigret", "github", github("other"), "synthetic-user"), EMPTY),
            ("pinterest", request("maigret", "pinterest", pinterest("other")), EMPTY),
            ("conflict", request("maigret", "pinterest", pinterest(extra=other)), EMPTY),
            ("tiktok", request("maigret", "tiktok", tiktok("other")), EMPTY),
            ("vsco", request("maigret", "vsco", vsco("other")), EMPTY),
            ("echoed address", request("maigret", "vsco", echoed), EMPTY),
        ])

    def test_maigret_rules_can_veto_an_identity(self):
        no_presence = pinterest().replace("<!-- --> followers", "")
        absent = pinterest(extra="@undefined")
        self.check_all([
            ("presence", request("maigret", "pinterest", no_presence), EMPTY),
            ("absence", request("maigret", "pinterest", absent), EMPTY),
            ("site regex", request("maigret", "github", github("a--b"), "a--b"), UNSUPPORTED),
        ])

    def test_socid_preserves_long_ids(self):
        login = "synthetic-user"
        api_user = {"id": BIG_ID, "username": NAME, "video_pin_count": 1}
        api = json.dumps({"resource_response": {"data": api_user}}, separators=(",", ":"))
        page_user = {"id": BIG_ID, "username": NAME, "profile_pic_url": "x"}
        page = {"logging_page_id": "profilePage_1", "graphql": {"user": page_user}}
        page_json = json.dumps(page, separators=(",", ":"))
        entry = json.dumps({"entry_data": {"ProfilePage": [{"graphql": {"user": page_user}}]}})
        html = (
            '<meta content="instagram://user?username=x">'
            f'<script type="application/json" data-x>{entry}</script>'
        )
        long_id = "9" * 32
        self.check_all([
            ("github", request("socid", "github", github(), login), complete(login, BIG_ID)),
            ("pinterest", request("socid", "pinterest", pinterest()), complete(NAME, BIG_ID)),
            ("pinterest api", request("socid", "pinterest", api), complete(NAME, BIG_ID)),
            ("tiktok", request("socid", "tiktok", tiktok()), complete(NAME, BIG_ID)),
            ("instagram", request("socid", "instagram", instagram()), complete(NAME, BIG_ID)),
            ("instagram page", request("socid", "instagram", page_json), complete(NAME, BIG_ID)),
            ("instagram html", request("socid", "instagram", html), complete(NAME, BIG_ID)),
            (
                "32 digits",
                request("socid", "instagram", instagram(uid=int(long_id))),
                complete(NAME, long_id),
            ),
        ])

    def test_socid_rejects_other_accounts_schemes_and_ids(self):
        login = "synthetic-user"
        gitlab = '[{"avatar_url":"https://gitlab.com","id":1,"username":"synthetic_user"}]'
        no_user = 'tiktokcdn.com<script id="SIGI_STATE" type="application/json">{"a":1}</script>'
        self.check_all([
            ("github", request("socid", "github", github("other"), login), EMPTY),
            ("instagram", request("socid", "instagram", instagram("other")), EMPTY),
            ("tiktok", request("socid", "tiktok", tiktok("other")), EMPTY),
            ("other scheme", request("socid", "instagram", gitlab), EMPTY),
            ("no user state", request("socid", "tiktok", no_user), EMPTY),
            ("modern tiktok", request("socid", "tiktok", tiktok_modern()), EMPTY),
            ("float id", request("socid", "github", github(uid=7.1e18), login), EMPTY),
            ("boolean id", request("socid", "github", github(uid=True), login), EMPTY),
            ("text id", request("socid", "tiktok", tiktok(uid="12 34")), EMPTY),
            ("broken json", request("socid", "instagram", instagram()[:-1]), FAILED),
        ])

    def test_interstitials_and_statuses(self):
        titled = pinterest().replace("<title>Synthetic", "<title>Just a moment...")
        captcha = tiktok() + "tiktok-verify-page"
        challenge = vsco() + "<script>window._cf_chl_opt={}</script>"
        censored = pinterest(extra="<title>Доступ ограничен</title>")
        login_json = '{"message":"login_required","status":"fail"}'
        cases = [
            ("title", request("maigret", "pinterest", titled), BLOCKED),
            ("title socid", request("socid", "pinterest", titled), BLOCKED),
            ("captcha", request("maigret", "tiktok", captcha), BLOCKED),
            ("challenge", request("maigret", "vsco", challenge), BLOCKED),
            ("maigret detector", request("maigret", "pinterest", censored), BLOCKED),
            ("login json", request("socid", "instagram", login_json), BLOCKED),
            ("no body", request("maigret", "vsco", ""), EMPTY),
        ]
        for status, expected in (
            (302, BLOCKED), (403, BLOCKED), (404, EMPTY), (410, EMPTY), (429, BLOCKED),
            (500, FAILED), (999, BLOCKED),
        ):
            cases.append((status, request("maigret", "vsco", vsco(), status=status), expected))
        self.check_all(cases)

    def test_unsupported_targets(self):
        body = vsco()
        cases = [
            ("maigret instagram", request("maigret", "instagram", instagram()), UNSUPPORTED),
            ("socid vsco", request("socid", "vsco", body), UNSUPPORTED),
            ("path handle", request("maigret", "vsco", body, "../x"), UNSUPPORTED),
            ("dot handle", request("maigret", "tiktok", body, ".."), UNSUPPORTED),
            ("newline", request("maigret", "vsco", body, NAME + "\n"), UNSUPPORTED),
        ]
        for url in (
            f"http://vsco.co/{NAME}", f"https://vsco.co.example/{NAME}", "https://vsco.co/other",
            f"https://user@vsco.co/{NAME}", f"https://vsco.co/{NAME}?a=1",
        ):
            cases.append((url, request("maigret", "vsco", body, url=url), UNSUPPORTED))
        self.check_all(cases)

    def test_invalid_requests_and_limits(self):
        good = request("socid", "instagram", instagram())
        limit = 512 * 1024
        padded = instagram() + "\n" + " " * (limit - len(instagram()) - 1)
        missing = {key: value for key, value in good.items() if key != "url"}
        self.check_all([
            ("body at limit", {**good, "body": padded}, complete(NAME, BIG_ID)),
            ("body over limit", {**good, "body": padded + " "}, FAILED),
            ("body bytes over limit", {**good, "body": "é" * (limit // 2 + 1)}, FAILED),
            ("stdin over limit", json.dumps(good).encode() + b" " * (4 * 1024 * 1024), FAILED),
            ("empty", b"", FAILED),
            ("not json", b"{", FAILED),
            ("not utf-8", b'"\xff"', FAILED),
            ("not an object", b"[]", FAILED),
            ("deep nesting", b"[" * 200_000, FAILED),
            ("missing field", missing, FAILED),
            ("extra field", {**good, "extra": 1}, FAILED),
            ("boolean status", {**good, "status": True}, FAILED),
            ("status range", {**good, "status": 0}, FAILED),
            ("unknown tool", {**good, "tool": "other"}, FAILED),
            ("unknown site", {**good, "site": "other"}, FAILED),
            ("lone surrogate", {**good, "body": "\ud800"}, FAILED),
        ])
        self.check(good, FAILED, args=("--help",))

    def test_deadline_stops_a_stalled_regex(self):
        body = "instagram://user?username" + '<script type="application/json" >' * 14_000
        done = execute(request("socid", "instagram", body))
        self.assertEqual((done.returncode, done.stdout, done.stderr), (1, b"", b""))

    def test_reply_contains_no_profile_data(self):
        for tool, site, body in (
            ("socid", "instagram", instagram()),
            ("socid", "pinterest", pinterest()),
            ("maigret", "tiktok", tiktok()),
        ):
            self.assertNotIn(b"rivate", execute(request(tool, site, body)).stdout)

    def test_makes_no_network_attempt(self):
        """This hook runs before the worker's own, so it also sees attempts that get denied."""
        code = """
import os, runpy, sys
def watch(event, args):
    names = ("socket.connect", "socket.getaddrinfo", "socket.gethostby", "socket.send")
    if event.startswith((*names, "subprocess.", "os.system", "os.fork", "os.posix_spawn")):
        os._exit(99)
sys.addaudithook(watch)
sys.argv = [sys.argv[1]]
runpy.run_path(sys.argv[0], run_name="__main__")
"""
        # Without the postprocessor removal, this avatar makes socid request gravatar.com.
        digest = "0" * 32
        avatar = github(avatar_url=f"https://www.gravatar.com/avatar/{digest}")
        login = "synthetic-user"
        for payload, expected in (
            (request("maigret", "github", avatar, login), complete(login)),
            (request("socid", "github", avatar, login), complete(login, BIG_ID)),
        ):
            self.check(payload, expected, prefix=("-c", code, str(WORKER)))

    def test_audit_hook_denies_side_effects(self):
        attempts = (
            "import socket; socket.socket()",
            "import socket; socket.create_connection(('127.0.0.1', 9))",
            "import socket; socket.getaddrinfo('localhost', 80)",
            "import urllib.request; urllib.request.urlopen('http://127.0.0.1:9')",
            "import requests; requests.get('http://127.0.0.1:9')",
            "import subprocess; subprocess.run(['true'])",
            "import os; os.system('true')",
            "open(sys.argv[2], 'w')",
        )
        code = """
import runpy, sys
sys.addaudithook(runpy.run_path(sys.argv[1])["deny_side_effects"])
try:
    exec(sys.argv[3])
except Exception as error:
    while error and not isinstance(error, PermissionError):
        error = error.__context__
    sys.exit(0 if error and "worker" in str(error) else 3)
sys.exit(4)
"""
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder, "written")
            for attempt in attempts:
                with self.subTest(attempt):
                    done = execute(b"", prefix=("-c", code, str(WORKER), str(target), attempt))
                    self.assertEqual(done.returncode, 0, done.stderr)
            self.assertFalse(target.exists())


class PackagedTest(WorkerCase):
    """The packaged layout: worker.py, pins.json and lib/ side by side."""

    def setUp(self):
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.worker = Path(shutil.copy(WORKER, self.folder))
        self.packages = Path(metadata.distribution("maigret").locate_file(""))
        version = f"python{sys.version_info.major}.{sys.version_info.minor}"
        self.lib = self.folder / "lib" / version / "site-packages"
        self.lib.parent.mkdir(parents=True)
        self.pins = {name: metadata.version(name) for name in ("maigret", "socid-extractor")}

    def write_pins(self, pins):
        self.folder.joinpath("pins.json").write_text(json.dumps(pins), "utf-8")

    def test_uses_lib_when_versions_match(self):
        self.write_pins(self.pins)
        good = request("socid", "instagram", instagram())
        # The interpreter running this test has the packages, but only lib/ counts.
        self.check(good, FAILED, worker=self.worker)
        self.lib.symlink_to(self.packages)
        self.check(good, complete(NAME, BIG_ID), worker=self.worker)
        self.check(request("maigret", "vsco", vsco()), complete(NAME), worker=self.worker)

    def test_rejects_wrong_or_incomplete_pins(self):
        self.lib.symlink_to(self.packages)
        for pins in (
            {**self.pins, "maigret": "0.0.0"},
            {**self.pins, "socid-extractor": "0.0.0"},
            {"maigret": self.pins["maigret"]},
            [],
        ):
            with self.subTest(pins):
                self.write_pins(pins)
                payload = request("socid", "instagram", instagram())
                self.check(payload, FAILED, worker=self.worker)

    def test_refuses_disabled_and_activation_rules(self):
        lib = self.lib
        lib.mkdir()
        for item in self.packages.iterdir():
            if item.name != "maigret":
                lib.joinpath(item.name).symlink_to(item)
        shutil.copytree(self.packages / "maigret", lib / "maigret")
        self.write_pins(self.pins)
        rules = lib / "maigret" / "resources" / "data.json"
        original = json.loads(rules.read_text("utf-8"))["sites"]["VSCO"]
        for change, expected in (
            ({}, complete(NAME)),
            ({"disabled": True}, UNSUPPORTED),
            ({"activation": {"method": "twitter", "marks": ["Synthetic"]}}, UNSUPPORTED),
            ({"urlProbe": "https://example.invalid/{username}"}, UNSUPPORTED),
        ):
            with self.subTest(change):
                rules.write_text(json.dumps({"sites": {"VSCO": {**original, **change}}}), "utf-8")
                self.check(request("maigret", "vsco", vsco()), expected, worker=self.worker)


if __name__ == "__main__":
    unittest.main()
