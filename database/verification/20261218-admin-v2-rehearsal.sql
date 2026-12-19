-- Rollback-only rehearsal for 20261218120000_admin_v2_calendar_support_milestones.sql.
-- Run on a Neon branch (or a local copy of the schema) AFTER applying the migration:
--   psql "$BRANCH_URL" -v ON_ERROR_STOP=1 -f database/verification/20261218-admin-v2-rehearsal.sql
-- Every row below is synthetic and the whole script ends in ROLLBACK.
begin;

create temporary table rehearsal_ids(name text primary key, id uuid not null);
insert into rehearsal_ids values
  ('uniben', gen_random_uuid()), ('unilag', gen_random_uuid()),
  ('student_a', gen_random_uuid()), ('student_b', gen_random_uuid()), ('student_c', gen_random_uuid()),
  ('staff', gen_random_uuid()), ('staff_unilag', gen_random_uuid()), ('viewer_uniben', gen_random_uuid());
create function pg_temp.rid(p text) returns uuid language sql as $$ select id from rehearsal_ids where name = p $$;

insert into public.universities(id, name, slug, updated_at) values
  (pg_temp.rid('uniben'), 'Rehearsal University of Benin', 'rehearsal-uniben-' || left(pg_temp.rid('uniben')::text, 8), now()),
  (pg_temp.rid('unilag'), 'Rehearsal University of Lagos', 'rehearsal-unilag-' || left(pg_temp.rid('unilag')::text, 8), now());
insert into public.users(id, email, password_hash, updated_at)
  select id, name || '-' || left(id::text, 8) || '@example.invalid', 'not-a-password', now() from rehearsal_ids where name in ('student_a', 'student_b', 'student_c', 'staff', 'staff_unilag', 'viewer_uniben');
-- Support staff on two campuses, plus a UNIBEN viewer without reply access.
insert into app_private.staff_access(user_id, permissions, university_ids, all_universities, updated_by) values
  (pg_temp.rid('staff'), array['support.view', 'support.manage'], array[pg_temp.rid('uniben')], false, pg_temp.rid('staff')),
  (pg_temp.rid('staff_unilag'), array['support.view', 'support.manage'], array[pg_temp.rid('unilag')], false, pg_temp.rid('staff')),
  (pg_temp.rid('viewer_uniben'), array['support.view'], array[pg_temp.rid('uniben')], false, pg_temp.rid('staff'));
insert into public.profiles(id, user_id, username, display_name, university_id, updated_at) values
  (gen_random_uuid(), pg_temp.rid('student_a'), 'rehearsal_a_' || left(pg_temp.rid('student_a')::text, 6), 'Student A', pg_temp.rid('uniben'), now()),
  (gen_random_uuid(), pg_temp.rid('student_b'), 'rehearsal_b_' || left(pg_temp.rid('student_b')::text, 6), 'Student B', pg_temp.rid('uniben'), now()),
  (gen_random_uuid(), pg_temp.rid('student_c'), 'rehearsal_c_' || left(pg_temp.rid('student_c')::text, 6), 'Student C', pg_temp.rid('unilag'), now());

-- Two UNIBEN students with different personal timetables / calendars.
insert into public.calendar_imports(user_id, request_id, request_hash) values
  (pg_temp.rid('student_a'), pg_temp.rid('student_a'), 'a'), (pg_temp.rid('student_b'), pg_temp.rid('student_b'), 'b');
insert into public.student_calendar_events(user_id, institution_id, title, starts_on, ends_on, import_id, row_number) values
  (pg_temp.rid('student_a'), pg_temp.rid('uniben'), 'A: GST 111 test', '2027-01-20', '2027-01-20', pg_temp.rid('student_a'), 0),
  (pg_temp.rid('student_b'), pg_temp.rid('uniben'), 'B: Lab practical', '2027-02-03', '2027-02-04', pg_temp.rid('student_b'), 0),
  (pg_temp.rid('student_b'), pg_temp.rid('uniben'), 'B: Field trip', '2027-03-10', '2027-03-10', pg_temp.rid('student_b'), 1);
create temporary table personal_before as
  select user_id, md5(string_agg(id::text || title || starts_on || ends_on, ',' order by id)) fingerprint, count(*) n
  from public.student_calendar_events where user_id in (pg_temp.rid('student_a'), pg_temp.rid('student_b')) group by user_id;

