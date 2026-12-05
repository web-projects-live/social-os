-- 043: crew signup SMS consent record, matching the new wording on wonderland.html.
-- Apply only when the site update with that wording is live, so the stored consent matches what people saw.
create or replace function public.crew_signups_stamp()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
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
    new.sms_consent_text := 'sms-consent-2026-12-05: Yes, text me show alerts from everydrop at this number. Recurring automated marketing texts. Msg frequency varies based on your alert preferences. Consent is not a condition of purchase. Msg and data rates may apply. Reply STOP to opt out, HELP for help.';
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
end $function$;
