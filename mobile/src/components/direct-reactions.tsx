import { encodeBase64 } from "@/src/lib/encode-bytes";
import { useEffect, useMemo, useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { Image, Platform, Pressable, Text, useWindowDimensions, View } from "react-native";
import { WebView } from "react-native-webview";
import { File, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";
import { Reveal, useInk } from "./kira-design";
import { gifNames, reactionGif, type ReactionGif } from "@/src/lib/chat-gifs";
import { giphyReference, type GiphyRef } from "@/src/lib/giphy";
import { GiphyMessage, GiphySearchButton } from "./giphy";
import { useReducedMotionPreference } from "./visual-system";

// The sticker's accessible text also works as a fallback in older clients.
export const stickers = [
  ["🎓", "Big win!", "#ffda9c"],
  ["🌱", "Keep going", "#c2e9b3"],
  ["☕", "Study break", "#ffccb5"],
  ["💌", "Thank you", "#ffd0e3"],
  ["🤝", "Say less", "#c9dcff"],
  ["📚", "Locked in", "#e0caff"],
  ["🫶", "You got this", "#ffdcb5"],
  ["😂", "Too funny", "#fff09c"],
] as const;
type Sticker = (typeof stickers)[number];
export function findSticker(text: string) {
  return stickers.find(([icon, title]) => text === icon + " " + title) ?? giphyReference(text);
}

const motifs = {
  "Big win!": "trophy-outline",
  "Keep going": "leaf-outline",
  "Study break": "cafe-outline",
  "Thank you": "mail-open-outline",
  "Say less": "checkmark-done-outline",
  "Locked in": "book-outline",
  "You got this": "rocket-outline",
  "Too funny": "happy-outline",
} as const;
export function DirectSticker({ sticker, small = false }: { sticker: Sticker | GiphyRef; small?: boolean }) {
  if ("source" in sticker) return <GiphyMessage key={sticker.id} item={sticker} />;
  return <LocalSticker sticker={sticker} small={small} />;
}
function LocalSticker({ sticker, small }: { sticker: Sticker; small: boolean }) {
  const { t } = useInk();
  const [, title, color] = sticker;
  const { width } = useWindowDimensions();
  const previewSize = Math.max(12, Math.min(16, Math.floor((width - 64) / 20)));
  return (
    <View
      accessibilityLabel={title}
      style={{
        alignItems: "center",
        justifyContent: "center",
        alignSelf: "center",
        borderRadius: small ? 14 : 24,
        backgroundColor: color,
        paddingHorizontal: small ? 4 : 19,
        paddingVertical: small ? 8 : 14,
        ...(small ? { width: "94%" } : { margin: 4, transform: [{ rotate: "-4deg" }] }),
      }}
    >
      <Ionicons name={motifs[title]} size={small ? 23 : 42} color="#432821" />
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{ fontFamily: t.font.calligraphy, fontSize: small ? previewSize : 28, color: "#432821" }}
      >
        {title}
      </Text>
    </View>
  );
}

const previews = new Map<ReactionGif, string>();
function gifDataUri(name: ReactionGif) {
  const cached = previews.get(name);
  if (cached) return cached;
  const uri = "data:image/gif;base64," + encodeBase64(reactionGif(name));
  previews.set(name, uri);
  return uri;
}
export function localGif(name: ReactionGif) {
  const bytes = reactionGif(name);
  const localId = randomUUID();
  const filename = name.toLowerCase().replace(/ /g, "-") + ".gif";
  let uri: string;
  if (Platform.OS === "web") uri = gifDataUri(name);
  else {
    const file = new File(Paths.cache, localId + ".gif");
    file.create();
    file.write(bytes);
    uri = file.uri;
  }
  return { localId, uri, name: filename, kind: "image" as const, mimeType: "image/gif", size: bytes.length };
}

// Some Android builds omit Fresco's optional animated GIF decoder. A passive
// WebView can display the exact signed image without third-party requests.
export function GifImage({ uri, label, width }: { uri: string; label: string; width?: number }) {
  const [cached, setCached] = useState<{ uri: string; data: string }>();
  const local = Platform.OS === "android" && uri.startsWith("file://");
  useEffect(() => {
    if (!local) return;
    let alive = true;
    // Never grant a WebView filesystem access to private attachments.
    void (async () => {
      const file = new File(uri);
      if (file.size > 15 * 1024 * 1024) return;
      const data = await file.base64();
      if (alive) setCached({ uri, data: "data:image/gif;base64," + data });
    })().catch(() => {
      /* Keep the native preview on read failure. */
    });
    return () => {
      alive = false;
    };
  }, [local, uri]);
  const previewUri = local && cached?.uri === uri ? cached.data : uri;
  const source = useMemo(() => {
    const url = /^(https?:\/\/|data:image\/gif;base64,)/.test(previewUri)
      ? previewUri.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")
      : "";
    return {
      html: `<html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><img style="width:100%;height:100%;object-fit:contain;image-rendering:pixelated" src="${url}"></body></html>`,
    };
  }, [previewUri]);
  return (
    <View
      pointerEvents="none"
      accessibilityLabel={label}
      style={width ? { width, height: width } : { flex: 1, width: "100%" }}
    >
      {Platform.OS === "android" && !previewUri.startsWith("file:") ? (
        <WebView
          source={source}
          javaScriptEnabled={false}
          allowFileAccess={false}
          originWhitelist={["about:blank"]}
          onShouldStartLoadWithRequest={({ url }) => url === "about:blank"}
          scrollEnabled={false}
          cacheEnabled={false}
          style={{ backgroundColor: "transparent" }}
        />
      ) : (
        <Image source={{ uri }} resizeMode="contain" accessibilityLabel={label} style={{ flex: 1 }} />
      )}
    </View>
  );
}

export function ReactionTray({
  onSticker,
  onGif,
  chooseGif,
}: {
  onSticker: (text: string) => void;
  onGif: (name: ReactionGif) => void;
  chooseGif: () => void;
}) {
  const { t, muted, clay, soft, paper, line } = useInk();
  const tile = Math.max(48, Math.min(84, Math.floor((useWindowDimensions().width - 82) / 4)));
  const reduced = useReducedMotionPreference();
  const label = { color: muted, fontFamily: t.font.semibold, fontSize: 12 };
  const [active, select] = useState<"Stickers" | "GIFs">("Stickers");
  return (
    <View style={{ gap: 9 }}>
      <View accessibilityRole="tablist" style={{ flexDirection: "row", alignSelf: "center", borderRadius: 26, padding: 3, borderColor: line, borderWidth: 1, backgroundColor: soft }}>
        {(["Stickers", "GIFs"] as const).map((tab) => (
          <Pressable
            key={tab}
            accessibilityRole="tab"
            accessibilityState={{ selected: active === tab }}
            onPress={() => select(tab)}
            style={{
              flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center",
              minWidth: 106, minHeight: 42, borderRadius: 22,
              backgroundColor: active === tab ? paper : "transparent",
            }}
          >
            <Ionicons name={tab === "Stickers" ? "layers-outline" : "film-outline"} color={active === tab ? clay : muted} size={17} />
            <Text style={{ ...label, fontSize: 14, color: active === tab ? clay : muted }}>{tab}</Text>
          </Pressable>
        ))}
      </View>
      <Reveal key={active}>
      {active === "Stickers" ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 7 }}>
          {stickers.map((sticker) => (
            <Pressable
              key={sticker[1]}
              accessibilityRole="button"
              accessibilityLabel={"Add sticker " + sticker[1]}
              style={({ pressed }) => ({ width: "25%", opacity: pressed ? 0.65 : 1 })}
              onPress={() => onSticker(sticker[0] + " " + sticker[1])}
            >
              <DirectSticker sticker={sticker} small />
            </Pressable>
          ))}
        </View>
      ) : (
        <View style={{ flexDirection: "row", justifyContent: "space-evenly", gap: 5 }}>
          {gifNames.map((name) => (
            <Pressable
              key={name}
              accessibilityRole="button"
              accessibilityLabel={"Add GIF " + name}
              onPress={() => onGif(name)}
              style={{
                flex: 1,
                overflow: "hidden",
                borderRadius: 16,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: soft,
              }}
            >
              {reduced ? (
                <Text style={{ ...label, paddingHorizontal: 8 }}>{name}</Text>
              ) : (
                <GifImage uri={gifDataUri(name)} label={name} width={tile} />
              )}
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Choose a GIF from files"
            onPress={chooseGif}
            style={{
              flex: 1,
              minHeight: tile,
              borderRadius: 16,
              justifyContent: "center",
              alignItems: "center",
              backgroundColor: soft,
            }}
          >
            <Ionicons name="folder-open-outline" color={clay} size={20} />
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ ...label, color: clay }}>From files</Text>
          </Pressable>
        </View>
      )}
      </Reveal>
      <GiphySearchButton kind={active === "Stickers" ? "Sticker" : "GIF"} onSelect={onSticker} />
    </View>
  );
}
