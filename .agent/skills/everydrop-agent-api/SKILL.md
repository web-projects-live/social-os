---
name: everydrop-agent-api
description: Call the narrow token-gated everydrop Supabase Edge Function (agent-api) for mail notes, upcoming drops, go-link stats, and Zoolu pace without SQL MCP access.
---

# everydrop Agent API (`agent_api.py`)

Provides `main` and `cron` Hermes profiles with least-privilege access to everydrop operational data via `https://zskqjwwcyczezouglzmi.supabase.co/functions/v1/agent-api`, authenticated with `AGENT_API_TOKEN` from `%USERPROFILE%\.hermes\.env`.

> [!IMPORTANT]
> - `main` and `cron` NEVER receive Supabase SQL MCP access because project `zskqjwwcyczezouglzmi` also hosts private `care_*` and `jo_*` tables.
> - `agent-api` must be deployed by the `build` profile before live calls succeed.
> - Never print, log, or echo `AGENT_API_TOKEN`.

## Supported Actions
- `mail_notes_add` (POST): Insert summarized Disco Presents / JuiceXP email notes into `public.mail_notes`.
  - Payload: `{"items": [{"source": "disco", "msg_id": "...", "received_at": "2026-12-07T11:30:00Z", "kind": "sale|xp|festival|code|other", "summary": "<= 300 chars"}]}`
- `upcoming_drops` (GET): List upcoming Florida EDM drops / `crew_promoted` shows.
  - Optional params: `{"days": 10, "region": "central_fl"}`
- `go_link_stats` (GET): Read `/go/<code>` click counts and conversion stats.
  - Optional params: `{"days": 7, "code": "bio-zoolu"}`
- `zoolu_pace` (GET): Read Zoolu 2027 ticket/tap pace vs weekly targets through Jan 22.
- `health` (GET): Verify `agent-api` reachability and token auth.

## Usage
```powershell
# Check upcoming drops for the next 10 days
python skills/everydrop-agent-api/scripts/agent_api.py --action upcoming_drops --params "{\"days\": 10}"

# Check Zoolu pace (cron Wed 9:47 AM ET)
python skills/everydrop-agent-api/scripts/agent_api.py --action zoolu_pace

# Check /go/ link stats
python skills/everydrop-agent-api/scripts/agent_api.py --action go_link_stats --params "{\"days\": 7}"

# Add a mail note
python skills/everydrop-agent-api/scripts/agent_api.py --action mail_notes_add --method POST --params "{\"items\": [{\"source\": \"disco\", \"msg_id\": \"msg-123\", \"received_at\": \"2026-12-07T11:33:00Z\", \"kind\": \"xp\", \"summary\": \"Disco stage quest reminder.\"}]}"
```