-- 1. A draft with an unresolved flag cannot be published.
insert into app_private.official_calendar_drafts(id, institution_id, title, academic_session, extraction_provider, items, created_by, updated_by)
values (gen_random_uuid(), pg_temp.rid('uniben'), 'Rehearsal 2026/2027 calendar', '2026/2027', 'FIXTURE',
  '[{"key":"r1","title":"Registration","startsOn":"2027-01-11","endsOn":"2027-01-22","semester":"First semester","category":"REGISTRATION","flags":[],"excluded":false,"reviewed":false},
    {"key":"r2","title":"Matriculation","startsOn":null,"endsOn":null,"semester":"First semester","category":"CEREMONY","flags":["MISSING_DATE"],"excluded":false,"reviewed":false},
    {"key":"r3","title":"First Semester Examinations","startsOn":"2027-05-03","endsOn":"2027-05-21","semester":"First semester","category":"EXAMINATIONS","flags":[],"excluded":false,"reviewed":false}]',
  pg_temp.rid('staff'), pg_temp.rid('staff'));
insert into rehearsal_ids select 'draft1', id from app_private.official_calendar_drafts where institution_id = pg_temp.rid('uniben');
do $$ begin
  perform app_private.publish_official_calendar(pg_temp.rid('staff'), pg_temp.rid('draft1'), 1, 'should fail');
  raise exception 'REHEARSAL: flagged draft was published';
exception when others then
  if sqlerrm <> 'CALENDAR_DRAFT_INCOMPLETE' then raise; end if;
end $$;

-- 2. Staff resolves the row (excluding it), then a stale revision is rejected.
update app_private.official_calendar_drafts set items = jsonb_set(items, '{1,excluded}', 'true'), revision = revision + 1 where id = pg_temp.rid('draft1');
do $$ begin
  perform app_private.publish_official_calendar(pg_temp.rid('staff'), pg_temp.rid('draft1'), 1, 'stale');
  raise exception 'REHEARSAL: stale revision was published';
exception when others then
  if sqlerrm <> 'CALENDAR_DRAFT_CONFLICT' then raise; end if;
end $$;
select version_number from app_private.publish_official_calendar(pg_temp.rid('staff'), pg_temp.rid('draft1'), 2, 'First publication');

-- 3. Both UNIBEN students see the same official dates; the UNILAG student sees none.
do $$
declare a jsonb; b jsonb; c integer; cur record;
begin
  select v.items into a from public.official_calendar_versions v join public.profiles p on p.university_id = v.institution_id where p.user_id = pg_temp.rid('student_a') and v.superseded_at is null;
  select v.items into b from public.official_calendar_versions v join public.profiles p on p.university_id = v.institution_id where p.user_id = pg_temp.rid('student_b') and v.superseded_at is null;
  select count(*) into c from public.official_calendar_versions v join public.profiles p on p.university_id = v.institution_id where p.user_id = pg_temp.rid('student_c');
  if a is null or a <> b then raise exception 'REHEARSAL: UNIBEN students saw different official calendars'; end if;
  if jsonb_array_length(a) <> 2 then raise exception 'REHEARSAL: excluded row was published (% rows)', jsonb_array_length(a); end if;
  if c <> 0 then raise exception 'REHEARSAL: another university saw UNIBEN dates'; end if;
  select * into cur from public.official_calendar_versions where institution_id = pg_temp.rid('uniben') and superseded_at is null;
  if cur.published_by <> pg_temp.rid('staff') or cur.published_at is null then raise exception 'REHEARSAL: publisher not recorded'; end if;
end $$;

-- 4. Publishing never touches personal schedules.
do $$ begin
  if exists (
    select 1 from personal_before p full join (
      select user_id, md5(string_agg(id::text || title || starts_on || ends_on, ',' order by id)) fingerprint, count(*) n
      from public.student_calendar_events where user_id in (pg_temp.rid('student_a'), pg_temp.rid('student_b')) group by user_id
    ) now_rows using (user_id) where p.fingerprint is distinct from now_rows.fingerprint or p.n is distinct from now_rows.n)
  then raise exception 'REHEARSAL: personal calendars changed during publication'; end if;
end $$;

-- 5. A bad second publication is corrected by restoring version 1; history is retained.
insert into app_private.official_calendar_drafts(id, institution_id, title, academic_session, extraction_provider, items, created_by, updated_by)
values (gen_random_uuid(), pg_temp.rid('uniben'), 'Wrong calendar', '2026/2027', 'MANUAL',
  '[{"key":"m1","title":"Wrong exams","startsOn":"2027-02-01","endsOn":"2027-02-02","flags":[],"excluded":false,"reviewed":false}]', pg_temp.rid('staff'), pg_temp.rid('staff'));
