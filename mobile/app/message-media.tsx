import { GifImage } from "@/src/components/direct-reactions";
import { useEffect, useMemo, useState } from "react";
import { Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { VideoView, useVideoPlayer } from "expo-video";
import { SkeletonBlock } from "@/src/components/skeleton";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { attachmentUri, downloadPrivateFile } from "@/src/lib/private-media-download";
import { forgetPrivateMedia, warmMediaUri } from "@/src/lib/private-media-cache";
import { onDeviceCacheReset } from "@/src/lib/device-cache";

function VideoMedia({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, instance => instance.play());
  return <VideoView player={player} nativeControls contentFit="contain" style={StyleSheet.absoluteFill} />;
}

export default function MessageMediaScreen() {
  const { mediaId, mediaIds, type, name } = useLocalSearchParams<{ mediaId: string; mediaIds?: string; type?: string; name?: string }>();
  const { theme, styles } = useThemeStyles(createStyles);
  const ids = useMemo(() => (mediaIds || mediaId || "").split(",").filter(id => /^[a-f0-9-]{36}$/i.test(id)).slice(0, 20), [mediaIds, mediaId]);
  const [index, setIndex] = useState(Math.max(0, ids.indexOf(mediaId)));
  const id = ids[index] ?? "";
  const mime = type || "image/jpeg";
  const video = mime.startsWith("video/");
  const [result, setResult] = useState({ id, uri: warmMediaUri(id), error: "" });
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  const uri = result.id === id ? result.uri : warmMediaUri(id);
  const error = result.id === id ? result.error : "";
  useEffect(() => onDeviceCacheReset(() => {
    setResult({ id: "", uri: "", error: "" });
    if (router.canGoBack()) router.back();
  }), []);
  useEffect(() => {
    let live = true;
    setNotice("");
    setResult({ id, uri: warmMediaUri(id), error: "" });
    void attachmentUri(id, mime).then(local => {
      if (!live) return;
      setResult({ id, uri: local, error: "" });
      const next = ids[index + 1];
      if (next && !video) void attachmentUri(next, mime).catch(() => {});
    }, () => {
      if (live) setResult({ id, uri: "", error: "Can’t open this attachment. Check your connection and try again." });
    });
    return () => { live = false; };
  }, [id, ids, index, mime, video, attempt]);
  async function exportItem(save: boolean) {
    if (!uri || busy) return;
    setBusy(true);
    setNotice("");
    try {
      await downloadPrivateFile(id, name || (video ? "Video" : "Photo"), mime, save);
      if (save) setNotice(Platform.OS === "web" ? "Download started" : "Saved to gallery");
    } catch (e) { setNotice(e instanceof Error ? e.message : "Couldn’t export this file."); }
    finally { setBusy(false); }
  }
  const control = (icon: keyof typeof Ionicons.glyphMap, label: string, action: () => void, disabled = false) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={action} disabled={disabled}
      style={({pressed}) => [styles.button, {opacity: disabled ? 0.35 : pressed ? 0.55 : 1}]}>
      <Ionicons name={icon} size={23} color={theme.text} />
    </Pressable>;
  return <SafeAreaView edges={["top", "bottom"]} style={styles.screen}>
    <View style={styles.row}>
      {control("arrow-back", "Close", () => router.back())}
      <Text numberOfLines={1} style={styles.title}>{video ? "Video" : "Photo"}{ids.length > 1 ? `   ${index + 1} / ${ids.length}` : ""}</Text>
      {control("download-outline", "Save to gallery", () => void exportItem(true), busy || !uri)}
      {control("share-social-outline", "Share media", () => void exportItem(false), busy || !uri)}
    </View>
    <View style={styles.content} key={id}>
      {error ? <View style={{gap:12,padding:28,alignItems:"center"}}>
        <Text style={styles.message} accessibilityRole="alert">{error}</Text>
        <Pressable accessibilityRole="button" onPress={() => { forgetPrivateMedia(id); retry(n => n + 1); }} style={styles.retry}>
          <Text style={{color:"#fff",fontFamily:theme.font.bold}}>Try again</Text>
        </Pressable>
      </View> : !uri ? <View style={{width:"94%"}}><SkeletonBlock height={360} radius={20} /></View>
      : video ? <VideoMedia uri={uri} /> : mime === "image/gif" ? <GifImage uri={uri} label={name || "GIF"} />
      : <ScrollView style={StyleSheet.absoluteFill} contentContainerStyle={{flexGrow:1}} maximumZoomScale={4} minimumZoomScale={1} centerContent>
          <Image source={{uri}} accessibilityLabel={name || "Message picture"} fadeDuration={0} resizeMode="contain" style={{flex:1,width:"100%"}}
            onError={() => setResult({ id, uri: "", error: "This picture couldn’t be displayed." })}/>
        </ScrollView>}
    </View>
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.message}>{notice}</Text>}
    {ids.length > 1 && <View style={styles.row}>
      {control("chevron-back", "Previous picture", () => setIndex(index - 1), busy || index === 0)}
      <View style={{flex:1,flexDirection:"row",gap:4,justifyContent:"center"}}>{ids.map((_, i) =>
        <View key={i} style={{height:5,width:i===index ? 18 : 5, borderRadius:3,backgroundColor:i===index ? theme.brand : theme.border}}/>)}</View>
      {control("chevron-forward", "Next picture", () => setIndex(index + 1), busy || index >= ids.length - 1)}
    </View>}
  </SafeAreaView>;
}
const createStyles = (theme: Theme) => StyleSheet.create({
  screen: {flex:1, backgroundColor:theme.surface},
  row: {minHeight:56,flexDirection:"row",alignItems:"center",paddingHorizontal:8,gap:4},
  button: {width:46,height:46,alignItems:"center",justifyContent:"center"},
  title: {flex:1,fontFamily:theme.font.semibold,fontSize:16,color:theme.text},
  content: {flex:1,alignItems:"center",justifyContent:"center"},
  message: {fontFamily:theme.font.medium,fontSize:14,textAlign:"center",padding:14,color:theme.text},
  retry: {backgroundColor:theme.deepBrand,borderRadius:14,padding:15}
});
