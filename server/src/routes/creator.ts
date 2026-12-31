import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { currentUser } from "../middleware/auth";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { input } from "../lib/input";
import { ageOn } from "../lib/platform-policy";
import type { Bindings, Variables } from "../types";

export const creatorRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();
export const starterSchema = z
  .object({
    role: z.enum(["VENDOR", "TUTOR"]),
    displayName: z.string().trim().min(2).max(120),
    phone: z
      .string()
      .trim()
      .regex(/^\+234[789][0-9]{9}$/),
    statement: z.string().trim().min(20).max(1000),
    avatarMediaId: z.string().uuid().optional(),
    birthDate: z.string().regex(/^\d{4}-\d\d-\d\d$/),
    acceptedTerms: z.literal(true),
  })
  .strict();

// A starter is a separate business profile, never a rider, bank approval,
// verified badge, privileged account, or submitted identity application.
creatorRoutes.post("/", async (c) => {
  const u = currentUser(c),
    d = await input(c, starterSchema);
  if (!u.universityId)
    throw new AppError(409, "CONFLICT", "Choose your university first.");
  if (ageOn(d.birthDate) < 16 || ageOn(d.birthDate) > 110)
    throw new AppError(
      400,
      "INELIGIBLE",
      "Check your birth date. Campus sellers and tutors must be at least 16.",
    );
  const origin = (c.env.PUBLIC_API_ORIGIN ?? new URL(c.req.url).origin).replace(
    /\/$/,
    "",
  );
  const details = {
    displayName: d.displayName,
    biography: d.statement,
    ...(d.avatarMediaId
      ? {
          avatarMediaId: d.avatarMediaId,
          profileImageUrl: origin + "/v1/media/" + d.avatarMediaId,
        }
      : {}),
  };
  const saved = firstRow(
    await database(c.env).execute<{ id: string }>(sql`
    with draft as (
      insert into public.agent_applications(university_id,user_id,agent_type,display_name,phone_e164,statement,status,terms_version,terms_accepted_at)
      select ${u.universityId}::uuid,${u.id}::uuid,${d.role},${d.displayName},${d.phone},${d.statement},'DRAFT','creator-start-v1',now()
      from public.profiles p join public.users account on account.id=p.user_id and account.deleted_at is null and account.status='ACTIVE'
      where p.user_id=${u.id}::uuid and p.university_id=${u.universityId}::uuid and p.deleted_at is null
        and (${d.avatarMediaId ?? null}::uuid is null or exists(select 1 from public.media_objects m where m.id=${d.avatarMediaId ?? null}::uuid
         and m.owner_user_id=p.user_id and m.institution_id=p.university_id and m.kind='product' and m.content_type like 'image/%' and m.deleted_at is null))
      on conflict(university_id,user_id,agent_type) do nothing returning id,university_id,user_id,agent_type,display_name,statement
    ), made as (
      insert into public.agent_profiles(university_id,user_id,agent_type,display_name,biography,application_id,verified_at,public_details)
      select university_id,user_id,agent_type,display_name,statement,id,null,${JSON.stringify(details)}::jsonb from draft returning id
    ), audit as (
      insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,request_id,outcome,metadata)
      select ${u.id}::uuid,${u.universityId}::uuid,'creator.started','agent_profile',id::text,${c.get("requestId")}::text,'succeeded',
      jsonb_build_object('role',${d.role}::text) from made
    )
    select id from made union all select id from public.agent_profiles where user_id=${u.id}::uuid and university_id=${u.universityId}::uuid
      and agent_type=${d.role} and status='ACTIVE' limit 1`),
  );
  if (!saved)
    throw new AppError(
      409,
      "CONFLICT",
      "Check your school and business photo or review your existing application.",
    );
  return c.json({ id: saved.id }, 201);
});

creatorRoutes.get("/:role", async (c) => {
  const u = currentUser(c);
  c.header("Cache-Control", "private, no-store");
  const role = c.req.param("role");
  if (!["VENDOR", "TUTOR", "RIDER"].includes(role))
    throw new AppError(400, "BAD_REQUEST", "Choose a role.");
  const state = firstRow(
    await database(c.env).execute(sql`
    select coalesce(p.display_name,a.display_name) name,a.status application,
      case when a.status in ('NEEDS_CORRECTION','REJECTED') then a.review_note end note,
      case when ${c.req.query("prefill")==="1"} then a.phone_e164 end phone,
      case when ${c.req.query("prefill")==="1"} then coalesce(p.biography,a.statement) end statement,
      p.id,p.status,p.verified_at is not null verified,
      p.public_details->>'profileImageUrl' avatar,
      (p.agent_type='TUTOR' and p.verified_at is not null and exists(select 1 from app_private.official_tutor_profiles where profile_id=p.id)) official,
      app_private.creator_allowance(a.user_id,case when a.agent_type='VENDOR' then 'product' else 'resource' end,p.verified_at is not null) allowance,
      (select count(*)::int from app_private.creator_publications h where h.user_id=a.user_id
       and (case when a.agent_type='VENDOR' then h.kind='product' else h.kind in ('resource','lesson') end)
       and (p.verified_at is null or h.published_at>now()-interval '7 days')) used
    from public.agent_applications a left join public.agent_profiles p on p.application_id=a.id and p.user_id=a.user_id
     and p.university_id=a.university_id and p.agent_type=a.agent_type
    where a.user_id=${u.id}::uuid and a.university_id=${u.universityId}::uuid and a.agent_type=${role}`),
  );
  return c.json({ state: state ?? null });
});
