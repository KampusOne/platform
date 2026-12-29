import { CallPeer } from "./call-peer";
import type { NativeVoice } from "./voice-engine";
import type { VoiceEvents } from "./voice-native";

export const voiceSupported = typeof RTCPeerConnection !== "undefined" && !!globalThis.navigator?.mediaDevices?.getUserMedia;
/** A web page is not woken by a push, so it looks for a call while it is on screen. */
export const lookForCalls = 12_000;

let microphone: MediaStream | null = null;
const silence = () => { microphone?.getTracks().forEach((track) => track.stop()); microphone = null; };
/** The browser asks once. The opened microphone is kept for the call that is about to start. */
export async function requestMic() {
  try {
    microphone ??= await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    return true;
  } catch {
    return false;
  }
}

/** The tones a phone makes while it rings, drawn by the browser so no file has to load. */
function tone(kind: "ringing" | "incoming") {
  let context: AudioContext | undefined, timer: ReturnType<typeof setInterval> | undefined;
  try {
    context = new AudioContext();
    const sound = context;
    const beep = (at: number, length: number, notes: number[], level: number) => {
      const gain = sound.createGain();
      gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(level, at + 0.03); gain.gain.setValueAtTime(level, at + length - 0.05); gain.gain.linearRampToValueAtTime(0, at + length);
      gain.connect(sound.destination);
      for (const note of notes) { const wave = sound.createOscillator(); wave.frequency.value = note; wave.connect(gain); wave.start(at); wave.stop(at + length); }
    };
    const play = () => {
      if (kind === "ringing") beep(sound.currentTime, 1.4, [440, 480], 0.05);
      else for (const [n, note] of [659, 784, 988, 784].entries()) beep(sound.currentTime + n * 0.2, 0.19, [note], 0.12);
    };
    play();
    timer = setInterval(play, kind === "ringing" ? 4000 : 2000);
  } catch { /* A browser that blocks sound still shows the call. */ }
  return () => { clearInterval(timer); void context?.close().catch(() => undefined); };
}

export function nativeVoice(events: VoiceEvents): { voice: NativeVoice; close: () => void } {
  let peer: CallPeer | null = null, current = "", speaker: HTMLAudioElement | null = null, ring: (() => void) | null = null, invited = "";
  const quiet = () => { ring?.(); ring = null; };
  const stop = () => { quiet(); peer?.close(); peer = null; current = invited = ""; if (speaker) { speaker.srcObject = null; speaker.remove(); speaker = null; } silence(); };
  const voice: NativeVoice = {
    speakers: false,
    account: () => undefined,
    pending: async () => null,
    dismiss: () => { invited = ""; quiet(); },
    invite: (id) => { if (invited !== id && !current) { invited = id; quiet(); ring = tone("incoming"); } },
    prepare: async (id) => {
      if (current && current !== id) throw new Error("Another call is open.");
      if (!(await requestMic())) throw new Error("The microphone is not available.");
      quiet(); current = id;
      return true;
    },
    open: async (id, ice, starter) => {
      if (current !== id || !microphone) throw new Error("The call has ended.");
      peer?.close();
      const stream = microphone;
      microphone = null;
      peer = new CallPeer({
        ice, starter, stream,
        send: (kind, data) => { if (current === id) events.signal(id, kind, data); },
        link: (state) => { if (current !== id) return; if (state === "connected") quiet(); events.link(id, state); },
        quality: ({ level }) => { if (current === id) events.quality(id, level); },
        sound: (heard) => {
          speaker ??= document.body.appendChild(Object.assign(document.createElement("audio"), { autoplay: true }));
          speaker.srcObject = heard;
          void speaker.play().catch(() => undefined);
        },
      });
      if (starter) ring = tone("ringing");
      await peer.begin();
      return true;
    },
    receive: (id, signals) => { if (current === id) for (const signal of signals) void peer?.receive(signal); },
    answered: (id) => { if (current === id) { quiet(); peer?.answered(); } },
    confirm: async () => 0,
    stop: async (id) => { if (!current || current === id || invited === id) stop(); return 0; },
    mute: async (_id, on) => { peer?.mute(on); return true; },
    speaker: async () => { throw new Error("The browser chooses the speaker."); },
    release: () => { if (!current) silence(); },
  };
  return { voice, close: stop };
}
