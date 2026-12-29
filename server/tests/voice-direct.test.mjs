import assert from "node:assert/strict";
import { test } from "vitest";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("direct calls are open to every active student, and only the two phones in a call can leave messages", { timeout: 60_000 }, async () => {
  const db = new PGlite(), [ada, bola, chidi, campus, other, thread, hers, his] = Array.from({ length: 8 }, () => crypto.randomUUID());
  const read = (name) => readFile(new URL("../../database/neon/migrations/" + name, import.meta.url), "utf8");
  const act = async (who, op, room = null, sid = who === ada ? hers : his, req = crypto.randomUUID()) => (await db.query("select app_private.voice_action($1,$2,'direct',$3,$4,$5,$6,$7,null,null) a", [who, campus, thread, op, sid, room, req])).rows[0].a;
  const leave = async (who, room, sid, kind = "offer", tenant = campus) => (await db.query("select app_private.voice_signal($1,$2,$3,$4,$5,$6) id", [who, tenant, room, sid, kind, { round: 1, sdp: "v=0" }])).rows[0].id;
  try {
    await db.exec(`create schema app_private;
 create table public.users(id uuid primary key,status text default 'ACTIVE',deleted_at timestamptz);
 create table public.profiles(user_id uuid,university_id uuid,display_name text,username text,profile_image_url text,settings jsonb,deleted_at timestamptz);
 create table public.universities(id uuid primary key);
 create table public.account_restrictions(user_id uuid,revoked_at timestamptz,starts_at timestamptz,ends_at timestamptz);
 create table public.user_blocks(blocker_id uuid,blocked_id uuid);
 create table public.direct_threads(id uuid,institution_id uuid,initiator_id uuid,recipient_id uuid,status text default 'ACCEPTED',padi_intro boolean default false,suspended_until timestamptz,updated_at timestamptz);
 create table public.direct_messages(id uuid,thread_id uuid,sender_id uuid,body text);
 create table app_private.circles(id uuid,institution_id uuid,kind text,name text);
 create table app_private.circle_members(circle_id uuid,user_id uuid,state text,notifications_enabled boolean default true);
 create table public.student_groups(id uuid,institution_id uuid,kind text,name text);
 create table public.student_group_members(group_id uuid,institution_id uuid,user_id uuid,notifications_enabled boolean default true);
 create table public.in_app_notifications(user_id uuid,institution_id uuid,actor_user_id uuid,title text,body text,path text,dedupe_key text unique);
 create table app_private.notification_outbox(user_id uuid,channel text,subject text,body text,dedupe_key text unique);`);
    await db.exec(await read("20261219010000_voice_pilot.sql"));
    const change = await read("20261229101000_voice_calls.sql");
    await db.exec(change); await db.exec(change);
    await db.exec(`insert into public.universities values('${campus}'),('${other}'); insert into public.users(id) values('${ada}'),('${bola}'),('${chidi}');
 insert into public.profiles(user_id,university_id,display_name) select id,'${campus}','Student' from public.users;
 insert into public.direct_threads(id,institution_id,initiator_id,recipient_id) values('${thread}','${campus}','${ada}','${bola}');`);
    assert.equal((await act(ada, "peek")).available, true, "nobody has to be on a list");
    await db.query(`update public.profiles set settings='{"voiceCalls":false}' where user_id=$1`, [bola]);
    assert.equal((await act(ada, "start")).error, "unavailable", "a person can switch calls off");
    await db.query(`update public.profiles set settings='{"voiceCalls":true}' where user_id=$1`, [bola]);
    await db.query("insert into public.account_restrictions(user_id,starts_at) values($1,now()-interval '1 day')", [ada]);
    assert.equal((await act(ada, "start")).error, "unavailable", "a suspended account cannot call");
    await db.exec("delete from public.account_restrictions");
    const { id: room } = (await act(ada, "start")).room;
    assert.ok(await leave(ada, room, hers));
    assert.equal(await leave(ada, room, crypto.randomUUID()), null, "another device of the caller");
    assert.equal(await leave(chidi, room, hers), null, "a stranger");
    assert.equal(await leave(ada, room, hers, "offer", other), null, "another school");
    assert.equal(await leave(bola, room, his), null, "the other phone, before it answered");
    assert.equal((await act(bola, "accept", room)).room.status, "active");
    assert.ok(await leave(bola, room, his, "answer"));
    await assert.rejects(leave(bola, room, his, "message"), /voice_signals_kind_check/);
    for (let n = 0; n < 125; n++) await leave(bola, room, his, "candidates");
    assert.equal((await db.query("select count(*)::int n from app_private.voice_signals where sender=$1", [bola])).rows[0].n, 120, "one phone cannot flood a call");
    assert.equal((await act(ada, "leave", room)).result, "ended");
    assert.equal(await leave(bola, room, his, "candidates"), null, "nothing after the end");
  } finally {
    await db.close();
  }
});
