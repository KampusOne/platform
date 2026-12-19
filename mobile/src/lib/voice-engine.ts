export type VoiceKind = "direct" | "group";
export type Member = { id: string; name: string; imageUrl: string | null; muted: boolean };
export type VoiceRoom = {
  id: string;
  kind: VoiceKind;
  threadId: string;
  starter: string;
  title: string;
  status: "calling" | "ringing" | "active";
  seconds: number;
  expires: number;
  full: boolean;
  participants: Member[];
};
export type Frame = {
  room: VoiceRoom;
  incoming: boolean;
  connected: boolean;
  reconnecting: boolean;
  muted: boolean;
  speaker: boolean;
  minimized: boolean;
  since: number;
};
export type Reply = {
  room?: VoiceRoom;
  available?: boolean;
  pass?: { url: string; token: string };
  error?: string;
  result?: string;
};
export type Command = {
  op: "peek" | "ring" | "tick" | "start" | "pass" | "leave" | "accept" | "decline";
  kind: VoiceKind;
  threadId: string;
  roomId?: string;
  muted?: boolean;
  used?: number;
  requestId?: string;
};
export type NativeVoice = {
  account: (user: string) => void;
  pending: () => Promise<string | null>;
  dismiss: (id: string) => void;
  prepare: (id: string, thread: string, user: string, title: string) => Promise<boolean>;
  connect: (id: string, url: string, token: string) => Promise<boolean>;
  confirm: (id: string) => Promise<number>;
  stop: (id: string) => Promise<number>;
  mute: (id: string, on: boolean) => Promise<boolean>;
  speaker: (id: string, on: boolean) => Promise<boolean>;
};
type Dependencies = {
  user: string;
  native: NativeVoice;
  send: (command: Command) => Promise<Reply>;
  requestMic: () => Promise<boolean>;
  update: (frame: Frame | null) => void;
  toast: (text: string) => void;
  refresh: (thread: string) => void;
};
const messages: Record<string, string> = {
  busy: "Already on another call.",
  full: "This call is full. Try again when someone leaves.",
  unavailable: "Voice calls are unavailable in this chat.",
  limit: "Call limit reached. Try again later.",
  missed: "No answer",
  declined: "Call declined",
  cancelled: "Call cancelled",
  disconnected: "Connection lost",
  answeredElsewhere: "Call handled on another device.",
  ended: "Call ended",
  left: "You left the call.",
};
export function callLabel(frame: Frame, now: number) {
  if (frame.incoming) return "Incoming voice call";
  if (frame.reconnecting) return "Reconnecting…";
  if (frame.room.status !== "active") return frame.room.status === "ringing" ? "Ringing…" : "Calling…";
  if (!frame.connected) return "Connecting…";
  const elapsed = Math.max(0, Math.floor((now - frame.since) / 1000));
  return String(Math.floor(elapsed / 60)).padStart(2, "0") + ":" + String(elapsed % 60).padStart(2, "0");
}
function scope(room: VoiceRoom) {
  return { kind: room.kind, threadId: room.threadId, roomId: room.id };
}
const micHint = "Allow microphone access to join a voice call.";

