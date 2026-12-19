import { useCallback, useEffect, useState } from "react";
import { Image, Linking, Pressable, Text, View, useWindowDimensions } from "react-native";
import { VideoView, useVideoPlayer } from "expo-video";
import { useEventListener } from "expo";
import { api, currentApiUrl } from "@/src/lib/api";
import { warmMediaUri } from "@/src/lib/private-media-cache";
import { attachmentUri, openAttachment } from "@/src/lib/private-media-download";
import { useAppearance } from "@/src/lib/appearance";
import { ChatDocument } from "./chat-attachment";
import { VoicePlayback } from "./message-voice";
import { useToast } from "./toast";
import { SkeletonBlock } from "./skeleton";

export type FocusFile = {
  id: string;
  mime: string;
  name?: string | null | undefined;
  size?: number | null | undefined;
  local?: string | undefined;
  public?: boolean | undefined;
};

function FocusVideo({ uri, failed }: { uri: string; failed: () => void }) {
  const player = useVideoPlayer(uri, player => { player.loop = true; });
  useEventListener(player, "statusChange", ({ status }) => { if (status === "error") failed(); });
  return <VideoView player={player} nativeControls surfaceType="textureView" contentFit="contain" style={{ flex: 1 }} />;
}

// The action menu is a separate rendering surface. Never put access URLs on
// navigation params or turn a private attachment into a public image request.
export function FocusedAttachment({ file, mine }: { file: FocusFile; mine: boolean }) {
  const { id, mime, local, name, size } = file;
  const audio = mime.startsWith("audio/");
  const video = mime.startsWith("video/");
  const visual = video || mime.startsWith("image/");
  const { height } = useWindowDimensions();
  const { theme } = useAppearance();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [uri, setUri] = useState(() => local || warmMediaUri(id) || "");
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  const access = useCallback(async () => file.public ? currentApiUrl() + "/v1/media/" + id
      : (await api<{url:string}>("/v1/media/" + id + "/access", {method:"POST", timeoutMs:12000})).url,
    [id, file.public]);
  useEffect(() => {
    if (!visual || uri || error) return;
    let active = true;
    // Stream a large video on demand instead of waiting for a complete file.
    const fetchUri = file.public || (video && (!size || size > 12 * 1024 * 1024)) || attempt
      ? access() : attachmentUri(id, mime);
    void fetchUri.then(value => { if (active) setUri(value); }, () => { if (active) setError(true); });
    return () => { active = false; };
  }, [access, attempt, error, file.public, id, mime, size, uri, video, visual]);
  if (audio) return <VoicePlayback compact uri={local} mediaId={id} mimeType={mime} loadUri={access} mine={mine} />;
  if (visual) return (
    <View style={{ height: Math.max(94, Math.min(252, height * .30)), overflow:"hidden", borderRadius:12, backgroundColor:theme.surfaceMuted }}>
      {error ? <Pressable accessibilityRole="button" onPress={()=>{ setUri(""); setError(false); retry(n=>n+1); }} style={{flex:1,justifyContent:"center", alignItems:"center"}}>
        <Text style={{fontFamily:theme.font.semibold,color:theme.text}}>Tap to try again</Text>
      </Pressable> : !uri ? <SkeletonBlock height={Math.min(252, height * .30)} width="100%" /> :
        video ? <FocusVideo uri={uri} failed={()=>setError(true)} /> :
        <Image source={{uri}} accessibilityLabel={name || "Photo"} style={{flex:1}} resizeMode="contain" onError={()=>setError(true)} />}
    </View>
  );
  async function show() {
    if (busy) return;
    setBusy(true);
    try {
      if (file.public) await Linking.openURL(await access());
      else await openAttachment(id, name || "Document", mime);
    } catch {
      toast("Couldn’t open this document.", "error");
    } finally { setBusy(false); }
  }
  return <Pressable accessibilityRole="button" onPress={()=>void show()} disabled={busy}>
    <ChatDocument name={name || "Document"} size={size} busy={busy} mine={mine} />
  </Pressable>;
}