insert into rehearsal_ids select 'draft2', id from app_private.official_calendar_drafts where title = 'Wrong calendar' and institution_id = pg_temp.rid('uniben');
select version_number from app_private.publish_official_calendar(pg_temp.rid('staff'), pg_temp.rid('draft2'), 1, 'Second publication');
select version_number from app_private.restore_official_calendar_version(pg_temp.rid('staff'),
  (select id from public.official_calendar_versions where institution_id = pg_temp.rid('uniben') and version_number = 1), 'Version 2 had the wrong exam dates');
do $$
declare current_v record; total integer; audits integer;
begin
  select * into current_v from public.official_calendar_versions where institution_id = pg_temp.rid('uniben') and superseded_at is null;
  select count(*) into total from public.official_calendar_versions where institution_id = pg_temp.rid('uniben');
  select count(*) into audits from app_private.audit_events where university_id = pg_temp.rid('uniben') and action in ('calendar.official.published', 'calendar.official.restored');
  if current_v.version_number <> 3 or current_v.items <> (select items from public.official_calendar_versions where institution_id = pg_temp.rid('uniben') and version_number = 1) then raise exception 'REHEARSAL: restore did not republish version 1'; end if;
  if total <> 3 then raise exception 'REHEARSAL: earlier versions were not retained'; end if;
  if audits <> 3 then raise exception 'REHEARSAL: expected 3 calendar audit events, saw %', audits; end if;
end $$;

-- Existing APK compatibility: a changed date keeps its ID and updates its
-- linked alarm; another campus sees no shared rows.
do $$
declare old_id uuid; alarm_id uuid; draft_id uuid; visible_start date; n integer;
begin
  select id into strict old_id from app_private.calendar_for_student(pg_temp.rid('student_a'),pg_temp.rid('uniben')) where shared and title='Registration';
  insert into public.student_alarms(user_id,institution_id,label,time,fires_at,institution_calendar_id,enabled)
  values(pg_temp.rid('student_a'),pg_temp.rid('uniben'),'Registration','08:00','2027-01-11 07:00+00',old_id,false) returning id into alarm_id;
  insert into app_private.official_calendar_drafts(institution_id,title,academic_session,extraction_provider,items,created_by,updated_by)
  select institution_id,'Adjusted rehearsal calendar',academic_session,'MANUAL',
    (select jsonb_agg(case when value->>'title'='Registration' then jsonb_set(value,'{startsOn}','"2027-01-13"') else value end) from jsonb_array_elements(items)),
    pg_temp.rid('staff'),pg_temp.rid('staff')
  from public.official_calendar_versions where institution_id=pg_temp.rid('uniben') and superseded_at is null returning id into draft_id;
  perform app_private.publish_official_calendar(pg_temp.rid('staff'),draft_id,1,'Date correction');
  select starts_on into strict visible_start from app_private.calendar_for_student(pg_temp.rid('student_b'),pg_temp.rid('uniben')) where shared and id=old_id;
  if visible_start <> '2027-01-13' then raise exception 'REHEARSAL: existing app did not read the changed date'; end if;
  if not exists(select 1 from public.student_alarms where id=alarm_id and institution_calendar_id=old_id and not enabled and fires_at='2027-01-13 07:00+00') then
    raise exception 'REHEARSAL: reminder identity, date, or preference changed incorrectly';
  end if;
  select count(*) into n from app_private.calendar_for_student(pg_temp.rid('student_c'),pg_temp.rid('unilag')) where shared;
  if n<>0 then raise exception 'REHEARSAL: another campus saw these dates'; end if;
end $$;

-- 6. Support: student submission is idempotent.
create temporary table support_ids(name text primary key, id uuid);
insert into support_ids values ('open_key', gen_random_uuid()), ('reply_key', gen_random_uuid()), ('follow_key', gen_random_uuid());
insert into support_ids select 'ticket', id from app_private.support_open_request(pg_temp.rid('student_a'), pg_temp.rid('uniben'), 'PAYMENT', 'Paid but no ticket', 'I paid for the event but no ticket arrived.', (select id from support_ids where name = 'open_key'));
do $$
declare again record;
begin
  select * into again from app_private.support_open_request(pg_temp.rid('student_a'), pg_temp.rid('uniben'), 'PAYMENT', 'Paid but no ticket', 'I paid for the event but no ticket arrived.', (select id from support_ids where name = 'open_key'));
  if again.created or again.id <> (select id from support_ids where name = 'ticket') then raise exception 'REHEARSAL: retried submission created a second ticket'; end if;
  if (select count(*) from public.support_requests where user_id = pg_temp.rid('student_a')) <> 1 then raise exception 'REHEARSAL: duplicate ticket'; end if;
