-- Keep private support text out of push payloads. The existing dispatcher resolves
-- the ticket link by joining on dedupe_key and applies recipient device preferences.
begin;
create or replace function app_private.queue_support_reply_push()
returns trigger language plpgsql as $$
begin
  if exists (
    select 1 from public.support_request_messages m
    join public.support_requests s on s.id = m.request_id
    where m.id = substring(new.dedupe_key from 15)::uuid and m.author_role = 'STAFF'
      and new.path = '/support?request=' || m.request_id::text
      and s.user_id = new.user_id and s.institution_id is not distinct from new.institution_id
  ) then
    insert into app_private.notification_outbox(user_id, channel, subject, body, dedupe_key)
    values (new.user_id, 'PUSH', 'Support replied', 'Open your ticket to read the reply.', new.dedupe_key)
    on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$$;
drop trigger if exists queue_support_reply on public.in_app_notifications;
create trigger queue_support_reply after insert on public.in_app_notifications
for each row when (new.dedupe_key ~ '^support-reply:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
execute function app_private.queue_support_reply_push();
commit;
