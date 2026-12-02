-- Instagram relevance: a post counts as an event post only when it has ticket, lineup or
-- afters wording AND a date (caption or flyer OCR). Ticket-only captions with no date (merch,
-- charity, "link in bio") were coming through. drops-collect's igSignals applies the same rule;
-- this trigger enforces it in the database too, so it holds whichever function version runs.
create or replace function public.ig_posts_relevance_needs_date() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.relevant and not ('date' = any(coalesce(new.signals, '{}'::text[]))) then
    new.relevant := false;
  end if;
  return new;
end $$;

drop trigger if exists ig_posts_relevance_needs_date on public.ig_posts;
create trigger ig_posts_relevance_needs_date
  before insert or update of relevant, signals on public.ig_posts
  for each row execute function public.ig_posts_relevance_needs_date();

-- Re-mark the posts already stored.
update public.ig_posts set relevant = false
 where relevant and not ('date' = any(coalesce(signals, '{}'::text[])));
