import { DeviceEventEmitter, NativeModules, Platform } from "react-native";
import type { CallLink, CallQuality, CallSignal, IceServer, SignalData } from "./call-peer";
import type { NativeVoice } from "./voice-engine";

export type VoiceEvents = {
  signal: (id: string, kind: CallSignal["kind"], data: SignalData) => void;
  link: (id: string, state: CallLink) => void;
  quality: (id: string, level: CallQuality["level"]) => void;
  /** Anything else the phone reports: a pressed notification, a timer beat, a new invitation. */
  other: (event: string) => void;
};
type Module = Omit<NativeVoice, "open" | "receive" | "answered" | "speakers" | "release"> & {
  open: (id: string, ice: string, starter: boolean) => Promise<boolean>;
  receive: (id: string, signals: string) => void;
  answered: (id: string) => void;
};
const module = Platform.OS === "android" ? (NativeModules.KampusVoice as Module | undefined) : undefined;
/** An app built before direct calls keeps its chat exactly as it was. */
export const voiceSupported = !!module?.open;
/** Where nothing wakes the app for a call, it has to look for one itself. Android is woken by a push. */
export const lookForCalls = 0;

export function nativeVoice(events: VoiceEvents): { voice: NativeVoice; close: () => void } {
  const phone = module!;
  const listener = DeviceEventEmitter.addListener("KampusVoice", (event: string) => {
    const [name, id, ...rest] = event.split("|");
    if (!id) return events.other(event);
    try {
      if (name === "signal") {
        const { kind, data } = JSON.parse(rest.join("|")) as { kind: CallSignal["kind"]; data: SignalData };
        events.signal(id, kind, data);
      } else if (name === "link") events.link(id, rest[0] as CallLink);
      else if (name === "quality") events.quality(id, rest[0] as CallQuality["level"]);
    } catch { /* A damaged event is dropped. The other phone asks again. */ }
  });
  return {
    voice: {
      speakers: true,
      account: (user) => phone.account(user),
      pending: () => phone.pending(),
      dismiss: (id) => phone.dismiss(id),
      prepare: (id, thread, user, title) => phone.prepare(id, thread, user, title),
      open: (id: string, ice: IceServer[], starter: boolean) => phone.open(id, JSON.stringify(ice), starter),
      receive: (id, signals) => phone.receive(id, JSON.stringify(signals)),
      answered: (id) => phone.answered(id),
      confirm: (id) => phone.confirm(id),
      invite: (...invitation) => phone.invite?.(...invitation),
      presentation: (...state) => phone.presentation?.(...state),
      stop: (id) => phone.stop(id),
      mute: (id, on) => phone.mute(id, on),
      speaker: (id, on) => phone.speaker(id, on),
    },
    close: () => listener.remove(),
  };
}
export { requestMic } from "./voice-mic";
