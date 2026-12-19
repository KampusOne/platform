import { sql } from "drizzle-orm";

// The student calendar projection includes campus snapshots published before
// version history was introduced. Personal imports must never count here.
export function calendarCoverage(scope: string | null) {
  return sql`
    select u.id institution_id, u.name university, snapshot.session_year,
           coalesce(snapshot.total, 0)::int total, snapshot.first_day, snapshot.last_day,
           exists(select 1 from app_private.official_calendar_drafts d
                  where d.institution_id=u.id and d.status='DRAFT') has_draft
    from public.universities u
    left join lateral (
      select c.session_year, count(*) total, min(c.starts_on)::text first_day,
             max(c.ends_on)::text last_day
      from app_private.institution_calendar c
      where c.institution_id=u.id and c.visible
      group by c.session_year order by c.session_year desc limit 1
    ) snapshot on true
    where (${scope}::uuid is null or u.id=${scope}::uuid)
    order by snapshot.total is null, u.name, u.id`;
}
