import assert from "node:assert/strict";
import { test } from "node:test";
import { VoiceEngine, callLabel } from "../src/lib/voice-engine.ts";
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
function setup({ mic = true, respond } = {}) {
  const commands = [],
    actions = [],
    labels = [];
  let frame = null;
  const native = {
    prepare: async (id) => {
      actions.push("prepare:" + id);
    },
    connect: async (id, url, token) => {
      actions.push("connect:" + id + ":" + token);
    },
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
    send: async (cmd) => {
      commands.push(cmd);
      if (respond) return respond(cmd);
      if (cmd.op === "start") return { room };
      if (cmd.op === "ring") return { room: { ...room, status: "ringing" } };
      if (cmd.op === "pass")
        return { room: { ...room, status: "active" }, pass: { url: "url", token: "token" } };
      if (cmd.op === "accept" || cmd.op === "tick") return { room: { ...room, status: "active" } };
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
  return { engine, commands, actions, labels, frame: () => frame };
}
test("calling never opens a microphone before acceptance and passes stay out of the view state", async () => {
  const { engine, commands, actions, frame } = setup();
  await engine.start("direct", "t", "key");
  assert.equal(callLabel(frame(), 0), "Calling…");
  assert.deepEqual(actions, ["permission", "prepare:r"]);
  await engine.pulse(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(frame().connected, true);
  assert.equal(callLabel(frame(), frame().since + 65000), "01:05");
  assert.ok(!JSON.stringify(frame()).includes("token"));
  await engine.toggle("muted");
  await engine.toggle("speaker");
  assert.ok(actions.includes("mute:true"));
  assert.ok(actions.includes("speaker:true"));
  engine.minimize(true);
  assert.equal(frame().minimized, true);
  engine.connection(false);
  assert.equal(callLabel(frame(), 0), "Reconnecting…");
  await engine.leave();
  assert.equal(frame(), null);
  assert.equal(commands.at(-1).op, "leave");
  assert.equal(commands.at(-1).used, 123);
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
test("recipient must receive a separate scoped pass before joining", async () => {
  const { engine, commands, actions } = setup();
  await engine.incoming("t", "r");
  await engine.accept();
  assert.deepEqual(
    commands.map((c) => c.op),
    ["ring", "accept", "pass"],
  );
  assert.deepEqual(actions, ["permission", "dismiss:r", "prepare:r", "connect:r:token"]);
});
test("a late media pass after hangup cannot reconnect audio", async () => {
  let release;
  const delayed = new Promise((resolve) => {
    release = resolve;
  });
  const { engine, actions, frame } = setup({
    respond: (cmd) =>
      cmd.op === "pass"
        ? delayed
        : cmd.op === "start"
          ? { room: { ...room, kind: "group", status: "active" } }
          : { result: "ended" },
  });
  const starting = engine.start("group", "t", "key");
  await new Promise((resolve) => setImmediate(resolve));
  await engine.leave();
  release({ room, pass: { url: "url", token: "token" } });
  await starting;
  assert.equal(frame(), null);
  assert.ok(!actions.includes("connect:r:token"));
});
test("busy calls surface the reason and call controls never invalidate all message caches", async () => {
  const { engine, labels, frame } = setup({ respond: () => ({ error: "busy" }) });
  await engine.start("direct", "t", "key");
  assert.match(labels[0], /another call/);
  assert.equal(frame(), null);
  assert.deepEqual(invalidationTargets("/v1/voice/action"), []);
});
