"""Single-shot offline adapter: one JSON request on stdin, one JSON reply on stdout.

Run as `python -I -B -u worker.py`. The caller has already fetched the page. This
process only applies the installed Maigret and socid-extractor rules to it.
"""

import faulthandler
import json
import logging
import os
import re
import sys
from html.parser import HTMLParser
from importlib import metadata
from pathlib import Path

MAX_BODY = 512 * 1024
MAX_STDIN = 4 * 1024 * 1024
DEADLINE_SECONDS = 15
HERE = Path(__file__).resolve().parent
FIELDS = {"tool": str, "site": str, "handle": str, "url": str, "status": int, "body": str}

# Each site accepts exactly one URL form, compared after inserting the handle.
SITES = {
    "github": ("https://api.github.com/users/{}", r"[A-Za-z0-9][A-Za-z0-9_-]{0,38}"),
    "pinterest": ("https://www.pinterest.com/{}/", r"[A-Za-z0-9_-]{1,64}"),
    "tiktok": ("https://www.tiktok.com/@{}", r"(?!\.+$)[A-Za-z0-9_.]{1,64}"),
    "vsco": ("https://vsco.co/{}", r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}"),
    "instagram": ("https://www.instagram.com/{}/", r"(?!\.+$)[A-Za-z0-9_.]{1,30}"),
}
MAIGRET_SITES = {"github": "GitHub", "pinterest": "Pinterest", "tiktok": "TikTok", "vsco": "VSCO"}
# Installed scheme name -> (native ID field, handle field). GitHub's scheme omits the login.
SOCID_SCHEMES = {
    "github": {"GitHub API": ("uid", None)},
    "pinterest": {
        "Pinterest API": ("pinterest_id", "pinterest_username"),
        "Pinterest profile/board page": ("pinterest_id", "pinterest_username"),
    },
    "tiktok": {"TikTok": ("tiktok_id", "tiktok_username")},
    "instagram": {
        "Instagram": ("id", "username"),
        "Instagram API": ("id", "username"),
        "Instagram page JSON": ("id", "username"),
    },
}

BLOCKED_TITLE = re.compile(
    r"\s*(?:just a moment|attention required|access denied|security check|robot check|captcha|"
    r"verify|log ?in|sign ?in|please wait|pardon our interruption|are you a (?:robot|human))\b",
    re.IGNORECASE,
)
BLOCKED_BODY = re.compile(
    r"tiktok-verify-page|_cf_chl_opt|/orchestrate/chl_page|Incapsula incident ID"
)
BLOCKED_JSON = re.compile(r'"message"\s*:\s*"(?:login|checkpoint|challenge)_required"')

DENIED_EVENTS = (
    "socket.",
    "subprocess.",
    "os.exec",
    "os.fork",
    "os.posix_spawn",
    "os.spawn",
    "os.startfile",
    "os.system",
    "pty.",
)


def deny_side_effects(event, args):
    """Audit hooks cannot be removed, so this covers every later import and call."""
    if event.startswith(DENIED_EVENTS):
        raise PermissionError("offline worker")
    if event == "open" and isinstance(args[2], int):
        if args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT):
            raise PermissionError("read-only worker")


def reply(status, handle=None, native=None):
    return {"status": status, "handle": handle, "native": native}


def read_request(raw):
    if len(raw) > MAX_STDIN:
        raise ValueError("oversized input")
    request = json.loads(raw.decode("utf-8"))
    if type(request) is not dict or request.keys() != FIELDS.keys():
        raise ValueError("unexpected fields")
    if any(type(request[name]) is not kind for name, kind in FIELDS.items()):
        raise ValueError("unexpected field type")
    if request["tool"] not in ("maigret", "socid") or request["site"] not in SITES:
        raise ValueError("unknown tool or site")
    if not 100 <= request["status"] <= 999 or len(request["body"].encode("utf-8")) > MAX_BODY:
        raise ValueError("value out of range")
    return request


