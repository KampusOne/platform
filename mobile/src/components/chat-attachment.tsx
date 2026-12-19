import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Image, Text, View } from "react-native";
import { useAppearance } from "@/src/lib/appearance";
import { GifImage } from "./direct-reactions";

/** Keep the same footprint while a message moves from the outbox to a receipt. */
export function chatMediaWidth(screenWidth: number, mime?: string | null) {
  return Math.min(mime === "image/gif" ? 195 : 320, Math.max(140, Math.floor(screenWidth * .76 - 24)));
}

export function ChatPhoto({ uri, width, name, gif, onError }: {
  uri: string; width: number; name: string; gif: boolean; onError?: () => void;
}) {
  const [ratio, setRatio] = useState(1);
  const { theme } = useAppearance();
  if (gif) return <GifImage uri={uri} label={name} width={width} />;
  return (
    <Image
      source={{ uri }}
      accessibilityLabel={name}
      resizeMode="cover"
      onError={onError}
      onLoad={({ nativeEvent: { source } }) => {
        if (source.width && source.height) setRatio(Math.max(.8, Math.min(1.9, source.width / source.height)));
      }}
      style={{ width, aspectRatio: ratio, backgroundColor: theme.surfaceMuted }}
    />
  );
}

/** No private document is fetched, rendered or shared with a preview service on scroll. */
export function ChatDocument({ name, size, busy, mine, pending }: {
  name: string; size?: number | null | undefined; busy?: boolean; mine?: boolean; pending?: boolean;
}) {
  const { theme } = useAppearance();
  const suffix = name.match(/\.([a-z\d]{1,5})$/i)?.[1]?.toUpperCase();
  const bytes = size && size > 0
    ? size >= 1048576 ? (size / 1048576).toFixed(1) + " MB" : Math.ceil(size / 1024) + " KB"
    : "";
  const detail = [suffix || "Document", bytes, busy ? "Opening…" : pending ? "" : "Open externally"].filter(Boolean).join(" · ");
  return (
    <View style={{ minHeight: 72, padding: 10, flexDirection: "row", alignItems: "center", gap: 10 }}>
      <View style={{ width: 41, height: 48, borderRadius: 10, backgroundColor: mine ? "#ffffff22" : theme.surface, justifyContent: "center", alignItems: "center" }}>
        <Ionicons name="document-text-outline" size={24} color={mine ? "#fff" : theme.deepBrand} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text numberOfLines={2} ellipsizeMode="middle" style={{ fontFamily: theme.font.semibold, fontSize: 14, lineHeight: 19, color: mine ? "#fff" : theme.text }}>
          {name}
        </Text>
        <Text numberOfLines={1} style={{ fontFamily: theme.font.body, fontSize: 12, color: mine ? "#ffffffdd" : theme.textMuted }}>
          {detail}
        </Text>
      </View>
      {!pending && <Ionicons name="open-outline" size={18} color={mine ? "#fff" : theme.deepBrand} />}
    </View>
  );
}
