-- 035: Explicitly revoke anon and authenticated privileges on internal config tables.
-- Idempotent so re-running or running when a config table does not exist yet is safe.

do $$
begin
  if to_regclass('public.notif_config') is not null then
    revoke all on table public.notif_config from anon, authenticated;
  end if;

  if to_regclass('public.app_push_config') is not null then
    revoke all on table public.app_push_config from anon, authenticated;
  end if;

  if to_regclass('public.rr_webhook_config') is not null then
    revoke all on table public.rr_webhook_config from anon, authenticated;
  end if;

  if to_regclass('public.crew_app_config') is not null then
    revoke all on table public.crew_app_config from anon, authenticated;
  end if;

  if to_regclass('public.radiate_config') is not null then
    revoke all on table public.radiate_config from anon, authenticated;
  end if;
end $$;
