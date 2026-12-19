import { useReplayUri } from "@/src/lib/media-replay";
import { openingMedia, openingStory, prepareStory, warmStory } from "@/src/lib/story-session";
import { StoryStylePicker, palettes, type Palette, type Soundtrack } from "./story-style";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform, Image, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { StoryViewer, StoryVideo } from "./story-viewer";
import { useReducedMotionPreference } from "./visual-system";
import { compactPostVideo, getPostVideoDurationMs } from "@/src/lib/post-video-processing";
import { requestVideoEdit } from "@/src/lib/video-edit-session";
import { uploadMessageFile } from "@/src/lib/message-upload";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import * as Crypto from "expo-crypto";
import * as ImagePicker from "expo-image-picker";
import { KeyboardModal as Modal, KeyboardScrollView as ScrollView } from "./keyboard-viewport";
import { ProfileAvatar } from "./profile-avatar";
import { api, ApiError } from "@/src/lib/api";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { useLiveRefresh } from "@/src/lib/live-updates";
import { prepareJpeg, uploadStoryPhoto } from "@/src/lib/uploads";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";

export type Story = {
  photo: boolean;
  duration_ms: number | null;
  previewUrl?: string;
  previewUntil?: number;
  localExpiry?: number;
  ownText?: string;
  seen: boolean;
  liked: boolean;
  id: string;
  author_id: string;
  display_name: string;
  profile_image_url: string | null;
  kind: "STORY" | "MILESTONE";
  created_at: string;
  expires_at: string;
};
type Attachment = { video: boolean; uri: string; uploadId: string; mediaId?: string };
type StoryList = { stories: Story[]; serverTime: number };
const storyError = (caught: unknown) => {
  if (caught instanceof ApiError && caught.status === 404)
    return "The stories service is unavailable. Try again later.";
  if (caught instanceof ApiError && caught.status >= 500)
    return "Stories are temporarily unavailable. Try again shortly.";
  return caught instanceof Error ? caught.message : "Check your connection and try again.";
};
const firstName = (story: Story) => story.display_name.trim().split(/\s+/)[0] || "Student";

export function DirectStories(props: { userId: string; disabled: boolean }) {
  return <StoryStrip key={props.userId} {...props} />;
}