def use_pinned_packages():
    """A packaged build ships pins.json and lib/. Development uses the locked .venv."""
    pins_file = HERE / "pins.json"
    if not pins_file.exists():
        return
    pins = json.loads(pins_file.read_text("utf-8"))
    if type(pins) is not dict or pins.keys() != {"maigret", "socid-extractor"}:
        raise ValueError("invalid pins")
    version = f"python{sys.version_info.major}.{sys.version_info.minor}"
    lib = str(HERE / "lib" / version / "site-packages")
    for name, version in pins.items():
        found = [dist.version for dist in metadata.distributions(name=name, path=[lib])]
        if found != [version]:
            raise ValueError("package version differs from its pin")
    outside = [p for p in sys.path if Path(p).name not in ("site-packages", "dist-packages")]
    sys.path[:] = [*outside, lib]


class Page(HTMLParser):
    """Collect the title, the page's own address and its inline scripts."""

    def __init__(self, body):
        super().__init__()
        self.title = None
        self.addresses = []
        self.scripts = []
        self.current = None
        self.feed(body)
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        self.current = tag
        if tag == "title" and self.title is None:
            self.title = ""
        elif tag == "script":
            self.scripts.append([attrs.get("id"), ""])
        elif tag == "link" and (attrs.get("rel") or "").lower() == "canonical":
            self.addresses.append(attrs.get("href"))
        elif tag == "meta" and attrs.get("property") == "og:url":
            self.addresses.append(attrs.get("content"))

    def handle_endtag(self, tag):
        self.current = None

    def handle_data(self, data):
        if self.current == "title":
            self.title += data
        elif self.current == "script":
            self.scripts[-1][1] += data


def dig(value, *keys):
    for key in keys:
        value = value.get(key) if isinstance(value, dict) else None
    return value


def same_handle(value, handle):
    return isinstance(value, str) and value.lower() == handle.lower()


def is_profile(site, handle, body, page):
    """Maigret's rules can match any page, so also require the page to name this account."""
    if site == "github":
        user = json.loads(body)
        return same_handle(dig(user, "login"), handle) and type(dig(user, "id")) is int
    if site == "pinterest":
        address = SITES[site][0].format(handle).rstrip("/")
        found = [(value or "").rstrip("/") for value in page.addresses]
        return bool(found) and all(same_handle(value, address) for value in found)
    if site == "tiktok":
        for name, text in page.scripts:
            if name == "__UNIVERSAL_DATA_FOR_REHYDRATION__":
                detail = dig(json.loads(text), "__DEFAULT_SCOPE__", "webapp.user-detail")
                user = dig(detail, "userInfo", "user")
            elif name == "SIGI_STATE":
                state = json.loads(text)
                user = dig(state, "UserModule", "users", dig(state, "UserPage", "uniqueId"))
            else:
                continue
            return same_handle(dig(user, "uniqueId"), handle) and bool(dig(user, "id"))
        return False
    for _, text in page.scripts:
        _, marker, state = text.partition("__PRELOADED_STATE__ = ")
        if marker:
            state = state.replace('":undefined', '":null').lstrip()
            sites = dig(json.JSONDecoder().raw_decode(state)[0], "sites", "siteByUsername")
            return any(
                same_handle(name, handle) and bool(dig(entry, "site", "id"))
                for name, entry in (sites or {}).items()
            )
    return False


