import assert from "node:assert/strict";
import { test } from "node:test";
import { VoiceEngine, callLabel, callPortrait, callPhase } from "../src/lib/voice-engine.ts";
import { invalidationTargets } from "../src/lib/request-policy.ts";
const room = {
  id: "r",
  threadId: "t",
  kind: "direct",
  status: "calling",
  seconds: 0,
  expires: Date.now() + 40000,
  participants: [],
  starter: "a",
  title: "Student",
};
const offer = { id: 4, kind: "offer", data: { round: 1, sdp: "offer" } };
const answer = { id: 9, kind: "answer", data: { round: 1, sdp: "answer" } };
function setup({ mic = true, respond, live } = {}) {
  const commands = [],
    banners = [],
    invites = [],
    actions = [],
    signals = [],
    labels = [];
  let frame = null;
  const native = {
    invite: (...args) => invites.push(args),
    presentation: (id, phase, muted, since, image) => banners.push({ id, phase, muted, since, image }),
    prepare: async (id) => {
      actions.push("prepare:" + id);
    },
    speakers: true,
    open: async (id, ice, starter) => {
      actions.push("open:" + id + ":" + (starter ? "starter" : "peer") + ":" + ice.length);
    },
    receive: (id, signals) => actions.push("receive:" + signals.map((signal) => signal.kind).join()),
    answered: (id) => actions.push("answered:" + id),
    release: () => actions.push("release"),
    confirm: async () => 24,
    stop: async (id) => {
      actions.push("stop:" + id);
      return 123;
    },
    dismiss: (id) => actions.push("dismiss:" + id),
    mute: async (id, value) => actions.push("mute:" + value),
    speaker: async (id, value) => actions.push("speaker:" + value),
  };
  const engine = new VoiceEngine({
    user: "a",
    native,
    live,
    signal: async (at, kind, data) => {
      signals.push({ room: at.id, kind, data });
      return { kept: signals.length };
    },
    send: async (cmd) => {
      commands.push(cmd);
      if (respond) return respond(cmd);
      if (cmd.op === "start") return { room, ice: [{ urls: ["stun:example.invalid"] }] };
      if (cmd.op === "ring") return { room: { ...room, status: "ringing", starter: "b" } };
      if (cmd.op === "accept") return { room: { ...room, status: "active", starter: "b" }, signals: [offer], ice: [] };
      if (cmd.op === "tick") return { room: { ...room, status: "active" }, signals: [answer] };
      return { result: "ended" };
    },
    requestMic: async () => {
      actions.push("permission");
      return mic;
    },
    update: (next) => {
      frame = next;
    },
    toast: (text) => labels.push(text),
    refresh: () => {},
  });
  return { engine, commands, actions, signals, labels, banners, invites, frame: () => frame };
}
test("the caller prepares the connection while it rings and is connected only when the phones really speak", async () => {
  const { engine, commands, actions, signals, frame } = setup();
  await engine.start("direct", "t", "key");
  assert.equal(callLabel(frame(), 0), "Calling…");
  assert.deepEqual(actions, ["permission", "prepare:r", "open:r:starter:1"]);
  await engine.signal("r", "offer", { round: 1, sdp: "offer" });
  assert.deepEqual(signals, [{ room: "r", kind: "offer", data: { round: 1, sdp: "offer" } }]);
  await engine.pulse(true);
  assert.deepEqual(actions.slice(3), ["receive:answer", "answered:r"]);
  assert.equal(callLabel(frame(), 0), "Connecting…");
  assert.equal(frame().connected, false);
  engine.linked("another-room", "connected");
  assert.equal(frame().connected, false);
  engine.linked("r", "connected");
  assert.equal(frame().connected, true);
  assert.equal(callLabel(frame(), frame().since + 65000), "01:05");
  await engine.pulse(true);
  assert.equal(commands.at(-1).after, 9);
  assert.equal(actions.filter((a) => a === "receive:answer").length, 1);
  await engine.toggle("muted");
  await engine.toggle("speaker");
  assert.ok(actions.includes("mute:true"));
  assert.ok(actions.includes("speaker:true"));
  engine.minimize(true);
  assert.equal(frame().minimized, true);
  engine.quality("r", "weak");
  assert.equal(frame().quality, "weak");
  engine.linked("r", "reconnecting");
  assert.equal(callLabel(frame(), 0), "Reconnecting…");
  engine.linked("r", "connected");
  assert.equal(frame().reconnecting, false);
  await engine.leave();
  assert.equal(frame(), null);
  assert.equal(commands.at(-1).op, "leave");
  assert.equal(commands.at(-1).used, 123);
});
test("a call that never connects or loses its network for good ends by itself", async () => {
  const { engine, commands, labels, frame } = setup();
  await engine.start("direct", "t", "key");
  engine.linked("r", "lost");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(frame(), null);
  assert.deepEqual(labels, ["Connection lost"]);
  assert.equal(commands.at(-1).op, "leave");
});
test("a weak network gets three tries to leave a message, and a finished call none", async () => {
  let tries = 0;
  const engine = new VoiceEngine({
    user: "a", native: { prepare: async () => {}, open: async () => {}, receive() {}, answered() {}, stop: async () => 0, confirm: async () => 0 },
    send: async (cmd) => cmd.op === "start" ? { room } : { result: "ended" },
    signal: async () => { if (++tries < 3) throw new Error("offline"); return {}; },
    requestMic: async () => true, update() {}, toast() {}, refresh() {},
  });
  await engine.start("direct", "t", "key");
  await engine.signal("r", "offer", { round: 1, sdp: "offer" });
  assert.equal(tries, 3);
  await engine.leave();
  await engine.signal("r", "candidates", { round: 1, candidates: [] });
  assert.equal(tries, 3);
});
test("a connected call asks the server far less often than one that is connecting", async () => {
  const slow = setup({ live: () => true });
  await slow.engine.start("direct", "t", "key");
  await slow.engine.pulse(true);
  slow.engine.linked("r", "connected");
  const before = slow.commands.length;
  for (let n = 0; n < 5; n++) await slow.engine.pulse();
  assert.equal(slow.commands.length, before);
  await slow.engine.leave();
});
test("ringing and declining request no microphone access", async () => {
  const { engine, commands, actions, frame } = setup();
  await engine.incoming("t", "r");
  assert.equal(callLabel(frame(), 0), "Incoming voice call");
  assert.deepEqual(actions, []);
  await engine.leave();
  assert.deepEqual(
    commands.map((c) => c.op),
    ["ring", "decline"],
  );
});
test("denied permission declines an invite and prevents outgoing calls", async () => {
  const { engine, commands, actions } = setup({ mic: false });
  await engine.start("group", "g", "key");
  assert.equal(commands.length, 0);
  await engine.incoming("t", "r");
  await engine.accept();
  assert.deepEqual(
    commands.map((c) => c.op),
    ["ring", "decline"],
  );
  assert.equal(actions.includes("prepare:r"), false);
});
test("the recipient opens the microphone on answering and starts from the caller's waiting offer", async () => {
  const { engine, commands, actions } = setup();
  await engine.incoming("t", "r");
  await engine.accept();
  assert.deepEqual(
    commands.map((c) => c.op),
    ["ring", "accept"],
  );
  assert.deepEqual(actions, ["permission", "dismiss:r", "prepare:r", "open:r:peer:0", "receive:offer", "answered:r"]);
});
test("hanging up while the audio is still opening leaves nothing running", async () => {
  let release;
  const opening = new Promise((resolve) => {
    release = resolve;
  });
  const { engine, actions, frame } = setup();
  engine.deps.native.open = async () => {
    actions.push("open");
    await opening;
  };
  const starting = engine.start("direct", "t", "key");
  await new Promise((resolve) => setImmediate(resolve));
  await engine.leave();
  release();
  await starting;
  assert.equal(frame(), null);
  assert.ok(actions.includes("stop:r"));
  assert.ok(!actions.some((a) => a.startsWith("receive") || a.startsWith("answered")));
});
test("busy calls surface the reason and call controls never invalidate all message caches", async () => {
  const { engine, labels, frame, actions } = setup({ respond: () => ({ error: "busy" }) });
  await engine.start("direct", "t", "key");
  assert.match(labels[0], /another call/);
  assert.equal(frame(), null);
  assert.deepEqual(actions, ["permission", "release"]);
  assert.deepEqual(invalidationTargets("/v1/voice/action"), []);
});
test("dialing shows the DM photo and waits for a ring receipt before switching status", async () => {
  const { engine, frame, banners } = setup({
    respond: (cmd) => cmd.op === "start" ? { room } : { room: { ...room, status: "ringing" } },
  });
  await engine.start("direct", "t", "key", "k1:avatar:31");
  assert.equal(callPortrait(frame(), "a"), "k1:avatar:31");
  assert.equal(banners.at(-1).phase, "calling");
  assert.equal(banners.at(-1).image, "k1:avatar:31");
  await engine.pulse(true);
  assert.equal(callPhase(frame()), "ringing");
  assert.equal(banners.at(-1).phase, "ringing");
  assert.equal(frame().connected, false);
  await engine.leave();
});
test("notification controls keep the room and timer, reject stale actions and hang up without opening the app", async () => {
  const { engine, frame, actions, banners, commands } = setup();
  await engine.start("direct", "t", "key");
  await engine.pulse(true);
  engine.linked("r", "connected");
  const since = frame().since;
  engine.minimize(true);
  await engine.notificationControl("leave", "old-room");
  await engine.notificationControl("return", "old-room");
  assert.equal(frame().minimized, true);
  await engine.notificationControl("mute", "r");
  await engine.notificationControl("mute", "r");
  assert.equal(actions.filter((a) => a === "mute:true").length, 1);
  assert.equal(banners.at(-1).muted, true);
  assert.equal(frame().minimized, true);
  engine.connection(false);
  assert.equal(banners.at(-1).phase, "reconnecting");
  engine.connection(true);
  assert.equal(banners.at(-1).phase, "active");
  assert.equal(banners.at(-1).since, since);
  await engine.notificationControl("return", "r");
  assert.equal(frame().minimized, false);
  await engine.notificationControl("unmute", "r");
  assert.equal(frame().muted, false);
  engine.minimize(true);
  await engine.notificationControl("leave", "r");
  assert.equal(frame(), null);
  assert.equal(commands.at(-1).op, "leave");
  assert.equal(actions.filter((a) => a === "stop:r").length, 1);
});
test("ongoing controls cannot act on an unanswered invite", async () => {
  const { engine, frame, actions, banners } = setup();
  await engine.incoming("t", "r");
  await engine.notificationControl("mute", "r");
  await engine.notificationControl("leave", "r");
  assert.equal(frame().incoming, true);
  assert.deepEqual(actions, []);
  assert.deepEqual(banners, []);
  await engine.leave();
});
test("a foreground invite never includes a photo URL and ignores stale or mismatched rooms", async () => {
  const inbound = { ...room, status: "ringing", starter: "b",
    participants: [{ id: "b", name: "Student", imageUrl: "https://example.org/photo" }] };
  const pending = setup({ respond: () => ({ room: inbound }) });
  await pending.engine.incoming("t", "another-room");
  assert.equal(pending.frame(), null);
  await pending.engine.incoming("t", "r");
  await pending.engine.incoming("t", "r");
  assert.deepEqual(pending.invites, [["r", "t", "a", "Student", room.expires, ""]]);
  assert.equal(callPortrait(pending.frame(), "a"), "https://example.org/photo");
  const expired = setup({ respond: () => ({ room: { ...inbound, expires: 1 } }) });
  await expired.engine.incoming("t", "r");
  assert.deepEqual(expired.invites, []);
  assert.equal(expired.frame(), null);
});