function StoryStrip({ userId, disabled }: { userId: string; disabled: boolean }) {
  const { styles } = useThemeStyles(createStyles);
  const reduced = useReducedMotionPreference();
  const [stories, setStories] = useState<Story[]>([]);
  const [status, setStatus] = useState<"idle" | "ready" | "error">("idle");
  const [loadError, setLoadError] = useState("");
  const [composing, setComposing] = useState<"text" | "gallery" | null>(null);
  const [opened, setOpened] = useState("");
  const [viewerShown, setViewerShown] = useState(false);
  const [foreground, setForeground] = useState(false);
  const [offset, setOffset] = useState(0);
  const [startAuthor, setStartAuthor] = useState(0);
  const version = useRef(0);
  const refresh = useCallback(async () => {
    if (disabled) return;
    const current = ++version.current;
    const revision = getDeviceCacheRevision();
    try {
      const response = await api<StoryList>("/v1/stories?preview=1", { cache: "no-store" });
      if (current !== version.current || revision !== getDeviceCacheRevision()) return;
      const receivedAt = Date.now();
      const serverTime = Number.isFinite(response.serverTime) ? response.serverTime : receivedAt;
      setOffset(serverTime - receivedAt);
      setStories(response.stories.filter(item => Date.parse(item.expires_at) > serverTime)
        .map(item => prepareStory(item, serverTime, receivedAt)));
      setStatus("ready");
    } catch (caught) {
      if (current === version.current) {
        setLoadError(storyError(caught));
        setStatus("error");
      }
    }
  }, [disabled, userId]);

  useEffect(() => {
    setOpened("");
    setComposing(null);
    setStories([]);
    setStatus("idle");
  }, [userId, disabled]);

  useFocusEffect(
    useCallback(() => {
      setForeground(!AppState.currentState || AppState.currentState === "active");
      void refresh();
      const listener = AppState.addEventListener("change", (state) => {
        setForeground(state === "active");
        if (state === "active") void refresh();
        else setOpened("");
      });
      return () => {
        version.current++;
        setForeground(false);
        setOpened("");
        listener.remove();
      };
    }, [refresh]),
  );
  useLiveRefresh("/v1/stories", refresh, 90_000, foreground && !disabled);

  // The viewer and strip read from one expiry-aware list, even offline.
  useEffect(() => {
    if (!stories.length) return;
    const next = Math.min(...stories.map((story) => Date.parse(story.expires_at)));
    const timer = setTimeout(
      () => {
        setStories((previous) => previous.filter((item) => Date.parse(item.expires_at) > Date.now() + offset));
      },
      Math.max(0, next - Date.now() - offset) + 20,
    );
    return () => clearTimeout(timer);
  }, [stories, offset]);

  const groups = useMemo(() => {
    const authors = new Map<string, Story[]>();
    for (const item of stories) {
      if (!authors.has(item.author_id)) authors.set(item.author_id, []);
      authors.get(item.author_id)!.unshift(item);
    }
    return Array.from(authors.values());
  }, [stories]);
  const group = groups.find((items) => items.some((story) => story.id === opened));
  const index = group?.findIndex((item) => item.id === opened) ?? -1;
  const current = group?.[index];

  const self = groups.find(items => items[0]?.author_id === userId);
  useEffect(() => { if (!current) setViewerShown(false); }, [current]);

  // Match the exact story a tap or automatic advance will open.
  useEffect(() => {
    if (disabled || !foreground) return;
    const offset = Math.max(0, startAuthor - (self ? 0 : 1));
    const following = group && group !== self ? groups[groups.indexOf(group) + 1] : undefined;
    const candidates = current ? [group?.[index + 1] ?? openingStory(following)]
      : groups.slice(offset, offset + 3).map(openingStory);
    for (const item of candidates) if (item) warmStory(item, item.author_id === userId);
  }, [groups, group, current, userId, disabled, index, startAuthor, self, foreground]);

  const latest = self?.[self.length - 1];
  const [failedImage, setFailedImage] = useState("");
  const preview = latest && !latest.duration_ms && !disabled && foreground ? openingMedia(latest) : null;
  const [savedThumb, setSavedThumb] = useState<{ story: string; uri: string }>();
  const image = useReplayUri(preview ?? "", "image", !!preview, latest?.localExpiry);
  const thumbnail = image || (latest && savedThumb?.story === latest.id ? savedThumb.uri : "");
  const open = (items: Story[]) => setOpened(openingStory(items)?.id ?? "");
  if (disabled) return null;
  return (
    <>
      <ScrollView
        horizontal
        onScrollEndDrag={event => setStartAuthor(Math.max(0, Math.floor(event.nativeEvent.contentOffset.x / 81)))}
        onMomentumScrollEnd={event => setStartAuthor(Math.max(0, Math.floor(event.nativeEvent.contentOffset.x / 81)))}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.strip}
        style={{ flexGrow: 0, flexShrink: 0 }}
      >
        <View style={styles.tile}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={latest ? "View your story" : "Write a story or milestone"}
            style={styles.tile}
            onPress={() => (self ? open(self) : setComposing("text"))}
          >
            <View style={styles.ring}>
              {thumbnail && thumbnail !== failedImage ? (
                <Image source={{ uri: thumbnail }} fadeDuration={0} style={styles.thumb}
                  onLoad={() => {
                    if (latest && thumbnail.startsWith("file:")) setSavedThumb({story: latest.id, uri: thumbnail});
                  }}
                  onError={() => setFailedImage(thumbnail)} />
              ) : latest?.duration_ms ? (
                <View style={styles.thumb}>
                  <ProfileAvatar name={latest.display_name} imageUrl={latest.profile_image_url} size={56} />
                  <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", borderRadius: 28, backgroundColor: "#31180E55" }]}>
                    <Ionicons name="play" size={21} color="white" />
                  </View>
                </View>
              ) : latest?.ownText ? (
                <Text
                  numberOfLines={3}
                  style={{
                    color: "white",
                    fontFamily: styles.label.fontFamily,
                    fontSize: 9,
                    textAlign: "center",
                    paddingHorizontal: 6,
                  }}
                >
                  {latest.ownText}
                </Text>
              ) : latest ? (
                <ProfileAvatar name={latest.display_name} imageUrl={latest.profile_image_url} size={56} />
              ) : (
                <Ionicons name="create-outline" size={26} color="white" />
              )}
            </View>
            <Text style={styles.label}>{latest ? "My story" : "Add story"}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add from gallery"
            hitSlop={7}
            style={styles.plus}
            onPress={() => setComposing("gallery")}
          >
            <Ionicons name="add" color="#A8462E" size={18} />
          </Pressable>
        </View>
        {groups
          .filter((items) => items !== self)
          .map((items) => {
            const author = items[0]!;
            return (
              <Pressable
                key={author.author_id}
                accessibilityRole="button"
                style={({pressed}) => [styles.tile, pressed && !reduced && { transform: [{scale: 0.96}] }]}
                accessibilityLabel={`View ${author.display_name}’s story`}
                onPress={() => open(items)}
              >
                <View style={[styles.ring, items.every((item) => item.seen) && { borderColor: "#ffffff60" }]}>
                  {items.length > 1 && items.map((item, i) => (
                    <View key={item.id} pointerEvents="none"
                      style={{ position: "absolute", width: 3, height: 64, transform: [{rotate: (360 * i / items.length) + "deg"}] }}>
                      <View style={{ height: 3, backgroundColor: "#A33E23" }} />
                    </View>
                  ))}
                  <ProfileAvatar name={author.display_name} imageUrl={author.profile_image_url} size={56} />
                  {items.some((item) => item.kind === "MILESTONE") && (
                    <View style={styles.star}>
                      <Ionicons name="star" size={12} color="#703313" />
                    </View>
                  )}
                </View>
                <Text numberOfLines={1} style={styles.label}>
                  {firstName(author)}
                </Text>
              </Pressable>
            );
          })}
        {status === "error" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reload stories"
            style={styles.hint}
            onPress={() => void refresh()}
          >
            <Ionicons name="refresh-outline" color="white" size={17} />
            <Text style={styles.label} numberOfLines={3}>
              {loadError}
            </Text>
          </Pressable>
        ) : (
          !groups.length &&
          status === "ready" && (
            <View style={styles.hint}>
              <Text style={styles.label}>Share a story or milestone{"\n"}for the next 24 hours.</Text>
            </View>
          )
        )}
      </ScrollView>
      {composing && (
        <StoryComposer
          userId={userId}
          gallery={composing === "gallery"}
          close={() => setComposing(null)}
          posted={() => {
            setComposing(null);
            void refresh();
          }}
        />
      )}
      {group && current && (
        <Modal
          visible
          animationType={reduced ? "none" : "fade"}
          statusBarTranslucent
          onShow={() => setViewerShown(true)}
          onRequestClose={() => setOpened("")}
        >
          <StoryViewer
            key={current.id}
            story={current}
            shown={viewerShown}
            mine={current.author_id === userId}
            index={index}
            count={group.length}
            go={(next) => {
              if (next === group.length && group !== self) {
                const following = groups[groups.indexOf(group) + 1];
                if (following) {
                  open(following);
                  return;
                }
              }
              setOpened(group[next]?.id ?? "");
            }}
            markSeen={(liked) =>
              setStories((list) =>
                list.map((item) =>
                  item.id === current.id ? { ...item, seen: true, liked: liked ?? item.liked } : item,
                ),
              )
            }
            deleted={() => {
              setOpened("");
              setStories((list) => list.filter((item) => item.id !== current.id));
              void refresh();
            }}
          />
        </Modal>
      )}
    </>
  );
}

