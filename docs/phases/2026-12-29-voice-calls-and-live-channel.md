# Voice calls in direct chats, and the live channel

29 December 2026. Requested by the owner: voice calls only, in direct messages.

## What it does

Two students who already accepted each other in a direct chat can call each other. The phones speak to each
other directly (WebRTC, Opus with error correction). Sound never passes the KampusOne server and is never stored.
Cloudflare's relay carries the encrypted sound only when two networks hide the phones from each other.

- `app_private.voice_action` keeps the rules it had: both people accepted the chat, same school, no blocks, no
  suspension, one call at a time, 40 seconds of ringing, a 45 minute limit, a missed call message in the chat.
- `app_private.voice_signals` holds how to reach the other phone. Only a phone that is in the call can write
  there, at most 120 messages a side. Rows go when the call ends.
- `POST /v1/voice/signal` writes them, and `POST /v1/voice/action` with `engine: "direct"` returns the new ones.
- `lib/turn.ts` asks Cloudflare for a relay password that lasts three hours. The key itself stays on the server
  as the secret `TURN_RELAY` (key number, colon, key secret). Without it calls still work between open networks.
- A person can switch calls off under Settings, Privacy and safety, Profile visibility.
- The dashboard switch "Voice calls" stops every call.

## Which apps can call

The web app can as soon as it is published. An Android app needs a new build, because the sound part is native code.
Apps installed today keep working and show no call button. They are not woken for a call they could not answer;
a new app says it can call by registering its version with `+calls`.

## The live channel

`LiveUser` was written in October and left off. It is now bound as a Durable Object and switched on with
`LIVE_UPDATES_ENABLED` inside `KAMPUSONE_FEATURES`. It only ever says "look again" and names the screen; every
look is an ordinary, checked request. A connection may stay open for 15 minutes before the account is checked again
(it was one minute, which would have cost more requests than asking every minute).

Cost on the Workers Free plan: 100,000 hub requests a day. A change for somebody who is not connected costs one
request and no storage. When the allowance runs out the server answers new connections with `FEATURE_DISABLED`
for ten minutes at a time and the apps go back to asking by themselves.

To switch it off: set `LIVE_UPDATES_ENABLED` to `false` in `KAMPUSONE_FEATURES` and deploy. Do not remove the class.

## Checked

Local: a full call between two browsers through the real routes and database (ring, answer, mute, minimise, hang up,
decline), 1.3 seconds from answering to hearing each other without the live channel; blocked, suspended and opted-out
people; strangers and other devices. The Android part is compiled by the source check. It has not run on a phone yet.
