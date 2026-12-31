import type { CallLink, CallQuality, CallSignal, IceServer, SignalData } from "./call-peer";
export type PeerPass = {
  url: string;
  ticket: string;
  expires: number;
  iceServers: {urls:string[]; username?:string; credential?:string}[];
};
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
  // The invitee is not seated until acceptance. Keep the existing DM portrait for dialing.
  previewImage: string | null;
  quality: CallQuality["level"];
};
export type Reply = {
  room?: VoiceRoom;
  available?: boolean;
  /** What the other phone left for this one, and the addresses that help two phones find each other. */
  signals?: CallSignal[];
  ice?: IceServer[];
  error?: string;
  result?: string;
};
export type Command = {
  op: "peek" | "ring" | "tick" | "start" | "leave" | "accept" | "decline";
  kind: VoiceKind;
  threadId: string;
  roomId?: string;
  muted?: boolean;
  used?: number;
  requestId?: string;
  after?: number;
};
export type NativeVoice = {
  account: (user: string) => void;
  pending: () => Promise<string | null>;
  dismiss: (id: string) => void;
  prepare: (id: string, thread: string, user: string, title: string) => Promise<boolean>;
  /** Starts the direct connection. The one who called makes the offer, so it is ready before the other phone answers. */
  open: (id: string, ice: IceServer[], starter: boolean) => Promise<boolean>;
  receive: (id: string, signals: CallSignal[]) => void;
  answered: (id: string) => void;
  /** False where the browser alone decides which speaker is used. */
  speakers: boolean;
  confirm: (id: string) => Promise<number>;
  invite?: (id: string, thread: string, user: string, caller: string, expires: number, avatar: string) => void;
  presentation?: (id: string, state: string, muted: boolean, since: number, avatar: string) => void;
  stop: (id: string) => Promise<number>;
  mute: (id: string, on: boolean) => Promise<boolean>;
  speaker: (id: string, on: boolean) => Promise<boolean>;
  /** Lets go of a microphone that was opened for a call which did not start. */
  release?: () => void;
};
type Dependencies = {
  user: string;
  native: NativeVoice;
  send: (command: Command) => Promise<Reply>;
  signal: (room: VoiceRoom, kind: CallSignal["kind"], data: SignalData) => Promise<Reply>;
  requestMic: () => Promise<boolean>;
  /** True while the server says by itself when something about the call changed. */
  live?: () => boolean;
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
export function callPortrait(frame: Frame, me: string) {
  if (frame.room.kind !== "direct") return null;
  return frame.room.participants.find((member) => member.id !== me)?.imageUrl ?? frame.previewImage;
}
export function callPhase(frame: Frame) {
  if (frame.reconnecting) return "reconnecting";
  if (frame.room.status !== "active") return frame.room.status;
  return frame.connected ? "active" : "connecting";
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
  private refreshing = false;
  private lastTick = 0;
  private nativeRecovering = false;
  private sequence = 0;
  private used = 0;
  private heard = 0;
  private open = false;
  private frame: Frame | null = null;
  constructor(deps: Dependencies) {
    this.deps = deps;
  }
  get room() {
    return this.frame?.room;
  }
  private present() {
    const frame = this.frame;
    if (!frame || frame.incoming || this.disposed) return;
    this.deps.native.presentation?.(
      frame.room.id, callPhase(frame), frame.muted, frame.since,
      frame.room.kind === "group" ? "group" : callPortrait(frame, this.deps.user) ?? "",
    );
  }
  private update(change: Partial<Frame>) {
    if (this.frame && !this.disposed) {
      this.frame = { ...this.frame, ...change };
      this.deps.update(this.frame);
      this.present();
    }
  }
  private setRoom(room: VoiceRoom, incoming: boolean, previewImage: string | null = null) {
    this.frame = {
      room,
      incoming,
      connected: false,
      reconnecting: false,
      muted: false,
      speaker: false,
      minimized: false,
      since: Date.now() - room.seconds * 1000,
      previewImage,
      quality: "good",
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
  async start(kind: VoiceKind, threadId: string, requestId: string, previewImage: string | null = null) {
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
      await this.prepare(out, previewImage);
    } catch {
      if (!this.disposed) this.deps.toast("Could not start the call. Check your connection and try again.");
    } finally {
      if (!this.frame) this.deps.native.release?.();
      this.action = false;
    }
  }
  async incoming(threadId: string, roomId: string) {
    if (this.disposed || this.frame || this.action) return;
    this.action = true;
    try {
      const out = await this.deps.send({ op: "ring", kind: "direct", threadId, roomId });
      const room = out.room;
      if (!this.disposed && room && room.status === "ringing" && room.id === roomId && room.threadId === threadId && room.expires > Date.now()) {
        this.setRoom(room, true);
        // A foreground inbox event may win the race with FCM. Android deduplicates by room.
        const image = room.participants.find((p) => p.id === room.starter)?.imageUrl;
        this.deps.native.invite?.(room.id, room.threadId, this.deps.user, room.title, room.expires,
          image?.startsWith("k1:avatar:") ? image : "");
      }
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
      await this.prepare(out);
    } catch {
      if (!this.disposed) await this.finish("Could not answer the call.");
    } finally {
      if (!this.frame) this.deps.native.release?.();
      this.action = false;
    }
  }
  private async prepare(out: Reply, previewImage: string | null = null) {
    const room = out.room!;
    this.setRoom(room, false, previewImage);
    this.used = 0;
    this.lastTick = 0;
    this.heard = 0;
    this.open = false;
    const at = ++this.sequence;
    try {
      await this.deps.native.prepare(room.id, room.threadId, this.deps.user, room.title);
      if (this.sequence !== at) {
        void this.deps.native.stop(room.id).catch(() => {});
        return;
      }
      this.present();
      await this.deps.native.open(room.id, out.ice ?? [], room.starter === this.deps.user);
      if (this.sequence !== at) return;
      this.open = true;
      this.hear(room, out.signals);
    } catch {
      if (this.sequence === at) await this.leave("Could not start call audio.");
    }
  }
  /** Hands what the other phone left to the connection, once and in order. */
  private hear(room: VoiceRoom, signals: CallSignal[] = []) {
    if (!this.open) return;
    const fresh = signals.filter((signal) => (signal.id ?? 0) > this.heard);
    if (fresh.length) {
      this.heard = Math.max(...fresh.map((signal) => signal.id ?? 0));
      this.deps.native.receive(room.id, fresh);
    }
    if (room.status === "active") this.deps.native.answered(room.id);
  }
  /** Leaves a message for the other phone. Without it the call cannot connect, so a weak network gets three tries. */
  async signal(id: string, kind: CallSignal["kind"], data: SignalData) {
    for (let turn = 0; turn < 3; turn++) {
      const room = this.room;
      if (!room || room.id !== id || this.disposed) return;
      try {
        await this.deps.signal(room, kind, data);
        return;
      } catch {
        await new Promise((next) => setTimeout(next, 500 * (turn + 1)));
      }
    }
  }
  linked(id: string, state: CallLink) {
    const frame = this.frame;
    if (!frame || this.disposed || frame.room.id !== id) return;
    if (state === "lost") {
      void this.leave("Connection lost");
      return;
    }
    if (state === "reconnecting") {
      this.connection(false);
      // Look for the other phone's new offer at once.
      this.lastTick = 0;
      return;
    }
    this.nativeRecovering = false;
    this.update({ connected: true, reconnecting: false, since: frame.connected ? frame.since : Date.now() });
  }
  quality(id: string, level: CallQuality["level"]) {
    if (this.frame?.room.id === id && this.frame.quality !== level) this.update({ quality: level });
  }
  async pulse(force = false) {
    if (this.disposed || !this.frame || this.refreshing || this.action) return;
    const { room, incoming, muted } = this.frame;
    const now = Date.now();
    if (incoming && now > room.expires) {
      await this.finish("Missed voice call");
      return;
    }
    // Quick while the phones are still finding each other, slow once they speak. The seat in the
    // call is kept for 35 seconds, so even two lost requests in a row do not end it.
    const settled = this.frame.connected && !this.frame.reconnecting, live = !!this.deps.live?.();
    const wait = settled ? (live ? 10_000 : 5000) : incoming ? 1700 : room.status === "active" ? (live ? 1100 : 650) : live ? 2300 : 1300;
    if (!force && now - this.lastTick < wait) return;
    this.lastTick = now;
    const at = this.sequence;
    this.refreshing = true;
    try {
      const out = await this.deps.send(
        incoming ? { op: "peek", ...scope(room) } : { op: "tick", ...scope(room), muted, used: this.used, after: this.heard },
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
      if (!incoming) this.hear(out.room, out.signals);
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
  // Ongoing notification actions must also work while the activity is paused.
  // Ignore stale buttons after another room starts or the account changes.
  async notificationControl(action: string, id: string) {
    const frame = this.frame;
    if (!frame || frame.incoming || this.disposed || id !== frame.room.id) return;
    if (action === "leave") await this.leave();
    if (action === "return") this.minimize(false);
    if ((action === "mute" && !frame.muted) || (action === "unmute" && frame.muted))
      await this.toggle("muted");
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
