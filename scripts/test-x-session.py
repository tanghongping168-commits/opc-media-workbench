"""Validate a locally supplied X session without printing credentials."""

import argparse
import asyncio
import json
import importlib.util
import re
import traceback
from pathlib import Path


def report(ok, reason, **details):
    print(json.dumps({"ok": ok, "reason": reason, **details}, ensure_ascii=False))
    return 0 if ok else 2


async def check(path, validate_only=False, handle="sunyuchentron"):
    try:
        if path.stat().st_size > 65536:
            return report(False, "cookie_file_too_large")
        raw = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        return report(False, "cookie_file_missing")
    except (OSError, ValueError, UnicodeError):
        return report(False, "cookie_file_invalid")
    if not isinstance(raw, dict):
        return report(False, "cookie_file_must_be_object")
    required = ("auth_token", "ct0")
    missing = [name for name in required if not isinstance(raw.get(name), str) or not raw[name].strip()]
    if missing:
        return report(False, "missing_login_cookies", missing=missing, networkRequested=False)
    cookies = {name: raw[name].strip() for name in required}
    if any(len(value) > 4096 or any(char in value for char in "\r\n;\x00") for value in cookies.values()):
        return report(False, "invalid_cookie_value", networkRequested=False)
    if validate_only:
        return report(True, "required_cookie_fields_present", networkRequested=False)
    if not re.fullmatch(r"[A-Za-z0-9_]{1,15}", handle):
        return report(False, "invalid_handle", networkRequested=False)

    try:
        spec = importlib.util.spec_from_file_location("x_timeline_fetch", Path(__file__).with_name("x-timeline-fetch.py"))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    except ImportError:
        return report(False, "twikit_runtime_missing")
    try:
        # Verify the actual requested read path. Legacy account/settings now returns 404.
        args = argparse.Namespace(file=path, handle=handle, days=30, cursor=None, replies=False, max_pages=1)
        result = await asyncio.wait_for(module.fetch(args), timeout=40)
        return report(True, "timeline_read_succeeded", returnedPosts=len(result["rows"]), fullHistory=False)
    except Exception as error:
        category = type(error).__name__
        reasons = {
            "Unauthorized": "session_rejected",
            "Forbidden": "access_denied",
            "AccountLocked": "manual_verification_required",
            "AccountSuspended": "account_unavailable",
            "TooManyRequests": "rate_limited",
            "TimeoutError": "request_timed_out",
            "ReadTimeout": "request_timed_out",
            "ConnectTimeout": "request_timed_out",
            "ConnectError": "network_unavailable",
            "XBootstrapChanged": "x_page_format_unsupported",
            "NotFound": "verification_endpoint_unavailable",
        }
        # Exception messages/response bodies can contain private data; never print them.
        frames = traceback.extract_tb(error.__traceback__)
        site = {"file": Path(frames[-1].filename).name, "function": frames[-1].name, "line": frames[-1].lineno} if frames else None
        return report(False, reasons.get(category, "session_check_failed"), errorType=category, failureSite=site)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--file", type=Path, default=Path(__file__).resolve().parents[1] / ".local" / "x-cookies.json")
    parser.add_argument("--validate-only", action="store_true")
    parser.add_argument("--handle", default="sunyuchentron")
    args = parser.parse_args()
    raise SystemExit(asyncio.run(check(args.file, args.validate_only, args.handle)))
