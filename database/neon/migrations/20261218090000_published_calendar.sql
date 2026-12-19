begin;
-- Campus snapshots contain only dates and public labels. No account, import or student IDs.
create table app_private.institution_calendar(
 id uuid primary key default gen_random_uuid(),
 institution_id uuid not null references public.universities(id),
 session_year int not null, position smallint not null,
 title text not null, starts_on date not null, ends_on date not null check(ends_on>=starts_on),
 semester text not null, unique(institution_id,session_year,position)
);
alter table app_private.institution_calendar enable row level security;
revoke all on app_private.institution_calendar from public;
insert into app_private.institution_calendar(institution_id,session_year,position,title,starts_on,ends_on,semester)
select u.id,2026,v.* from public.universities u cross join (values
  (0,'Commencement of Online Clearance for newly admitted Students','2026-10-05'::date,'2026-10-05'::date,'First semester'),
  (1,'Freshers come into Halls of Residence','2026-10-11'::date,'2026-10-11'::date,'First semester'),
  (2,'Returning Students come into Halls of Residence','2026-10-18'::date,'2026-10-18'::date,'First semester'),
  (3,'Lectures begin in all Faculties/Schools/Institutes/Centres','2026-10-19'::date,'2026-10-19'::date,'First semester'),
  (4,'Online Course Registration for all categories of Students','2026-10-19'::date,'2026-11-08'::date,'First semester'),
  (5,'Course Registration for all categories of Students ends','2026-11-09'::date,'2026-11-09'::date,'First semester'),
  (6,'Orientation for New Students','2026-11-09'::date,'2026-11-09'::date,'First semester'),
  (7,'Matriculation','2026-11-11'::date,'2026-11-11'::date,'First semester'),
  (8,'Mid-Semester Test/Continuous Assessment (CA)','2026-12-07'::date,'2026-12-12'::date,'First semester'),
  (9,'Lecture continues','2026-12-14'::date,'2026-12-18'::date,'First semester'),
  (10,'Christmas/New Year Holidays','2026-12-23'::date,'2027-01-03'::date,'First semester'),
  (11,'Lectures continue','2027-01-04'::date,'2027-01-04'::date,'First semester'),
  (12,'Lectures end in all Faculties/Schools/Institutes/Centres','2027-01-22'::date,'2027-01-22'::date,'First semester'),
  (13,'Revision Week','2027-01-25'::date,'2027-01-29'::date,'First semester'),
  (14,'Examinations in all Faculties/Schools/Institutes/Centres','2027-02-08'::date,'2027-02-20'::date,'First semester'),
  (15,'GST Examinations','2027-02-22'::date,'2027-02-24'::date,'First semester'),
  (16,'CED Examinations','2027-02-25'::date,'2027-02-26'::date,'First semester'),
  (17,'Students vacate Halls of Residence/First Semester Break','2027-02-27'::date,'2027-02-27'::date,'First semester'),
  (18,'Deadline for submission of 1st Semester Results','2027-03-12'::date,'2027-03-12'::date,'First semester'),
  (19,'Students return to Halls of Residence','2027-03-14'::date,'2027-03-14'::date,'Second semester'),
  (20,'Lectures begin in all Faculties/Schools/Institutes/Centres','2027-03-15'::date,'2027-03-15'::date,'Second semester'),
  (21,'Mid-Semester Test/ Continuous Assessment (CA)','2027-03-03'::date,'2027-05-07'::date,'Second semester'),
  (22,'Revision Week','2027-06-07'::date,'2027-06-11'::date,'Second semester'),
  (23,'Examinations in all Faculties/Schools/Institutes/Centres','2027-06-21'::date,'2027-07-03'::date,'Second semester'),
  (24,'CED/GST Examinations','2027-07-05'::date,'2027-07-06'::date,'Second semester'),
  (25,'Students go down/Vacate Halls of Residence','2027-07-07'::date,'2027-07-07'::date,'Second semester'),
  (26,'Deadline for submission of 2nd Semester Results','2027-07-20'::date,'2027-07-20'::date,'Second semester'),
  (27,'Departmental Board of Studies to consider Results','2027-07-26'::date,'2027-07-30'::date,'Second semester'),
  (28,'Faculty Board of Studies to consider Results','2027-08-02'::date,'2027-08-06'::date,'Second semester'),
  (29,'Business Committee of Senate meets to consider Results','2027-08-09'::date,'2027-08-20'::date,'Second semester'),
  (30,'Senate meets to consider Final Year Results','2027-08-23'::date,'2027-08-27'::date,'Second semester'),
  (31,'Commencement of 2027/2028 Academic Session','2027-09-06'::date,'2027-09-06'::date,'Second semester'),
  (32,'Christmas Day','2026-12-25'::date,'2026-12-25'::date,''),
  (33,'New Year','2027-01-01'::date,'2027-01-01'::date,''),
  (34,'Ramadan','2027-02-08'::date,'2027-02-08'::date,''),
  (35,'Eid - El - Fitri','2027-03-10'::date,'2027-03-11'::date,''),
  (36,'Good Friday','2027-03-26'::date,'2027-03-26'::date,''),
  (37,'Easter Monday','2027-03-29'::date,'2027-03-29'::date,''),
  (38,'Id-el-kabir','2027-05-17'::date,'2027-05-18'::date,'')
) v(position,title,starts_on,ends_on,semester)
where u.id='6a79211e-6e85-4d95-be24-976edb26ba58'::uuid and lower(u.name)='university of benin';

create function app_private.calendar_for_student(p_user uuid, p_campus uuid)
returns table (id uuid, title text, starts_on date, ends_on date, semester text, shared boolean)
language sql stable set search_path='' as $$
 with published as (
   select c.id,c.title,c.starts_on,c.ends_on,c.semester,true as shared
   from app_private.institution_calendar c where c.institution_id=p_campus
   and session_year=(select max(d.session_year) from app_private.institution_calendar d where d.institution_id=p_campus)
 )
 select * from published
 union all
 select e.id,e.title,e.starts_on,e.ends_on,e.semester,false from public.student_calendar_events e
 where e.user_id=p_user and e.institution_id=p_campus and not exists(select 1 from published)
$$;
revoke all on function app_private.calendar_for_student(uuid,uuid) from public;
alter table public.student_alarms add column institution_calendar_id uuid references app_private.institution_calendar(id);
create unique index campus_date_alarm_unique on public.student_alarms(user_id,institution_calendar_id) where institution_calendar_id is not null;
create function app_private.import_published_alarms(p_user uuid,p_campus uuid,p_ids uuid[],p_time time)
returns integer language plpgsql set search_path='' as $$
declare n integer;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_user::text||'-alarms',0));
 insert into public.student_alarms(user_id,institution_id,label,time,days,enabled,sound,vibration,snooze_minutes,fires_at,institution_calendar_id)
 select p_user,e.institution_id,e.title,p_time,'{}'::smallint[],true,'default',true,5,(e.starts_on+p_time) at time zone 'Africa/Lagos',e.id
 from app_private.institution_calendar e join public.profiles p on p.user_id=p_user and p.university_id=e.institution_id
 where e.institution_id=p_campus and e.id=any(p_ids) and p.deleted_at is null
 and (e.starts_on+p_time) at time zone 'Africa/Lagos'>now()
 on conflict(user_id,institution_calendar_id) where institution_calendar_id is not null
 do update set label=excluded.label,time=excluded.time,fires_at=excluded.fires_at,enabled=true,updated_at=now();
 get diagnostics n=row_count; return n;
end $$;
revoke all on function app_private.import_published_alarms(uuid,uuid,uuid[],time) from public;
commit;
