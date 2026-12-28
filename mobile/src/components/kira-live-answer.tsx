import { useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import { StudyAnswer } from "@/src/components/study-answer";
import { TypingBubble, useInk } from "@/src/components/kira-design";
import type { LiveFeed } from "@/src/lib/live-answer";

/** The answer while Kira writes it. The saved answer takes its place, in the same spot, when it is ready. */
export function KiraLiveAnswer({ feed, notice, status }: { feed: LiveFeed; notice?: string | undefined; status?: string | undefined }) {
  const { t, clay } = useInk();
  const { text, note } = useSyncExternalStore(feed.subscribe, feed.get, feed.get);
  const small = { color: t.textMuted, fontFamily: t.font.body, fontSize: 13, lineHeight: 19 };
  if (text)
    return (
      <View accessibilityState={{ busy: true }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, marginVertical: 9, backgroundColor: clay }} />
        <StudyAnswer value={text} />
        {status ? <Text accessibilityLiveRegion="polite" style={small}>{status}</Text> : null}
      </View>
    );
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <TypingBubble />
        {note || status ? <Text accessibilityLiveRegion="polite" style={small}>{note || status}…</Text> : null}
      </View>
      {notice ? <Text style={{ ...small, marginLeft: 7, maxWidth: 420 }}>{notice}</Text> : null}
    </View>
  );
}
