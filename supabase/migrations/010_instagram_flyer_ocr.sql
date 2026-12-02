-- Flyer OCR for Instagram posts. Lineups for afters often live only in the flyer image, so a post
-- whose caption lacks a date, ticket wording or lineup gets queued; a GitHub Actions job runs
-- Tesseract on the image and sends the text back. Posts with a complete caption are skipped.
alter table public.ig_posts
  add column if not exists media_type text,
  add column if not exists ocr_status text not null default 'skip', -- skip | needed | done | failed
  add column if not exists ocr_text   text,                         -- trimmed to 1500 chars
  add column if not exists ocr_at     timestamptz;
create index if not exists ig_posts_ocr_needed on public.ig_posts (ocr_status) where ocr_status = 'needed';
-- The flyer's CDN address from the Graph API (it expires after some days; OCR runs within the hour).
alter table public.ig_posts add column if not exists media_url text;
