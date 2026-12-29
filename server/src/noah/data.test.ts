import { expect, it } from "vitest";
import { checkQuery } from "./data";
it("accepts the questions an owner asks", () => {
  for (const query of [
    "select count(*) from people where joined_at >= date_trunc('month', now())",
    "with best as (select seller, sum(total_naira) t from sales group by seller) select * from best order by t desc limit 5",
    "select school, count(*) filter (where kira_plan <> 'free') paying from people group by school having count(*) > 3",
    "select author, max(views) over (partition by school) from posts where title ilike '%public.users; drop--%'",
    "with recursive days(d) as (select date '2026-12-01' union all select d + 1 from days where d < date '2026-12-29') select d from days;",
  ]) expect(() => checkQuery(query)).not.toThrow();
});
it("refuses anything that is not a plain read of the listed tables", () => {
  for (const query of [
    "delete from people", "select 1; select 2", "select set_config('role','postgres',true)", "select pg_read_file('/etc/passwd')", "select query_to_xml('select 1',true,false,'')",
    "select * from public.users", "select * from app_private.noah_settings", "select * from pg_roles", "select 1 -- x", "select /* x */ 1", "select $$x$$", "update people set name='x'", "select lo_import('x')", "select 1, lo_import('x')", "select name, query_to_xml('select 1',true,false,'') from people", "select E'\\x41'",
  ]) expect(() => checkQuery(query), query).toThrow();
});
