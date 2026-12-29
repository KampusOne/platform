/**
 * One direct voice connection between two phones, for a browser. The starter
 * makes the offer. Both sides send what they know after a short wait instead of
 * one message for every address, because each message is a request on a weak network.
 */
export type CallSignal = { id?: number; kind: "offer" | "answer" | "candidates" | "restart"; data: SignalData };
type Address = { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null };
export type SignalData = { round: number; sdp?: string; candidates?: Address[] };
export type CallLink = "connected" | "reconnecting" | "lost";
export type CallQuality = { level: "good" | "weak" | "poor"; loss: number; delay: number };
export type IceServer = { urls: string[]; username?: string; credential?: string };
type Options = {
  ice: IceServer[]; starter: boolean; stream: MediaStream;
  send: (kind: CallSignal["kind"], data: SignalData) => void;
  link: (state: CallLink) => void;
  quality: (value: CallQuality) => void;
  sound: (stream: MediaStream) => void;
};
const gatherFor = 1200, patience = 2500, giveUp = 28_000;

/** Speech survives lost packets better when each one also carries a rough copy of the last. */
export function tuneSpeech(sdp: string) {
  const type = /a=rtpmap:(\d+) opus\/48000/i.exec(sdp)?.[1];
  if (!type) return sdp;
  const wanted = "minptime=10;useinbandfec=1;stereo=0;maxaveragebitrate=32000", line = new RegExp(`a=fmtp:${type} [^\r\n]*`);
  return line.test(sdp) ? sdp.replace(line, `a=fmtp:${type} ${wanted}`) : sdp.replace(new RegExp(`(a=rtpmap:${type} [^\r\n]*)`), `$1\r\na=fmtp:${type} ${wanted}`);
}
export function judge(loss: number, delay: number): CallQuality {
  return { level: loss > 8 || delay > 700 ? "poor" : loss > 3 || delay > 350 ? "weak" : "good", loss: Math.round(loss * 10) / 10, delay: Math.round(delay) };
}

export class CallPeer {
  private pc: RTCPeerConnection;
  private round = 0;
  private early: Address[] = [];
  private late: Address[] = [];
  private flush: ReturnType<typeof setTimeout> | undefined;
  private mend: ReturnType<typeof setTimeout> | undefined;
  private end: ReturnType<typeof setTimeout> | undefined;
  private watch: ReturnType<typeof setInterval> | undefined;
  private described = false;
  private closed = false;
  private live = false;
  private limit = 32_000;
  private calm = 0;
  private seen = { lost: 0, got: 0 };
  private queue: Promise<unknown> = Promise.resolve();
  private readonly online = () => { if (this.live) this.restart(); };

