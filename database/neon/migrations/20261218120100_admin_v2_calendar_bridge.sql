begin;
-- Treat version history as publication metadata; serve dates from the student
-- calendar projection. Retain historical rows so reminder foreign keys survive.
alter table app_private.institution_calendar add column if not exists visible boolean not null default true;

create or replace function app_private.project_official_calendar()
returns trigger language plpgsql set search_path = '' as $$
declare
  yr integer;
  item jsonb;
  event_id uuid;
  matched uuid[];
  seen uuid[] := '{}';
  next_position integer;
  start_day date;
  end_day date;
  label text;
  term text;
begin
  if new.academic_session ~ '^[0-9]{4} */ *[0-9]{4}$' then
    yr := left(new.academic_session,4)::integer;
    if right(new.academic_session,4)::integer <> yr+1 then raise exception 'CALENDAR_INVALID_SESSION'; end if;
  else
    raise exception 'CALENDAR_INVALID_SESSION';
  end if;
  if exists(select 1 from app_private.institution_calendar c
    where c.institution_id=new.institution_id and c.visible and c.session_year>yr)
    then raise exception 'CALENDAR_OLDER_SESSION'; end if;
  select coalesce(max(c.position),-1)+1 into next_position
  from app_private.institution_calendar c where c.institution_id=new.institution_id and c.session_year=yr;

  for item in select value from jsonb_array_elements(new.items) loop
    start_day := (item->>'startsOn')::date;
    end_day := (item->>'endsOn')::date;
    if start_day < make_date(yr,1,1) or end_day >= make_date(yr+2,1,1) then raise exception 'CALENDAR_DATE_OUTSIDE_SESSION'; end if;
    label := btrim(item->>'title');
    term := coalesce(btrim(item->>'semester'),'');
    select coalesce(array_agg(c.id),'{}') into matched
    from app_private.institution_calendar c
    where c.institution_id=new.institution_id and c.session_year=yr
      and lower(regexp_replace(c.title,'[^[:alnum:]]','','g'))=lower(regexp_replace(label,'[^[:alnum:]]','','g'))
      and lower(btrim(c.semester))=lower(term);
    if cardinality(matched)>1 or matched[1]=any(seen) then raise exception 'CALENDAR_AMBIGUOUS_EVENT'; end if;
    event_id := matched[1];
    if event_id is null then
      insert into app_private.institution_calendar(institution_id,session_year,position,title,starts_on,ends_on,semester)
      values(new.institution_id,yr,next_position,label,start_day,end_day,term) returning id into event_id;
      next_position := next_position+1;
    else
      update app_private.institution_calendar set title=label,starts_on=start_day,ends_on=end_day,semester=term,visible=true
      where id=event_id;
      -- Move associated alarms when the date changes, but never toggle a user's
      -- enabled preference. Existing alarms on removed dates block publication.
      update public.student_alarms a set fires_at=(start_day+a.time) at time zone 'Africa/Lagos', updated_at=now()
      where a.institution_calendar_id=event_id
        and a.fires_at is distinct from (start_day+a.time) at time zone 'Africa/Lagos';
    end if;
    seen := array_append(seen,event_id);
  end loop;

  if exists(select 1 from app_private.institution_calendar c join public.student_alarms a
    on a.institution_calendar_id=c.id where c.institution_id=new.institution_id and c.session_year=yr
    and c.visible and not(c.id=any(seen))) then raise exception 'CALENDAR_REMOVAL_HAS_REMINDERS'; end if;
  update app_private.institution_calendar set visible=false
  where institution_id=new.institution_id and session_year=yr and visible and not(id=any(seen));
  return new;
end $$;
revoke all on function app_private.project_official_calendar() from public;
drop trigger if exists project_official_calendar on public.official_calendar_versions;
create trigger project_official_calendar after insert on public.official_calendar_versions
for each row execute function app_private.project_official_calendar();

create or replace function app_private.calendar_for_student(p_user uuid, p_campus uuid)
returns table (id uuid, title text, starts_on date, ends_on date, semester text, shared boolean)
language sql stable set search_path='' as $$
 with published as (
   select c.id,c.title,c.starts_on,c.ends_on,c.semester,true as shared
   from app_private.institution_calendar c where c.institution_id=p_campus and c.visible
   and session_year=(select max(d.session_year) from app_private.institution_calendar d where d.institution_id=p_campus and d.visible)
 )
 select * from published
 union all
 select e.id,e.title,e.starts_on,e.ends_on,e.semester,false from public.student_calendar_events e
 where e.user_id=p_user and e.institution_id=p_campus and not exists(select 1 from published)
$$;
commit;
