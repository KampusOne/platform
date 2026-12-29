import { SignJWT } from "jose";
import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database } from "../lib/database";
import { AppError } from "../lib/errors";
import { sendVoiceData } from "../lib/push";
import { notificationChannels } from "./notification-preferences";
import { notificationRuntime } from "./notification-runtime";

export function hasVoiceProvider(env: Bindings) {
  return Boolean(
    env.LIVEKIT_API_KEY &&
      env.LIVEKIT_API_SECRET &&
      /^wss:\/\/[a-z0-9-]+\.livekit\.cloud\/?$/i.test(env.LIVEKIT_URL ?? ""),
  );
}

export function enabledVoice(env: Bindings, groups = false) {
  return (
    env.UNIFIED_SCHEMA_READY === "true" &&
    hasVoiceProvider(env) &&
    (env.VOICE_PILOT_MODE === "groups" || (!groups && env.VOICE_PILOT_MODE === "private"))
  );
}

/** Direct calls need no outside room: the two phones speak to each other. */
export const directCalls = (env: Bindings) => env.UNIFIED_SCHEMA_READY === "true" && env.VOICE_PILOT_MODE !== "off";

const name = (room: string) => "kampus-" + room;
function sign(env: Bindings, claims: Record<string, unknown>, identity: string) {
  if (!hasVoiceProvider(env)) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Voice calls are offline.");
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(env.LIVEKIT_API_KEY!)
    .setSubject(identity)
    .setIssuedAt()
    .setExpirationTime("25s")
    .sign(new TextEncoder().encode(env.LIVEKIT_API_SECRET!));
}

/** Provider identities are per seat. A delayed removal cannot kick a rejoining student. */
export async function voicePass(env: Bindings, room: string, seat: string, group: boolean) {
  if (!enabledVoice(env, group)) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Voice calls are offline.");
  return {
    url: env.LIVEKIT_URL!,
    token: await sign(
      env,
      {
        video: {
          room: name(room),
          roomJoin: true,
          canSubscribe: true,
          canPublish: true,
          canPublishData: false,
          canPublishSources: ["microphone"],
          canUpdateOwnMetadata: false,
        },
        roomConfig: { maxParticipants: group ? 6 : 2, emptyTimeout: 45, departureTimeout: 25 },
      },
      seat,
    ),
  };
}

export async function clearVoiceSessions(env: Bindings, sweep = false) {
  const outside = hasVoiceProvider(env) && env.VOICE_PILOT_MODE !== undefined;
  if (!outside && !directCalls(env)) return;
  const db = database(env);
  if (sweep) {
    await db.execute(sql`select app_private.voice_sweep(null::uuid,${!enabledVoice(env) && !directCalls(env)})`);
    if (!enabledVoice(env, true)) {
      await db.execute(
        sql`select app_private.voice_close(id,'ended') from app_private.voice_rooms where kind='group' and ended_at is null`,
      );
    }
    // How to reach a phone is only useful while the call lasts.
    await db.execute(sql`delete from app_private.voice_signals v using app_private.voice_rooms r where r.id=v.room_id and (r.ended_at is not null or v.created_at<now()-interval '1 hour')`);
  }
  if (!outside) {
    if (sweep) await db.execute(sql`delete from app_private.voice_cleanup where due<=now()`);
    return;
  }
  const tasks = await db.execute<{ id: string; room_id: string; identity_id: string | null }>(sql`
    update app_private.voice_cleanup set due=now()+interval '1 minute',retries=retries+1
      where id in (select id from app_private.voice_cleanup where due<=now() order by due limit 10 for update skip locked)
      returning id,room_id,identity_id`);
  await Promise.all(
    tasks.rows.map(async (task) => {
      const room = name(task.room_id),
        identity = task.identity_id;
      const auth = await sign(
        env,
        { video: identity ? { room, roomAdmin: true } : { roomCreate: true } },
        "kampus-control",
      );
      const url =
        env.LIVEKIT_URL!.replace(/^wss:/i, "https:").replace(/\/$/, "") +
        "/twirp/livekit.RoomService/" +
        (identity ? "RemoveParticipant" : "DeleteRoom");
      const response = await fetch(url, {
        method: "POST",
        headers: { Authorization: "Bearer " + auth, "Content-Type": "application/json" },
        body: JSON.stringify(identity ? { room, identity } : { room }),
        signal: AbortSignal.timeout(4000),
      });
      await response.body?.cancel();
      if (response.ok || response.status === 404) {
        await db.execute(sql`delete from app_private.voice_cleanup where id=${task.id}::uuid`);
      } else console.warn("voice.cleanup_retry", response.status);
    }),
  );
}

// No room pass, private profile photo or message contents travel through FCM.
// An app from before direct calls would ring without being able to answer, so only apps that
// registered as able to call are woken. The others get the missed call as a message.
export async function signalVoice(
  env: Bindings,
  to: string,
  actor: string,
  campus: string,
  room: string,
  thread: string,
  expires: number,
  stop: boolean,
) {
  if (!env.FCM_SERVICE_ACCOUNT_JSON) return;
  if (!stop && !(await notificationRuntime(env, campus)).push_enabled) return;
  const devices = await database(env).execute<{
    token: string;
    caller: string;
    avatar: string | null;
    receipt: string | null;
    channels: unknown;
    preferences: unknown;
  }>(sql`
    select d.native_token token,coalesce(a.display_name,a.username,'Student') caller,
      case when a.profile_image_url ~ '^k1:avatar:([1-9]|[12][0-9]|3[01])$' then a.profile_image_url end avatar,
      p.settings->'notificationChannels' channels,p.settings->'notificationPreferences' preferences,
      (select ring_receipt from app_private.voice_rooms where id=${room}::uuid and peer=d.user_id) receipt
    from app_private.push_devices d join public.profiles p on p.user_id=d.user_id and p.deleted_at is null
    join public.profiles a on a.user_id=${actor}::uuid
    where d.user_id=${to}::uuid and p.university_id=${campus}::uuid and d.active and d.platform='android'
    and (${enabledVoice(env)} or d.build_version like '%+calls')
    and d.native_token is not null and (${stop} or (coalesce(p.settings->>'notifications','true')='true'
      and exists(select from app_private.voice_rooms r where r.id=${room}::uuid and r.peer=d.user_id
                 and r.accepted_at is null and r.ended_at is null)))
    and exists(select from public.refresh_tokens f where f.family_id=d.session_family_id and f.user_id=d.user_id
               and f.revoked_at is null and f.expires_at>now()) order by d.updated_at desc limit 5`);
  await Promise.all(
    devices.rows.map(async (d) => {
      if (!stop && !notificationChannels(d.channels, d.preferences).messages.push_enabled) return;
      const sent = await sendVoiceData(env, d.token, {
        kind: stop ? "voice-stop" : "voice-incoming",
        room,
        thread,
        recipient: to,
        expires: String(expires),
        caller: d.caller.slice(0, 80),
        ...(!stop && d.avatar ? { avatar: d.avatar } : {}),
        ...(d.receipt && env.PUBLIC_API_ORIGIN ? { receipt: d.receipt, origin: env.PUBLIC_API_ORIGIN } : {}),
      });
      if (!sent) console.warn("voice.push_failed");
    }),
  );
}
