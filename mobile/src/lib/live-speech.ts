import { randomUUID } from 'expo-crypto';
import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import { isOffline } from './network-state';

/**
 * Words on the screen while the student is still talking. It is an extra, never a choice:
 * when it cannot start, or the network is poor, startLiveSpeech answers null and the caller
 * records the voice as usual. Android phones recognise speech on the device itself. In a
 * browser it is the browser's own speech service.
 */
export type SpeechHandlers = {
  onText(text: string): void;
  /** Loudness in decibels, about -60 to 0. Browsers do not report it. */
  onLevel(level: number): void;
  /** Everything that was heard, after stop(). */
  onDone(text: string): void;
  /** It ended by itself. The caller keeps the words it already has. */
  onFail(): void;
};
export type LiveSpeech = { stop(): void; cancel(): void };
type Heard = { readonly [index: number]: { transcript: string } };
export type Recognizer = {
  lang: string; continuous: boolean; interimResults: boolean; processLocally?: boolean;
  start(): void; stop(): void; abort(): void;
  onstart: (() => void) | null; onend: (() => void) | null;
  onresult: ((event: { results: ArrayLike<Heard> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
};

export const joinSpeech = (...parts: string[]) => {
  const text = parts.join(' ').replace(/\s+/g, ' ').trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : '';
};

/** One conversation with a browser recogniser. Browsers stop after a pause, so it listens again until told to stop. */
export function startRecognizer(make: () => Recognizer, handlers: SpeechHandlers, waitMs: number, now: () => number = Date.now): Promise<LiveSpeech | null> {
  return new Promise((resolve) => {
    let before = '', heard = '', phase: 'starting' | 'on' | 'stopping' | 'over' = 'starting', began = 0, quick = 0, current: Recognizer | undefined;
    const all = () => joinSpeech(before, heard);
    const quiet = () => { try { current?.abort(); } catch { /* It had already ended. */ } };
    const end = (good: boolean) => {
      if (phase === 'over') return;
      const never = phase === 'starting';
      phase = 'over'; clearTimeout(limit);
      if (never) resolve(null); else if (good) handlers.onDone(all()); else handlers.onFail();
    };
    const control: LiveSpeech = {
      stop() {
        if (phase !== 'on') return;
        phase = 'stopping';
        setTimeout(() => { if (phase === 'stopping') { end(true); quiet(); } }, 2500);
        try { current?.stop(); } catch { end(true); }
      },
      cancel() { phase = 'over'; clearTimeout(limit); quiet(); },
    };
    const listen = () => {
      let broken = false;
      const own = current = make();
      own.onstart = () => { began = now(); if (phase === 'starting') { phase = 'on'; clearTimeout(limit); resolve(control); } };
      own.onresult = (event) => { if (phase === 'over') return; heard = Array.from(event.results, (result) => result[0]?.transcript ?? '').join(' '); handlers.onText(all()); };
      own.onerror = ({ error }) => { if (error !== 'no-speech' && error !== 'aborted') broken = true; };
      own.onend = () => {
        if (phase === 'over') return;
        before = all(); heard = '';
        if (phase === 'stopping') { end(true); return; }
        quick = now() - began < 800 ? quick + 1 : 0;
        if (broken || phase === 'starting' || quick > 3) { end(false); return; }
        setTimeout(() => { if (phase === 'on') listen(); else if (phase === 'stopping') end(true); }, 120);
      };
      try { own.start(); } catch { end(false); }
    };
    const limit = setTimeout(() => { if (phase === 'starting') { end(false); quiet(); } }, waitMs);
    listen();
  });
}

type SpeechWindow = { SpeechRecognition?: (new () => Recognizer) & { available?(options: object): Promise<string> }; webkitSpeechRecognition?: new () => Recognizer };
const browserSpeech = () => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
  const { SpeechRecognition, webkitSpeechRecognition } = window as unknown as SpeechWindow;
  return SpeechRecognition ?? webkitSpeechRecognition;
};
const agent = () => typeof navigator === 'undefined' ? '' : navigator.userAgent ?? '';
const phoneBrowser = () => /Android|iPhone|iPad|iPod/i.test(agent());
const safari = () => /Safari/i.test(agent()) && !/Chrome|Chromium|CriOS|Edg|OPR/i.test(agent());
/** On a computer the voice is recorded at the same time, so nothing is lost if the live words stop. Phones and Safari give the microphone to one of them only. */
export const recordsAlongside = () => Boolean(browserSpeech()) && !phoneBrowser() && !safari();

const dictation = Platform.OS === 'android' ? NativeModules.KiraDictation : null;
type DictationEvent = { id: string; kind: 'level' | 'text' | 'done' | 'error'; level: number; text?: string };
async function startDictation(handlers: SpeechHandlers): Promise<LiveSpeech | null> {
  const id = randomUUID();
  let latest = '', running = false, stopping = false, over = false;
  const subscription = new NativeEventEmitter(dictation).addListener('kiraDictation', (event: DictationEvent) => {
    if (over || event.id !== id) return;
    if (event.kind === 'level') { handlers.onLevel(Math.min(0, event.level * 4 - 54)); return; }
    if (event.text) latest = joinSpeech(event.text);
    if (event.kind === 'text') { handlers.onText(latest); return; }
    over = true; subscription.remove();
    if (stopping) handlers.onDone(latest); else if (running) handlers.onFail();
  });
  const started = await Promise.resolve(dictation.start(id)).catch(() => false);
  if (!started || over) { over = true; subscription.remove(); return null; }
  running = true;
  return {
    stop() {
      stopping = true; dictation.finish(id, false);
      // Some speech packs never send a last result.
      setTimeout(() => { if (over) return; over = true; subscription.remove(); dictation.finish(id, true); handlers.onDone(latest); }, 4000);
    },
    cancel() { over = true; subscription.remove(); dictation.finish(id, true); },
  };
}

/** Slow or metered connections go straight to an ordinary recording. */
export function goodConnection() {
  if (isOffline()) return false;
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return true;
  const link = (navigator as unknown as { connection?: { effectiveType?: string; saveData?: boolean; rtt?: number } }).connection;
  return navigator.onLine !== false && !link?.saveData && !/^(?:slow-)?2g$/.test(link?.effectiveType ?? '') && (link?.rtt ?? 0) < 1200;
}
let restUntil = 0;
/** After a failure the next few recordings do not wait for it again. */
export const restLiveSpeech = () => { restUntil = Date.now() + 5 * 60_000; };
export const liveSpeechAvailable = () => Date.now() >= restUntil && (Boolean(dictation) || Boolean(browserSpeech()));

export async function startLiveSpeech(handlers: SpeechHandlers): Promise<LiveSpeech | null> {
  if (!liveSpeechAvailable()) return null;
  let speech: LiveSpeech | null = null;
  if (dictation) speech = await startDictation(handlers);
  else {
    const Speech = browserSpeech()!;
    if (!goodConnection()) return null;
    const local = 'available' in Speech && typeof Speech.available === 'function'
      ? await Promise.race([Speech.available({ langs: ['en-US'], processLocally: true }).catch(() => ''), new Promise<string>((resolve) => setTimeout(() => resolve(''), 250))]) === 'available'
      : false;
    speech = await startRecognizer(() => {
      const recognizer = new Speech();
      recognizer.lang = local ? 'en-US' : 'en-NG'; recognizer.interimResults = true;
      // Phone browsers repeat earlier words in one long session. Short ones do not.
      recognizer.continuous = !phoneBrowser();
      if (local) recognizer.processLocally = true;
      return recognizer;
    }, handlers, 1500);
  }
  if (!speech) restLiveSpeech();
  return speech;
}
