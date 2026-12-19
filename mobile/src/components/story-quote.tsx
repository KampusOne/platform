import { useEffect, useState } from "react";
import { Image, View, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAppearance } from "@/src/lib/appearance";
import { expiresLocally, loadStory, type StoryDetail } from "@/src/lib/story-session";
import { useReplayUri } from "@/src/lib/media-replay";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";

/** Only the two participants can see the reference, and the original story
 * endpoint checks current access again. Don't persist a caption in the DM. */
export function StoryQuote({ id, mine }: { id: string; mine: boolean }) {
  const { theme } = useAppearance();
  const [snapshot, setSnapshot] = useState<{id: string; value: StoryDetail | null}>();
  useEffect(() => {
    let active = true, timeout: ReturnType<typeof setTimeout> | undefined;
    const revision = getDeviceCacheRevision();
    const expire = () => { if (active) setSnapshot({ id, value: null }); };
    void loadStory<StoryDetail>("/v1/stories/" + id, true).then(value => {
      if (!active || revision !== getDeviceCacheRevision()) return;
      const remaining = expiresLocally(value, value.expiresAt ?? "") - Date.now();
      if (remaining <= 0) return expire();
      setSnapshot({ id, value });
      timeout = setTimeout(expire, remaining);
    }).catch(expire);
    return () => { active = false; clearTimeout(timeout); };
  }, [id]);
  const detail = snapshot?.id === id ? snapshot.value : undefined;
  const thumbnail = useReplayUri(detail?.photoUrl ?? "", "image", !!detail?.photoUrl && !detail.video,
    detail ? expiresLocally(detail, detail.expiresAt ?? "") : 0);
  const ink = mine ? "#ffffff" : theme.text;
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 10, overflow: "hidden", padding: 8, borderLeftWidth: 3, borderLeftColor: mine ? "#ffdcc0" : theme.accentText, backgroundColor: mine ? "#00000022" : theme.surfaceMuted, borderRadius: 9, marginBottom: 5, maxWidth: 220 }}>
    <View style={{ flexShrink: 1, gap: 3 }}>
      <Text style={{ color: ink, fontFamily: theme.font.bold, fontSize: 12 }}>{mine ? "Replied to story" : "Your story"}</Text>
      <Text numberOfLines={2} style={{ color: ink, opacity: 0.86, fontFamily: theme.font.body, fontSize: 12 }}>{detail === null ? "Story unavailable" : detail?.body || (detail?.video ? "Video" : detail?.photoUrl ? "Photo" : "Story")}</Text>
    </View>
    {thumbnail && !detail?.video ? <Image source={{ uri: thumbnail }} style={{ width: 42, height: 42, borderRadius: 6 }} /> :
      <Ionicons color={ink} name={detail?.video ? "videocam-outline" : "albums-outline"} size={18} />}
  </View>;
}