function StoryComposer({
  close,
  posted,
  userId,
  gallery,
}: {
  close: () => void;
  posted: () => void;
  userId: string;
  gallery: boolean;
}) {
  const { styles, theme, isDark } = useThemeStyles(createStyles);
  const reduced = useReducedMotionPreference();
  const [kind, setKind] = useState<Story["kind"]>("STORY");
  const [body, setBody] = useState("");
  const [palette, setPalette] = useState<Palette>("paper");
  const [track, setTrack] = useState<Soundtrack | null>(null);
  const [file, setFile] = useState<Attachment | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const intent = useRef({ signature: "", id: "" });
  const revision = useRef(getDeviceCacheRevision()).current;
  const active = useRef(true);
  const picked = useRef(false);
  const locked = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const valid = () => active.current && revision === getDeviceCacheRevision();

  async function pick(camera = false) {
    if (locked.current) return;
    locked.current = true;
    setBusy("Choosing media…");
    setError("");
    try {
      if (camera && Platform.OS !== "web") {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) throw Error("Allow camera access or choose from your gallery.");
      }
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ["images", "videos"],
        quality: 1,
        allowsEditing: false,
        videoMaxDuration: 60,
      };
      const result = camera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled || !valid()) return;
      const item = result.assets[0];
      if (!item?.uri) throw Error("Choose another photo or video.");
      setBusy("Preparing preview…");
      const uploadId = Crypto.randomUUID();
      if (item.type === "video" || item.mimeType?.startsWith("video/")) {
        const durationMs = await getPostVideoDurationMs(item.uri, item.duration ?? undefined);
        const clip = {
          uri: item.uri,
          type: item.mimeType ?? "video/mp4",
          name: "story.mp4",
          durationMs,
          maxDurationMs: 60_000,
        };
        if (Platform.OS === "web" && (durationMs > 60_000 || clip.type !== "video/mp4"))
          throw Error("Choose an MP4 up to one minute long, or trim the video in the Android app.");
        const edited = durationMs > 60_000 || clip.type !== "video/mp4" ? await requestVideoEdit(clip) : clip;
        if (!edited || !valid()) return;
        if (edited.type !== "video/mp4") throw Error("Choose an MP4 video up to one minute long.");
        if (Platform.OS === "web" && (item.fileSize ?? 0) > 50 * 1024 * 1024 && edited === clip)
          throw Error("Choose a video up to 50 MB.");
        const uri = await compactPostVideo({ ...edited, width: item.width, height: item.height }, 60_000);
        if (valid()) setFile({ uri, video: true, uploadId });
      } else {
        const saved = await prepareJpeg(item, 1440, 0.8);
        if (valid()) setFile({ uri: saved.uri, video: false, uploadId });
      }
    } catch (caught) {
      setError(storyError(caught));
    } finally {
      setBusy("");
      locked.current = false;
    }
  }

  const canPost = !busy && Boolean(body.trim() || file);
  async function share() {
    if (locked.current || !canPost || !valid()) return;
    locked.current = true;
    setBusy("Sharing…");
    setError("");
    try {
      const signature = JSON.stringify([kind, body.trim(), file?.uploadId, palette, track]);
      if (intent.current.signature !== signature) intent.current = { signature, id: Crypto.randomUUID() };
      let mediaId = file?.mediaId;
      if (file && !mediaId) {
        mediaId = file.video
          ? await uploadMessageFile(
              userId,
              { uri: file.uri, name: "story.mp4", mimeType: "video/mp4", localId: file.uploadId },
              (progress) => setBusy(`Sharing · ${Math.floor(progress * 100)}%`),
              "message",
              file.uploadId,
            )
          : await uploadStoryPhoto(file.uri, revision);
        if (!valid()) return;
        setFile({ ...file, mediaId });
      }
      if (!valid()) return;
      setBusy("Sharing…");
      await api("/v1/stories", {
        method: "POST",
        body: JSON.stringify({
          id: intent.current.id,
          kind,
          body: body.trim(),
          mediaId,
          video: file?.video || undefined,
          palette: palette === "paper" ? undefined : palette,
          soundtrack: track ?? undefined,
        }),
      });
      if (valid()) posted();
    } catch (caught) {
      setError(storyError(caught));
    } finally {
      setBusy("");
      locked.current = false;
    }
  }

  return (
    <Modal
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={() => {
        if (!busy) close();
      }}
      onShow={() => {
        if (gallery && !picked.current) {
          picked.current = true;
          void pick();
        }
      }}
    >
      <LinearGradient colors={isDark ? ["#2B1C19", "#131112", "#080808"] : ["#fff", "#fff"]} style={styles.full}>
        <SafeAreaView style={styles.full}>
          <View style={styles.toolbar}>
            <Pressable
              accessibilityLabel="Close story editor"
              hitSlop={10}
              disabled={Boolean(busy)}
              onPress={close}
            >
              <Ionicons name="close" color={theme.text} size={27} />
            </Pressable>
            <Text accessibilityRole="header" style={styles.name}>
              Your story
            </Text>
            <Pressable
              accessibilityRole="button"
              disabled={!canPost}
              style={[styles.share, !canPost && { opacity: 0.5 }]}
              onPress={() => void share()}
            >
              <Text style={styles.shareText}>Share</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.editor} keyboardShouldPersistTaps="handled">
            <View style={styles.options}>
              {(["STORY", "MILESTONE"] as const).map((value) => (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: kind === value }}
                  disabled={Boolean(busy)}
                  onPress={() => setKind(value)}
                  style={[styles.option, kind === value && { backgroundColor: theme.surfaceTint }]}
                >
                  <Ionicons
                    name={value === "STORY" ? "albums-outline" : "trophy-outline"}
                    color={kind === value ? theme.accentText : theme.textMuted}
                    size={18}
                  />
                  <Text style={[styles.copy, kind === value && { color: theme.accentText }]}>
                    {value === "STORY" ? "Story" : "Milestone"}
                  </Text>
                </Pressable>
              ))}
            </View>
            {file && (
              <View style={[styles.preview, { backgroundColor: palette === "paper" ? theme.surface : palettes[palette][1] }]}>
                {file.video ? (
                  <StoryVideo uri={file.uri} paused={Boolean(busy)} preview />
                ) : (
                  <Image source={{ uri: file.uri }} style={StyleSheet.absoluteFill} resizeMode="contain" />
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Remove attachment"
                  disabled={Boolean(busy)}
                  onPress={() => setFile(null)}
                  style={styles.remove}
                >
                  <Ionicons name="close-circle" color="#fff" size={29} />
                </Pressable>
              </View>
            )}
            <LinearGradient colors={palette === "paper" && isDark ? [theme.surface, theme.surfaceMuted] : palettes[palette]}
              style={{ width: "100%", borderRadius: 20, padding: 14, borderColor: theme.border, borderWidth: StyleSheet.hairlineWidth }}>
            <TextInput
              multiline
              maxLength={400}
              accessibilityLabel="Story text"
              editable={!busy}
              value={body}
              onChangeText={setBody}
              placeholder={
                file ? "Add a caption…" : kind === "STORY" ? "What’s happening?" : "What are you celebrating?"
              }
              placeholderTextColor={palette === "paper" ? theme.textFaint : "#66504A"}
              selectionColor={theme.peach}
              style={[styles.input, (file || body.length > 120) && styles.caption, palette !== "paper" && { color: "#312522" }]}
            />
            </LinearGradient>
            <StoryStylePicker palette={palette} track={track} disabled={!!busy} onPalette={setPalette} onTrack={setTrack} />
            <View style={styles.options}>
              <Pressable
                accessibilityRole="button"
                disabled={Boolean(busy)}
                onPress={() => void pick(true)}
                style={styles.option}
              >
                <Ionicons name="camera-outline" size={22} color={theme.text} />
                <Text style={styles.copy}>Camera</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={Boolean(busy)}
                onPress={() => void pick()}
                style={styles.option}
              >
                <Ionicons name="images-outline" size={20} color={theme.text} />
                <Text style={styles.copy}>Gallery</Text>
              </Pressable>
            </View>
            {busy && (
              <Text accessibilityLiveRegion="polite" style={styles.detail}>
                {busy}
              </Text>
            )}
            {error && (
              <Text accessibilityRole="alert" style={[styles.detail, { color: theme.error }]}>
                {error}
              </Text>
            )}
            <Text style={styles.detail}>
              Visible for 24 hours to mutual followers and people in accepted chats at your university.
            </Text>
          </ScrollView>
        </SafeAreaView>
      </LinearGradient>
    </Modal>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    strip: { paddingHorizontal: 16, paddingVertical: 6, gap: 11, alignItems: "center" },
    tile: { alignItems: "center", width: 70, gap: 6 },
    ring: {
      width: 64,
      height: 64,
      borderRadius: 32,
      borderWidth: 2,
      borderColor: "#ffdbbf",
      justifyContent: "center",
      alignItems: "center",
      backgroundColor: "#ffffff12",
    },
    thumb: { width: 56, height: 56, borderRadius: 28 },
    plus: {
      position: "absolute",
      right: 0,
      top: 40,
      backgroundColor: "#fff",
      borderWidth: 2,
      borderColor: "#A8462E",
      width: 26,
      height: 26,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
    },
    star: { position: "absolute", bottom: 0, right: 0, backgroundColor: "#ffd5a5", padding: 4, borderRadius: 12 },
    hint: { width: 185, gap: 5, alignItems: "flex-start" },
    label: { color: "#fff", fontFamily: theme.font.medium, fontSize: 12, lineHeight: 17 },
    full: { flex: 1 },
    toolbar: { paddingHorizontal: 18, paddingVertical: 14, alignItems: "center", flexDirection: "row", gap: 12 },
    name: { fontFamily: theme.font.displayStrong, color: theme.text, fontSize: 22, flex: 1 },
    share: { backgroundColor: theme.deepBrand, paddingVertical: 11, paddingHorizontal: 20, borderRadius: 30 },
    shareText: { fontFamily: theme.font.bold, color: "#fff" },
    editor: { alignItems: "center", padding: 18, gap: 16, flexGrow: 1 },
    options: { flexDirection: "row", gap: 6, justifyContent: "center", flexWrap: "wrap" },
    option: {
      flexDirection: "row",
      gap: 8,
      alignItems: "center",
      paddingHorizontal: 17,
      minHeight: 44,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: 24,
    },
    copy: { fontFamily: theme.font.semibold, fontSize: 14, color: theme.text },
    preview: {
      aspectRatio: 9 / 16,
      width: "100%",
      maxWidth: 245,
      backgroundColor: "#161313",
      overflow: "hidden",
      borderRadius: 20,
    },
    remove: { position: "absolute", top: 10, right: 10, backgroundColor: "#18141388", borderRadius: 24 },
    input: {
      fontSize: 27,
      fontFamily: theme.font.displayStrong,
      color: theme.text,
      flexGrow: 1,
      width: "100%",
      minHeight: 120,
      textAlign: "center",
      textAlignVertical: "center",
    },
    caption: { fontFamily: theme.font.medium, fontSize: 17, minHeight: 56 },
    detail: {
      fontSize: 12,
      lineHeight: 18,
      fontFamily: theme.font.medium,
      textAlign: "center",
      maxWidth: 360,
      color: theme.textMuted,
    },
  });
