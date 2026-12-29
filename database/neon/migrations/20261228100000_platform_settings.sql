-- Settings that staff change in the dashboard instead of in a deployment.
-- Each save keeps the earlier value, who changed it and why.
create table if not exists app_private.platform_settings (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{2,60}$'),
  value jsonb not null check (octet_length(value::text) <= 60000),
  revision integer not null default 1 check (revision > 0),
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create table if not exists app_private.platform_setting_history (
  id bigint generated always as identity primary key,
  key text not null,
  value jsonb not null,
  revision integer not null,
  changed_by uuid references public.users(id) on delete set null,
  reason text not null check (char_length(btrim(reason)) between 3 and 600),
  changed_at timestamptz not null default now(),
  unique (key, revision)
);

/* One transaction per save. A stale screen cannot overwrite a newer value. */
create or replace function app_private.save_platform_setting(
  p_actor uuid, p_key text, p_value jsonb, p_revision integer, p_reason text
) returns integer language plpgsql set search_path = pg_catalog, public, app_private as $$
declare saved integer;
begin
  if p_revision = 0 then
    insert into app_private.platform_settings(key, value, updated_by) values (p_key, p_value, p_actor)
      on conflict (key) do nothing returning revision into saved;
  else
    update app_private.platform_settings set value = p_value, revision = revision + 1, updated_by = p_actor, updated_at = now()
      where key = p_key and revision = p_revision returning revision into saved;
  end if;
  if saved is null then return null; end if;
  insert into app_private.platform_setting_history(key, value, revision, changed_by, reason) values (p_key, p_value, saved, p_actor, p_reason);
  insert into app_private.audit_events(actor_user_id, action, target_type, target_id, outcome, metadata)
    values (p_actor, 'platform.setting.saved', 'platform_setting', p_key, 'succeeded', jsonb_build_object('revision', saved, 'reason', p_reason));
  return saved;
end; $$;