  constructor(private readonly o: Options) {
    this.pc = new RTCPeerConnection({ iceServers: o.ice, bundlePolicy: "max-bundle", iceCandidatePoolSize: 1 });
    for (const track of o.stream.getAudioTracks()) this.pc.addTrack(track, o.stream);
    this.pc.ontrack = (event) => { if (!this.closed) o.sound(event.streams[0] ?? new MediaStream([event.track])); };
    this.pc.onicecandidate = ({ candidate }) => {
      if (!candidate?.candidate || !this.described || this.closed) return;
      this.late.push({ candidate: candidate.candidate, sdpMid: candidate.sdpMid, sdpMLineIndex: candidate.sdpMLineIndex });
      this.flush ??= setTimeout(() => { this.flush = undefined; const candidates = this.late.splice(0, 40); if (candidates.length && !this.closed) o.send("candidates", { round: this.round, candidates }); }, 300);
    };
    this.pc.onconnectionstatechange = () => this.changed();
    globalThis.addEventListener?.("online", this.online);
  }
  /** Steps on one connection must not overtake each other. */
  private step(work: () => Promise<void>) {
    this.queue = this.queue.then(() => this.closed ? undefined : work()).catch(() => { if (!this.closed) this.changed(); });
    return this.queue;
  }
  private changed() {
    if (this.closed) return;
    const state = this.pc.connectionState;
    if (state === "connected") {
      clearTimeout(this.mend); clearTimeout(this.end); this.mend = this.end = undefined;
      this.live = true; this.o.link("connected");
      this.watch ??= setInterval(() => void this.measure(), 3000);
    } else if (state === "disconnected" || state === "failed") {
      if (this.live) this.o.link("reconnecting");
      this.countdown();
      // A short break often heals by itself. A failed one never does.
      this.mend ??= setTimeout(() => { this.mend = undefined; if (this.pc.connectionState !== "connected") { this.restart(); } }, state === "failed" ? 0 : patience);
    }
  }
  private countdown() { this.end ??= setTimeout(() => { if (!this.closed && this.pc.connectionState !== "connected") this.o.link("lost"); }, giveUp); }
  /** The starter rings with the offer already waiting, so the call is live a moment after it is answered. */
  begin() { return this.o.starter ? this.offer(false) : Promise.resolve(); }
  /** Starts the clock that ends a call which never connects. */
  answered() { if (!this.live) this.countdown(); }
  restart() {
    if (this.closed) return;
    if (this.o.starter) void this.offer(true); else this.o.send("restart", { round: this.round });
    // Ask again while nothing answers. The other phone may be between two networks as well.
    clearTimeout(this.mend);
    this.mend = setTimeout(() => { this.mend = undefined; if (!this.closed && this.pc.connectionState !== "connected") this.restart(); }, 7000);
  }
  private offer(again: boolean) {
    return this.step(async () => {
      if (this.pc.signalingState === "have-local-offer" && again) await this.pc.setLocalDescription({ type: "rollback" });
      this.round++; this.described = false; this.late = [];
      const offer = await this.pc.createOffer(again ? { iceRestart: true } : {});
      await this.pc.setLocalDescription({ type: "offer", sdp: tuneSpeech(offer.sdp ?? "") });
      await this.gathered();
      this.o.send("offer", { round: this.round, sdp: this.pc.localDescription?.sdp ?? "" });
    });
  }
  private async gathered() {
    if (this.pc.iceGatheringState !== "complete") await new Promise<void>((done) => {
      const finish = () => { clearTimeout(timer); this.pc.removeEventListener("icegatheringstatechange", check); done(); };
      const check = () => { if (this.pc.iceGatheringState === "complete") finish(); };
      const timer = setTimeout(finish, gatherFor);
      this.pc.addEventListener("icegatheringstatechange", check);
    });
    // Addresses found from here on are sent on their own.
    this.described = true;
  }
  receive(signal: CallSignal) {
    return this.step(async () => {
      const { kind, data } = signal;
      if (kind === "restart") { if (this.o.starter && this.pc.connectionState !== "connected") setTimeout(() => this.restart(), 0); return; }
      if (kind === "offer" && data.sdp && !this.o.starter && data.round > this.round) {
        this.round = data.round; this.described = false; this.late = [];
        await this.pc.setRemoteDescription({ type: "offer", sdp: data.sdp });
        await this.known();
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription({ type: "answer", sdp: tuneSpeech(answer.sdp ?? "") });
        await this.gathered();
        this.o.send("answer", { round: this.round, sdp: this.pc.localDescription?.sdp ?? "" });
      } else if (kind === "answer" && data.sdp && this.o.starter && data.round === this.round && this.pc.signalingState === "have-local-offer") {
        await this.pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
        await this.known();
      } else if (kind === "candidates" && data.round >= this.round) {
        this.early.push(...(data.candidates ?? []));
        if (this.pc.remoteDescription && data.round === this.round) await this.known();
      }
    });
  }
  private async known() { for (const address of this.early.splice(0)) await this.pc.addIceCandidate(address).catch(() => undefined); }
  mute(on: boolean) { for (const track of this.o.stream.getAudioTracks()) track.enabled = !on; }
  /** Sends less when the network is losing packets, and more again once it has been calm for a while. */
  private async measure() {
    if (this.closed || this.pc.connectionState !== "connected") return;
    let lost = 0, got = 0, delay = 0;
    (await this.pc.getStats()).forEach((row) => {
      if (row.type === "inbound-rtp" && row.kind === "audio") { lost += row.packetsLost ?? 0; got += row.packetsReceived ?? 0; }
      if (row.type === "candidate-pair" && row.state === "succeeded" && row.nominated) delay = (row.currentRoundTripTime ?? 0) * 1000;
    });
    const newLost = Math.max(0, lost - this.seen.lost), newGot = Math.max(0, got - this.seen.got);
    this.seen = { lost, got };
    if (this.closed || !(newLost + newGot)) return;
    const quality = judge(newLost / (newLost + newGot) * 100, delay);
    this.o.quality(quality);
    this.calm = quality.level === "good" ? this.calm + 1 : 0;
    const next = quality.level === "poor" ? 14_000 : quality.level === "weak" ? Math.min(this.limit, 22_000) : this.calm >= 5 ? 32_000 : this.limit;
    if (next === this.limit) return;
    this.limit = next;
    const sender = this.pc.getSenders().find((item) => item.track?.kind === "audio"), settings = sender?.getParameters();
    if (sender && settings?.encodings?.[0]) { settings.encodings[0].maxBitrate = next; await sender.setParameters(settings).catch(() => undefined); }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.flush); clearTimeout(this.mend); clearTimeout(this.end); clearInterval(this.watch);
    globalThis.removeEventListener?.("online", this.online);
    this.pc.onicecandidate = this.pc.ontrack = this.pc.onconnectionstatechange = null;
    for (const track of this.o.stream.getTracks()) track.stop();
    this.pc.close();
  }
}
