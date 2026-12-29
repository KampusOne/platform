import { useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { bestVoice, breaths } from "@/src/lib/browser-speech";
import type { Segment } from "@/src/lib/kira-audio";
import { KButton, useInk } from "./kira-design";

/** Reads a lesson with the voice of the browser, a sentence or two at a time. */
export function BrowserVoice({
  parts,
  from = 0,
  onPart,
}: {
  parts: { segment: Segment }[];
  from?: number;
  /** Says which part is being read, so the lesson can go on there next time. */
  onPart?: (part: number) => void;
}) {
  const { t, muted } = useInk();
  const lines = useMemo(
    () =>
      parts.slice(from).flatMap(({ segment }, index) =>
        breaths(segment.text).map((text) => ({ text, male: segment.voice === "marius", part: from + index })),
      ),
    [parts, from],
  );
  const [at, setAt] = useState(0),
    [state, setState] = useState<"ready" | "playing" | "done" | "silent">("ready");
  // Each start gets its own number, so a sentence that was cancelled cannot start the next one.
  const run = useRef(0);
  // Chrome forgets a sentence that nothing holds on to, and then never says that it ended.
  const held = useRef<SpeechSynthesisUtterance | null>(null);

  function read(start: number) {
    const synth = window.speechSynthesis, mine = ++run.current;
    synth.cancel();
    const next = (index: number) => {
      if (mine !== run.current) return;
      const line = lines[index];
      if (!line) {
        setAt(0);
        setState("done");
        onPart?.(0);
        return;
      }
      const words = new SpeechSynthesisUtterance(line.text), voices = synth.getVoices(), voice = bestVoice(voices, line.male);
      if (voice) words.voice = voice;
      // With a single voice on the device, the second speaker at least sounds deeper.
      if (line.male && voice === bestVoice(voices, false)) words.pitch = 0.8;
      words.lang = voice?.lang ?? "en-GB";
      words.onstart = () => {
        if (mine !== run.current) return;
        setAt(index);
        setState("playing");
        onPart?.(line.part);
      };
      words.onend = () => next(index + 1);
      words.onerror = (event) => {
        if (mine === run.current && !["canceled", "interrupted", "not-allowed"].includes(event.error)) setState("silent");
      };
      held.current = words;
      synth.speak(words);
    };
    next(start);
  }
  function pause() {
    run.current++;
    window.speechSynthesis.cancel();
    setState("ready");
  }

  useEffect(() => {
    // Some browsers only speak after a tap. Then nothing starts here, and the button below does it.
    // The list of voices is often empty at first and fills a moment later.
    const start = setTimeout(() => read(0), window.speechSynthesis.getVoices().length ? 60 : 400);
    return () => {
      clearTimeout(start);
      run.current++;
      window.speechSynthesis.cancel();
    };
    // It starts by itself once. A new lesson is a new player.
  }, []);

  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityLiveRegion="polite" style={{ fontFamily: t.font.body, color: muted, fontSize: 13 }}>
        {state === "silent"
          ? "This browser could not speak. Turn the sound on and try again."
          : state === "done"
            ? "That was all of it."
            : lines.length > 1
              ? `This device’s own voice, part ${at + 1} of ${lines.length}`
              : "This device’s own voice"}
      </Text>
      <KButton
        label={state === "playing" ? "Pause" : state === "done" ? "Listen again" : at ? "Continue" : "Listen"}
        icon={state === "playing" ? "pause" : "play"}
        secondary={state === "playing"}
        onPress={() => (state === "playing" ? pause() : read(at))}
      />
    </View>
  );
}
