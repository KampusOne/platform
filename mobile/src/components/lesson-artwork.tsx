import { View, Text, useWindowDimensions, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useAppearance } from "@/src/lib/appearance";
import { MediaImage } from "./media-image";
import { LessonGestures } from "./lesson-gestures";

type Props = Parameters<typeof LessonGestures>[0] & {
  cover?: string | null | undefined;
  title: string;
  artist: string;
  album: string;
};
export function LessonArtwork({ title, artist, album, cover, ...gesture }: Props) {
  const { theme } = useAppearance(),
    { width, height } = useWindowDimensions();
  const size = Math.round(Math.min(width * 0.68, height * 0.37, 315));
  const radius = size / 2 + 9;
  const fraction = gesture.duration ? gesture.position / gesture.duration : 0;
  return (
    <View style={{ alignItems: "center", paddingBottom: 14, gap: 4 }}>
      <View
        style={{
          width: size,
          height: Math.max(size * 1.2, Math.min(size * 1.55, height * 0.49)),
          borderBottomLeftRadius: size / 2,
          borderBottomRightRadius: size / 2,
          backgroundColor: "#263437",
          overflow: "hidden",
        }}
      >
        {cover ? (
          <MediaImage
            resizeMode="cover"
            uri={cover}
            accessibilityLabel={album + " cover"}
            style={{ height: "100%", width: "100%" }}
          />
        ) : (
          <LinearGradient
            colors={["#1D3438", "#377976", "#193433"]}
            style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name="headset-outline" size={size * 0.28} color="#FFF2D8" />
          </LinearGradient>
        )}
        <LinearGradient
          colors={["transparent", "#060809E8"]}
          style={{ ...StyleSheet.absoluteFill, top: "48%" }}
          pointerEvents="none"
        />
        <View
          pointerEvents="none"
          style={{ position: "absolute", bottom: 30, left: 16, right: 16, gap: 6, alignItems: "center" }}
        >
          <Text
            numberOfLines={2}
            style={{
              color: "#fff",
              textAlign: "center",
              fontFamily: theme.font.displayStrong,
              fontSize: 19,
              lineHeight: 23,
            }}
          >
            {title}
          </Text>
          <Text
            numberOfLines={1}
            style={{ color: "#FFE0C2", textAlign: "center", fontFamily: theme.font.body, fontSize: 12 }}
          >
            {artist}
          </Text>
        </View>
        <LessonGestures {...gesture} />
      </View>
      <View
        pointerEvents="none"
        style={{ height: radius + 6, width: radius * 2 + 12, overflow: "hidden", marginTop: -radius - 4 }}
      >
        <View
          style={{
            width: radius * 2,
            height: radius * 2,
            borderWidth: 3,
            borderColor: theme.border,
            borderRadius: radius,
            position: "absolute",
            top: -radius,
            left: 6,
          }}
        />
        <View
          style={{
            position: "absolute",
            top: -radius,
            left: 6,
            width: radius * 2,
            height: radius * 2,
            transform: [{ rotate: -fraction * 180 + "deg" }],
          }}
        >
          <View style={{ height: radius, overflow: "hidden" }}>
            <View
              style={{
                width: radius * 2,
                height: radius * 2,
                borderWidth: 3,
                borderColor: theme.text,
                borderRadius: radius,
              }}
            />
          </View>
          <View
            style={{
              height: 10,
              width: 10,
              borderRadius: 5,
              position: "absolute",
              left: -3,
              top: radius - 5,
              backgroundColor: theme.accentText,
              borderWidth: 2,
              borderColor: theme.canvas,
            }}
          />
        </View>
      </View>
      {album !== title && (
        <Text
          numberOfLines={2}
          style={{ fontFamily: theme.font.displayStrong, textAlign: "center", color: theme.text, fontSize: 20 }}
        >
          {album}
        </Text>
      )}
    </View>
  );
}
