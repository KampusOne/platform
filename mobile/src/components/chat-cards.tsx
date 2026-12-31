import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { api, currentApiUrl } from "@/src/lib/api";
import { useAppearance } from "@/src/lib/appearance";
import { deliveryStatus } from "@/src/lib/chat-layout";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { warmMediaUri } from "@/src/lib/private-media-cache";
import { attachmentUri } from "@/src/lib/private-media-download";
import { MessageVideoPreview } from "./message-video-preview";

export function Receipt({ pending, readAt, deliveredAt }: {
  pending?: boolean;
  readAt?: string | null | undefined;
  deliveredAt?: string | null | undefined;
}) {
  const { theme } = useAppearance();
  const status = deliveryStatus(!!pending, readAt, deliveredAt);
  return <Ionicons
    accessible accessibilityLabel={status.label} accessibilityLiveRegion="polite"
    name={status.icon} size={status.read||deliveredAt?14:12} allowFontScaling={false} color={status.read ? theme.accentText : theme.textMuted}
  />;
}

type Quote = {
  author: string;
  body?: string | null | undefined;
  mime?: string | null | undefined;
  mediaId?: string | null | undefined;
  local?: string | undefined;
  publicFile?: boolean | undefined;
  clear?: () => void;
  disabled?: boolean;
};

/** Cold history never preloads quoted videos. A swipe explicitly asks for a
 * preview. Use a short-lived access grant for a video outside the warm cache. */
function Thumbnail({ mediaId, mime, local, publicFile, draft }: Quote & { draft: boolean }) {
  const { theme } = useAppearance();
  const video = !!mime?.startsWith("video/");
  const image = !!mime?.startsWith("image/");
  const [source, show] = useState("");
  const [failed, fail] = useState(false);
  const warm = local || (mediaId && !publicFile && warmMediaUri(mediaId));
  const uri = warm || source;
  useEffect(() => {
    if (!mediaId || warm || (!image && !video) || (video && !draft)) return;
    let mounted = true;
    const generation = getDeviceCacheRevision();
    const resolve = publicFile
      ? Promise.resolve(currentApiUrl() + "/v1/media/" + mediaId)
      : video
        ? api<{url:string}>("/v1/media/" + mediaId + "/access", { method:"POST", timeoutMs: 6500 }).then(v => v.url)
        : attachmentUri(mediaId, mime || "image/jpeg");
    void resolve.then(value => {
      if (mounted && generation === getDeviceCacheRevision()) show(value);
    }).catch(() => {});
    return () => { mounted = false; };
  }, [mediaId, warm, video, image, publicFile, draft, mime]);
  const glyph = video ? "play" : image ? "image-outline" : mime?.startsWith("audio/") ? "mic-outline" : "document-text-outline";
  return (
    <View pointerEvents="none" style={{
      width:44, height:44, overflow:"hidden", borderRadius:11, backgroundColor: theme.surfaceMuted,
      alignItems:"center", justifyContent:"center",
    }}>
      {image && !!uri && !failed
        ? <Image source={{ uri }} style={{ width:44, height:44 }} onError={() => fail(true)} />
        : video && !!uri
          ? <MessageVideoPreview url={uri} width={44} thumbnail />
          : <Ionicons name={glyph} size={19} color={theme.accentText} />}
      {video && !!uri && <View style={{position:"absolute", padding:4, borderRadius:15, backgroundColor:"#130F0BAD"}}>
        <Ionicons name="play" size={13} color="white"/>
      </View>}
    </View>
  );
}

export function ReplyCard(props: Quote) {
  const { theme } = useAppearance();
  const { author, body, mediaId, mime, clear, disabled } = props;
  const label = mime?.startsWith("video/") ? "Video" : mime?.startsWith("image/") ? "Photo" :
    mime?.startsWith("audio/") ? "Voice note" : mediaId ? "Document" : "Message";
  const text = !body || body === "Attachment" ? label : body;
  return (
    <View style={{flexDirection:"row", alignItems:"center", gap:9, borderRadius:15, borderWidth:1,
        borderColor:theme.border, backgroundColor:theme.surfaceRaised,paddingLeft:9,overflow:"hidden",
        paddingRight:clear ? 3 : 8, paddingVertical:8, maxWidth:"100%", minWidth:156}}>
      <View style={{width:3,alignSelf:"stretch",borderRadius:2,backgroundColor:theme.brand}}/>
      <View style={{width:27,height:27,borderRadius:14,backgroundColor:theme.deepBrand,alignItems:"center",justifyContent:"center"}}>
        <Ionicons name="arrow-undo" size={14} color="#FFFFFF" />
      </View>
      <View style={{ flexShrink:1, flexGrow:1, minWidth:0, gap:2 }}>
        <Text numberOfLines={1} style={{color:theme.accentText,fontFamily:theme.font.semibold,fontSize:12}}>{author}</Text>
        <Text numberOfLines={clear ? 1 : 2} style={{color:theme.text,fontFamily:theme.font.body,fontSize:13,lineHeight:18}}>{text}</Text>
      </View>
      {!!mediaId && <Thumbnail key={mediaId} {...props} draft={!!clear} />}
      {clear && <Pressable accessibilityLabel="Cancel reply" accessibilityRole="button" onPress={clear} disabled={disabled}
        style={{width:42,height:44,alignItems:"center",justifyContent:"center"}}>
        <Ionicons name="close" size={19} color={theme.textMuted}/>
      </Pressable>}
    </View>
  );
}
