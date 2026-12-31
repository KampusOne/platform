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
  return (
    <View
      style={{flexDirection:"row",alignItems:"center",gap:10,padding:9,paddingLeft:12,
        borderRadius:16,marginBottom:3,maxWidth:260,backgroundColor:theme.surfaceRaised,borderWidth:1,borderColor:theme.border,borderLeftWidth:4,borderLeftColor:theme.brand}}
    >
      <View style={{flexShrink:1,gap:4}}>
        <View style={{flexDirection:"row",alignItems:"center",gap:5}}>
          <Ionicons name="arrow-undo" size={14} color={theme.accentText}/>
          <Text style={{color:theme.accentText,fontFamily:theme.font.semibold,fontSize:12}}>
            {mine ? "You replied to their story" : "Replied to your story"}
          </Text>
        </View>
        <Text numberOfLines={2} style={{color:theme.text,fontFamily:theme.font.body,fontSize:13,lineHeight:18}}>
          {detail === null ? "Story unavailable" : detail?.body || (detail?.video ? "Video" : detail?.photoUrl ? "Photo" : "Story")}
        </Text>
      </View>
      {thumbnail && !detail?.video ? <Image source={{uri:thumbnail}} style={{width:40,height:50,borderRadius:10}} /> :
        <View style={{width:36,height:42,borderRadius:10,alignItems:"center",justifyContent:"center",backgroundColor:theme.surfaceMuted}}>
          <Ionicons color={theme.accentText} name={detail?.video ? "videocam-outline" : "albums-outline"} size={18}/>
        </View>}
    </View>
  );
}
