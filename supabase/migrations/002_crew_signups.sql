-- everydrop crew signups (applied Dec 1, 2026 to the live project as migration "everydrop_crew_signups").
-- Anonymous visitors can INSERT only (listed columns); no SELECT/UPDATE/DELETE. Read via owner/service role.
-- The trigger stamps time, consent wording, IP and user agent, so the browser can't fake them. No texts are sent.
create table public.crew_signups (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  email text not null check (char_length(email) <= 254 and email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  instagram text check (instagram is null or instagram ~ '^@?[A-Za-z0-9._]{1,30}$'),
  genres text[] not null default '{}' check (cardinality(genres) <= 20),
  regions text[] not null default '{}' check (cardinality(regions) <= 20),
  events text check (events is null or char_length(events) <= 500),
  email_consent boolean not null check (email_consent),
  email_consent_text text,
  age_confirmed boolean not null check (age_confirmed),
  sms_consent boolean not null default false,
  phone text check (phone is null or phone ~ '^\+1[2-9][0-9]{9}$'),
  sms_consent_text text,
  sms_consent_at timestamptz,
  source_page text check (source_page is null or char_length(source_page) <= 200),
  ip text,
  user_agent text,
  status text not null default 'active' check (status in ('active','unsubscribed','deleted')),
  constraint phone_needs_sms_consent check ((phone is null and not sms_consent) or (phone is not null and sms_consent))
);
comment on table public.crew_signups is 'everydrop crew signups from everydroplive.com. Anonymous insert-only; read via owner/service role. No texts are sent from here.';

create or replace function public.crew_signups_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
declare h json;
begin
  begin h := current_setting('request.headers', true)::json; exception when others then h := null; end;
  new.id := gen_random_uuid();
  new.created_at := now();
  new.status := 'active';
  new.name := btrim(new.name);
  new.email := lower(btrim(new.email));
  new.instagram := nullif(ltrim(btrim(coalesce(new.instagram,'')),'@'),'');
  new.email_consent_text := 'email-consent-2026-12-01: Email me everydrop show news, meetups and crew updates. Unsubscribe anytime.';
  if new.sms_consent then
    new.sms_consent_text := 'sms-consent-2026-12-01: Yes, text me show alerts from everydrop at this number. Recurring automated marketing texts, up to 8 per month. Consent is not a condition of purchase. Msg and data rates may apply. Reply STOP to opt out, HELP for help.';
    new.sms_consent_at := now();
  else
    new.sms_consent_text := null; new.sms_consent_at := null; new.phone := null;
  end if;
  new.ip := left(split_part(coalesce(h->>'x-forwarded-for', h->>'cf-connecting-ip', ''), ',', 1), 64);
  new.user_agent := left(h->>'user-agent', 300);
  return new;
end $$;
revoke all on function public.crew_signups_stamp() from public, anon, authenticated;

create trigger crew_signups_stamp before insert on public.crew_signups
for each row execute function public.crew_signups_stamp();

alter table public.crew_signups enable row level security;
revoke all on public.crew_signups from anon, authenticated;
grant insert (name, email, instagram, genres, regions, events, email_consent, age_confirmed, sms_consent, phone, source_page)
  on public.crew_signups to anon;

create policy "anon can insert crew signups" on public.crew_signups
  for insert to anon with check (email_consent and age_confirmed);

create index crew_signups_email_idx on public.crew_signups (email);
create index crew_signups_created_idx on public.crew_signups (created_at desc);
