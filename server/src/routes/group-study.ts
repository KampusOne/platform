import { Hono, type Context } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { database, firstRow, sqlClient } from "../lib/database";
import { id, input } from "../lib/input";
import { AppError } from "../lib/errors";
import { currentUser } from "../middleware/auth";
import type { Bindings, Variables } from "../types";
import { askGroupKira } from "../services/group-kira";

type Env = { Bindings: Bindings; Variables: Variables };
export function groupStudyRoutes(legacy: boolean) {
  const routes = new Hono<Env>();
  const column = legacy ? sql`group_id` : sql`circle_id`;
  async function access(c: Context<Env>) {
    const u = currentUser(c),
      group = id(c.req.param("id") || ""),
      db = database(c.env);
    const allowed = firstRow(
      await db.execute(sql`select 1 from app_private.study_roster
    where user_id=${u.id}::uuid and institution_id=${u.universityId}::uuid and group_id=${group}::uuid and legacy=${legacy}`),
    );
    if (!allowed) throw new AppError(403, "FORBIDDEN", "Join this study group first.");
    return { u, group, db };
  }
  routes.get("/:id/study", async (c) => {
    const { u, group, db } = await access(c);
    const scope = sql`${column}=${group}::uuid and institution_id=${u.universityId}::uuid`;
    await db.execute(sql`update public.student_group_study_sessions set ended_at=started_at+interval '12 hours'
    where ${scope} and ended_at is null and (started_at<=now()-interval '12 hours' or last_seen_at<now()-interval '90 seconds')`);
    const visible = sql`with m as (select * from app_private.study_roster r where legacy=${legacy} and
     group_id=${group}::uuid and institution_id=${u.universityId}::uuid and not exists(
       select 1 from public.user_blocks b where (b.blocker_id=r.user_id and b.blocked_id=${u.id}::uuid)
       or (b.blocked_id=r.user_id and b.blocker_id=${u.id}::uuid))),
     s as (select user_id,started_at,ended_at from public.student_group_study_sessions where ${scope}
     and (started_at>=now()-interval '91 days' or ended_at is null))`;
    const [active, members, days] = await Promise.all([
      db.execute(
        sql`select id,started_at,goal_minutes,now() server_time from public.student_group_study_sessions where ${scope} and user_id=${u.id}::uuid and ended_at is null`,
      ),
      db.execute(sql`${visible} select m.user_id,m.display_name,m.username,m.avatar_url,
       coalesce(bool_or(s.started_at is not null and s.ended_at is null),false) studying_now,
       ${sql.join(
         ["day", "week", "month"].map(
           (period, i) => sql`coalesce(sum(greatest(0,extract(epoch from(s.ended_at-greatest(s.started_at,
       date_trunc(${period}::text,now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'))))) filter(where s.ended_at is not null),0)::int as ${sql.identifier(["today_seconds", "week_seconds", "month_seconds"][i]!)}`,
         ),
         sql`,`,
       )}
       from m left join s on s.user_id=m.user_id group by m.user_id,m.display_name,m.username,m.avatar_url order by week_seconds desc,m.display_name`),
      db.execute(sql`${visible} select s.user_id,m.display_name,to_char(d.start at time zone 'Africa/Lagos','YYYY-MM-DD') as "day",
       sum(extract(epoch from(least(s.ended_at,d.start+interval '1 day')-greatest(s.started_at,d.start))))::int seconds
       from s join m using(user_id) cross join lateral generate_series(
       date_trunc('day',s.started_at at time zone 'Africa/Lagos') at time zone 'Africa/Lagos',
       date_trunc('day',s.ended_at at time zone 'Africa/Lagos') at time zone 'Africa/Lagos',interval '1 day') d(start)
       where s.ended_at is not null and s.ended_at>=now()-interval '90 days' and s.ended_at>d.start
       group by s.user_id,m.display_name,d.start order by "day" desc,seconds desc limit 1000`),
    ]);
    return c.json({ active: firstRow(active) ?? null, members: members.rows, days: days.rows });
  });
  routes.post("/:id/study/start", async (c) => {
    const { u, group } = await access(c);
    const d = await input(
      c,
      z
        .object({
          requestId: z.string().uuid(),
          goalMinutes: z.union([z.literal(25), z.literal(50), z.literal(90)]).default(25),
        })
        .strict(),
    );
    const presence = c.req.query("presence") === "1";
    const client = sqlClient(c.env);
    const result = await client.transaction([
      client`select pg_advisory_xact_lock(hashtextextended(${u.id + "-study"},0))`,
      client`update public.student_group_study_sessions set ended_at=started_at+interval '12 hours' where user_id=${u.id}::uuid and ended_at is null and (started_at<=now()-interval '12 hours' or last_seen_at<now()-interval '90 seconds')`,
      client`insert into public.student_group_study_sessions(group_id,circle_id,institution_id,user_id,request_id,goal_minutes,last_seen_at)
       select ${legacy ? group : null}::uuid,${legacy ? null : group}::uuid,institution_id,user_id,${d.requestId}::uuid,${d.goalMinutes},case when ${presence}::boolean then now() end
       from app_private.study_roster r where r.group_id=${group}::uuid and r.legacy=${legacy} and r.institution_id=${u.universityId}::uuid and user_id=${u.id}::uuid
       and not exists(select 1 from public.student_group_study_sessions where user_id=${u.id}::uuid and ended_at is null)
       on conflict(user_id,request_id) do nothing`,
      client`select id,started_at,goal_minutes,now() server_time from public.student_group_study_sessions where user_id=${u.id}::uuid and institution_id=${u.universityId}::uuid and ended_at is null and group_id is not distinct from ${legacy ? group : null}::uuid and circle_id is not distinct from ${legacy ? null : group}::uuid`,
    ]);
    const active = result[3]?.[0];
    if (!active)
      throw new AppError(
        409,
        "CONFLICT",
        "End your other active session or reopen the group to start a new one.",
      );
    return c.json({ active }, 201);
  });
  // A short disconnect may recover. Once the lease lapses the next read,
  // stop, or start closes the record at the last confirmed pulse.
  routes.post("/:id/study/pulse", async (c) => {
    const { u, group, db } = await access(c);
    const { sessionId } = await input(c, z.object({ sessionId: z.string().uuid() }).strict());
    const changed = firstRow(
      await db.execute(sql`update public.student_group_study_sessions set last_seen_at=now()
        where id=${sessionId}::uuid and user_id=${u.id}::uuid
          and ${column}=${group}::uuid and institution_id=${u.universityId}::uuid
          and ended_at is null and started_at>now()-interval '12 hours'
          and (last_seen_at is null or last_seen_at>=now()-interval '90 seconds')
        returning id`),
    );
    return c.json({ active: !!changed });
  });
  routes.post("/:id/study/stop", async (c) => {
    const { u, group, db } = await access(c);
    const d = await input(c, z.object({ sessionId: z.string().uuid() }).strict());
    const session = firstRow(
      await db.execute(sql`update public.student_group_study_sessions
    set ended_at=coalesce(ended_at,least(now(),started_at+interval '12 hours')) where id=${d.sessionId}::uuid
    and user_id=${u.id}::uuid and ${column}=${group}::uuid and institution_id=${u.universityId}::uuid
    returning id,started_at,ended_at,extract(epoch from(ended_at-started_at))::int seconds`),
    );
    if (!session) throw new AppError(404, "NOT_FOUND", "Study session not found.");
    return c.json({ session });
  });
  routes.post("/:id/kira", async (c) => {
    const { u, group } = await access(c);
    const d = await input(c, z.object({ postId: z.string().uuid(), consent: z.literal(true) }).strict());
    const job = askGroupKira(c.env, u, group, d.postId, legacy);
    try {
      c.executionCtx.waitUntil(job.catch(() => undefined));
    } catch {
      /* Local test runtime */
    }
    return c.json(await job);
  });
  return routes;
}
