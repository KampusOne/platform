import { useEffect, useMemo, useState } from "react";
import { Image, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { WebView } from "react-native-webview";
import { api } from "@/src/lib/api";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { GIPHY_PAGE_SIZE, giphyAssets, giphyRequestUrl, giphyText,
  type GiphyAsset, type GiphyKind, type GiphyRef, type GiphyRequest } from "@/src/lib/giphy";
import { withRequestDeadline } from "@/src/lib/request-deadline";
import { useReducedMotionPreference } from "./visual-system";
import { useInk } from "./kira-design";
import { SkeletonBlock } from "./skeleton";

// Collapse simultaneous picker/message config reads within one account. Do
// not retain keys or provider data in persistent storage or after switching.
type AndroidConfig={enabled:boolean;publicKey?:string;stickerKey?:string};
let pending: {revision: number; promise: Promise<AndroidConfig | undefined>} | undefined;
function configuration() {
  const revision = getDeviceCacheRevision();
  if (pending?.revision === revision) return pending.promise;
  const promise = api<AndroidConfig>("/v1/chat/giphy/config", {
    cache: "no-store", timeoutMs: 5000,
  }).then(value => revision === getDeviceCacheRevision() && value.enabled ? value : undefined)
    .catch(() => undefined)
    .finally(() => { if (pending?.revision === revision) pending = undefined; });
  pending = {revision, promise};
  return promise;
}
function usePublicKey(kind:GiphyKind) {
  const [key, setKey] = useState<string>();
  useEffect(() => {
    if (Platform.OS !== "android") return;
    let mounted = true;
    setKey(undefined);
    void configuration().then(value => {
      if (mounted) setKey(kind==="Sticker" ? value?.stickerKey??value?.publicKey : value?.publicKey);
    });
    return () => { mounted = false; };
  }, [kind]);
  return key;
}

function useGiphyAssets(publicKey: string | undefined, request: GiphyRequest) {
  const reduced = useReducedMotionPreference();
  const [items, setItems] = useState<GiphyAsset[]>();
  const [error, setError] = useState(false);
  useEffect(() => {
    setItems(undefined);
    setError(false);
    if (!publicKey) return;
    const cancel = new AbortController();
    const revision = getDeviceCacheRevision();
    void withRequestDeadline(async signal => {
      const response = await fetch(giphyRequestUrl(publicKey, request), {
        signal, cache: "no-store", credentials: "omit", redirect: "error",
      });
      if (!response.ok) throw new Error("Unavailable");
      return giphyAssets(await response.json(), request, reduced);
    }, 8000, cancel.signal).then(rows => {
      if (!cancel.signal.aborted && revision === getDeviceCacheRevision()) setItems(rows);
    }).catch(() => { if (!cancel.signal.aborted) setError(true); });
    return () => cancel.abort();
  }, [publicKey, request, reduced]);
  return {items, error};
}

function Attribution() {
  return <View style={{backgroundColor: "#000", paddingHorizontal: 6, paddingVertical: 5, borderRadius: 5}}>
    <Image source={require("../../assets/brand/powered-by-giphy.png")} accessibilityLabel="Powered By GIPHY"
      style={{width: 123, height: 16}} resizeMode="contain" />
  </View>;
}

// A single script-free native surface for all results. No web code handles
// touches or has access to the chat. The native overlay owns accessibility.
function Grid({items, choose}: {items: GiphyAsset[]; choose?: (item: GiphyAsset) => void}) {
  const columns = choose ? 3 : 1;
  const rowHeight = choose ? 100 : 148;
  const source = useMemo(() => {
    const images = items.map(item => '<img src="' + item.uri.replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;").replace(/</g, "&lt;") + '" />').join("");
    const html = '<html><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<meta name="referrer" content="no-referrer"><style>body{margin:0;display:grid;grid-template-columns:repeat(' +
      columns + ',1fr);grid-auto-rows:' + rowHeight + 'px}img{width:100%;height:100%;padding:3px;' +
      'box-sizing:border-box;object-fit:contain;border-radius:12px}</style><body>' + images + '</body></html>';
    return {html};
  }, [items, columns, rowHeight]);
  const height = Math.ceil(items.length / columns) * rowHeight;
  return <View style={{height}}>
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <WebView source={source} javaScriptEnabled={false} allowFileAccess={false} cacheEnabled={false}
        cacheMode="LOAD_NO_CACHE" thirdPartyCookiesEnabled={false} sharedCookiesEnabled={false}
        originWhitelist={["about:blank"]} onShouldStartLoadWithRequest={event => event.url === "about:blank"}
        scrollEnabled={false} style={{backgroundColor: "transparent"}} />
    </View>
    {choose && <View style={{flexDirection:"row",flexWrap:"wrap"}}>
      {items.map((item, index) => <Pressable key={item.id + index}
        accessibilityRole="button" accessibilityLabel={"Choose " + item.label} onPress={() => choose(item)}
        style={{width:"33.33%",height:rowHeight}} android_ripple={{color:"#99999944"}} />)}
    </View>}
  </View>;
}

function Search({publicKey, kind, onSelect, close}: {
  publicKey: string; kind: GiphyKind; onSelect: (text:string) => void; close: () => void;
}) {
  const {t, ink, muted, paper, soft, clay} = useInk();
  const [query, type] = useState("");
  const [request, search] = useState({kind, query:"", offset:0});
  const {items, error} = useGiphyAssets(publicKey, request);
  const submit = () => search({kind, query:query.trim(), offset:0});
  const nav = (delta: number) => search({...request,offset:request.offset+delta});
  const {height} = useWindowDimensions();
  const reduced = useReducedMotionPreference();
  const text = {fontSize:14,fontFamily:t.font.semibold,color:ink};
  return <Modal visible transparent animationType={reduced ? "none" : "fade"} onRequestClose={close}>
    <View style={{flex:1,justifyContent:"flex-end"}}>
      <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Close GIPHY" style={[StyleSheet.absoluteFill,{backgroundColor:"#15110d73"}]}/>
      <ScrollView keyboardShouldPersistTaps="handled" style={{maxHeight:height * 0.86,flexGrow:0,backgroundColor:paper,borderTopLeftRadius:24,borderTopRightRadius:24}}
        contentContainerStyle={{paddingHorizontal:18,paddingTop:18,paddingBottom:36,gap:14}}>
        <View style={styles.row}>
          <Text style={{...text,fontSize:19}}>{kind === "GIF" ? "GIFs" : "Stickers"}</Text>
          <Attribution />
          <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10}><Ionicons name="close" color={ink} size={23}/></Pressable>
        </View>
        <View style={[styles.row,{backgroundColor:soft,borderRadius:15,paddingHorizontal:12}]}>
          <TextInput autoCorrect={false} value={query} onChangeText={type} placeholderTextColor={muted}
            maxLength={50} placeholder="Search GIPHY" accessibilityLabel="Search GIPHY"
            returnKeyType="search" onSubmitEditing={submit} style={{...text,flex:1,minWidth:0,minHeight:48}} />
          <Pressable accessibilityRole="button" accessibilityLabel="Search" hitSlop={10} onPress={submit}>
            <Ionicons name="search" size={21} color={clay} />
          </Pressable>
        </View>
        {error ? <Pressable onPress={() => search({...request})} accessibilityRole="button">
          <Text style={{...text,color:clay}}>GIPHY couldn’t load. Tap to retry.</Text>
        </Pressable> : !items ? <SkeletonBlock height={200} radius={14}/> :
          !items.length ? <Text style={text}>No results. Try another search.</Text> :
          <Grid items={items} choose={item => {close(); onSelect(giphyText(item));}} />}
        <View style={styles.row}>
          <Pressable disabled={!request.offset} onPress={() => nav(-GIPHY_PAGE_SIZE)} accessibilityRole="button">
            <Text style={{...text,color:request.offset ? clay : muted}}>Previous</Text>
          </Pressable>
          <Text style={{...text,color:muted}}>{request.offset / GIPHY_PAGE_SIZE + 1}</Text>
          <Pressable disabled={items?.length !== GIPHY_PAGE_SIZE || request.offset >= 96} onPress={() => nav(GIPHY_PAGE_SIZE)} accessibilityRole="button">
            <Text style={{...text,color:items?.length === GIPHY_PAGE_SIZE && request.offset < 96 ? clay : muted}}>Next</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  </Modal>;
}

export function GiphySearchButton({kind,onSelect}: {kind:GiphyKind; onSelect:(text:string)=>void}) {
  const {t,ink,line} = useInk();
  const publicKey = usePublicKey(kind);
  const [open, show] = useState(false);
  if (!publicKey) return null;
  return <>
    <Pressable accessibilityRole="button" onPress={() => show(true)}
      style={[styles.row,{borderColor:line,borderWidth:1,paddingHorizontal:12,borderRadius:14,minHeight:48}]}>
      <Text style={{fontFamily:t.font.semibold,fontSize:14,color:ink,flex:1}}>Browse {kind === "GIF" ? "GIFs" : "stickers"}</Text>
      <Attribution />
    </Pressable>
    {open && <Search kind={kind} publicKey={publicKey} onSelect={onSelect} close={() => show(false)} />}
  </>;
}

// An incoming message never causes an automatic third-party request. Only
// fetch the ID after the recipient chooses to open it.
export function GiphyMessage({item}: {item: GiphyRef}) {
  const {t,ink,soft,clay} = useInk();
  const [attempt, retry] = useState(0);
  const publicKey = usePublicKey(item.kind);
  const request = useMemo(() => ({id:item.id,kind:item.kind}), [item.id,item.kind,attempt]);
  const {items,error} = useGiphyAssets(attempt ? publicKey : undefined, request);
  return <View style={{width:176,padding:9,gap:8,borderRadius:15,backgroundColor:soft}}>
    {!publicKey ? <Text style={{fontFamily:t.font.semibold,color:ink}}>{item.kind}</Text> :
      items?.length ? <Grid items={items} /> : !attempt || error ?
      <Pressable accessibilityRole="button" onPress={() => retry(previous => previous+1)} style={{padding:10}}>
        <Text style={{fontFamily:t.font.semibold,color:clay}}>{!attempt ? "View " + item.kind : "Unavailable · Retry"}</Text>
      </Pressable> : <SkeletonBlock height={116} />}
    {!!item.caption && <Text style={{fontFamily:t.font.body,color:ink}}>{item.caption}</Text>}
    <View style={{alignSelf:"center"}}><Attribution /></View>
  </View>;
}

const styles=StyleSheet.create({row:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:8}});
