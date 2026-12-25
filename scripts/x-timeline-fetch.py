"""Read a bounded batch of an X profile timeline using a local, owned session."""
import argparse
import asyncio
import json
import re
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from twikit import Client
from x_transaction_compat import apply


def entries(raw):
    result = raw.get("data", {}).get("user", {}).get("result", {})
    timeline = result.get("timeline", {}).get("timeline", {}) or result.get("timeline_v2", {}).get("timeline", {})
    instructions = timeline.get("instructions")
    if not isinstance(instructions, list):
        raise ValueError("timeline_shape")
    rows = []
    cursor = None
    for instruction in instructions:
        for entry in instruction.get("entries", []) + ([instruction["entry"]] if "entry" in instruction else []):
            content = entry.get("content", {})
            if content.get("cursorType") == "Bottom":
                cursor = content.get("value")
            if entry.get("entryId", "").startswith("tweet-"):
                tweet = content.get("itemContent", {}).get("tweet_results", {}).get("result", {})
                tweet = tweet.get("tweet", tweet)
                if tweet.get("rest_id") and tweet.get("legacy"):
                    rows.append({"tweet": tweet, "pinned": instruction.get("type") == "TimelinePinEntry"})
    return rows, cursor if isinstance(cursor, str) else None


async def fetch(args):
    metadata = json.loads(Path(__file__).with_name("x-api-metadata.json").read_text(encoding="utf-8"))
    cookies = json.loads(args.file.read_text(encoding="utf-8-sig"))
    if not all(isinstance(cookies.get(k), str) and cookies[k] for k in ("auth_token", "ct0")):
        raise ValueError("missing_cookies")
    client = Client(language="en-US", timeout=15)
    apply(client)
    client.set_cookies({k: cookies[k] for k in ("auth_token", "ct0")}, clear_cookies=True)
    try:
        async def request(operation, variables):
            op = metadata["OP_" + operation]
            if not re.fullmatch(r"[A-Za-z0-9_-]+/" + operation, op):
                raise ValueError("invalid_metadata")
            result, _ = await client.gql.gql_get("https://x.com/i/api/graphql/" + op, variables, metadata["GQL_FEATURES"], auto_unlock=False)
            if result.get("errors"):
                raise ValueError("graphql_errors")
            return result

        profile = (await request("UserByScreenName", {"screen_name": args.handle, "withSafetyModeUserFields": True})).get("data", {}).get("user", {}).get("result", {})
        user_id = profile.get("rest_id")
        if not isinstance(user_id, str) or not user_id.isdigit():
            raise ValueError("profile_missing")
        rows = []
        next_cursor = args.cursor
        stop = "batch_limit"
        cutoff = datetime.now(timezone.utc) - timedelta(days=args.days)
        page_count = 0
        # Refresh the head while an older batch is pending, then resume its saved cursor.
        cursors = [None] if args.cursor else []
        for index in range(args.max_pages):
            head_only = bool(cursors)
            current = cursors.pop() if head_only else next_cursor
            variables = {"userId": user_id, "count": 20, "includePromotedContent": False, "withQuickPromoteEligibilityTweetFields": False, "withVoice": True}
            if current:
                variables["cursor"] = current
            raw = await request("UserTweetsAndReplies" if args.replies else "UserTweets", variables)
            batch, cursor = entries(raw)
            page_count += 1
            rows.extend(batch)
            if not head_only:
                if cursor and cursor == current:
                    raise ValueError("cursor_stalled")
                dates = []
                unpinned = [row for row in batch if not row["pinned"]]
                for row in unpinned:
                    try:
                        dates.append(parsedate_to_datetime(row["tweet"]["legacy"]["created_at"]))
                    except (KeyError, TypeError, ValueError):
                        pass
                if unpinned and len(dates) == len(unpinned) and all(date < cutoff for date in dates):
                    next_cursor, stop = None, "time_window"
                    break
                if not cursor:
                    next_cursor, stop = None, "platform_end"
                    break
                if not batch:
                    raise ValueError("empty_page_with_cursor")
                next_cursor = cursor
            if index < args.max_pages - 1:
                await asyncio.sleep(2)
        return {"ok": True, "profile": profile, "rows": rows, "nextCursor": next_cursor, "pageCount": page_count, "stopReason": stop}
    finally:
        await client.http.aclose()


async def main(args):
    try:
        result = await asyncio.wait_for(fetch(args), timeout=90)
        print(json.dumps(result, ensure_ascii=True))
        return 0
    except Exception as error:
        kind = type(error).__name__
        known = {"Unauthorized": "session_rejected", "Forbidden": "access_denied", "AccountLocked": "manual_verification_required", "AccountSuspended": "account_unavailable", "TooManyRequests": "rate_limited", "NotFound": "api_changed", "XBootstrapChanged": "api_changed"}
        print(json.dumps({"ok": False, "reason": known.get(kind, "timeline_read_failed")}))
        return 2


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--file", type=Path, required=True)
    parser.add_argument("--handle", required=True)
    parser.add_argument("--cursor", default=None)
    parser.add_argument("--days", type=int, choices=[7, 30, 90, 365], required=True)
    parser.add_argument("--replies", action="store_true")
    parser.add_argument("--max-pages", type=int, choices=[1, 2, 3], default=3)
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9_]{1,15}", args.handle) or (args.cursor and len(args.cursor) > 4096):
        raise SystemExit(2)
    raise SystemExit(asyncio.run(main(args)))
