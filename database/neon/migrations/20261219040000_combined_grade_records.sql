-- 0 is one undivided first + second semester transcript. Keep legacy term 3 intact.
begin;
alter table public.gpa_terms drop constraint if exists gpa_terms_semester_check;
alter table public.gpa_terms add constraint gpa_terms_semester_check check (semester in (0,1,2,3));
create or replace function app_private.prevent_grade_overlap() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text || '-gpa', 0));
  if exists (select 1 from public.gpa_terms g
             where g.user_id = new.user_id and g.session_label = new.session_label
               and g.id <> new.id and ((new.semester = 0 and g.semester in (1,2))
                                or (new.semester in (1,2) and g.semester = 0))) then
    raise exception 'GPA_SESSION_OVERLAP' using errcode = '23514';
  end if;
  return new;
end;
$$;
drop trigger if exists prevent_grade_overlap on public.gpa_terms;
create trigger prevent_grade_overlap before insert or update of semester, user_id, session_label
on public.gpa_terms for each row execute function app_private.prevent_grade_overlap();
commit;
