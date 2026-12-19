import { MediaPreview } from "./media-preview";
import { ComposerClip } from "./composer-clip";
import { ProfileAvatar } from "./profile-avatar";
import { PostImage } from "./post-image";
import { PostText } from "./post-text";

import { router } from "expo-router";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { getFeedPostText } from "@/src/lib/feed-post-text";
import { wasPostDeleted } from "@/src/lib/feed-posts";
import type { QuotedPost } from "@/src/lib/feed-social";
import { VerifiedBadge } from "./verified-badge";
import { RelativeTime } from "./relative-time";

export function QuotedPostPreview({
  post,
  unavailable = false,
  compact = false,
}: {
  post: (QuotedPost & { source_username?: string | null }) | null;
  unavailable?: boolean;
  compact?: boolean;
}) {
  const { styles } = useThemeStyles(createStyles);
  if (!post || unavailable || wasPostDeleted(post.id))
    return (
      <View style={styles.card}>
        <Text style={styles.muted}>Original post unavailable</Text>
      </View>
    );
  const text = getFeedPostText(post);
  const first = post.media?.[0];
  const video = first?.type?.startsWith("video/") || post.media_type === "video" || post.media_type?.startsWith("video/");
  const clipUrl = first?.url || post.image_url;
  const ratio = first?.width && first.height ? first.width / first.height : post.media_width && post.media_height ? post.media_width / post.media_height : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open original post by ${post.source_name}${post.source_verified ? ", verified" : ""}`}
      onPress={(event) => {
        event.stopPropagation();
        router.push({ pathname: "/post", params: { id: post.id } });
      }}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.author}>
        <ProfileAvatar name={post.source_name} imageUrl={post.source_image_url} size={22} />
        <Text numberOfLines={1} style={styles.name}>
          {post.source_name}
        </Text>
        {post.source_verified ? <VerifiedBadge kind={post.source_badge_kind} size={12} /> : null}
        {compact && post.source_username ? (
          <Text numberOfLines={1} style={[styles.muted, { flexShrink: 1 }]}>
            @{post.source_username}
          </Text>
        ) : null}
        <Text style={styles.muted}>·</Text>
        <RelativeTime value={post.published_at} style={styles.muted} />
      </View>
      {compact ? (
        <Text numberOfLines={5} style={styles.body}>
          {[text.title, ...text.paragraphs].filter(Boolean).join("\n")}
        </Text>
      ) : (
        <PostText key={post.id} {...text} style={styles.body} titleStyle={styles.title} />
      )}
      {clipUrl && video ? (
        compact ? <ComposerClip quoted url={clipUrl} aspect={ratio} /> :
          <MediaPreview video label="Original post video" initialAspect={ratio} url={clipUrl} playbackKey={post.id}
            onOpen={({position, muted}) => router.push({pathname: "/video", params: {
              id: post.id, position: String(position), muted: muted ? "1" : "0", url: clipUrl,
            }})} />
      ) : post.image_url && compact ? (
          <Image
            source={{ uri: post.image_url }}
            accessibilityLabel="Original post attachment"
            resizeMode="cover"
            style={styles.image}
          />
      ) : post.image_url ? (
          <PostImage
            initialAspect={
              post.media_width && post.media_height ? post.media_width / post.media_height : undefined
            }
            uri={post.image_url}
            label="Original post attachment"
          />
      ) : null}
    </Pressable>
  );
}
const createStyles = (theme: Theme) =>
  StyleSheet.create({
    card: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.border,
      borderRadius: 12,
      padding: 10,
      gap: 5,
      marginTop: 8,
    },
    author: { flexDirection: "row", alignItems: "center", gap: 4 },
    name: { color: theme.text, fontFamily: theme.font.semibold, fontSize: 12, flexShrink: 1 },
    title: { color: theme.text, fontFamily: theme.font.semibold, fontSize: 13, lineHeight: 18 },
    body: { color: theme.text, fontFamily: theme.font.body, fontSize: 13, lineHeight: 19 },
    muted: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 10, lineHeight: 16 },
    image: { width: "100%", aspectRatio: 2, borderRadius: 8, marginTop: 3 },
    pressed: { opacity: 0.72 },
  });