/** One controller per authenticated account. Only the active in-memory native room receives its pass. */
export class VoiceEngine {
  private readonly deps: Dependencies;
  private disposed = false;
  private action = false;
  private joining = false;
  private refreshing = false;
  private lastTick = 0;
  private nativeRecovering = false;
  private sequence = 0;
  private used = 0;
  private frame: Frame | null = null;
  constructor(deps: Dependencies) {
    this.deps = deps;
  }
  get room() {
    return this.frame?.room;
  }
  private update(change: Partial<Frame>) {
    if (this.frame && !this.disposed) {
      this.frame = { ...this.frame, ...change };
      this.deps.update(this.frame);
    }
  }
  private setRoom(room: VoiceRoom, incoming: boolean) {
    this.frame = {
      room,
      incoming,
      connected: false,
      reconnecting: false,
      muted: false,
      speaker: false,
      minimized: false,
      since: Date.now() - room.seconds * 1000,
    };
    this.deps.update(this.frame);
  }
  minimize(value: boolean) {
    this.update({ minimized: value });
  }
  dispose() {
    this.disposed = true;
    this.sequence++;
    if (this.frame) void this.deps.native.stop(this.frame.room.id).catch(() => {});
    this.frame = null;
  }
  private failure(out: Reply) {
    const code = out.error || out.result || "unavailable";
    return messages[code] || messages.unavailable!;
  }
  async start(kind: VoiceKind, threadId: string, requestId: string) {
    if (this.frame) {
      this.minimize(false);
      return;
    }
    if (this.action || this.disposed) return;
    this.action = true;
    try {
      if (!(await this.deps.requestMic())) {
        this.deps.toast(micHint);
        return;
      }
      if (this.disposed || this.frame) return;
      const out = await this.deps.send({ op: "start", kind, threadId, requestId });
      if (this.disposed) return;
      if (!out.room) {
        this.deps.toast(this.failure(out));
        return;
      }
      await this.prepare(out.room);
    } catch {
      if (!this.disposed) this.deps.toast("Could not start the call. Check your connection and try again.");
    } finally {
      this.action = false;
    }
  }
  async incoming(threadId: string, roomId: string) {
    if (this.disposed || this.frame || this.action) return;
    this.action = true;
    try {
      const out = await this.deps.send({ op: "ring", kind: "direct", threadId, roomId });
      if (!this.disposed && out.room && out.room.status === "ringing") this.setRoom(out.room, true);
    } finally {
      this.action = false;
    }
  }
  async accept() {
    if (this.disposed || !this.frame?.incoming || this.action) return;
    this.action = true;
    const { room } = this.frame;
    try {
      if (!(await this.deps.requestMic())) {
        this.deps.toast(micHint);
        await this.leave();
        return;
      }
      if (this.disposed || this.room?.id !== room.id) return;
      this.deps.native.dismiss(room.id);
      const out = await this.deps.send({ op: "accept", ...scope(room) });
      if (this.disposed || this.room?.id !== room.id) return;
      if (!out.room) {
        await this.finish(this.failure(out));
        return;
      }
      await this.prepare(out.room);
    } catch {
      if (!this.disposed) await this.finish("Could not answer the call.");
    } finally {
      this.action = false;
    }
  }
  private async prepare(room: VoiceRoom) {
    this.setRoom(room, false);
    this.used = 0;
    this.lastTick = 0;
    const at = ++this.sequence;
    try {
      await this.deps.native.prepare(room.id, room.threadId, this.deps.user, room.title);
      if (this.sequence !== at) {
        void this.deps.native.stop(room.id).catch(() => {});
        return;
      }
      if (room.status === "active") await this.connect(room);
    } catch {
      if (this.sequence === at) await this.leave("Could not start call audio.");
    }
  }
  private async connect(room: VoiceRoom) {
    if (this.joining || !this.frame || this.frame.connected || this.disposed) return;
    this.joining = true;
    const at = this.sequence;
    try {
      const out = await this.deps.send({ op: "pass", ...scope(room) });
      if (at !== this.sequence) return;
      if (!out.pass || !out.room) {
        await this.finish(this.failure(out));
        return;
      }
      await this.deps.native.connect(room.id, out.pass.url, out.pass.token);
      if (at === this.sequence)
        this.update({ connected: true, since: Date.now() - out.room.seconds * 1000, reconnecting: false });
    } catch {
      if (at === this.sequence) await this.leave("Could not connect audio. Please try again.");
    } finally {
      this.joining = false;
    }
  }
  async pulse(force = false) {
    if (this.disposed || !this.frame || this.refreshing || this.action) return;
    const { room, incoming, muted } = this.frame;
    const now = Date.now();
    if (incoming && now > room.expires) {
      await this.finish("Missed voice call");
      return;
    }
    if (!force && now - this.lastTick < (room.status === "active" ? 5000 : 1700)) return;
    this.lastTick = now;
    const at = this.sequence;
    this.refreshing = true;
    try {
      const out = await this.deps.send(
        incoming ? { op: "peek", ...scope(room) } : { op: "tick", ...scope(room), muted, used: this.used },
      );
      if (at !== this.sequence || this.action) return;
      if (!out.room || (incoming && out.room.status === "active")) {
        await this.finish(incoming ? "" : this.failure(out));
        return;
      }
      if (!incoming) {
        this.used = await this.deps.native.confirm(room.id);
        if (at !== this.sequence) return;
      }
      this.update({ room: out.room, reconnecting: this.nativeRecovering });
      if (!incoming && out.room.status === "active" && !this.frame?.connected) void this.connect(out.room);
    } catch (e) {
      if (at !== this.sequence) return;
      if (e instanceof Error && "status" in e && [401, 403, 404].includes(Number(e.status)))
        await this.finish("Call access ended.");
      else this.update({ reconnecting: true });
    } finally {
      this.refreshing = false;
    }
  }
  connection(online: boolean) {
    this.nativeRecovering = !online;
    this.update({ reconnecting: !online });
  }
  async toggle(key: "muted" | "speaker") {
    if (!this.frame?.connected || this.disposed) return;
    const at = this.sequence;
    const value = !this.frame[key];
    try {
      await this.deps.native[key === "muted" ? "mute" : "speaker"](this.frame.room.id, value);
      if (at !== this.sequence) return;
      this.update({ [key]: value });
      if (key === "muted") void this.pulse(true);
    } catch {
      this.deps.toast(
        key === "muted" ? "Microphone state did not change." : "That audio output is unavailable.",
      );
    }
  }
  private async finish(label: string) {
    const room = this.room;
    if (!room) return 0;
    this.sequence++;
    this.frame = null;
    this.nativeRecovering = false;
    this.deps.update(null);
    const used = await this.deps.native.stop(room.id).catch(() => 0);
    if (!this.disposed) {
      if (label) this.deps.toast(label);
      this.deps.refresh(room.threadId);
    }
    return used;
  }
  async leave(label = "") {
    if (!this.frame || this.disposed) return;
    const { room, incoming } = this.frame;
    const used = await this.finish(label);
    if (this.disposed) return;
    try {
      await this.deps.send({ op: incoming ? "decline" : "leave", ...scope(room), used });
      if (!this.disposed) this.deps.refresh(room.threadId);
    } catch {
      if (!this.disposed) this.deps.toast("Disconnected locally. The room will time out.");
    }
  }
}
