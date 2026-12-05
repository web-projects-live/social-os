-- 036: low-friction crew join. Email first, then the app, then an optional profile.
--
-- Step 1 (site or app): email plus one consent box. The crew Edge Function (?action=join) inserts the
--   row with the service role, so no raw IP is stored for these rows; name is no longer required.
-- Step 3 (app, skippable): ?action=join_more updates that same row (name, Instagram, areas, sounds,
--   what they want to hear about). The browser holds a random one-time key; only its SHA-256 is
--   stored here, and the key works for 30 days.

alter table public.crew_signups alter column name drop not null;
alter table public.crew_signups
  add column if not exists wants text[] not null default '{}' check (cardinality(wants) <= 10),
  add column if not exists profile_key_hash text,
  add column if not exists profile_done_at timestamptz;
comment on column public.crew_signups.wants is 'What they want to hear about (crew app profile step, optional).';
comment on column public.crew_signups.profile_key_hash is 'sha256 hex of the one-time key the joining browser holds for the optional profile step.';

-- Same stamp as 002, with one change: rows written by the service role (the crew function's quick
-- join) keep the consent wording and user agent the function set and store no IP.
create or replace function public.crew_signups_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
declare h json; svc boolean;
begin
  begin h := current_setting('request.headers', true)::json; exception when others then h := null; end;
  svc := coalesce(current_setting('request.jwt.claims', true)::json->>'role', '') = 'service_role';
  new.id := gen_random_uuid();
  new.created_at := now();
  new.status := 'active';
  new.name := nullif(btrim(coalesce(new.name, '')), '');
  new.email := lower(btrim(new.email));
  new.instagram := nullif(ltrim(btrim(coalesce(new.instagram,'')),'@'),'');
  if not svc or new.email_consent_text is null then
    new.email_consent_text := 'email-consent-2026-12-01: Email me everydrop show news, meetups and crew updates. Unsubscribe anytime.';
  end if;
  if new.sms_consent then
    new.sms_consent_text := 'sms-consent-2026-12-01: Yes, text me show alerts from everydrop at this number. Recurring automated marketing texts, up to 8 per month. Consent is not a condition of purchase. Msg and data rates may apply. Reply STOP to opt out, HELP for help.';
    new.sms_consent_at := now();
  else
    new.sms_consent_text := null; new.sms_consent_at := null; new.phone := null;
  end if;
  if svc then
    new.ip := null;
    new.user_agent := left(new.user_agent, 300);
  else
    new.ip := left(split_part(coalesce(h->>'x-forwarded-for', h->>'cf-connecting-ip', ''), ',', 1), 64);
    new.user_agent := left(h->>'user-agent', 300);
    new.profile_key_hash := null;
  end if;
  return new;
end $$;
revoke all on function public.crew_signups_stamp() from public, anon, authenticated;
