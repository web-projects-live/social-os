#!/usr/bin/env python3
"""Zero-OAuth subprocess bridge from Hermes to the official Antigravity CLI (agy.exe)."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

DEFAULT_AGY_BIN = r"C:\Users\Joel\AppData\Local\agy\bin\agy.exe"
DEFAULT_SETTINGS_PATH = r"C:\Users\Joel\.gemini\antigravity-cli\settings.json"
DEFAULT_CWD = r"C:\Users\Joel\Documents\everydroplive gemini\social-os"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Delegate a prompt to the official local Antigravity CLI (agy.exe)."
    )
    parser.add_argument("positional_prompt", nargs="?", help="Prompt text (optional if --prompt or --prompt-file is used)")
    parser.add_argument("--prompt", "-p", help="Prompt text to pass to agy.exe")
    parser.add_argument("--prompt-file", help="Path to a UTF-8 file containing the prompt")
    parser.add_argument(
        "--model",
        choices=["flash", "pro"],
        default="flash",
        help="Antigravity model tier (default: flash)",
    )
    parser.add_argument(
        "--auth-mode",
        choices=["local-cli", "apikey"],
        default="local-cli",
        help="local-cli uses official agy.exe session; apikey requires GEMINI_API_KEY and modelProvider=gemini",
    )
    parser.add_argument(
        "--cwd",
        default=DEFAULT_CWD,
        help="Working directory for agy.exe (default: social-os workspace)",
    )
    parser.add_argument(
        "--agy-bin",
        default=os.environ.get("AGY_BIN", DEFAULT_AGY_BIN),
        help="Path to agy.exe",
    )
    parser.add_argument(
        "--settings-path",
        default=DEFAULT_SETTINGS_PATH,
        help="Path to antigravity-cli settings.json (checked in apikey mode)",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=300,
        help="Subprocess timeout in seconds (default: 300)",
    )
    parser.add_argument(
        "--raw",
        action="store_true",
        help="Print raw stdout from agy.exe instead of normalized JSON",
    )
    return parser.parse_args()


def resolve_prompt(args: argparse.Namespace) -> str:
    if args.prompt_file:
        return Path(args.prompt_file).read_text(encoding="utf-8").strip()
    if args.prompt:
        return args.prompt.strip()
    if args.positional_prompt:
        if args.positional_prompt == "-":
            return sys.stdin.read().strip()
        return args.positional_prompt.strip()
    if not sys.stdin.isatty():
        return sys.stdin.read().strip()
    raise ValueError("A prompt is required via --prompt, --prompt-file, positional argument, or stdin.")


def validate_apikey_mode(settings_path: str) -> None:
    if not os.environ.get("GEMINI_API_KEY", "").strip():
        raise RuntimeError("auth-mode=apikey requires GEMINI_API_KEY to be set in the environment.")
    p = Path(settings_path)
    if not p.exists():
        raise RuntimeError(f"Antigravity settings file not found: {settings_path}")
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"Invalid JSON in {settings_path}: {exc}") from exc
    if data.get("modelProvider") != "gemini":
        raise RuntimeError(
            f'auth-mode=apikey requires "modelProvider": "gemini" in {settings_path} '
            f'(currently {data.get("modelProvider")!r}).'
        )


def main() -> int:
    args = parse_args()
    try:
        prompt = resolve_prompt(args)
        if not prompt:
            raise ValueError("Prompt cannot be empty.")

        agy_bin = Path(args.agy_bin)
        if not agy_bin.exists():
            raise FileNotFoundError(f"agy.exe not found at: {agy_bin}")

        cwd = Path(args.cwd)
        if not cwd.exists():
            cwd = Path.cwd()

        env = os.environ.copy()
        if args.auth_mode == "apikey":
            validate_apikey_mode(args.settings_path)
        else:
            # Ensure local-cli mode never accidentally mixes in stale OAuth env overrides
            env.pop("HERMES_ANTIGRAVITY_OAUTH", None)

        cmd = [
            str(agy_bin),
            "-p",
            prompt,
            "--model",
            args.model,
            "--output-format",
            "json",
        ]
        proc = subprocess.run(
            cmd,
            cwd=str(cwd),
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=args.timeout,
        )

        if args.raw:
            if proc.stdout:
                sys.stdout.write(proc.stdout)
            if proc.stderr:
                sys.stderr.write(proc.stderr)
            return proc.returncode

        parsed_output = None
        stdout_trimmed = (proc.stdout or "").strip()
        if stdout_trimmed:
            try:
                parsed_output = json.loads(stdout_trimmed)
            except json.JSONDecodeError:
                parsed_output = None

        payload = {
            "ok": proc.returncode == 0,
            "returncode": proc.returncode,
            "auth_mode": args.auth_mode,
            "model": args.model,
            "cwd": str(cwd),
            "result": parsed_output if parsed_output is not None else stdout_trimmed,
            "stderr": (proc.stderr or "").strip() or None,
        }
        print(json.dumps(payload, indent=2, ensure_ascii=False))
        return 0 if proc.returncode == 0 else proc.returncode
    except Exception as exc:  # noqa: BLE001
        print(
            json.dumps(
                {
                    "ok": False,
                    "error": str(exc),
                    "auth_mode": args.auth_mode,
                    "model": args.model,
                },
                indent=2,
            )
        )
        return 1


if __name__ == "__main__":
    sys.exit(main())