def run_maigret(request, page):
    import maigret
    from maigret.checking import process_site_result
    from maigret.result import MaigretCheckStatus
    from maigret.sites import MaigretDatabase

    site_name, handle, url = request["site"], request["handle"], request["url"]
    name = MAIGRET_SITES[site_name]
    rules = Path(maigret.__file__).with_name("resources") / "data.json"
    rule = json.loads(rules.read_text("utf-8"))["sites"].get(name)
    # Activation would fetch tokens. Engines and other ID types are not used by these sites.
    if not rule or rule.get("disabled") or rule.get("activation") or rule.get("engine"):
        return reply("unsupported")
    site = MaigretDatabase().load_from_json({"sites": {name: rule}}).sites[0]
    probe = (site.url_probe or site.url).format(
        urlMain=site.url_main, urlSubpath=site.url_subpath, username=handle
    )
    if probe != url or site.type != "username" or site.protocol:
        return reply("unsupported")
    if site.regex_check and not re.search(site.regex_check, handle):
        return reply("unsupported")

    logger = logging.getLogger("worker")
    logger.setLevel(logging.CRITICAL)
    info = {"username": handle, "parsing_enabled": False, "url_user": url}
    response = (request["body"], request["status"], None)
    status = process_site_result(response, None, logger, info, site)["status"].status
    if status == MaigretCheckStatus.UNKNOWN:
        return reply("blocked")
    if status == MaigretCheckStatus.CLAIMED and is_profile(
        site_name, handle, request["body"], page
    ):
        return reply("complete", handle)
    return reply("empty")


def run_socid(request):
    from socid_extractor import main as socid

    # Keep only the ID and handle readers, so no other profile field is extracted.
    # Postprocessors are dropped because the Gravatar one sends a request.
    schemes = {}
    for name, (id_field, handle_field) in SOCID_SCHEMES[request["site"]].items():
        scheme = socid.schemes[name]
        read_handle = scheme["fields"][handle_field] if handle_field else lambda x: x.get("login")
        fields = {"native": scheme["fields"][id_field], "handle": read_handle}
        schemes[name] = {**scheme, "fields": fields}
    socid.schemes = schemes
    socid.POSTPROCESSORS = []
    try:
        found = socid.extract(request["body"])
    except TypeError:
        # The library replaces state without a profile by {} and then fails to parse it.
        return reply("empty")
    native = found.get("native", "")
    if same_handle(found.get("handle"), request["handle"]) and re.fullmatch(
        r"[1-9][0-9]{0,31}", native
    ):
        return reply("complete", request["handle"], native)
    return reply("empty")


def handle_request(request):
    site, status, body = request["site"], request["status"], request["body"]
    supported = MAIGRET_SITES if request["tool"] == "maigret" else SOCID_SCHEMES
    template, handle_pattern = SITES[site]
    if site not in supported or not re.fullmatch(handle_pattern, request["handle"]):
        return reply("unsupported")
    if request["url"] != template.format(request["handle"]):
        return reply("unsupported")
    page = None
    # JSON is never an interstitial page, whatever text a profile field contains.
    if body.lstrip().startswith("{"):
        if BLOCKED_JSON.search(body):
            return reply("blocked")
    else:
        page = Page(body)
        if BLOCKED_TITLE.match(page.title or "") or BLOCKED_BODY.search(body):
            return reply("blocked")
    if status in (404, 410):
        return reply("empty")
    if 500 <= status <= 599:
        return reply("failed")
    if status != 200:
        return reply("blocked")
    if not body.strip():
        return reply("empty")
    if page is None and site != "github" and request["tool"] == "maigret":
        return reply("empty")

    use_pinned_packages()
    return run_maigret(request, page) if request["tool"] == "maigret" else run_socid(request)


def main():
    # Keep the real stdout for the reply and discard whatever libraries print.
    output = os.dup(1)
    sink = os.open(os.devnull, os.O_WRONLY)
    os.dup2(sink, 1)
    os.dup2(sink, 2)
    logging.disable(logging.CRITICAL)
    # A hostile body can stall the library regexes. This watchdog works while they hold the
    # GIL. It ends the process with exit code 1 and no reply.
    faulthandler.dump_traceback_later(DEADLINE_SECONDS, exit=True, file=sink)
    sys.addaudithook(deny_side_effects)
    try:
        if len(sys.argv) != 1:
            raise ValueError("arguments are not supported")
        result = handle_request(read_request(sys.stdin.buffer.read(MAX_STDIN + 1)))
    except (Exception, SystemExit):
        result = reply("failed")
    os.write(output, (json.dumps(result) + "\n").encode("utf-8"))


if __name__ == "__main__":
    main()
