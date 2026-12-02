#!/usr/bin/env bash
# Flyer OCR for the everydrop drop tracker (run by .github/workflows/drops.yml).
# Asks drops-collect for Instagram flyers whose caption left out the date, tickets or lineup,
# reads each image with Tesseract and sends the text back. This repo is public, so the log
# shows counts only: no image addresses, no text.
set -euo pipefail
: "${FN_URL:?}" "${SUPABASE_ANON_KEY:?}"
if [ -z "${IG_ACCESS_TOKEN:-}" ]; then echo "flyer OCR: no Instagram token, skipped"; exit 0; fi

call() { # call <mode> [json-body]
  curl -fsS --max-time 60 -X POST "$FN_URL?mode=$1" \
    -H "Authorization: Bearer $SUPABASE_ANON_KEY" -H "Content-Type: application/json" \
    -H "x-ig-token: $IG_ACCESS_TOKEN" -d "$2"
}

queue=$(call ocr_queue '{}')
n=$(jq '.items | length' <<<"$queue")
if [ "$n" -eq 0 ]; then echo "flyer OCR: nothing queued"; exit 0; fi

sudo apt-get install -y -qq tesseract-ocr imagemagick >/dev/null 2>&1
work=$(mktemp -d)
results='[]'
for i in $(seq 0 $((n - 1))); do
  id=$(jq -r ".items[$i].media_id" <<<"$queue")
  url=$(jq -r ".items[$i].media_url" <<<"$queue")
  text=""
  if curl -fsSL --max-time 25 --max-filesize 12000000 -o "$work/img" "$url" 2>/dev/null; then
    # Two passes: light text on dark flyers reads better inverted.
    convert "$work/img[0]" -colorspace Gray -resize 200% -normalize "$work/a.png" 2>/dev/null || true
    convert "$work/a.png" -negate "$work/b.png" 2>/dev/null || true
    for v in a b; do
      [ -s "$work/$v.png" ] && text+=$'\n'"$(tesseract "$work/$v.png" - --psm 11 -l eng 2>/dev/null || true)"
    done
    # Drop repeated lines from the two passes.
    text=$(awk 'NF && !seen[$0]++' <<<"$text")
  fi
  results=$(jq --arg id "$id" --arg t "$text" '. + [{media_id: $id, text: (if $t == "" then null else $t end)}]' <<<"$results")
  rm -f "$work"/img "$work"/a.png "$work"/b.png
done
call ocr_result "$(jq -c '{results: .}' <<<"$results")" | jq -c '{done, failed, now_relevant}'
