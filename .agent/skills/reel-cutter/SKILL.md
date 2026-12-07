---
name: reel-cutter
description: Cut and assemble 1080x1920 vertical reels using private-archive/promo build scripts, synth.py, and C:\ffmpeg\bin\ffmpeg.exe. Always propose overlay text and caption before cutting.
---

# Reel Cutter (`everydrop`)

Wraps John's existing Python + FFmpeg vertical reel pipeline in `private-archive/promo/*/build.py` and `private-archive/promo/reel2/synth.py` using `C:\ffmpeg\bin\ffmpeg.exe`.

> [!CAUTION]
> **MANDATORY PRE-CUT RULES:**
> 1. **Propose overlay text and caption FIRST** — show John the exact on-screen overlay lines, timestamps, audio plan, and post caption, and **wait for his OK before cutting**.
> 2. **No commercial tracks baked in** — NEVER bake copyrighted commercial music into the `.mp4` file. Use original synthesized audio (`synth.py`), verified royalty-free audio, TikTok `add_music`, or IG `instagram_search_audio` on profile `30385`.
> 3. **No Coverr / fake stock footage** — everydrop reels use real crowd clips or flyers/cards from `private-archive/promo/`.

## Existing Templates & Scripts (`private-archive/promo/`)
- `private-archive/promo/jaenga/build.py` — Beat-punched zoom + flash cuts + fade-in/out `drawtext` overlays (great for single-clip DJ drop highlights).
- `private-archive/promo/three-pux/build.py` — High-energy club clip with timed text pops and bottom `@everydrop` safe-zone tag (`y=1530` above IG side icons).
- `private-archive/promo/reel2/build.py` + `synth.py` — Multi-segment photo/poster/clip + `seg_end` CTA end-card + original procedural synth/drum audio (`124 BPM` house/tech-house generator in `synth.py`).
- `private-archive/promo/miser/build.py` — Split-screen / stacked GIF + blurred-cover `blurfit` + Pillow emoji/stroke overlay renderer (`render_lines`) + audio mux.

## Windows Adaptation Checklist
The archived `build.py` scripts were originally written in a Linux sandbox and reference:
- `ffmpeg` on `PATH` -> ensure `C:\ffmpeg\bin` is on `PATH` or call `C:\ffmpeg\bin\ffmpeg.exe` explicitly.
- `/mnt/project-files/...` paths -> remap to `C:\Users\Joel\Documents\everydroplive gemini\private-archive\...`.
- `/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf` -> remap to a Windows font path (e.g., `C\\:/Windows/Fonts/arialbd.ttf` or an installed Inter `.otf`/`.ttf` font with escaped colon for FFmpeg `drawtext`).

## Standard Encoding Targets (1080x1920, 30 fps)
- Video: `libx264`, `-pix_fmt yuv420p`, `-r 30`, `-movflags +faststart`, `-crf 18..23`
- Audio: `loudnorm=I=-14:TP=-1.5:LRA=11`, `aac`, `-b:a 192k`, `-ar 48000`
- Safe zone: Keep CTA/brand watermark around `y=1530` and text centered above `y=1450` so IG/TikTok UI overlays do not cover text.

## Delivery Flow
1. Propose overlay text + caption + target profiles + `/go/` CTA link to John and get approval.
2. Cut the reel locally using `C:\ffmpeg\bin\ffmpeg.exe` (via adapted `build.py` / `synth.py`).
3. Upload to RobinReach via `media_direct_upload_create` -> PUT bytes -> `media_direct_upload_finalize` (or `media_upload_from_chat`).
4. Call `posts_validate` first, then `posts_create` with `post_status: "draft"`. (Attach IG audio via `instagram_search_audio` for `30385` only if `30385` is unlocked.)
