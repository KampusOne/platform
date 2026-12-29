import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { afterAnswer } from "../lib/after-answer";
import { database, firstRow } from "../lib/database";
import { id, input } from "../lib/input";
import { currentUser, requireAuth } from "../middleware/auth";
import { AppError } from "../lib/errors";
import { publishUserReads } from "../lib/live-updates";
import { deliverCommunityPush } from "../services/community-push";
import { iceServers, relayReady, type IceServer } from "../lib/turn";
import { directCalls, enabledVoice, clearVoiceSessions, signalVoice, voicePass } from "../services/voice-provider";
import type { Bindings, Variables } from "../types";

export const voiceRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
// Data-only push delivery can wake a locked device before its app session loads.
// A single-purpose random receipt can only acknowledge display of an unexpired invite.
// It is never a room grant, cannot answer a call and returns no account information.
voiceRoutes.post("/displayed", async (c) => {
  c.header("Cache-Control", "private, no-store");
  if (!enabledVoice(c.env) && !directCalls(c.env)) return c.body(null, 204);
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
  // Apps that can call directly say so. Older ones only know the outside provider.
  if (c.req.query("engine") === "direct")
    return c.json({ enabled: directCalls(c.env) && !!u.universityId, groups: false, engine: "direct", relay: relayReady(c.env) });
  if (!enabledVoice(c.env) || !u.universityId) return c.json({ enabled: false });
  const profile = firstRow(
    await database(c.env).execute<{ groups_enabled: boolean }>(sql`
    select groups_enabled from app_private.voice_pilot where user_id=${u.id}::uuid and institution_id=${u.universityId}::uuid`),
  );
  return c.json({ enabled: !!profile, groups: !!profile?.groups_enabled && enabledVoice(c.env, true) });
});

voiceRoutes.get("/incoming", async (c) => {
  const u = currentUser(c);
  if ((!enabledVoice(c.env) && !directCalls(c.env)) || !u.universityId) return c.json({ incoming: null });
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
  if (!u.universityId || !["direct", "group"].includes(kind) || !(enabledVoice(c.env, kind === "group") || (kind === "direct" && directCalls(c.env))))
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
    /** The app connects the two phones itself, and has read the other phone's messages up to this one. */
    engine: z.literal("direct").optional(),
    after: z.number().int().nonnegative().optional(),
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
type Signal = { id: number; kind: "offer" | "answer" | "candidates" | "restart"; data: Record<string, unknown> };
export type DirectReply = { signals?: Signal[]; ice?: IceServer[] };
/** One phone leaves a message for the other: how to reach it, or that the connection has to be made again. */
voiceRoutes.post("/signal", async (c) => {
  const u = currentUser(c), d = await input(c, z.object({
    roomId: z.string().uuid(), threadId: z.string().uuid(), session: z.string().uuid(), kind: z.enum(["offer", "answer", "candidates", "restart"]),
    data: z.object({ round: z.number().int().min(0).max(10_000), sdp: z.string().max(30_000).optional(), candidates: z.array(z.object({ candidate: z.string().max(1000), sdpMid: z.string().max(20).nullable().optional(), sdpMLineIndex: z.number().int().min(0).max(20).nullable().optional() })).max(40).optional() }).strict(),
  }).strict());
  if (!u.universityId || !directCalls(c.env)) return c.json({ error: "unavailable" });
  const kept = firstRow(await database(c.env).execute<{ id: string; peer: string }>(sql`
    with kept as (select app_private.voice_signal(${u.id}::uuid,${u.universityId}::uuid,${d.roomId}::uuid,${d.session}::uuid,${d.kind},${JSON.stringify(d.data)}::jsonb) id)
    select kept.id,case when r.starter=${u.id}::uuid then r.peer else r.starter end peer from kept join app_private.voice_rooms r on r.id=${d.roomId}::uuid where kept.id is not null`));
  if (!kept) return c.json({ result: "ended" });
  afterAnswer(c, publishUserReads(c.env, kept.peer, u.universityId, { id: c.get("requestId") + ":signal", prefixes: ["/v1/voice"] }));
  return c.json({ kept: Number(kept.id) });
});
voiceRoutes.post("/action", async (c) => {
  const u = currentUser(c),
    d = await input(c, command);
  const campus = u.universityId;
  const direct = d.engine === "direct" && d.kind === "direct" && directCalls(c.env);
  if (!campus || !(direct || enabledVoice(c.env, d.kind === "group"))) return c.json({ error: "unavailable" });
  if ((!["peek", "start"].includes(d.op) && !d.roomId) || (d.op === "start" && !d.requestId))
    throw new AppError(400, "BAD_REQUEST", "Choose the call to continue.");
  // The password for the relay is only needed when a phone starts connecting.
  const connecting = direct && ["start", "accept", "pass"].includes(d.op);
  const [row, ice] = await Promise.all([
    database(c.env).execute<{ outcome: Outcome; signals: Signal[] | null; other: string | null }>(sql`
    select app_private.voice_action(${u.id}::uuid,${campus}::uuid,${d.kind},${d.threadId}::uuid,
      ${d.op},${d.session}::uuid,${d.roomId ?? null}::uuid,${d.requestId ?? null}::uuid,${d.muted ?? null},${d.used ?? null}::bigint) as outcome,
      case when ${direct && ["accept", "tick", "pass"].includes(d.op)} then (select jsonb_agg(jsonb_build_object('id',v.id,'kind',v.kind,'data',v.data) order by v.id) from app_private.voice_signals v
        join app_private.voice_rooms r on r.id=v.room_id and r.ended_at is null and ${u.id}::uuid in (r.starter,r.peer) and r.institution_id=${campus}::uuid
        where v.room_id=${d.roomId ?? null}::uuid and v.sender<>${u.id}::uuid and v.id>${d.after ?? 0}) end as signals,
      (select case when r.starter=${u.id}::uuid then r.peer else r.starter end from app_private.voice_rooms r where r.id=${d.roomId ?? null}::uuid and r.kind='direct'
        and r.institution_id=${campus}::uuid and ${u.id}::uuid in (r.starter,r.peer)) as other`).then(firstRow),
    connecting ? iceServers(c.env) : undefined,
  ]);
  const out = row?.outcome;
  if (!out) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Calls are temporarily unavailable.");
  const { identity, stop, ring, created, cleanup, ...reply } = out;
  const dispatch = (promise: Promise<unknown>) =>
    c.executionCtx.waitUntil(promise.catch(() => console.warn("voice.dispatch_failed")));
  if (cleanup || ((out.error || out.result || d.op === "leave") && !direct)) dispatch(clearVoiceSessions(c.env));
  if (created && d.kind === "group") dispatch(deliverCommunityPush(c.env));
  const notify = stop || ring;
  // The other phone looks at the call again at once: it rings, was answered or is over.
  const other = ring ?? row?.other;
  if (direct && other && ["start", "ring", "accept", "decline", "leave"].includes(d.op))
    dispatch(publishUserReads(c.env, other, campus, { id: c.get("requestId") + ":call", prefixes: ["/v1/voice"] }));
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
  if (direct && out.room) return c.json({ ...reply, signals: row?.signals ?? [], ...(ice ? { ice } : {}) });
  if (identity && out.room && d.op === "pass")
    return c.json({ ...reply, pass: await voicePass(c.env, out.room.id, identity, d.kind === "group") });
  return c.json(reply);
});
