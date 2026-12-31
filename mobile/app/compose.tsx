import { LinkPreview } from "@/src/components/link-preview";
import { KeyboardScrollView as ScrollView } from "@/src/components/keyboard-viewport";
import { KeyboardModal as Modal } from "@/src/components/keyboard-viewport";
import { HashtagSuggestions } from "@/src/components/hashtag-suggestions";
import { MentionSuggestions } from "@/src/components/mention-suggestions";
import { ComposerPreview } from "@/src/components/composer-preview";
import { ComposerClip } from "@/src/components/composer-clip";
import { FeedSkeleton } from "@/src/components/skeleton";
import { useCallback, useEffect, useRef, useState } from "react";
import { router, useLocalSearchParams, useFocusEffect } from "expo-router";
import { randomUUID } from "expo-crypto";
import {
  Image,
  Text,
  View,
  Pressable,
  TextInput,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { ProfileAvatar } from "@/src/components/profile-avatar";
import { useAuth } from "@/src/auth/auth-context";

import { QuotedPostPreview } from "@/src/components/quoted-post";
import { useToast } from "@/src/components/toast";
import { useAppearance } from "@/src/lib/appearance";
import { api } from "@/src/lib/api";
import { queuePost, startPostUpload } from "@/src/lib/feed-outbox";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { validPostId } from "@/src/lib/feed-posts";
import type { SocialFeedPost } from "@/src/lib/feed-social";
import {
  editPostMedia,
  feedMediaV2,
  pickPostMedia,
  pickPostMediaBatch,
  type PostMedia,
  type UploadedFile,
} from "@/src/lib/uploads";

type DraftMedia = {
  key: string;
  local: PostMedia;
  uploaded: UploadedFile | null;
  status: "uploading" | "ready" | "error";
  error: string;
  previewError: boolean;
};

const maxAttachments = 5;

export default function Compose() {
  const { theme } = useAppearance();
  const toast = useToast();
  const { user, profile } = useAuth();
  const { width } = useWindowDimensions();
  const [discard, setDiscard] = useState(false);
  const scope = user?.id + "." + user?.universityId;
  const owner = useRef(scope);
  owner.current = scope;
  const boundOwner = useRef(scope);
  const revision = useRef(getDeviceCacheRevision()).current;
  const { quote } = useLocalSearchParams<{ quote?: string | string[] }>();
  const isQuote = quote !== undefined;
  const quoteId = validPostId(quote) ? quote : null;
  const [original, setOriginal] = useState<SocialFeedPost | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(isQuote);
  const [quoteError, setQuoteError] = useState("");
  const reduced = useReducedMotionPreference();
  const [limited, setLimited] = useState(false);
  const [audienceOpen, showAudience] = useState(false);
  const inheritedCampus = isQuote && original?.visibility !== "PUBLIC";
  const campusOnly = inheritedCampus || limited;
  const input = useRef<TextInput>(null);
  const [body, setBody] = useState("");
  const [cursor, setCursor] = useState(0);
  const [media, setMedia] = useState<DraftMedia[]>([]);
  const mediaRef = useRef<DraftMedia[]>([]);
  mediaRef.current = media;
  const [selecting, setSelecting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishingFormats, setPublishingFormats] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void api<{ formats: string[] }>("/v1/student/publishing/capabilities")
      .then((r) => {
        if (live) setPublishingFormats(r.formats);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [user?.id]);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const pickerLock = useRef(false);
  const publishLock = useRef(false);
  const requestId = useRef(randomUUID());
  const alive = useRef(true);
  const quoteVersion = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      quoteVersion.current++;
    };
  }, []);

  const loadQuote = useCallback(async () => {
    const version = ++quoteVersion.current;
    setOriginal(null);
    if (!isQuote) {
      setQuoteLoading(false);
      return;
    }
    if (!quoteId) {
      setQuoteLoading(false);
      setQuoteError("This original post link is invalid.");
      return;
    }
    setQuoteLoading(true);
    setQuoteError("");
    try {
      const result = await api<{ post: SocialFeedPost }>(`/v1/student/feed/${quoteId}`);
      if (alive.current && version === quoteVersion.current) {
        if (!result.post.social_enabled)
          setQuoteError("Quote posts are being connected. Please try again shortly.");
        else setOriginal(result.post);
      }
    } catch (error) {
      if (alive.current && version === quoteVersion.current)
        setQuoteError(error instanceof Error ? error.message : "The original post could not be loaded.");
    } finally {
      if (alive.current && version === quoteVersion.current) setQuoteLoading(false);
    }
  }, [isQuote, quoteId]);

  useEffect(() => {
    requestId.current = randomUUID();
    void loadQuote();
  }, [loadQuote]);

  const patchMedia = useCallback((key: string, patch: Partial<DraftMedia>, expected?: PostMedia) => {
    if (!alive.current) return;
    setMedia((items) => items.map((item) => (item.key === key && (!expected || expected === item.local) ? { ...item, ...patch } : item)));
  }, []);

  async function uploadOne(entry: Pick<DraftMedia, "key" | "local" | "uploaded">) {
    patchMedia(entry.key, { status: "uploading", error: "", previewError: false });
    try {
      const saved = entry.uploaded ?? (await startPostUpload(entry.local));
      if (!alive.current) return;
      if (alive.current) patchMedia(entry.key, { uploaded: saved, status: "ready", error: "" }, entry.local);
    } catch (error) {
      if (!alive.current) return;
      const message =
        error instanceof Error
          ? error.message
          : "Upload failed. Your media is still here; retry, edit, or remove it.";
      patchMedia(entry.key, { status: "error", error: message }, entry.local);
    }
  }

  async function uploadEntries(entries: DraftMedia[]) {
    await Promise.all(entries.map(uploadOne));
  }

  async function attach() {
    if (pickerLock.current || selecting || publishing || editingKey) return;
    const current = mediaRef.current;
    if (!feedMediaV2 && current.some((item) => item.local.type.startsWith("video/"))) {
      toast("A video must be posted by itself. Remove it before adding images.", "error");
      return;
    }
    const remaining = maxAttachments - current.length;
    if (remaining <= 0) {
      toast("You can attach up to five photos or videos.", "error");
      return;
    }

    pickerLock.current = true;
    setSelecting(true);
    try {
      const selected = await pickPostMediaBatch(remaining);
      const valid = selected.filter((item): item is PostMedia => Boolean(item));
      if (!valid.length || !alive.current) return;
      if (!feedMediaV2 && valid.some((item) => item.type.startsWith("video/")) && (current.length > 0 || valid.length > 1)) {
        toast("Choose one video by itself. Multiple attachments can contain up to 5 images.", "error");
        return;
      }

      const entries: DraftMedia[] = valid.slice(0, remaining).map((local) => ({
        key: randomUUID(),
        local,
        uploaded: null,
        status: "uploading",
        error: "",
        previewError: false,
      }));
      setMedia((items) => [...items, ...entries]);
      requestId.current = randomUUID();
      void uploadEntries(entries);
    } catch (error) {
      if (alive.current) toast(error instanceof Error ? error.message : "Could not add this media.", "error");
    } finally {
      pickerLock.current = false;
      if (alive.current) setSelecting(false);
    }
  }

  async function attachCamera() {
    if (pickerLock.current || selecting || publishing || editingKey) return;
    const current = mediaRef.current;
    if (!feedMediaV2 && current.some((item) => item.local.type.startsWith("video/"))) {
      toast("A video must be posted by itself. Remove it before adding a photo.", "error");
      return;
    }
    if (current.length >= maxAttachments) {
      toast("You can attach up to five photos or videos.", "error");
      return;
    }

    pickerLock.current = true;
    setSelecting(true);
    try {
      const local = await pickPostMedia("camera");
      if (!local || !alive.current) return;
      const entry: DraftMedia = {
        key: randomUUID(),
        local,
        uploaded: null,
        status: "uploading",
        error: "",
        previewError: false,
      };
      setMedia((items) => [...items, entry]);
      requestId.current = randomUUID();
      void uploadEntries([entry]);
    } catch (error) {
      if (alive.current) toast(error instanceof Error ? error.message : "Could not add this photo.", "error");
    } finally {
      pickerLock.current = false;
      if (alive.current) setSelecting(false);
    }
  }

  async function retryUpload(key: string) {
    const entry = mediaRef.current.find((item) => item.key === key);
    if (!entry || entry.status === "uploading") return;
    await uploadOne(entry);
  }

  async function editCurrentMedia(key: string) {
    if (editingKey || selecting || publishing) return;
    const entry = mediaRef.current.find((item) => item.key === key);
    if (!entry) return;
    setEditingKey(key);
    try {
      const edited = await editPostMedia(entry.local);
      if (!edited || !alive.current) return;
      patchMedia(key, {
        local: edited,
        uploaded: null,
        status: "uploading",
        error: "",
        previewError: false,
      });
      requestId.current = randomUUID();
      setEditingKey(null);
      await uploadOne({ key, local: edited, uploaded: null });
    } catch (error) {
      if (alive.current)
        toast(error instanceof Error ? error.message : "The media could not be edited.", "error");
    } finally {
      if (alive.current) setEditingKey(null);
    }
  }

  function removeMedia(key: string) {
    if (publishing || editingKey === key) return;
    setMedia((items) => items.filter((item) => item.key !== key));
    requestId.current = randomUUID();
  }

  const canPost =
    !!user?.id &&
    revision === getDeviceCacheRevision() &&
    owner.current === boundOwner.current &&
    !selecting &&
    !publishing &&
    !editingKey &&
    (body.trim().length > 0 || media.length > 0) &&
    (!isQuote || Boolean(original && !quoteLoading));

  function publish() {
    if (publishLock.current || !canPost || !user?.id) return;
    publishLock.current = true;
    setPublishing(true);
    try {
      const attachments = mediaRef.current.map(item => item.local);
      queuePost({
        owner: user.id,
        revision,
        campusOnly: limited && !inheritedCampus,
        requestId: requestId.current,
        body,
        media: attachments,
        ...(isQuote && quoteId ? { quotedPostId: quoteId } : {}),
      });
      router.replace("/(tabs)/feed");
    } catch (error) {
      publishLock.current = false;
      setPublishing(false);
      toast(error instanceof Error ? error.message : "Could not post. Your draft is still here.", "error");
    }
  }

  function insertMarker(marker: string) {
    const prefix = body.slice(0, cursor);
    const change = (prefix && !/\s$/.test(prefix) ? " " : "") + marker;
    const next = prefix + change + body.slice(cursor);
    if (next.length > 5000) return;
    const end = prefix.length + change.length;
    setBody(next);
    setCursor(end);
    requestId.current = randomUUID();
    input.current?.focus();
    requestAnimationFrame(() => input.current?.setSelection?.(end, end));
  }
  useFocusEffect(
    useCallback(() => {
      const back = BackHandler.addEventListener("hardwareBackPress", () => {
        if (publishing || selecting || editingKey) return true;
        if (audienceOpen) {
          showAudience(false);
          return true;
        }
        if (!body.trim() && !media.length) return false;
        setDiscard(true);
        return true;
      });
      return () => back.remove();
    }, [publishing, selecting, editingKey, audienceOpen, body, media.length]),
  );

  function close() {
    if (publishing || selecting || editingKey) return;
    if (body.trim() || media.length) setDiscard(true);
    else router.canGoBack() ? router.back() : router.replace("/(tabs)/feed");
  }

  const text = { fontFamily: theme.font.body, color: theme.text, fontSize: 14, lineHeight: 20 };
  const multi = media.length > 1;
  const cardWidth = multi
    ? Math.min(330, Math.max(170, width - 114))
    : Math.min(584, Math.max(170, width - 76));
  const cardHeight = multi ? Math.min(330, cardWidth * 1.04) : 270;

  if (owner.current !== boundOwner.current)
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.canvas }}>
        <Text style={{ ...text, padding: 24 }}>
          Your account changed. Reopen the composer to start a new post.
        </Text>
        <Pressable
          onPress={() => router.replace("/(tabs)/feed")}
          accessibilityRole="button"
          style={{ padding: 24 }}
        >
          <Text style={text}>Back to feed</Text>
        </Pressable>
      </SafeAreaView>
    );

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: theme.canvas }}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1, width: "100%", maxWidth: 660, alignSelf: "center" }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 10,
            paddingVertical: 6,
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close post composer"
            disabled={publishing || selecting || Boolean(editingKey)}
            onPress={close}
            style={{ padding: 10 }}
          >
            <Ionicons name="close" size={26} color={theme.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Publish post"
            accessibilityState={{ disabled: !canPost }}
            disabled={!canPost}
            onPress={() => void publish()}
            style={{
              paddingHorizontal: 20,
              paddingVertical: 10,
              borderRadius: 22,
              backgroundColor: theme.deepBrand,
              opacity: canPost ? 1 : 0.45,
            }}
          >
            <Text style={{ ...text, fontFamily: theme.font.semibold, color: "#FFFFFF" }}>
              {publishing ? "Posting…" : selecting ? "Adding…" : "Post"}
            </Text>
          </Pressable>
        </View>

        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 18 }}
        >
          <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
            <ProfileAvatar
              name={profile?.display_name ?? "You"}
              imageUrl={profile?.profile_image_url}
              size={38}
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={"Who can see this post? " + (campusOnly ? "My campus" : "Everyone")}
                accessibilityState={{ expanded: audienceOpen, disabled: inheritedCampus || publishing }}
                disabled={inheritedCampus || publishing}
                hitSlop={6}
                onPress={() => showAudience((value) => !value)}
                style={{
                  alignSelf: "flex-start",
                  flexDirection: "row",
                  alignItems: "center",
                  borderWidth: 1,
                  borderRadius: 16,
                  borderColor: theme.brand,
                  paddingHorizontal: 12,
                  gap: 4,
                  minHeight: 29,
                  marginBottom: 12,
                }}
              >
                <Text
                  style={{ ...text, fontFamily: theme.font.semibold, fontSize: 13, color: theme.accentText }}
                >
                  {campusOnly ? "My campus" : "Everyone"}
                </Text>
                <Ionicons
                  name={
                    inheritedCampus ? "lock-closed-outline" : audienceOpen ? "chevron-up" : "chevron-down"
                  }
                  size={14}
                  color={theme.accentText}
                />
              </Pressable>
              {audienceOpen && !inheritedCampus && (
                <View
                  style={{
                    backgroundColor: theme.surfaceRaised,
                    borderRadius: 15,
                    padding: 10,
                    marginBottom: 10,
                  }}
                >
                  {[false, true].map((local) => (
                    <Pressable
                      key={String(local)}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: limited === local }}
                      onPress={() => {
                        setLimited(local);
                        showAudience(false);
                        requestId.current = randomUUID();
                        input.current?.focus();
                      }}
                      style={{ minHeight: 48, gap: 10, flexDirection: "row", alignItems: "center" }}
                    >
                      <Ionicons
                        name={local ? "school-outline" : "earth-outline"}
                        color={theme.accentText}
                        size={20}
                      />
                      <Text style={{ ...text, flex: 1 }}>
                        {local ? "Only my campus" : "Everyone on KampusOne"}
                      </Text>
                      {limited === local && <Ionicons name="checkmark" color={theme.accentText} size={18} />}
                    </Pressable>
                  ))}
                </View>
              )}
              <TextInput
                ref={input}
                autoFocus
                onFocus={() => showAudience(false)}
                accessibilityLabel={isQuote ? "Your thoughts on this post" : "Post text"}
                placeholder={isQuote ? "Add a comment…" : "What’s happening?"}
                placeholderTextColor={theme.textMuted}
                value={body}
                editable={!publishing}
                onSelectionChange={(event) => setCursor(event.nativeEvent.selection.end)}
                onChangeText={(value) => {
                  setBody(value);
                  setCursor(value.length);
                  requestId.current = randomUUID();
                }}
                multiline
                maxLength={5000}
                style={{
                  fontFamily: theme.font.body,
                  color: theme.text,
                  fontSize: 18,
                  lineHeight: 26,
                  minHeight: isQuote || media.length ? 34 : 90,
                  outlineColor: theme.border,
                  textAlignVertical: "top",
                  padding: 0,
                  marginBottom: 5,
                }}
              />

              <ComposerPreview text={body} />
              <LinkPreview text={body} composing />
              {!publishing ? (
                <MentionSuggestions
                  text={body}
                  cursor={cursor}
                  onSelect={(value) => {
                    setBody(value.slice(0, 5000));
                    setCursor(Math.min(value.length, 5000));
                    requestId.current = randomUUID();
                  }}
                />
              ) : null}
              {!publishing ? (
                <HashtagSuggestions
                  text={body}
                  cursor={cursor}
                  onSelect={(value) => {
                    setBody(value.slice(0, 5000));
                    setCursor(value.length);
                    requestId.current = randomUUID();
                  }}
                />
              ) : null}

              {media.length ? (
                <View style={{ marginBottom: 15 }}>
                  <ScrollView
                    horizontal
                    nestedScrollEnabled
                    showsHorizontalScrollIndicator={false}
                    decelerationRate="fast"
                    snapToInterval={multi ? cardWidth + 10 : undefined}
                    contentContainerStyle={{ gap: 10, paddingRight: multi ? 26 : 0 }}
                  >
                    {media.map((item, index) => (
                      <View key={item.key} style={{ width: cardWidth }}>
                        <View
                          style={{
                            position: "relative",
                            width: cardWidth,
                            height: item.local.type.startsWith("video/") ? undefined : cardHeight,
                            borderRadius: 15,
                            overflow: "hidden",
                            backgroundColor: theme.surfaceMuted,
                          }}
                        >
                          {item.local.type.startsWith("video/") ? (
                            <ComposerClip
                              url={item.local.uri}
                              aspect={
                                item.local.width && item.local.height
                                  ? item.local.width / item.local.height
                                  : undefined
                              }
                            />
                          ) : (
                            <Image
                              accessibilityLabel={`Selected post image ${index + 1} of ${media.length}`}
                              source={{ uri: item.local.uri }}
                              resizeMode={multi ? "cover" : "contain"}
                              onLoad={() => patchMedia(item.key, { previewError: false })}
                              onError={() => patchMedia(item.key, { previewError: true })}
                              style={{ width: "100%", height: "100%" }}
                            />
                          )}

                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Remove media ${index + 1}`}
                            disabled={publishing || editingKey === item.key}
                            onPress={() => removeMedia(item.key)}
                            style={{
                              position: "absolute",
                              top: 8,
                              right: 8,
                              padding: 8,
                              borderRadius: 22,
                              backgroundColor: "rgba(0,0,0,0.72)",
                            }}
                          >
                            <Ionicons name="close" size={20} color="#FFFFFF" />
                          </Pressable>

                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={
                              item.local.type.startsWith("video/")
                                ? "Edit video trim"
                                : `Edit image ${index + 1}`
                            }
                            disabled={publishing || Boolean(editingKey)}
                            onPress={() => void editCurrentMedia(item.key)}
                            style={{
                              position: "absolute",
                              top: 8,
                              left: 8,
                              paddingHorizontal: 12,
                              paddingVertical: 8,
                              borderRadius: 18,
                              backgroundColor: "rgba(0,0,0,0.72)",
                            }}
                          >
                            <Text
                              style={{
                                ...text,
                                color: "#FFFFFF",
                                fontFamily: theme.font.semibold,
                                fontSize: 12,
                              }}
                            >
                              {editingKey === item.key ? "Editing…" : "Edit"}
                            </Text>
                          </Pressable>

                        </View>

                        {item.previewError ? (
                          <Text
                            accessibilityRole="alert"
                            style={{ ...text, color: theme.error, marginTop: 8 }}
                          >
                            {item.uploaded?"Image uploaded. The preview is unavailable.":"Preview unavailable. Check the upload status below."}
                          </Text>
                        ) : null}

                        {item.error ? (
                          <View style={{ marginTop: 8 }}>
                            <Text
                              accessibilityRole="alert"
                              style={{ ...text, color: theme.error, fontSize: 12 }}
                            >
                              {item.error}
                            </Text>
                            <Pressable
                              accessibilityRole="button"
                              disabled={publishing || item.status === "uploading"}
                              onPress={() => void retryUpload(item.key)}
                              style={{ paddingVertical: 9 }}
                            >
                              <Text style={{ ...text, color: theme.brand, fontFamily: theme.font.semibold }}>
                                Retry upload
                              </Text>
                            </Pressable>
                          </View>
                        ) : null}
                      </View>
                    ))}
                  </ScrollView>

                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginTop: 8,
                    }}
                  >
                    <Text style={{ ...text, color: theme.textMuted, fontSize: 12 }}>
                      {`${media.length}/${maxAttachments} · Swipe to preview`}
                    </Text>
                    {media.length < maxAttachments &&
                    (feedMediaV2 || !media.some((item) => item.local.type.startsWith("video/"))) ? (
                      <Pressable
                        accessibilityRole="button"
                        disabled={selecting || publishing}
                        onPress={() => void attach()}
                        style={{ paddingVertical: 8, paddingHorizontal: 4 }}
                      >
                        <Text
                          style={{
                            ...text,
                            color: theme.brand,
                            fontFamily: theme.font.semibold,
                            fontSize: 12,
                          }}
                        >
                          Add more
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {isQuote && quoteLoading ? <FeedSkeleton count={1} /> : null}
              {original ? <QuotedPostPreview post={original} compact /> : null}
              {quoteError ? (
                <View style={{ gap: 10 }}>
                  <Text accessibilityRole="alert" style={{ ...text, color: theme.error }}>
                    {quoteError}
                  </Text>
                  {quoteId ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void loadQuote()}
                      disabled={publishing}
                      style={{ paddingVertical: 10 }}
                    >
                      <Text style={{ ...text, color: theme.brand }}>Retry original post</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>
          </View>
        </ScrollView>

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 15,
            minHeight: 38,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: theme.border,
          }}
        >
          <Ionicons
            name={campusOnly ? "school-outline" : "earth-outline"}
            color={theme.accentText}
            size={16}
          />
          <Text style={{ ...text, fontSize: 12, color: theme.accentText, flex: 1 }}>
            {campusOnly ? "People on your campus can reply" : "Everyone can reply"}
          </Text>
        </View>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            flexWrap: "wrap",
            paddingHorizontal: 6,
            paddingVertical: 3,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: theme.border,
          }}
        >
          {(
            [
              "images-outline",
              "camera-outline",
              "at-outline",
              "pricetag-outline",
              "stats-chart-outline",
            ] as const
          ).map((name, index) => {
            if (index === 4 && (isQuote || !publishingFormats.length)) return null;
            const disabled =
              selecting ||
              publishing ||
              Boolean(editingKey) ||
              (index < 2 &&
                (media.length >= maxAttachments ||
                  (!feedMediaV2 && media.some((m) => m.local.type.startsWith("video/"))))) ||
              ((index === 2 || index === 3) && body.length >= 4999);
            const action = [
              () => void attach(),
              () => void attachCamera(),
              () => insertMarker("@"),
              () => insertMarker("#"),
              () => router.push("/publishing-create"),
            ][index];
            return (
              <Pressable
                key={name}
                accessibilityRole="button"
                accessibilityLabel={
                  [
                    "Add up to five photos or videos",
                    "Take a photo",
                    "Mention someone",
                    "Add a hashtag",
                    "Create a poll or Q&A",
                  ][index]
                }
                accessibilityState={{ disabled }}
                disabled={disabled}
                onPress={action}
                style={{
                  width: 44,
                  height: 44,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: disabled ? 0.36 : 1,
                }}
              >
                {index === 3 ? (
                  <Text
                    style={{
                      ...text,
                      fontFamily: theme.font.semibold,
                      fontSize: 24,
                      lineHeight: 27,
                      color: theme.brand,
                    }}
                  >
                    #
                  </Text>
                ) : (
                  <Ionicons name={name} size={23} color={theme.brand} />
                )}
              </Pressable>
            );
          })}
          <View style={{ flex: 1 }} />
          <Text
            accessibilityLabel={`${body.length} of 5000 characters`}
            style={{
              ...text,
              paddingRight: 8,
              fontSize: 12,
              color: body.length >= 4900 ? theme.error : theme.textMuted,
            }}
          >
            {body.length}/5000
          </Text>
        </View>

        <Modal
          visible={discard}
          transparent
          animationType={reduced ? "none" : "fade"}
          onRequestClose={() => setDiscard(false)}
        >
          <View
            style={{ flex: 1, justifyContent: "center", padding: 30, backgroundColor: "rgba(0,0,0,0.4)" }}
          >
            <View style={{ padding: 24, gap: 18, borderRadius: 18, backgroundColor: theme.surface }}>
              <Text style={{ ...text, fontFamily: theme.font.semibold, fontSize: 19 }}>
                Discard this draft?
              </Text>
              <Text style={text}>Your text and selected media will be removed from this composer.</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setDiscard(false);
                  router.canGoBack() ? router.back() : router.replace("/(tabs)/feed");
                }}
                style={{ padding: 10 }}
              >
                <Text style={{ ...text, color: theme.error }}>Discard</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setDiscard(false)} style={{ padding: 10 }}>
                <Text style={text}>Keep editing</Text>
              </Pressable>
            </View>
          </View>
        </Modal>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
