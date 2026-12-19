import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useAppearance } from "@/src/lib/appearance";
import { playbackTime } from "@/src/lib/learning-playback";
import { MediaImage } from "./media-image";

type Material = {
  id: string;
  title: string;
  resource_type: string;
  course_code: string;
  publisher_name: string;
  tutor_name?: string | null;
  price_kobo: number;
  access_model: string;
  cover_url?: string | null;
  subject?: string | null;
  parts?: { mediaId: string; title: string }[];
  duration_seconds?: number | null;
  page_count?: number | null;
};
const labels: Record<string, string> = {
  VIDEO: "Video",
  AUDIOBOOK: "Audiobook",
  NOTE: "Notes",
  PDF: "PDF",
  PAST_QUESTION: "Past questions",
};
const palettes: Record<string, [string, string]> = {
  VIDEO: ["#174649", "#30706A"],
  AUDIOBOOK: ["#6D3425", "#AB5431"],
  PDF: ["#213956", "#476883"],
  NOTE: ["#294D39", "#587452"],
  PAST_QUESTION: ["#483529", "#886443"],
};
const price = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function MaterialArtwork({ resource: r, detail = false }: { resource: Material; detail?: boolean }) {
  const { theme } = useAppearance();
  const film = r.resource_type === "VIDEO";
  const count = r.parts?.length ?? 0;
  const code = r.course_code !== "GENERAL" ? r.course_code : "";
  const label = labels[r.resource_type] || "Material";
  const metric = r.duration_seconds
    ? playbackTime(r.duration_seconds)
    : !film && r.resource_type !== "AUDIOBOOK" && r.page_count
      ? r.page_count + (r.page_count === 1 ? " page" : " pages")
      : "";
  return (
    <View
      style={{
        width: "100%",
        aspectRatio: film ? 16 / 9 : 3 / 4,
        overflow: "hidden",
        borderRadius: detail ? 17 : 13,
        backgroundColor: theme.surfaceMuted,
      }}
    >
      {r.cover_url ? (
        <MediaImage
          uri={r.cover_url}
          accessible={false}
          resizeMode="cover"
          style={{ width: "100%", height: "100%" }}
        />
      ) : (
        <LinearGradient
          colors={palettes[r.resource_type] || palettes.PDF!}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{ flex: 1, padding: film ? 20 : 14, justifyContent: "center", gap: 10 }}
        >
          <View style={{ width: 27, height: 3, backgroundColor: "#F6BD89" }} />
          <Text
            numberOfLines={3}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            style={{
              width: film ? "74%" : "100%",
              color: "#FFF8EE",
              fontFamily: theme.font.displayStrong,
              fontSize: film ? 26 : 20,
              lineHeight: film ? 30 : 24,
              letterSpacing: -0.35,
            }}
          >
            {r.subject || code || r.title}
          </Text>
        </LinearGradient>
      )}
      {film && (
        <View
          style={{
            position: "absolute",
            right: 16,
            top: 16,
            width: 39,
            height: 39,
            justifyContent: "center",
            alignItems: "center",
            backgroundColor: "#171413AC",
            borderRadius: 20,
          }}
        >
          <Ionicons name="play" size={20} color="#FFF" />
        </View>
      )}
      <View
        style={{
          position: "absolute",
          bottom: 9,
          left: 9,
          right: 9,
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 4,
        }}
      >
        {[count > 1 ? count + " parts" : label, metric].map((text, i) =>
          text ? (
            <Text
              key={i}
              numberOfLines={1}
              style={{
                flexShrink: i === 0 ? 1 : 0,
                fontSize: 11,
                fontFamily: theme.font.semibold,
                fontVariant: ["tabular-nums"],
                color: "#FFF",
                backgroundColor: "#171413CB",
                borderRadius: 6,
                paddingVertical: 4,
                paddingHorizontal: 6,
              }}
            >
              {text}
            </Text>
          ) : null,
        )}
      </View>
    </View>
  );
}

export function MaterialRow({ resource: r, onOpen }: { resource: Material; onOpen: () => void }) {
  const { theme } = useAppearance();
  const cost =
    r.access_model === "FREE"
      ? "Free"
      : r.access_model === "BOOKING_INCLUDED"
        ? "With booking"
        : price.format(Number(r.price_kobo) / 100);
  const film = r.resource_type === "VIDEO";
  const tutor = r.tutor_name || r.publisher_name;
  const subject = r.course_code && r.course_code !== "GENERAL" ? r.course_code : r.subject;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[r.title, labels[r.resource_type], subject, tutor, cost].filter(Boolean).join(", ")}
      onPress={onOpen}
      style={({ pressed }) => ({ flex: 1, minWidth: 0, opacity: pressed ? 0.7 : 1, gap: 5 })}
    >
      <MaterialArtwork resource={r} />
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          marginTop: 5,
          gap: 6,
        }}
      >
        <Text
          numberOfLines={1}
          style={{ flex: 1, fontSize: 11, fontFamily: theme.font.semibold, color: theme.accentText }}
        >
          {subject}
        </Text>
        <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 12 }}>
          {cost}
        </Text>
      </View>
      <Text
        numberOfLines={2}
        style={{
          color: theme.text,
          fontFamily: theme.font.displayStrong,
          fontSize: film ? 19 : 17,
          lineHeight: film ? 24 : 21,
          letterSpacing: -0.25,
        }}
      >
        {r.title}
      </Text>
      <Text numberOfLines={1} style={{ color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12 }}>
        {tutor}
      </Text>
    </Pressable>
  );
}