end $$;

-- 7. Staff reply; a retried reply creates no duplicate message or notification.
select created from app_private.support_post_message((select id from support_ids where name = 'ticket'), pg_temp.rid('staff'), 'STAFF', 'We have found your payment and are issuing the ticket now.', (select id from support_ids where name = 'reply_key'), null);
do $$
declare again record;
begin
  select * into again from app_private.support_post_message((select id from support_ids where name = 'ticket'), pg_temp.rid('staff'), 'STAFF', 'We have found your payment and are issuing the ticket now.', (select id from support_ids where name = 'reply_key'), null);
  if again.created then raise exception 'REHEARSAL: retried reply was inserted twice'; end if;
  if (select count(*) from public.support_request_messages where request_id = (select id from support_ids where name = 'ticket') and author_role = 'STAFF') <> 1 then raise exception 'REHEARSAL: duplicate staff reply'; end if;
  if (select count(*) from public.in_app_notifications where user_id = pg_temp.rid('student_a') and dedupe_key like 'support-reply:%') <> 1 then raise exception 'REHEARSAL: duplicate student notification'; end if;
end $$;

-- 8. The student follows up and another student cannot write into the thread.
select created from app_private.support_post_message((select id from support_ids where name = 'ticket'), pg_temp.rid('student_a'), 'STUDENT', 'Thank you, I can see it now.', (select id from support_ids where name = 'follow_key'), null);
do $$ begin
  perform app_private.support_post_message((select id from support_ids where name = 'ticket'), pg_temp.rid('student_b'), 'STUDENT', 'Not my ticket', gen_random_uuid(), null);
  raise exception 'REHEARSAL: another student posted into the thread';
exception when others then
  if sqlerrm <> 'SUPPORT_REQUEST_NOT_FOUND' then raise; end if;
end $$;
do $$ begin
  if (select status || '/' || awaiting from public.support_requests where id = (select id from support_ids where name = 'ticket')) <> 'OPEN/STAFF' then
    raise exception 'REHEARSAL: student follow-up did not return the ticket to the team';
  end if;
end $$;

-- 9. Only staff with support access to the ticket's campus can be assigned.
do $$
declare eligible uuid[];
begin
  select array_agg(user_id) into eligible from app_private.support_staff_for_institution(pg_temp.rid('uniben'));
  if not pg_temp.rid('staff') = any(eligible) then raise exception 'REHEARSAL: UNIBEN support staff missing from the UNIBEN picker'; end if;
  if pg_temp.rid('staff_unilag') = any(eligible) or pg_temp.rid('viewer_uniben') = any(eligible) then raise exception 'REHEARSAL: picker offered staff without UNIBEN support access'; end if;
  begin
    perform app_private.support_assign((select id from support_ids where name = 'ticket'), pg_temp.rid('staff'), pg_temp.rid('staff_unilag'), false);
    raise exception 'REHEARSAL: a UNILAG staff member was assigned a UNIBEN ticket';
  exception when others then
    if sqlerrm <> 'SUPPORT_ASSIGNEE_NOT_ELIGIBLE' then raise; end if;
  end;
end $$;

-- 10. Human takeover keeps the ticket ID and history and is not repeated.
update public.support_requests set handler = 'AUTOMATED', assigned_to = null where id = (select id from support_ids where name = 'ticket');
select changed from app_private.support_assign((select id from support_ids where name = 'ticket'), pg_temp.rid('staff'), pg_temp.rid('staff'), true);
select changed from app_private.support_assign((select id from support_ids where name = 'ticket'), pg_temp.rid('staff'), pg_temp.rid('staff'), true);
do $$
declare roles text[]; ticket record;
begin
  select array_agg(author_role order by position) into roles from public.support_request_messages where request_id = (select id from support_ids where name = 'ticket');
  select * into ticket from public.support_requests where id = (select id from support_ids where name = 'ticket');
  if roles <> array['STUDENT', 'STAFF', 'STUDENT', 'SYSTEM'] then raise exception 'REHEARSAL: thread order or takeover note wrong: %', roles; end if;
  if ticket.handler <> 'HUMAN' or ticket.assigned_to <> pg_temp.rid('staff') then raise exception 'REHEARSAL: takeover did not keep the ticket'; end if;
  if ticket.status <> 'IN_REVIEW' or ticket.awaiting <> 'STAFF' then raise exception 'REHEARSAL: takeover left status % / %', ticket.status, ticket.awaiting; end if;
end $$;

select 'admin v2 rehearsal passed' as result;
rollback;
