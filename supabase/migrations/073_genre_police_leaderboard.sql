-- 073: Genre Police leaderboard (Dec 13, 2026, John's ask: "let them change how they want to show").
-- One row per signed-in crew member: best full 10-round challenge score all-time and this month (ET).
-- Each member picks how they show: their crew name, a separate leaderboard name, or hidden
-- ("Anonymous raver"). Written only by the crew Edge Function (service role); read through it too.

create table if not exists public.genre_police_scores (
  user_id uuid primary key references public.crew_profiles(user_id) on delete cascade,
  show_as text not null default 'crew' check (show_as in ('crew', 'custom', 'hidden')),
  board_name text check (board_name is null or char_length(board_name) between 2 and 24),
  best_score int not null default 0 check (best_score between 0 and 10),
  best_streak int not null default 0 check (best_streak between 0 and 10),
  best_at timestamptz,
  month text,                      -- 'YYYY-MM' in Eastern time
  month_score int not null default 0 check (month_score between 0 and 10),
  month_streak int not null default 0 check (month_streak between 0 and 10),
  month_at timestamptz,
  plays int not null default 0,
  last_play_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists genre_police_scores_name_key
  on public.genre_police_scores (lower(board_name)) where board_name is not null;
create index if not exists genre_police_scores_best on public.genre_police_scores (best_score desc, best_streak desc, best_at);
create index if not exists genre_police_scores_month on public.genre_police_scores (month, month_score desc, month_streak desc, month_at);

alter table public.genre_police_scores enable row level security;
revoke all on public.genre_police_scores from anon, authenticated;
