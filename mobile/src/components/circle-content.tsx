import {ChatName} from "@/src/lib/chat-nicknames";
import { BallotResults } from "./chat-ballot";
import { FocusedAttachment } from "./focused-attachment";
import { ChatProfile } from "./chat-profile";
import { Receipt, ReplyCard } from "./chat-cards";
import { warmMediaUri } from "@/src/lib/private-media-cache";
import { getMembers, type Member } from "@/src/lib/group-thread";
import { groupBase } from "@/src/lib/group-study";
import { router } from "expo-router";
import { StudyAnswer } from "./study-answer";
import { richMessage } from "@/src/lib/chat-layout";
import { LinkPreview } from "./link-preview";
import { MessageVideoPreview } from "./message-video-preview";
import { ReactionPeople } from "./reaction-people";
import { GroupKiraAvatar, SwipeReply, stickers } from "./group-gestures";
import { LinearGradient } from "expo-linear-gradient";
import type { GroupPost } from "@/src/lib/student-group-state";
import { useCallback, useContext, useState, useEffect } from "react";
import { VoicePlayback } from "./message-voice";
import { attachmentUri, openAttachment } from "@/src/lib/private-media-download";
import { ChatDocument, ChatPhoto } from "./chat-attachment";
import { DirectSticker, findSticker } from "./direct-reactions";
import { Image, Linking, Modal, Pressable, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { api, currentApiUrl } from "@/src/lib/api";
import { useGroupPreview, trackGroupFile, PreviewScope } from "./group-previews";
import { useSignedMedia } from "@/src/lib/signed-media";
import { useToast } from "./toast";
import { useCampus, row } from "./campus-ui";
import { ProfileAvatar } from "./profile-avatar";
import { ImageViewer } from "./image-viewer";
import { SelectionMark, type BulkSelectionState } from "./bulk-selection";

export type CirclePost = {
  removed?: boolean;
  by_admin?: boolean;
  event?: "joined" | "reacted";
  emoji?: string | null;
  id: string;
  author: string;
  display_name: string;
  avatar?: string | undefined;
  is_kira?: boolean;
  views?: number | null;
  comments?: number;
  reactions?: Record<string, number> | null;
  my_reaction?: string | null;
  quoteCommentId?: string;
  comment_quote?: { body: string; author: string } | null;
  request_id?: string;
  localAttachment?: string;
  sending?: boolean;
  public_media?: boolean;
  admin?: boolean;
  legacyPost?: GroupPost;
  body: string;
  created_at: string;
  edited_at?: string | null;
  kind?: "poll" | "question" | "message";
  options?: string[];
  answer?: string;
  votes?: Record<number, number>;
  quiz?:boolean;
  correct?:number|null;
  my_vote?: number | null;
  replies?: number;
  reply_to?: string;
  reply_body?: string;
  reply_media_id?: string;
  reply_media_kind?: string;
  reply_media_type?: string;
  reply_author?: string;
  media_id?: string;
  original_name?: string;
  content_type?: string;
  size_bytes?: number;
};
export type GroupArt = {
  id?: string;
  name: string;
  private?: boolean;
  avatar_media_id?: string | null;
  cover_media_id?: string | null;
  avatar_url?: string | null;
  cover_url?: string | null;
};
export type CircleGroup = GroupArt & {
  id: string;
  owner: string;
  invite?: string;
  kind: "info" | "study" | "chat";
  manual: boolean;
  legacy?: boolean;
  quiz_enabled?: boolean;
  admin_assignment?: boolean;
  admin?: boolean;
  notifications_enabled?: boolean;
  guidelines_version?: number;
  pending_requests?: number;
  members: number;
  state?: string;
  description: string;
  guidelines?: string;
};
export type CircleData = {
  events?: Pick<CirclePost,"id"|"created_at"|"display_name"|"event"|"emoji">[];
  group: CircleGroup;
  posts: CirclePost[];
  requests: { user_id: string; display_name: string; avatar?: string }[];
};
export const groupKind = (g: CircleGroup) =>
  g.kind === "info" ? "Announcements" : g.kind === "study" ? "Study group" : "Group chat";
export const countLabel = (n: number, word: string) =>
  n + " " + (n === 1 ? word : word === "reply" ? "replies" : word + "s");
const mediaUrl = (id: string) => currentApiUrl() + "/v1/media/" + id;
export function CircleAvatar({ group, size = 42 }: { group: GroupArt; size?: number }) {
  const url = useSignedMedia(
    group.avatar_media_id ? mediaUrl(group.avatar_media_id) : group.avatar_url || "",
    !!group.private,
  );
  const { d } = useCampus();
  if (url) return <ProfileAvatar name={group.name} size={size} imageUrl={url} square />;
  // The UUID supplies a stable random choice across screens, devices and renames.
  const index = Array.from(group.id || group.name).reduce((n, c) => (31 * n + c.charCodeAt(0)) & 3, 0);
  const hue = ["#ab4525", "#9d395c", "#366899", "#226a65"][index]!;
  const bright = ["#ffb68a", "#ffb0c7", "#a4caff", "#85d5c9"][index]!;
  const tone = d ? bright : hue;
  return (
    <LinearGradient
      accessible
      accessibilityLabel={group.name}
      colors={[tone + "36", tone + "19"]}
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.27,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View style={{ height: size * 0.48, width: size * 0.72, justifyContent: "center", alignItems: "center" }}>
        {[-1, 1, 0].map((n) => (
          <View
            key={n}
            style={{
              position: "absolute",
              alignItems: "center",
              gap: size * 0.025,
              opacity: n ? 0.7 : 1,
              transform: [{ translateX: n * size * 0.219 }, { scale: n ? 0.75 : 1 }],
            }}
          >
            <View
              style={{ width: size * 0.162, height: size * 0.162, backgroundColor: tone, borderRadius: size }}
            />
            <View
              style={{
                width: size * 0.266,
                height: size * 0.154,
                backgroundColor: tone,
                borderTopLeftRadius: size * 0.15,
                borderTopRightRadius: size * 0.15,
                borderBottomLeftRadius: size * 0.046,
                borderBottomRightRadius: size * 0.046,
              }}
            />
          </View>
        ))}
      </View>
    </LinearGradient>
  );
}
export function CircleCover({ group, height = 128 }: { group: GroupArt; height?: number }) {
  const url = useSignedMedia(
    group.cover_media_id ? mediaUrl(group.cover_media_id) : group.cover_url || "",
    !!group.private,
  );
  const { t, pale, clay, d } = useCampus();
  return url ? (
    <Image
      accessibilityLabel={group.name + " cover"}
      source={{ uri: url }}
      style={{ width: "100%", height, backgroundColor: pale }}
    />
  ) : (
    <LinearGradient
      colors={d ? ["#342E29", "#5F3F2E", "#2B423E"] : ["#FFE1CE", "#F9CDB0", "#D9E6D9"]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0.9 }}
      style={{ height, overflow: "hidden", justifyContent: "center", alignItems: "flex-end" }}
    >
      {[1, 2, 3].map((n) => (
        <View
          key={n}
          style={{
            position: "absolute",
            left: -(height * 0.55),
            top: -height * (n - 1) * 0.31,
            width: height * (n + 1) * 0.8,
            height: height * (n + 1) * 0.8,
            borderRadius: height * 2,
            borderWidth: 1.5,
            borderColor: "#FFFFFF55",
          }}
        />
      ))}
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{
          fontFamily: t.font.calligraphy,
          fontSize: height * 0.83,
          color: clay,
          opacity: 0.26,
          marginRight: 16,
          transform: [{ rotate: "-9deg" }],
        }}
      >
        {group.name
          .trim()
          .split(/\s+/)
          .slice(0, 3)
          .map((v) => v[0])
          .join("")
          .toUpperCase()}
      </Text>
    </LinearGradient>
  );
}
export function GroupFile({ post, hold }: { post: CirclePost; hold: () => void }) {
  const toast = useToast(),
    { line, label, sub, clay } = useCampus(),
    [opened, open] = useState<string | null>(null);
  const photo = post.content_type?.startsWith("image/"),
    video = post.content_type?.startsWith("video/"),
    publicPreview = useGroupPreview(
      photo && post.public_media ? post.media_id : undefined,
      !!post.public_media,
    );
  const [cached, cache] = useState<{ id: string; uri: string } | undefined>(() => {
    const id = post.media_id;
    const uri = id && !post.public_media && (photo || video) && warmMediaUri(id);
    return id && uri ? { id, uri } : undefined;
  });
  // GroupThread preserves the opaque request key as a local row gets its receipt.
  // Keep the original preview in that cell only, never in persisted group data.
  const [original, forgetOriginal] = useState(() => post.localAttachment);
  const preview = original || (post.public_media ? publicPreview : cached?.id === post.media_id ? cached?.uri : "");
  const [cardWidth, measure] = useState(0);
  const [busy, loading] = useState(false),
    [failed, fail] = useState(false);
  const filename = post.original_name || "Attachment",
    size = Number(post.size_bytes || 0);
  const scope = useContext(PreviewScope);
  const audio = post.content_type?.startsWith("audio/");
  const access = useCallback(async () => {
    if (!post.media_id) throw Error("This attachment is unavailable.");
    if (post.public_media) return mediaUrl(post.media_id);
    return (await api<{ url: string }>(mediaUrlPath(post.media_id), { method: "POST" })).url;
  }, [post.media_id, post.public_media]);
  useEffect(() => {
    const id = post.media_id;
    if (!id || post.public_media) return;
    trackGroupFile(scope, id);
    if (original || (!photo && !video) || (video && size > 12 * 1024 * 1024)) return;
    let active = true;
    fail(false);
    void attachmentUri(id, post.content_type || "image/jpeg")
      .then((uri) => {
        if (active) cache({ id, uri });
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [scope, post.media_id, post.public_media, photo, video, post.content_type, size, original]);
  if (audio && post.media_id)
    return (
      <VoicePlayback
        compact
        uri={original}
        mediaId={post.media_id}
        mimeType={post.content_type || null}
        loadUri={access}
        onLongPress={hold}
      />
    );
  async function show() {
    if (busy) return;
    loading(true);
    try {
      if (photo && post.public_media) open(preview && !failed ? preview : await access());
      else if (post.media_id && !post.public_media) {
        if (post.content_type && (video || photo))
          router.push({
            pathname: "/message-media",
            params: { mediaId: post.media_id, type: post.content_type, name: filename, bytes: String(size) },
          });
        else {
          trackGroupFile(scope, post.media_id);
          await openAttachment(post.media_id, filename, post.content_type || "application/octet-stream");
        }
      } else await Linking.openURL(await access());
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn’t open this file. Try again.", "error");
    } finally {
      loading(false);
    }
  }
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={"Open " + filename}
        disabled={busy || !post.media_id}
        onPress={() => void show()}
        onLongPress={hold}
        onLayout={(event) => measure(Math.floor(event.nativeEvent.layout.width))}
        style={{ borderRadius: 15, backgroundColor: line, overflow: "hidden" }}
      >
        {video || (photo && (!preview || failed)) ? (
          <View style={{ aspectRatio: video && preview && cardWidth ? undefined : video ? 16 / 9 : 1,
            alignItems: "center", justifyContent: "center" }}>
            {video && !preview && size > 0 && (
              <Text style={{ ...sub, position: "absolute", left: 10, bottom: 8 }}>
                {(size / 1048576).toFixed(1)} MB
              </Text>
            )}
            {video && !!preview && !!cardWidth && <MessageVideoPreview url={preview} width={cardWidth} />}
            <View
              style={{
                position: "absolute",
                width: 44,
                height: 44,
                borderRadius: 22,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "#23140e80",
              }}
            >
              <Ionicons
                name={video ? "play" : failed ? "refresh-outline" : "image-outline"}
                color="white"
                size={22}
              />
            </View>
          </View>
        ) : photo && preview && !failed ? (
          cardWidth ? (
            <ChatPhoto uri={preview} name={filename} gif={post.content_type === "image/gif"} width={cardWidth}
              onError={() => original ? forgetOriginal(undefined) : fail(true)} />
          ) : <View style={{ aspectRatio: 1 }} />
        ) : (
          <ChatDocument name={filename} size={size} busy={busy} pending={!!post.sending} />
        )}
      </Pressable>
      {opened && <ImageViewer uri={opened} label={filename} onClose={() => open(null)} />}
    </>
  );
}
const mediaUrlPath = (id: string) => "/v1/media/" + id + "/access";
export function dayLabel(value: string) {
  const date = new Date(value),
    now = new Date();
  if (date.toDateString() === now.toDateString()) return "Today";
  now.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return "Yesterday";
  return date.toLocaleDateString("en-NG", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
export function CircleBubble({
  post: p,
  focused = false,
  onActions,
  group,
  consecutive,
  continues=false,
  comments,
  mine,
  owner,
  day,
  selection: s,
  vote,
  reply,
  replies,
  busy,
  canReply,
  thread,
}: {
  post: CirclePost;
  focused?: boolean;
  onActions: (pageY: number) => void;
  group: CircleGroup;
  consecutive: boolean;
  continues?:boolean;
  comments: (p: CirclePost) => void;
  mine: boolean;
  owner: boolean;
  day: string;
  selection: BulkSelectionState;
  busy: boolean;
  canReply: boolean;
  thread: boolean;
  vote: (choice: number) => void;
  reply: () => void;
  replies: () => void;
}) {
  const { sub, copy, label, t, pale, line, clay, d, ink, soft } = useCampus(),
    { width } = useWindowDimensions(),
    toast = useToast();
  const [reactors, people] = useState(false);
  const [profile, showProfile] = useState(false);
  const [mentioned, setMentioned] = useState<Member | "kira">();
  const visual = /^(image|video)\//.test(p.content_type || "");
  const withoutCaption = visual && !p.body && !p.reply_to;
  const neutral = !!p.media_id || !!p.localAttachment || /(?:^|\s)(?:https?:\/\/|www\.)/i.test(p.body);
  const [shown, reveal] = useState(false),
    [long, expand] = useState(false);
  const question = p.kind === "question",
    poll = p.kind === "poll",
    checked = s.checked.has(p.id);
  const hold = (event?: { nativeEvent: { pageY: number } }) => {
    if (p.sending) return;
    if (s.active) s.toggle(p.id);
    else onActions(event?.nativeEvent.pageY ?? 250);
  };
  const info = group.kind === "info",
    art = !p.media_id && !p.localAttachment && !poll && !question ? findSticker(p.body) : undefined,
    sticker = (!!art || stickers.includes(p.body)) && !poll && !question && !p.media_id && !p.localAttachment;
  const reactionEntries = Object.entries(p.reactions || {}).filter(([, n]) => n > 0);
  const authorIndex = p.author.charCodeAt(0) % 4;
  const adminTint =
    (d ? ["#ffb591", "#f89ab0", "#91caff", "#71d8ca"] : ["#a1442b", "#a83f5d", "#265c90", "#176965"])[
      authorIndex
    ] || clay;
  async function openTag(token: string) {
    if (s.active) {
      s.toggle(p.id);
      return;
    }
    const name = token.slice(1).toLowerCase();
    if (name === "all") { toast(countLabel(group.members, "member"), "info"); return; }
    if (name === "kira" && group.kind === "study") {
      setMentioned("kira");
      return;
    }
    try {
      const { members } = await getMembers(groupBase(group.id, group.legacy), name);
      const person = members.find((m) => m.username?.toLowerCase() === name);
      if (!person) {
        toast("This member is unavailable.", "info");
        return;
      }
      setMentioned(person);
    } catch {
      toast("Couldn’t find this member.", "error");
    }
  }
  const showAuthor = !mine && (!consecutive || group.kind === "info" || !!p.is_kira);
  const authorColor = owner || p.is_kira ? clay : d ? "#8dd1bd" : "#166657";
  return (
    <View>
      {!!day && (
        <Text
          style={{
            ...sub,
            alignSelf: "center",
            fontFamily: t.font.semibold,
            backgroundColor: t.surface,
            paddingVertical: 5,
            paddingHorizontal: 12,
            borderRadius: 12,
            marginVertical: 11,
          }}
        >
          {day}
        </Text>
      )}
      <SwipeReply disabled={focused || s.active || !!p.sending} onReply={() => (info && !canReply ? comments(p) : reply())}>
        <Pressable
          accessibilityRole={s.active ? "checkbox" : "button"}
          accessibilityState={{ checked }}
          accessibilityHint={
            info ? "Swipe to comment. Hold to react or select." : "Swipe to reply. Hold to react or select."
          }
          delayLongPress={320}
          disabled={s.busy || !!p.sending}
          onLongPress={hold}
          onPress={() => {
            if (s.active) s.toggle(p.id);
          }}
          style={({ pressed }) => ({
            ...row,
            paddingHorizontal: info ? 17 : 8,
            paddingTop: info ? 9 : consecutive ? 1 : 4,
            paddingBottom: 1,
            gap: 5,
            alignItems: "flex-start",
            backgroundColor: checked ? clay + "23" : pressed ? line : "transparent",
            justifyContent: "space-between",
          })}
        >
          {s.active && <SelectionMark selection={s} id={p.id} />}
          {!mine && !info && (
            <View style={{ width: 28, marginTop: 2 }}>
              {showAuthor &&
                (p.is_kira ? (
                  <Pressable accessibilityRole="button" accessibilityLabel="About Kira" onPress={() => setMentioned("kira")}>
                    <GroupKiraAvatar />
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityLabel={"View " + p.display_name}
                    accessibilityRole="button"
                    onLongPress={hold}
                    onPress={() =>
                      s.active
                        ? s.toggle(p.id)
                        : showProfile(true)
                    }
                  >
                    <ProfileAvatar name={p.display_name} imageUrl={p.avatar} size={28} />
                  </Pressable>
                ))}
            </View>
          )}
          <View
            pointerEvents={s.active ? "none" : "auto"}
            style={{ flex: 1, alignItems: !info && mine ? "flex-end" : "flex-start" }}
          >
            <View
              style={{
                ...(info
                  ? {
                      width: "100%" as const,
                      borderRadius: 18,
                      paddingHorizontal: 14,
                      paddingVertical: 11,
                      gap: 7,
                      backgroundColor: d ? "#242424" : t.surface,
                    }
                  : {
                      maxWidth: mine ? "85%" : "94%",
                      width:
                        poll || p.media_id || question || p.is_kira || p.localAttachment
                          ? Math.min(360, width * 0.76)
                          : undefined,
                      borderRadius: 17,
                      borderTopLeftRadius: !mine && consecutive ? 6 : 17,
                      borderTopRightRadius: mine && consecutive ? 6 : 17,
                      borderBottomLeftRadius: !mine && continues ? 6 : 17,
                      borderBottomRightRadius: mine && continues ? 6 : 17,
                      paddingHorizontal: withoutCaption && !showAuthor ? 0 : visual ? 6 : 12,
                      paddingVertical: visual ? 6 : 9,
                      gap: 5,
                      backgroundColor: withoutCaption ? "transparent" : neutral ? t.surface : mine ? (d ? "#582d21" : "#ffdecd") : d ? "#242323" : t.surface,
                    }),
              }}
            >
              {info && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={"View " + p.display_name}
                  onLongPress={hold}
                  onPress={() => showProfile(true)}
                  style={{ ...row, gap: 9 }}
                >
                  <ProfileAvatar name={p.display_name} imageUrl={p.avatar} size={33} />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{ ...label, fontSize: 13, lineHeight: 18, color: adminTint }}
                      numberOfLines={1}
                    >
                      <ChatName peer={p.author} fallback={p.display_name}/>
                    </Text>
                    <Text style={{ ...sub, fontSize: 11, lineHeight: 15 }}>Community admin</Text>
                  </View>
                </Pressable>
              )}
              {!info && showAuthor && (
                <View style={{ ...row, gap: 6, flexWrap: "wrap" }}>
                  <Text
                    numberOfLines={1}
                    onPress={!p.is_kira ? ()=>showProfile(true):()=>setMentioned("kira")}
                    style={{ ...label, color: authorColor, fontSize: 12, lineHeight: 16, flexShrink: 1 }}
                  >
                    {p.is_kira?p.display_name:<ChatName peer={p.author} fallback={p.display_name}/>}
                  </Text>
                  {(owner || p.is_kira) && (
                    <Text style={{ ...sub, fontSize: 10, lineHeight: 14 }}>
                      {p.is_kira ? "AI tutor" : "Admin"}
                    </Text>
                  )}
                </View>
              )}
              {p.legacyPost?.urgent && <Text style={{ ...label, color: clay, fontSize: 12 }}>Urgent</Text>}
              {p.reply_to && !thread && (
                <ReplyCard author={p.comment_quote?.author || p.reply_author || "Reply"}
                  body={p.comment_quote?.body || p.reply_body}
                  mediaId={p.comment_quote ? null : p.reply_media_id}
                  mime={p.reply_media_type} publicFile={p.reply_media_kind === "post"} />
              )}
              {focused && p.media_id ? (
                <FocusedAttachment mine={false} file={{
                  id:p.media_id, mime:p.content_type || "image/jpeg", name:p.original_name,
                  public:p.public_media, size:p.size_bytes, local:p.localAttachment,
                }}/>
              ) : !!(p.media_id || p.localAttachment) && <GroupFile post={p} hold={hold} />}
              {(question || poll) && (
                <View style={{ ...row, gap: 6 }}>
                  <Ionicons
                    name={question ? "chatbubbles-outline" : p.quiz ? "help-circle-outline" : "stats-chart-outline"}
                    size={16}
                    color={clay}
                  />
                  <Text style={{ ...sub, color: clay, fontFamily: t.font.semibold }}>
                    {question ? "Q&A" : p.quiz ? "Quiz · Choose one" : "Poll · Choose one"}
                  </Text>
                </View>
              )}
              {art ? (
                <DirectSticker sticker={art} />
              ) : (
                sticker && <Text style={{ textAlign: "center", fontSize: 92, lineHeight: 125 }}>{p.body}</Text>
              )}
              {!!p.body &&
                !sticker &&
                (p.is_kira || (richMessage(p.body) && !/(^|\s)@[\w.]+/.test(p.body)) ? (
                  <StudyAnswer selectable={false} value={p.body} compact color={ink} />
                ) : (
                  <Text
                    style={{
                      ...copy,
                      fontSize: 14.5,
                      lineHeight: 20,
                      fontFamily: question || poll ? t.font.semibold : t.font.body,
                    }}
                  >
                    {(p.body.length > 520 && !long ? p.body.slice(0, 480) + "…" : p.body)
                      .split(/(https?:\/\/[^\s<>]+|@[\w.]*\w)/g)
                      .map((v, i, parts) =>
                        v.startsWith("@") && !/[\w.]$/.test(parts[i - 1] ?? "") ? (
                          <Text
                            key={i}
                            accessibilityRole="link"
                            onPress={() => void openTag(v)}
                            onLongPress={hold}
                            style={{ fontFamily: t.font.bold, color: clay }}
                          >
                            {v}
                          </Text>
                        ) : /^https?:\/\//.test(v) ? (
                          <Text
                            key={i}
                            accessibilityRole="link"
                            style={{ color: clay, textDecorationLine: "underline" }}
                            onPress={() =>
                              void Linking.openURL(v).catch(() => toast("Couldn’t open this link.", "error"))
                            }
                            onLongPress={hold}
                          >
                            {v}
                          </Text>
                        ) : (
                          v
                        ),
                      )}
                  </Text>
                ))}
              {!!p.body && !sticker && <LinkPreview text={p.body} mine={false} />}
              {p.body.length > 520 && !p.is_kira && !richMessage(p.body) && (
                <Text
                  accessibilityRole="button"
                  onPress={() => expand(!long)}
                  style={{ ...label, color: clay }}
                >
                  {long ? "Show less" : "Read more"}
                </Text>
              )}
              {poll && <BallotResults item={p} vote={vote} disabled={busy||!!p.sending||focused} hold={hold}/>}
              {question && !!p.answer && (
                <Pressable
                  onPress={() => reveal(!shown)}
                  onLongPress={hold}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: shown }}
                  style={{ padding: 10, backgroundColor: soft, borderRadius: 9, gap: 5 }}
                >
                  <Text style={{ ...label, color: clay }}>{shown ? "Hide answer" : "Show answer"}</Text>
                  {shown && <StudyAnswer selectable={false} value={p.answer} compact color={ink} />}
                </Pressable>
              )}
              {(!continues || info || p.sending || question || p.edited_at || focused) &&
              <View style={{ ...row, justifyContent: "flex-end", gap: 5, flexWrap: "wrap" }}>
                {mine && <Receipt pending={!!p.sending} />}
                {info && mine && p.views != null && (
                  <View style={{ ...row, gap: 3 }} accessibilityLabel={countLabel(p.views, "view")} accessible>
                    <Ionicons name="eye-outline" size={14} color={sub.color} />
                    <Text style={{ ...sub, fontSize: 11 }}>{p.views}</Text>
                  </View>
                )}
                {question && canReply && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={reply}
                    onLongPress={hold}
                    style={{ flex: 1, minHeight: 32, justifyContent: "center" }}
                  >
                    <Text style={{ ...label, color: clay }}>Answer</Text>
                  </Pressable>
                )}
                <Text style={{ ...sub, fontSize: 10, lineHeight: 12 }}>
                  {p.edited_at ? "Edited · " : ""}
                  {new Date(p.created_at).toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" })}
                </Text>
              </View>}
            </View>
            {!p.sending && (info || reactionEntries.length > 0) && (
              <View style={{ ...row, flexWrap: "wrap", gap: 4, marginTop: 3 }}>
                {reactionEntries.length > 0 && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="See who reacted"
                    onPress={()=>people(true)}
                    onLongPress={hold}
                    hitSlop={4}
                    style={{
                      ...row,
                      gap: 5,
                      backgroundColor: t.surface,
                      borderColor: p.my_reaction ? clay : line,
                      borderWidth: 1,
                      paddingVertical: 4,
                      paddingHorizontal: 8,
                      borderRadius: 18,
                    }}
                  >
                    <Text style={{ fontSize: 13 }}>
                      {reactionEntries
                        .slice(0, 3)
                        .map(([icon]) => icon)
                        .join("")}
                    </Text>
                    <Text style={{ ...sub, fontSize: 12 }}>
                      {reactionEntries.reduce((n, [, v]) => n + v, 0)}
                    </Text>
                  </Pressable>
                )}
                {info && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => comments(p)}
                    onLongPress={hold}
                    hitSlop={5}
                    style={{
                      ...row,
                      gap: 5,
                      backgroundColor: t.surface,
                      paddingVertical: 5,
                      paddingHorizontal: 11,
                      borderRadius: 18,
                    }}
                  >
                    <Ionicons name="return-down-back-outline" size={15} color={sub.color} />
                    <Text style={{ ...sub, fontFamily: t.font.semibold, fontSize: 12 }}>
                      {p.comments ? countLabel(p.comments, "comment") : "Comment"}
                    </Text>
                  </Pressable>
                )}
              </View>
            )}
            {group.kind === "chat" && !!p.replies && !thread && (
              <Pressable
                onPress={replies}
                onLongPress={hold}
                accessibilityRole="button"
                style={{
                  ...row,
                  gap: 4,
                  backgroundColor: t.surface,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 12,
                  marginTop: 3,
                }}
              >
                <Ionicons name="return-down-back-outline" size={15} color={clay} />
                <Text style={{ ...sub, color: clay, fontFamily: t.font.semibold }}>
                  {countLabel(p.replies, question ? "answer" : "reply")}
                </Text>
              </Pressable>
            )}
          </View>
        </Pressable>
      </SwipeReply>
      {mentioned === "kira" ? (
        <Modal transparent animationType="none" onRequestClose={() => setMentioned(undefined)}>
          <View style={{flex:1,backgroundColor:"#160C0880",justifyContent:"flex-end",alignItems:"center"}}>
            <Pressable accessibilityLabel="Close assistant profile" accessibilityRole="button" style={{flex:1,width:"100%"}} onPress={() => setMentioned(undefined)} />
            <View style={{backgroundColor:t.surface,width:"100%",maxWidth:520,borderTopLeftRadius:26,borderTopRightRadius:26,padding:24,paddingBottom:40,gap:17}}>
              <View style={{...row,gap:12}}>
                <View style={{backgroundColor:pale,borderRadius:25,padding:12}}><Ionicons name="sparkles-outline" size={26} color={clay}/></View>
                <View style={{flex:1}}>
                  <Text style={{...label,fontSize:19,lineHeight:25}}>Kira</Text>
                  <Text style={sub}>Your AI study assistant</Text>
                </View>
                <Pressable accessibilityLabel="Close" accessibilityRole="button" hitSlop={12} onPress={() => setMentioned(undefined)}>
                  <Ionicons name="close" size={23} color={ink} />
                </Pressable>
              </View>
              <Text style={copy}>Mention @Kira here to explain a topic or walk the group through a problem.</Text>
              <Pressable accessibilityRole="button" onPress={() => {setMentioned(undefined);router.push("/ai");}}
                style={{backgroundColor:t.deepBrand,alignItems:"center",padding:14,borderRadius:15}}>
                <Text style={{...label,color:"#fff"}}>Chat with Kira</Text>
              </Pressable>
            </View>
          </View>
        </Modal>
      ) : mentioned ? <ChatProfile key={mentioned.user_id} id={mentioned.user_id} name={mentioned.display_name} imageUrl={mentioned.avatar_url} close={() => setMentioned(undefined)} /> : null}
      {profile && <ChatProfile key={p.author} id={p.author} name={p.display_name} imageUrl={p.avatar} close={() => showProfile(false)} />}
      {reactors && <ReactionPeople path={groupBase(group.id,group.legacy)+"/posts/"+p.id+"/reactions"} close={()=>people(false)}/>}
    </View>
  );
}
