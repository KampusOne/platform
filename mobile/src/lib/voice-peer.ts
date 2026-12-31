import type { PeerPass } from "./voice-engine";

type Config = {
  grant: PeerPass;
  caller: boolean;
  renew: () => Promise<PeerPass>;
  status: (online: boolean) => void;
  quality: (level: "poor" | "fair" | "good") => void;
  lost: (ended: boolean) => void;
  speaker: (value: boolean) => Promise<void>;
};

// Native call surface owns signaling. The WebView handles audio and SDP only.
// Never serialize the user's API session or the upgrade ticket into HTML.
export class VoicePeer {
  private wire: WebSocket | null = null;
  private inject: ((value: object) => void) | null = null;
  private config: Config;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private dialTimeout: ReturnType<typeof setTimeout> | undefined;
  private muteTimeout: ReturnType<typeof setTimeout> | undefined;
  private ack: ((value: boolean) => void) | undefined;
  private resolve: (() => void) | undefined;
  private reject: (() => void) | undefined;
  private stopped = false;
  private connected = false;
  private restarting = false;
  private mounted = false;
  private refreshing = false;
  private attempts = 0;
  private renewAt = Date.now() + 480_000;
  private disconnectedAt = 0;
  constructor(config: Config) {
    this.config = config;
  }
  private push(data: object) {
    if (!this.stopped) this.inject?.(data);
  }
  join() {
    return new Promise<void>((resolve, reject) => {
      this.resolve = resolve;
      this.reject = () => reject(Error("Peer audio unavailable"));
      this.timer = setInterval(() => this.poll(), 1500);
      this.dialTimeout = setTimeout(() => this.fail(false), 21500);
    });
  }
  private fail(ended: boolean) {
    if (this.stopped) return;
    this.stop();
    this.config.lost(ended);
  }
  stop() {
    if (this.stopped) return;
    this.push({ type: "end" });
    this.stopped = true;
    this.inject = null;
    clearInterval(this.timer);
    clearTimeout(this.retry);
    clearTimeout(this.dialTimeout);
    clearTimeout(this.muteTimeout);
    this.ack?.(false);
    this.reject?.();
    this.resolve = this.reject = undefined;
    const wire = this.wire;
    this.wire = null;
    wire?.close();
    void this.config.speaker(true).catch(() => {});
  }
  private updateStatus() {
    if (this.stopped) return;
    const good = this.connected && !this.restarting && this.wire?.readyState === 1;
    if (good) {
      if (this.resolve) {
        this.resolve();
        this.resolve = this.reject = undefined;
        clearTimeout(this.dialTimeout);
      }
      this.disconnectedAt = 0;
      this.attempts = 0;
    } else if (this.connected && !this.disconnectedAt) this.disconnectedAt = Date.now();
    if (this.connected) this.config.status(!!good);
  }
  private reconnect() {
    if (this.stopped || this.retry) return;
    this.updateStatus();
    this.retry = setTimeout(
      () => {
        this.retry = undefined;
        if (!this.stopped) void this.refresh(true);
      },
      Math.min(4500, 600 * 2 ** Math.min(3, this.attempts++)),
    );
  }
  private async refresh(reconnect: boolean) {
    if (this.stopped) return;
    if (this.refreshing) {
      if (reconnect) this.reconnect();
      return;
    }
    this.refreshing = true;
    try {
      const grant = await this.config.renew();
      if (this.stopped) return;
      this.config.grant = grant;
      this.renewAt = Date.now() + 480_000;
      this.push({ type: "config", iceServers: grant.iceServers });
      if (reconnect) this.open();
    } catch {
      this.renewAt = Date.now() + 15000;
      if (reconnect) this.reconnect();
    } finally {
      this.refreshing = false;
    }
  }
  poll() {
    if (this.stopped) return;
    if (this.disconnectedAt && Date.now() - this.disconnectedAt > 22000) return this.fail(false);
    if (this.connected && Date.now() > this.renewAt && !this.retry && this.wire?.readyState === 1)
      void this.refresh(false);
  }
  private open() {
    if (this.stopped || this.wire) return;
    const { url, ticket } = this.config.grant;
    if (!/^wss:\/\/[a-z0-9.-]+\/v1\/voice\/signal$/i.test(url) || !ticket || ticket.length > 2000)
      return this.fail(false);
    let socket: WebSocket;
    try {
      socket = new WebSocket(url, ["kampusone-voice", "ticket." + ticket]);
    } catch {
      this.reconnect();
      return;
    }
    this.wire = socket;
    socket.onmessage = (event) => {
      if (this.stopped || this.wire !== socket || typeof event.data !== "string" || event.data.length > 16384)
        return;
      try {
        const data = JSON.parse(event.data);
        if (!["paired", "offer", "answer", "ice", "restart"].includes(data.type)) return;
        if (data.type === "paired") this.updateStatus();
        this.push(data);
      } catch {
        /* Ignore malformed signaling data. */
      }
    };
    socket.onerror = () => {
      if (this.wire === socket) socket.close();
    };
    socket.onclose = (event) => {
      if (this.wire !== socket || this.stopped) return;
      this.wire = null;
      if ([4000, 4002, 4003].includes(event.code)) this.fail(event.code === 4000);
      else this.reconnect();
    };
  }
  onMessage(raw: string, inject: (value: object) => void) {
    if (this.stopped || raw.length > 17000) return;
    this.inject = inject;
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }
    switch (data?.type) {
      case "mounted":
        if (this.mounted) return this.fail(false);
        this.mounted = true;
        this.push({ type: "start", caller: this.config.caller, iceServers: this.config.grant.iceServers });
        break;
      case "ready":
        this.open();
        break;
      case "signal":
        if (this.wire?.readyState === 1) this.wire.send(JSON.stringify(data.data));
        break;
      case "connected":
        if (!this.connected) void this.speaker(false).catch(() => {});
        this.connected = true;
        this.restarting = false;
        this.updateStatus();
        break;
      case "reconnecting":
        this.restarting = true;
        this.updateStatus();
        break;
      case "failed":
        this.fail(false);
        break;
      case "quality":
        if (["poor", "fair", "good"].includes(data.level)) this.config.quality(data.level);
        break;
      case "mute":
        this.ack?.(data.value);
        break;
    }
  }
  speaker(value: boolean) {
    return this.config.speaker(value);
  }
  mute(value: boolean) {
    return new Promise<void>((resolve, reject) => {
      if (this.ack || this.stopped) return reject(Error("Audio is busy"));
      this.ack = (actual) => {
        clearTimeout(this.muteTimeout);
        this.ack = undefined;
        if (value === actual && !this.stopped) resolve();
        else reject(Error("Mute failed"));
      };
      this.muteTimeout = setTimeout(() => this.ack?.(!value), 1600);
      this.push({ type: "mute", value });
    });
  }
}
