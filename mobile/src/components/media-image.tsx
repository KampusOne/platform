import { useReplayUri } from "@/src/lib/media-replay";
import { memo, useState } from "react";
import { Image, Pressable, StyleSheet, Text, View, type ImageProps, type StyleProp, type ViewStyle } from "react-native";
import { useThemeStyles } from "@/src/lib/appearance";
import { SkeletonBlock } from "./skeleton";

type Props = Omit<ImageProps, "source" | "style"> & { uri: string; style?: StyleProp<ViewStyle> };
export const MediaImage = memo(function MediaImage({ uri, style, accessibilityLabel = "Image", onError, onLoad, ...props }: Props) {
  // Keyed inner state prevents a reused feed cell from showing a previous image's loading state.
  return <ImageFrame key={uri} uri={uri} style={style} accessibilityLabel={accessibilityLabel} onError={onError} onLoad={onLoad} {...props} />;
});
function ImageFrame({ uri, style, onError, onLoad, accessibilityLabel, ...props }: Props) {
  const { theme } = useThemeStyles(() => ({}));
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const local = useReplayUri(uri, "image", !attempt);
  return <View style={[style, { overflow: "hidden", backgroundColor: theme.surfaceMuted }]}>
    {status === "loading" ? <View pointerEvents="none" style={StyleSheet.absoluteFill}><SkeletonBlock height="100%" radius={0} /></View> : null}
    <Image fadeDuration={0} {...props} key={attempt} accessibilityLabel={accessibilityLabel} source={local ? { uri: local } : undefined} style={StyleSheet.absoluteFill}
      onLoad={(event) => { setStatus("loaded"); onLoad?.(event); }}
      onError={(event) => { if (!attempt && local !== uri) { setAttempt(1); return; } setStatus("error"); onError?.(event); }} />
    {status === "error" ? <Pressable accessibilityRole="button" accessibilityLabel="Retry loading image" onPress={(event) => { event.stopPropagation(); setStatus("loading"); setAttempt((n) => n + 1); }} style={styles.retry}><Text style={{ color: theme.textMuted, fontSize: 12 }}>Image unavailable · Tap to retry</Text></Pressable> : null}
  </View>;
}
const styles = StyleSheet.create({ retry: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, alignItems: "center", justifyContent: "center", padding: 12 } });
