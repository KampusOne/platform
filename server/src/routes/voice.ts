import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { database, firstRow } from "../lib/database";
import { id, input } from "../lib/input";
import { currentUser, requireAuth } from "../middleware/auth";
import { AppError } from "../lib/errors";
import { publishUserReads } from "../lib/live-updates";
import { deliverCommunityPush } from "../services/community-push";
import { enabledVoice, clearVoiceSessions, signalVoice, voicePass } from "../services/voice-provider";
import type { Bindings, Variables } from "../types";

export const voiceRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
// Data-only push delivery can wake a locked device before its app session loads.
// A single-purpose random receipt can only acknowledge display of an unexpired invite.
// It is never a room grant, cannot answer a call and returns no account information.
voiceRoutes.post("/displayed", async (c) => {
  c.header("Cache-Control", "private, no-store");
  if (!enabledVoice(c.env)) return c.body(null, 204);
  const d = await input(c, z.object({ room: z.string().uuid(), receipt: z.string().uuid() }).strict());
  await database(c.env).execute(sql`update app_private.voice_rooms set rang_at=now(),ring_receipt=null
    where id=${d.room}::uuid and ring_receipt=${d.receipt}::uuid and kind='direct' and ended_at is null
    and accepted_at is null and rang_at is null and created_at>now()-interval '40 seconds'`);
  return c.body(null, 204);
});
voiceRoutes.use("/*", requireAuth);
voiceRoutes.use("/*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await next();
});

voiceRoutes.get("/pilot", async (c) => {
  const u = currentUser(c);
  if (!enabledVoice(c.env) || !u.universityId) return c.json({ enabled: false });
  const profile = firstRow(
    await database(c.env).execute<{ groups_enabled: boolean }>(sql`
    select groups_enabled from app_private.voice_pilot where user_id=${u.id}::uuid and institution_id=${u.universityId}::uuid`),
  );
  return c.json({ enabled: !!profile, groups: !!profile?.groups_enabled && enabledVoice(c.env, true) });
});

voiceRoutes.get("/incoming", async (c) => {
  const u = currentUser(c);
  if (!enabledVoice(c.env) || !u.universityId) return c.json({ incoming: null });
  const incoming = firstRow(
    await database(c.env).execute(sql`
    select r.id,r.thread_id as "threadId" from app_private.voice_rooms r
    where r.institution_id=${u.universityId}::uuid and r.peer=${u.id}::uuid and r.ended_at is null
      and r.accepted_at is null and r.created_at>now()-interval '40 seconds'
      and exists(select from app_private.voice_source(r.peer,r.institution_id,r.kind,r.thread_id)) limit 1`),
  );
  return c.json({ incoming: incoming ?? null });
});

voiceRoutes.get("/history/:kind/:thread", async (c) => {
  const u = currentUser(c),
    kind = c.req.param("kind"),
    thread = id(c.req.param("thread"));
  if (!u.universityId || !["direct", "group"].includes(kind) || !enabledVoice(c.env, kind === "group"))
    return c.json({ calls: [] });
  const rows = await database(c.env).execute(sql`
    select r.id,r.created_at,r.starter=${u.id}::uuid as outgoing,r.result,
      coalesce(sum(greatest(0,floor(extract(epoch from s.left_at-s.joined_at)))),0)::int as seconds
    from app_private.voice_rooms r join app_private.voice_seats s on s.room_id=r.id and s.user_id=${u.id}::uuid
    where r.thread_id=${thread}::uuid and r.institution_id=${u.universityId}::uuid and r.kind=${kind}
      and r.ended_at is not null and exists(select from app_private.voice_source(${u.id}::uuid,r.institution_id,r.kind,r.thread_id))
    group by r.id order by r.created_at desc limit 30`);
  return c.json({ calls: rows.rows });
});

const command = z
  .object({
    op: z.enum(["peek", "start", "ring", "accept", "decline", "pass", "tick", "leave"]),
    kind: z.enum(["direct", "group"]),
    threadId: z.string().uuid(),
    session: z.string().uuid(),
    roomId: z.string().uuid().optional(),
    requestId: z.string().uuid().optional(),
    muted: z.boolean().optional(),
    used: z.number().int().nonnegative().max(100000000000).optional(),
  })
  .strict();
type Outcome = {
  cleanup?: boolean;
  available?: boolean;
  error?: string;
  result?: string;
  created?: boolean;
  stop?: string;
  ring?: string;
  identity?: string;
  room?: {
    id: string;
    expires: number;
    participants: { id: string }[];
  };
};
voiceRoutes.post("/action", async (c) => {
  const u = currentUser(c),
    d = await input(c, command);
  const campus = u.universityId;
  if (!campus || !enabledVoice(c.env, d.kind === "group")) return c.json({ error: "unavailable" });
  if ((!["peek", "start"].includes(d.op) && !d.roomId) || (d.op === "start" && !d.requestId))
    throw new AppError(400, "BAD_REQUEST", "Choose the call to continue.");
  const out = firstRow(
    await database(c.env).execute<{ outcome: Outcome }>(sql`
    select app_private.voice_action(${u.id}::uuid,${campus}::uuid,${d.kind},${d.threadId}::uuid,
      ${d.op},${d.session}::uuid,${d.roomId ?? null}::uuid,${d.requestId ?? null}::uuid,${d.muted ?? null},${d.used ?? null}::bigint) as outcome`),
  )?.outcome;
  if (!out) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Calls are temporarily unavailable.");
  const { identity, stop, ring, created, cleanup, ...reply } = out;
  const dispatch = (promise: Promise<unknown>) =>
    c.executionCtx.waitUntil(promise.catch(() => console.warn("voice.dispatch_failed")));
  if (cleanup || out.error || out.result || d.op === "leave") dispatch(clearVoiceSessions(c.env));
  if (created && d.kind === "group") dispatch(deliverCommunityPush(c.env));
  const notify = stop || ring;
  if (notify) {
    dispatch(
      signalVoice(
        c.env,
        notify,
        u.id,
        campus,
        out.room?.id ?? d.roomId!,
        d.threadId,
        out.room?.expires ?? 0,
        !!stop,
      ),
    );
    dispatch(
      publishUserReads(c.env, notify, campus, {
        id: c.get("requestId") + ":voice",
        prefixes: ["/v1/messages/inbox", "/v1/messages/threads/" + d.threadId],
      }),
    );
  }
  if (identity && out.room && d.op === "pass")
    return c.json({ ...reply, pass: await voicePass(c.env, out.room.id, identity, d.kind === "group") });
  return c.json(reply);
});
