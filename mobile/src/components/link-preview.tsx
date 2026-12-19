import { Ionicons } from "@expo/vector-icons";
import { memo, useEffect, useState } from "react";
import { Image, Linking, Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { api } from "@/src/lib/api";
import { getDeviceCacheRevision, onDeviceCacheReset } from "@/src/lib/device-cache";
import { messageDestination, messageTextParts } from "@/src/lib/message-links";
import { useAppearance } from "@/src/lib/appearance";

type Meta = { title?: string; thumbnail?: string };
const cache = new Map<string, Promise<Meta>>();
onDeviceCacheReset(() => cache.clear());
function preview(url: string) {
  const found = cache.get(url);
  if (found) return found;
  const response = api<Meta>("/v1/link-preview", {method:"POST",body:JSON.stringify({url}),timeoutMs:5500})
    .catch(() => { if (cache.get(url) === response) cache.delete(url); return {}; });
  cache.set(url,response);
  if (cache.size > 28) cache.delete(cache.keys().next().value!);
  return response;
}
export const LinkPreview = memo(function LinkPreview({ text, mine = false }: { text: string; mine?: boolean }) {
  const {theme} = useAppearance();
  const [card, setCard] = useState<{url:string; meta:Meta}>();
  const [error, setError] = useState(false);
  const raw = messageTextParts(text ?? "").find(p => !!p.url)?.url;
  let url: URL | undefined;
  try { if (raw && raw.length <= 2048) url = new URL(raw); } catch { /* plain text */ }
  const href = url && !url.username && !url.password ? url.href : "";
  useEffect(() => {
    let live = true;
    setError(false);
    const rev = getDeviceCacheRevision();
    if (href.startsWith("https:") && !messageDestination(href)) void preview(href).then(meta => {
      if (live && rev === getDeviceCacheRevision()) setCard({url:href,meta});
    });
    return () => { live = false; };
  }, [href]);
  if (!url || !href) return null;
  const meta = card?.url === href ? card.meta : undefined;
  return <Pressable accessibilityRole="link" accessibilityLabel={"Open " + url.hostname}
    onPress={event => {
      event.stopPropagation();
      const destination = messageDestination(href);
      if (destination) router.push(destination);
      else void Linking.openURL(href).catch(() => setError(true));
    }}
    style={({pressed})=>({marginVertical:6,borderRadius:14,borderWidth:1,borderColor:mine?"#ffffff40":theme.border,
      overflow:"hidden",backgroundColor:theme.surface,opacity:pressed ? 0.75 : 1,minWidth:146,maxWidth:"100%"})}>
    {meta?.thumbnail?.startsWith("data:image/") && <Image source={{uri:meta.thumbnail}} style={{width:"100%",aspectRatio:1.91}} resizeMode="cover"/>}
    <View style={{paddingVertical:10,paddingHorizontal:12,gap:4}}>
      {!!meta?.title && <Text style={{fontFamily:theme.font.semibold,color:theme.text,fontSize:14,lineHeight:19}} numberOfLines={2}>{meta.title}</Text>}
      <View style={{flexDirection:"row",alignItems:"center",gap:6}}>
        <Ionicons name="open-outline" size={15} color={theme.textMuted}/>
        <Text numberOfLines={1} style={{flexShrink:1,fontFamily:theme.font.medium,fontSize:12,color:theme.textMuted}}>{error?"Unable to open link":url.hostname}</Text>
      </View>
    </View>
  </Pressable>;
});
