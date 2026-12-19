import assert from "node:assert/strict";
import { test } from "vitest";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test(
  "voice pilot admission, retries, ringing, busy, missed, blocking, tenancy and group capacity",
  { timeout: 60_000 },
  async () => {
    const db = new PGlite();
    const u = Array.from({ length: 9 }, () => crypto.randomUUID());
    const [campus, other, dm, group, dm2, session, legacy] = Array.from({ length: 7 }, () =>
      crypto.randomUUID(),
    );
    const action = async (
      who,
      op,
      t = dm,
      id = null,
      req = crypto.randomUUID(),
      sid = session,
      tenant = campus,
    ) => {
      const { rows } = await db.query(
        "select app_private.voice_action($1,$2,$3,$4,$5,$6,$7,$8,null,null) as a",
        [who, tenant, t === group || t === legacy ? "group" : "direct", t, op, sid, id, req],
      );
      return rows[0].a;
    };
    try {
      await db.exec(`
 create schema app_private;
 create table public.users(id uuid primary key,status text default 'ACTIVE',deleted_at timestamptz);
 create table public.profiles(user_id uuid,university_id uuid,display_name text,username text,profile_image_url text,deleted_at timestamptz);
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
 create table app_private.notification_outbox(user_id uuid,channel text,subject text,body text,dedupe_key text unique);
 `);
      const sql = await readFile(
        new URL("../../database/neon/migrations/20261219010000_voice_pilot.sql", import.meta.url),
        "utf8",
      );
      await db.exec(sql);
      await db.exec(sql);
      await db.exec(`
 insert into public.universities values ('${campus}'),('${other}');
 insert into public.users(id) values ${u.map((a) => "('" + a + "')").join(",")};
 insert into public.profiles(user_id,university_id,display_name) select id,'${campus}',id::text from public.users;
 insert into app_private.voice_pilot select id,'${campus}',true from public.users;
 insert into public.direct_threads(id,institution_id,initiator_id,recipient_id)
 values ('${dm}','${campus}','${u[0]}','${u[1]}'),('${dm2}','${campus}','${u[2]}','${u[1]}');
 insert into app_private.circles values ('${group}','${campus}','chat','Class of 2030');
 insert into app_private.circle_members(circle_id,user_id,state) select '${group}',id,'joined' from public.users where id<>'${u[8]}';`);
      assert.equal((await action(u[2], "start")).error, "unavailable");
      assert.equal(
        (await action(u[0], "start", dm, null, crypto.randomUUID(), session, other)).error,
        "unavailable",
      );
      await db.exec("update public.direct_threads set status='REQUESTED'");
      assert.equal((await action(u[0], "start")).error, "unavailable");
      await db.exec("update public.direct_threads set status='ACCEPTED',padi_intro=true");
      assert.equal((await action(u[0], "start")).error, "unavailable");
      assert.equal((await action(u[1], "start")).error, "unavailable");
      await db.exec(
        "update public.direct_threads set padi_intro=false,suspended_until=now()+interval '2 minutes'",
      );
      assert.equal((await action(u[0], "start")).error, "unavailable");
      await db.exec("update public.direct_threads set suspended_until=null");
      const req = crypto.randomUUID(),
        a = await action(u[0], "start", dm, null, req);
      assert.equal(a.room.status, "calling");
      assert.equal(a.identity, null);
      assert.equal((await action(u[0], "start", dm, null, req)).created, false);
      assert.equal((await action(u[2], "start", dm2)).error, "busy");
      assert.equal((await action(u[1], "ring", dm, a.room.id)).room.status, "ringing");
      assert.equal((await action(u[1], "decline", dm, a.room.id)).result, "declined");
      assert.equal((await action(u[0], "tick", dm, a.room.id)).result, "declined");
      assert.equal((await action(u[0], "start", dm, null, req)).result, "ended");
      const b = await action(u[0], "start");
      assert.equal((await action(u[0], "pass", dm, b.room.id)).identity, null);
      assert.equal((await action(u[1], "accept", dm, b.room.id)).room.status, "active");
      assert.ok((await action(u[1], "pass", dm, b.room.id)).identity);
      assert.equal((await action(u[1], "pass", dm, b.room.id, req, crypto.randomUUID())).identity, undefined);
      await db.exec(`insert into public.user_blocks values ('${u[1]}','${u[0]}')`);
      assert.equal((await action(u[0], "pass", dm, b.room.id)).error, "unavailable");
      await db.exec("delete from public.user_blocks");
      const c = await action(u[0], "start");
      await db.exec(
        "update app_private.voice_rooms set created_at=now()-interval '1 minute' where ended_at is null",
      );
      assert.equal((await action(u[0], "tick", dm, c.room.id)).result, "missed");
      await db.exec("select app_private.voice_sweep()");
      assert.deepEqual((await db.query("select body from public.direct_messages")).rows, [
        { body: "Missed voice call" },
      ]);
      assert.equal((await action(u[8], "start", group)).error, "unavailable");
      const g = await action(u[0], "start", group);
      await Promise.all(
        u
          .slice(1, 6)
          .map(async (person) => assert.equal((await action(person, "start", group)).room.id, g.room.id)),
      );
      assert.equal((await action(u[6], "start", group)).error, "full");
      assert.equal((await db.query("select * from app_private.notification_outbox")).rows.length, 7);
      await action(u[0], "leave", group, g.room.id);
      assert.equal((await action(u[6], "start", group)).room.id, g.room.id);
      await db.exec(`delete from app_private.circle_members where user_id='${u[6]}'`);
      assert.equal((await action(u[6], "pass", group, g.room.id)).error, "unavailable");
      for (const person of u.slice(1, 6)) await action(person, "leave", group, g.room.id);
      assert.equal((await action(u[1], "start", group)).room.id, g.room.id);
      await action(u[1], "leave", group, g.room.id);
      await db.exec(
        "update app_private.voice_rooms set empty_until=now()-interval '1 second' where ended_at is null",
      );
      assert.equal((await action(u[1], "peek", group)).room, undefined);
      await db.exec(`
        insert into public.student_groups values ('${legacy}','${campus}','STUDY_GROUP','Study');
        insert into public.student_group_members(group_id,institution_id,user_id) values
          ('${legacy}','${campus}','${u[1]}'),('${legacy}','${campus}','${u[2]}');
        update app_private.circles set kind='info';`);
      assert.equal((await action(u[1], "start", group)).error, "unavailable");
      const study = await action(u[1], "start", legacy);
      assert.equal(study.created, true);
      const notices = await db.query("select path from public.in_app_notifications where actor_user_id=$1", [
        u[1],
      ]);
      assert.deepEqual(notices.rows, [{ path: "/community?id=" + legacy + "&kind=STUDY_GROUP" }]);
      await db.exec(
        "update app_private.voice_seats set until_at=now()-interval '1 second' where left_at is null",
      );
      await db.exec("select app_private.voice_sweep()");
      assert.equal((await action(u[1], "pass", legacy, study.room.id)).error, "unavailable");
      await db.exec("select app_private.voice_sweep(null, true)");
      assert.equal((await action(u[1], "peek", legacy)).room, undefined);
    } finally {
      await db.close();
    }
  },
);
