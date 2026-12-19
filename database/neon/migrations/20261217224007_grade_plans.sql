begin;
-- The original course_drafts table remains intact for older clients and
-- timetable triggers. Semesters are created only by an explicit planner save.
create table if not exists app_private.student_grade_plans (
  user_id uuid not null references public.users(id) on delete cascade,
  institution_id uuid not null references public.universities(id),
  session_label text not null check (session_label ~ '^[0-9]{4}/[0-9]{4}$'),
  semester smallint not null check (semester in (1,2)),
  level_code text not null check (level_code ~ '^[1-9]00$'),
  courses jsonb not null check (jsonb_typeof(courses) = 'array' and jsonb_array_length(courses) <= 100),
  revision uuid not null default gen_random_uuid(),
  updated_at timestamptz not null default now(),
  primary key (user_id,institution_id,session_label,semester),
  unique (user_id,institution_id,revision)
);
alter table app_private.student_grade_plans enable row level security;
revoke all on app_private.student_grade_plans from public;
commit;
