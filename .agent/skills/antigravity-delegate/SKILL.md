---
name: antigravity-delegate
description: Delegate heavy coding, multi-file refactors, or browser/SDK tasks from Hermes to the official local Antigravity CLI (agy.exe) without OAuth token extraction.
---

# Antigravity Delegate (`agy_delegate.py`)

Clean, zero-OAuth subprocess bridge allowing Hermes (on OpenRouter) to delegate heavy engineering or Antigravity-native tasks to Google's official Antigravity CLI (`C:\Users\Joel\AppData\Local\agy\bin\agy.exe`).

> [!CAUTION]
> - **NEVER** install `hermes-antigravity-oauth` or extract Google OAuth tokens into Hermes.
> - **NEVER** overwrite `C:\Users\Joel\.gemini\antigravity-cli\settings.json` from this skill.

## Auth Modes
1. **`local-cli` (default):** Invokes the unmodified official `agy.exe -p "<prompt>" --model <flash|pro> --output-format json` binary as an external subprocess. Antigravity runs inside its own official harness using the user's existing local Antigravity session. Zero OAuth tokens touch Hermes.
2. **`apikey`:** Pure API-key headless mode. Requires `GEMINI_API_KEY` in the environment and verifies that `C:\Users\Joel\.gemini\antigravity-cli\settings.json` has `"modelProvider": "gemini"` before running.

## Usage
```powershell
python skills/antigravity-delegate/scripts/agy_delegate.py --model flash --auth-mode local-cli --prompt "Inspect social-os/sms-launch and report any missing site.config.json keys."
```

For complex architecture/code tasks in `build` profile:
```powershell
python skills/antigravity-delegate/scripts/agy_delegate.py --model pro --auth-mode local-cli --cwd "C:\Users\Joel\Documents\everydroplive gemini\social-os" --prompt "..."
```

## Rules When Delegating
- Default to `--model flash` for lookups, audits, and straightforward edits; use `--model pro` only for complex multi-file engineering.
- Always pass an explicit `--cwd` scoped to the target repo (typically `C:\Users\Joel\Documents\everydroplive gemini\social-os`).
- Never pass secrets or legal PII in the `--prompt` string.
- Never let a delegated `agy` task modify `care_*` / `jo_*` Supabase tables or push to GitHub without John's explicit approval.
