#!/usr/bin/env python3
"""Narrow CLI client for the everydrop agent-api Supabase Edge Function."""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_ENDPOINT = "https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/agent-api"
POST_ACTIONS = {"mail_notes_add"}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Call the everydrop agent-api Edge Function with AGENT_API_TOKEN."
    )
    parser.add_argument(
        "--action",
        required=True,
        help="Action name (e.g. mail_notes_add, upcoming_drops, go_link_stats, zoolu_pace, health)",
    )
    parser.add_argument(
        "--params",
        default="{}",
        help="JSON object string or @path/to/file.json of query params or POST body",
    )
    parser.add_argument(
        "--method",
        choices=["AUTO", "GET", "POST"],
        default="AUTO",
        help="HTTP method (default: POST for mail_notes_add, GET otherwise)",
    )
    parser.add_argument(
        "--endpoint",
        default=os.environ.get("EVERYDROP_AGENT_API_URL", DEFAULT_ENDPOINT),
        help="agent-api Edge Function URL",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=30,
        help="HTTP timeout in seconds (default: 30)",
    )
    return parser.parse_args()


def load_params(raw: str) -> dict:
    text = raw.strip()
    if text.startswith("@"):
        text = Path(text[1:]).read_text(encoding="utf-8")
    if not text:
        return {}
    data = json.loads(text)
    if not isinstance(data, dict):
        raise ValueError("--params must decode to a JSON object.")
    return data


def main() -> int:
    args = parse_args()
    token = os.environ.get("AGENT_API_TOKEN", "").strip()
    if not token:
        print(
            json.dumps(
                {
                    "ok": False,
                    "error": "AGENT_API_TOKEN is not set in the environment.",
                },
                indent=2,
            )
        )
        return 2

    try:
        params = load_params(args.params)
        method = args.method
        if method == "AUTO":
            method = "POST" if args.action in POST_ACTIONS else "GET"

        query = {"action": args.action}
        body_bytes = None
        headers = {
            "Authorization": f"Bearer {token}",
            "x-agent-token": token,
            "Accept": "application/json",
            "User-Agent": "everydrop-hermes-agent-api/1.0",
        }

        if method == "GET":
            for k, v in params.items():
                if v is not None:
                    query[str(k)] = json.dumps(v) if isinstance(v, (dict, list)) else str(v)
        else:
            headers["Content-Type"] = "application/json"
            body_bytes = json.dumps(params).encode("utf-8")

        url = f"{args.endpoint.rstrip('/')}?{urllib.parse.urlencode(query)}"
        req = urllib.request.Request(url, data=body_bytes, headers=headers, method=method)

        with urllib.request.urlopen(req, timeout=args.timeout) as resp:
            raw_resp = resp.read().decode("utf-8", errors="replace")
            try:
                parsed = json.loads(raw_resp)
            except json.JSONDecodeError:
                parsed = raw_resp
            print(
                json.dumps(
                    {
                        "ok": True,
                        "status": resp.status,
                        "action": args.action,
                        "data": parsed,
                    },
                    indent=2,
                    ensure_ascii=False,
                )
            )
            return 0
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        try:
            err_parsed = json.loads(err_body)
        except json.JSONDecodeError:
            err_parsed = err_body
        print(
            json.dumps(
                {
                    "ok": False,
                    "status": exc.code,
                    "action": args.action,
                    "error": err_parsed,
                },
                indent=2,
                ensure_ascii=False,
            )
        )
        return 1
    except Exception as exc:  # noqa: BLE001
        print(
            json.dumps(
                {
                    "ok": False,
                    "action": args.action,
                    "error": str(exc),
                },
                indent=2,
            )
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())
