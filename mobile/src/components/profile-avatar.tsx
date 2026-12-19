import { useState } from "react";
import { Image, Text, View } from "react-native";
import { portraits } from "@/src/lib/student-portraits";
import { studentAvatarId } from "@/src/lib/student-avatars";

/** Uploaded pictures take priority. Saved avatars and fallback portraits work offline. */
export function ProfileAvatar({
  name,
  imageUrl,
  gender,
  size = 36,
  square = false,
}: {
  name: string;
  gender?: string | null;
  imageUrl?: string | null | undefined;
  size?: number;
  square?: boolean;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const safeName = typeof name === "string" && name.trim() ? name : "KampusOne user";
  const uri =
    typeof imageUrl === "string" && /^(https?:\/\/|\/api\/v1\/media\/)/i.test(imageUrl) ? imageUrl : null;
  const portrait = portraits[studentAvatarId(imageUrl, safeName, gender) - 1]!;
  const [failedPortrait, setFailedPortrait] = useState(0);
  const remote = uri && failedUrl !== uri;
  const initials = safeName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
  const dimensions = { width: size, height: size, borderRadius: square ? size * 0.2 : size / 2 };
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={safeName + "'s profile picture"}
      style={{ ...dimensions, flexShrink: 0, overflow: "hidden" }}
    >
      {!remote && failedPortrait === portrait.id ? (
        <View
          style={{
            ...dimensions,
            backgroundColor: "#F7D7BE",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: size * 0.34, color: "#76351D" }}>{initials}</Text>
        </View>
      ) : (
        <Image
          accessible={false}
          accessibilityIgnoresInvertColors
          source={remote ? { uri } : portrait.source}
          resizeMode="cover"
          onError={() => (remote ? setFailedUrl(uri) : setFailedPortrait(portrait.id))}
          style={dimensions}
        />
      )}
    </View>
  );
}
