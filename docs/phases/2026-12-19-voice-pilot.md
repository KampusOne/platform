# Android voice pilot · 19 December 2026

The mobile app has one audio-only call controller. Private calls originate in accepted DMs. Study groups and group chats use the same controller with a Join banner. Announcement channels have no voice rooms. Long press the call control to see your recent history for the conversation. A minimized call stays at the top of the app. Its ongoing Android notification restores the same call.

## Staging requirements

1. Review and apply `database/neon/migrations/20261219010000_voice_pilot.sql` after the existing DM, moderation, circles and group study migrations. Use the private Worker database role with access to these tables and functions. No mobile account should have SQL access.
2. Configure Worker secrets `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `FCM_SERVICE_ACCOUNT_JSON` and bindings `LIVEKIT_URL=wss://<project>.livekit.cloud`, `UNIFIED_SCHEMA_READY=true`. Keep LiveKit auto-recording and egress off. Each device publishes one microphone stream. Nothing records conversations in the app.
3. Configure Firebase for the Android build, enable push in the existing institution runtime and use `PUBLIC_API_ORIGIN` matching the app API. Native display receipts accept only `https://mobile.kampusone.app/api` or `https://platformp.divine-haze-54eb.workers.dev`. A receipt only acknowledges delivery of the incoming alert. It expires with the invite and cannot join the room.
4. Run a clean Android prebuild and install the new native build on test phones. The Expo config plugin adds LiveKit, Firebase messaging, the locked-screen activity and the microphone foreground service. Existing builds without the bridge hide calls. Use `KAMPUS_VOICE_NATIVE=off` during clean prebuild for an Android binary without the call plugin.
5. Keep `VOICE_PILOT_MODE` unset until ready. Enroll both test accounts separately with the following parameterized SQL. Bind the account and institution UUIDs for each consenting tester. Set `VOICE_PILOT_MODE=private` first. Group testing requires both `VOICE_PILOT_MODE=groups` and `groups_enabled=true` on each enrolled row.

```sql
insert into app_private.voice_pilot(user_id, institution_id, groups_enabled)
select user_id, university_id, false from public.profiles
where user_id = $1::uuid and university_id = $2::uuid and deleted_at is null
on conflict (user_id) do nothing;
```

The pilot limits starts to three per minute and twelve per hour per starter. Group users can acquire up to ten new seats per minute. Maximum room duration is 45 minutes. A 25-second LiveKit pass authorizes one room and one seat. The Worker rechecks tenant, membership, account restrictions, DM status, pending introductions, suspensions and blocks before issuing that pass. Eligibility and leases are checked again during calls. Provider cleanup work is retried by the existing minute cron. The Worker never places a voice pass in a push notification.

For rollback set `VOICE_PILOT_MODE=off` with credentials still configured. Wait until the cron has closed open rooms and drained `app_private.voice_cleanup` before removing credentials. Inspect `voice.cleanup_failed`, `voice.cleanup_retry`, `voice.dispatch_failed` and `voice.push_failed` events, plus any increasing retry counts. No broad enrollment or paid rollout is enabled by this change.

## Release gates on actual phones

- Use two enrolled Android phones with different accounts and networks. Check Calling before display acknowledgment and Ringing after display. Test foreground, background, screen locked, notification permission denied and notification category disabled. Android controls full-screen intent access, sound, vibration, notification order and screen unlock. Confirm the heads-up fallback and document when unlock is required.
- Check explicit acceptance, decline, busy, no answer after 40 seconds, one missed-call entry, simultaneous devices, microphone denial, blocking during a call, logout and hanging up from both ends. Confirm that the microphone starts only on acceptance or group join. Verify earpiece, speaker, mute, minimization, return and notification hangup. Verify ordinary notifications and token refresh still work.
- Move between Wi-Fi and mobile data on a mid-range device. Check Reconnecting and recovery before the 21-second audio grace expires. Test longer outages and app termination. A seat expires after 35 seconds without renewal. Cron cleanup can take an additional minute.
- For groups check exactly one invitation per eligible member, excluding muted notifications. Race several joins for seat six. Verify rejection of a seventh person, nonmembers and removed members. Check that the starter can leave, others continue and the starter can rejoin. The last departure opens a 20-second reconnect window before the banner clears on refresh.
- Compare microphone traffic with the LiveKit project usage report for the same isolated pilot window. Enter actual provider spend in the same currency and date range. Hold broad release until cost and data use have been reviewed. Phone testing, live delivery and billing measurements require a configured pilot.

## Participant-minute review

Bind the institution UUID, UTC start and end timestamps and actual spend for that isolated pilot. Include only completed test calls within that window. Android reports the app UID's combined network byte delta. Other transfers can increase it and a dropped connection may leave a partial measurement. The app duration includes connection setup and can include lease expiry. Use provider usage for final billing.

```sql
with pilot as (
  select extract(epoch from (left_at - joined_at)) / 60.0 as minutes, bytes_used
  from app_private.voice_seats
  where institution_id = $1::uuid
    and joined_at >= $2::timestamptz and left_at < $3::timestamptz and left_at > joined_at
)
select count(*) as completed_seats,
       count(*) filter (where bytes_used > 0) as seats_with_traffic,
       sum(minutes) as estimated_participant_minutes,
       sum(bytes_used) / 1000000.0 / nullif(sum(minutes) filter (where bytes_used > 0), 0)
          as estimated_mb_per_measured_minute,
       $4::numeric / nullif(sum(minutes), 0) as estimated_cost_per_minute
from pilot;
```

## Local verification

Run `node --test mobile/tests/voice-engine.test.mjs` from the repository root. From `server`, run `npm exec -- vitest run tests/voice-pilot.test.mjs tests/voice-provider.test.ts`. The database tests use isolated PGlite fixtures and apply the migration twice. They do not write to a live institution. Native prebuild, Kotlin compilation and local render checks supplement these tests. They cannot verify real handset audio routing, notification delivery or usage charges.
