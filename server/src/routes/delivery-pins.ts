import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { requireFeature } from "../lib/features";
import { id, input } from "../lib/input";
import { currentUser } from "../middleware/auth";
import type { Bindings, Variables } from "../types";

// Mounted under the authenticated agents router. No public profile, tracking
// link or recipient identifier grants access to a customer's location.
export const deliveryPinRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();
deliveryPinRoutes.use("/*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  if (c.req.method !== "DELETE")
    requireFeature(
      c.env,
      "LOGISTICS_ENABLED",
      "Delivery sharing isn’t active.",
    );
  await next();
});
const grant = sql`(j.rider_profile_id::text || '/' || extract(epoch from j.reserved_at)::text || '/' || coalesce(j.delivery_pin_revision::text,''))`;
const assignment = sql`
  from public.delivery_jobs j join public.orders o on o.id=j.order_id and o.university_id=j.university_id
  join public.agent_profiles rider on rider.id=j.rider_profile_id and rider.agent_type='RIDER'
    and rider.status='ACTIVE' and rider.verified_at is not null and rider.university_id=j.university_id
  join public.users driver on driver.id=rider.user_id and driver.status='ACTIVE' and driver.deleted_at is null
  join public.profiles rider_campus on rider_campus.user_id=rider.user_id and rider_campus.university_id=j.university_id and rider_campus.deleted_at is null
  join public.profiles buyer_campus on buyer_campus.user_id=o.buyer_user_id and buyer_campus.university_id=j.university_id and buyer_campus.deleted_at is null
  join public.users buyer on buyer.id=o.buyer_user_id and buyer.deleted_at is null and buyer.status='ACTIVE'
`;
const active = sql`
  o.fulfilment_mode='RIDER' and o.status in ('READY','IN_DELIVERY') and j.reserved_at is not null
  and (j.status='PICKED_UP' or (j.status='RESERVED' and j.reservation_expires_at>now()))
`;
const currentPin = sql`
  left join app_private.delivery_pins p on p.job_id=j.id and p.order_id=o.id and p.buyer_id=o.buyer_user_id
   and p.rider_profile_id=j.rider_profile_id and p.reserved_at=j.reserved_at and p.expires_at>now()
`;
const remaining = sql`case when p.expires_at is not null then greatest(0,floor(extract(epoch from
 (least(p.expires_at,case when j.status='RESERVED' then j.reservation_expires_at else p.expires_at end)-now()))*1000))::integer else 0 end`;

deliveryPinRoutes.get("/orders/:id", async (c) => {
  const user = currentUser(c);
  const result = firstRow(
    await database(c.env).execute(sql`
  select j.id as "jobId", ${grant} as reservation, rider.display_name as "riderName",
   ${remaining} as "remainingMs" ${assignment} ${currentPin}
  where o.id=${id(c.req.param("id"))}::uuid and o.buyer_user_id=${user.id}::uuid and o.university_id=${user.universityId}::uuid and ${active}
  limit 1`),
  );
  return c.json({ assignment: result ?? null });
});

const location = z
  .object({
    consent: z.literal(true),
    jobId: z.string().uuid(),
    reservation: z.string().min(1).max(112),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracyMetres: z.number().min(0).max(75),
    capturedAt: z.iso.datetime(),
  })
  .strict();
deliveryPinRoutes.put("/orders/:id", async (c) => {
  const user = currentUser(c),
    order = id(c.req.param("id")),
    point = await input(c, location);
  const age = Date.now() - Date.parse(point.capturedAt);
  if (!Number.isFinite(age) || age > 60000 || age < -10000)
    throw new AppError(
      422,
      "BAD_REQUEST",
      "Refresh your location before sharing it.",
    );
  const db = database(c.env);
  const rate = firstRow(
    await db.execute<{ ok: boolean }>(
      sql`select app_private.consume_request_rate_limit('BUYER_DELIVERY_PIN',${user.id},30,3600,60) ok`,
    ),
  );
  if (!rate?.ok)
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Wait a little before sharing another delivery pin.",
    );
  const saved = firstRow(
    await db.execute(sql`
  with assigned as materialized(
    select j.id,o.id as order_id,o.buyer_user_id,j.rider_profile_id,j.reserved_at,
       case when j.status='RESERVED' then j.reservation_expires_at else now()+interval '10 minutes' end deadline
    ${assignment}
    where o.id=${order}::uuid and o.buyer_user_id=${user.id}::uuid and j.id=${point.jobId}::uuid
      and ${grant}=${point.reservation} and o.university_id=${user.universityId}::uuid and ${active}
    for update of o,j
  ), cleanup as (
    delete from app_private.delivery_pins where job_id in (
      select job_id from app_private.delivery_pins where expires_at<=now() and job_id<>${point.jobId}::uuid
      order by expires_at limit 50 for update skip locked
    )
  )
  insert into app_private.delivery_pins(job_id,order_id,buyer_id,rider_profile_id,reserved_at,latitude,longitude,accuracy_metres,captured_at,expires_at)
    select id,order_id,buyer_user_id,rider_profile_id,reserved_at,${point.latitude},${point.longitude},${point.accuracyMetres},
      ${point.capturedAt}::timestamptz,least(deadline,now()+interval '10 minutes',${point.capturedAt}::timestamptz+interval '10 minutes') from assigned
    on conflict(job_id) do update set latitude=excluded.latitude,longitude=excluded.longitude,
      accuracy_metres=excluded.accuracy_metres,captured_at=excluded.captured_at,expires_at=excluded.expires_at
    where delivery_pins.captured_at<excluded.captured_at and delivery_pins.buyer_id=excluded.buyer_id
      and delivery_pins.rider_profile_id=excluded.rider_profile_id and delivery_pins.reserved_at=excluded.reserved_at
    returning floor(extract(epoch from(expires_at-now()))*1000)::int as "remainingMs"`),
  );
  if (!saved)
    throw new AppError(
      409,
      "CONFLICT",
      "Your delivery changed. Check the assigned rider before sharing again.",
    );
  return c.json(saved);
});

// A customer may always revoke, including if the logistics feature is paused.
deliveryPinRoutes.delete("/orders/:id", async (c) => {
  const user = currentUser(c);
  // Lock the assignment even when a stalled PUT hasn't inserted a row yet.
  const result = firstRow(
    await database(c.env).execute<{ reservation: string }>(sql`
    update public.delivery_jobs j set delivery_pin_revision=gen_random_uuid()
    from public.orders o where j.order_id=o.id and o.id=${id(c.req.param("id"))}::uuid
      and o.buyer_user_id=${user.id}::uuid and j.status in ('RESERVED','PICKED_UP')
    returning ${grant} as reservation`),
  );
  return c.json({ removed: true, reservation: result?.reservation ?? null });
});

deliveryPinRoutes.get("/jobs/:id", async (c) => {
  const user = currentUser(c);
  const job = firstRow(
    await database(c.env).execute(sql`
   select address.delivery_location as address,
    case when p.job_id is not null then jsonb_build_object('latitude',p.latitude,'longitude',p.longitude,
        'accuracyMetres',p.accuracy_metres,'capturedAt',p.captured_at,'remainingMs',${remaining}) end pin
    ${assignment} ${currentPin}
    left join public.order_delivery_snapshots address on address.order_id=o.id
    where j.id=${id(c.req.param("id"))}::uuid and j.university_id=${user.universityId}::uuid
      and rider.user_id=${user.id}::uuid and ${active}`),
  );
  if (!job)
    throw new AppError(
      404,
      "NOT_FOUND",
      "This delivery is no longer assigned to you.",
    );
  return c.json(job);
});
