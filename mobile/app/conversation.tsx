import { warmMediaUri } from "@/src/lib/private-media-cache";
import { DirectSelectionBar, selectDirectItem } from "@/src/components/direct-selection";
import { DirectHeader, DirectTyping, AgentNotice, useAgentNotice } from "@/src/components/direct-header";
import { useTypingPulse } from "@/src/lib/group-typing";
import { secureSnapshots } from "@/src/lib/secure-snapshots.native-adapter";
import { useLiveRefresh } from "@/src/lib/live-updates";
import {markConversationRead} from '@/src/lib/message-read';
import { refreshScreenRead } from '@/src/lib/screen-read';
import { KeyboardScrollView as ScrollView } from '@/src/components/keyboard-viewport';
import { KeyboardModal as Modal } from '@/src/components/keyboard-viewport';
import {shareItem} from '@/src/lib/share-content';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  AppState,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import * as Crypto from "expo-crypto";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { ReactionPeople } from "@/src/components/reaction-people";
import { prepareChatMedia } from "@/src/lib/chat-media-editor";
import { BlurTargetView } from "expo-blur";
import { DirectSticker, findSticker, ReactionTray, localGif } from "@/src/components/direct-reactions";
import { MessageVoice, VoicePlayback } from "@/src/components/message-voice";
import {guessDocumentMime, uploadMessageFile} from '@/src/lib/message-upload';
import {MessageVideoPreview} from '@/src/components/message-video-preview';
import { attachmentUri, openAttachment } from "@/src/lib/private-media-download";
import { ChatBackdrop, ChatEditor, Arrival } from "@/src/components/chat-surface";
import { LinkPreview } from "@/src/components/link-preview";
import { StudyAnswer } from "@/src/components/study-answer";
import { StoryQuote } from "@/src/components/story-quote";
import { ChatPhoto, ChatDocument, chatMediaWidth } from "@/src/components/chat-attachment";
import { confirmedVoiceNote, inputHeight, reconcileRows, richMessage } from "@/src/lib/chat-layout";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import {
  MESSAGE_REACTIONS,
  MessageActionOverlay,
  SwipeReplyMessage,
  type MessageActionTarget,
  type MessageReaction,
} from "@/src/components/message-interactions";
import { ProfileAvatar } from "@/src/components/profile-avatar";
import { SkeletonBlock } from "@/src/components/skeleton";
import { api, ApiError } from "@/src/lib/api";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { useAuth } from "@/src/auth/auth-context";
import { messageDestination, messageTextParts } from "@/src/lib/message-links";
import { readConversationDraft, saveConversationDraft, type ConversationDraft, type DraftReply, type VoiceDraft } from "@/src/lib/message-drafts";
import {acknowledgePendingText,updatePendingTextRetry,onPendingTextChange,onTextDelivered,readPendingText,restoreBlockedText} from '@/src/lib/message-drafts';
import {retryableTextError,type PendingText} from '@/src/lib/text-retry-coordinator';
import { RetryIconButton } from '@/src/components/retry-icon-button';
import {cacheScopeForUser} from '@/src/lib/request-policy';
import {transferTextOnce} from '@/src/lib/text-transfer';
import {getDeviceCacheRevision} from '@/src/lib/device-cache';

type ReactionSummary = { reaction: MessageReaction; count: number };

function MessageBody({ body, mine }: { body: string; mine: boolean }) {
  const { theme, styles } = useThemeStyles(createStyles);
  if (richMessage(body)) return <StudyAnswer value={body} compact color={mine ? "#FFFFFF" : theme.text} />;
  return <Text selectable={false} style={[styles.messageText, mine && styles.messageTextMine]}>{messageTextParts(body).map((part, index) => part.url ? <Text key={index} accessibilityRole="link" style={{ color: mine ? '#fff' : theme.brand, textDecorationLine: 'underline' }} onPress={() => { const target = messageDestination(part.url!); if (target) router.push(target); else void Linking.openURL(part.url!).catch(() => Alert.alert('Could not open link', 'Try again when you are online.')); }}>{part.text}</Text> : part.text)}</Text>;
}

type Message = {
  id: string;
  sender_id: string;
  body: string;
  read_at: string | null;
  story_id?: string | null;
  edited_at?: string | null;
  size_bytes?: number;
  created_at: string;
  media_id: string | null;
  media_type: string | null;
  media_name: string | null;
  reply_to_message_id: string | null;
  reply_sender_id: string | null;
  reply_body: string | null;
  reply_media_id: string | null;
  reply_media_type: string | null;
  reply_media_name: string | null;
  reply_unsent_at: string | null;
  forwarded_from_message_id: string | null;
  unsent_at: string | null;
  unsent_by: string | null;
  missed_call_id?: string | null;
  pinned: boolean;
  reactions: ReactionSummary[];
  my_reaction: MessageReaction | null;
};

const EMPTY_MESSAGES: Message[] = [];

type PinnedMessage = {
  id: string;
  sender_id: string;
  body: string;
  media_id: string | null;
  media_type: string | null;
  media_name: string | null;
  unsent_at: string | null;
};
type Data = {
  thread: {
    padi_waiting: boolean;
    request_sent: boolean;
    contactPolicy?:{restricted:boolean;suspended_until:string|null}|undefined;
    kind?: string;
    access_ends_at?: string | null;
    status: string;
    recipient_id: string;
    initiator_id: string;
  };
  profile: { history_version?: string | null; user_id: string; display_name: string; profile_image_url?: string | null };
  messages: Message[];
  pinnedMessage: PinnedMessage | null;
  nextCursor: string | null;
};

type ForwardThread = { id: string; display_name: string; profile_image_url?: string | null; status: string };
type ForwardInbox = { threads: ForwardThread[] };

function nullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function normalizeMessage(value: unknown): Message | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id) return null;
  const reactions = Array.isArray(raw.reactions)
    ? raw.reactions.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const item = entry as Record<string, unknown>;
        const reaction =
          typeof item.reaction === "string" &&
          (MESSAGE_REACTIONS as readonly string[]).includes(item.reaction)
            ? (item.reaction as MessageReaction)
            : null;
        if (!reaction) return [];
        const count = Number(item.count);
        return [{
          reaction,
          count: Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0,
        } satisfies ReactionSummary];
      })
    : [];
  const myReaction =
    typeof raw.my_reaction === "string" &&
    (MESSAGE_REACTIONS as readonly string[]).includes(raw.my_reaction)
      ? (raw.my_reaction as MessageReaction)
      : null;
  return {
    id: raw.id,
    sender_id: typeof raw.sender_id === "string" ? raw.sender_id : "",
    body: typeof raw.body === "string" ? raw.body : "",
    read_at: nullableString(raw.read_at),
    story_id: nullableString(raw.story_id),
    edited_at: nullableString(raw.edited_at),
    size_bytes: Number(raw.size_bytes) || 0,
    created_at: typeof raw.created_at === "string" ? raw.created_at : "",
    media_id: nullableString(raw.media_id),
    media_type: nullableString(raw.media_type),
    media_name: nullableString(raw.media_name),
    reply_to_message_id: nullableString(raw.reply_to_message_id),
    reply_sender_id: nullableString(raw.reply_sender_id),
    reply_body: nullableString(raw.reply_body),
    reply_media_id: nullableString(raw.reply_media_id),
    reply_media_type: nullableString(raw.reply_media_type),
    reply_media_name: nullableString(raw.reply_media_name),
    reply_unsent_at: nullableString(raw.reply_unsent_at),
    forwarded_from_message_id: nullableString(raw.forwarded_from_message_id),
    unsent_at: nullableString(raw.unsent_at),
    unsent_by: nullableString(raw.unsent_by),
    missed_call_id: nullableString(raw.missed_call_id),
    pinned: raw.pinned === true,
    reactions,
    my_reaction: myReaction,
  };
}

function normalizePinnedMessage(value: unknown): PinnedMessage | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id) return null;
  return {
    id: raw.id,
    sender_id: typeof raw.sender_id === "string" ? raw.sender_id : "",
    body: typeof raw.body === "string" ? raw.body : "",
    media_id: nullableString(raw.media_id),
    media_type: nullableString(raw.media_type),
    media_name: nullableString(raw.media_name),
    unsent_at: nullableString(raw.unsent_at),
  };
}

function normalizeConversationData(value: unknown): Data {
  const raw =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const thread =
    raw.thread && typeof raw.thread === "object"
      ? (raw.thread as Record<string, unknown>)
      : {};
  const profile =
    raw.profile && typeof raw.profile === "object"
      ? (raw.profile as Record<string, unknown>)
      : {};
  return {
    thread: {
      ...(typeof thread.kind === "string" ? { kind: thread.kind } : {}),
      padi_waiting: thread.padi_waiting === true,
      request_sent: thread.request_sent === true,
      contactPolicy:thread.contactPolicy as Data["thread"]["contactPolicy"],
      access_ends_at: nullableString(thread.access_ends_at),
      status: typeof thread.status === "string" ? thread.status : "REQUESTED",
      recipient_id:
        typeof thread.recipient_id === "string" ? thread.recipient_id : "",
      initiator_id:
        typeof thread.initiator_id === "string" ? thread.initiator_id : "",
    },
    profile: {
      history_version: nullableString(profile.history_version),
      user_id: typeof profile.user_id === "string" ? profile.user_id : "",
      display_name:
        typeof profile.display_name === "string" && profile.display_name.trim()
          ? profile.display_name
          : "Conversation",
      profile_image_url: nullableString(profile.profile_image_url),
    },
    messages: Array.isArray(raw.messages)
      ? raw.messages
          .map(normalizeMessage)
          .filter((message): message is Message => Boolean(message))
      : [],
    pinnedMessage: normalizePinnedMessage(raw.pinnedMessage),
    nextCursor: typeof raw.nextCursor === "string" ? raw.nextCursor : null,
  };
}

function normalizeForwardThreads(value: unknown): ForwardThread[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const raw = entry as Record<string, unknown>;
    if (typeof raw.id !== "string" || !raw.id) return [];
    return [{
      id: raw.id,
      display_name:
        typeof raw.display_name === "string" && raw.display_name.trim()
          ? raw.display_name
          : "KampusOne user",
      profile_image_url: nullableString(raw.profile_image_url),
      status: typeof raw.status === "string" ? raw.status : "ACTIVE",
    } satisfies ForwardThread];
  });
}

type DraftMedia = {
  localId: string;
  uri: string;
  name: string;
  mimeType: string;
  size?: number | null;
  kind: "image" | "video" | "document";
};

type PendingMediaItem = DraftMedia & {
  uploadProgress?: number;
  messageId: string;
  mediaId?: string;
  sent: boolean;
};

type PendingMediaBatch = {
  id: string;
  caption: string;
  items: PendingMediaItem[];
  status: "sending" | "failed";
  error?: string | undefined;
  replyToMessageId?: string;
};

function mediaLabel(type?: string | null, name?: string | null) {
  const mime = (type ?? "").toLowerCase();
  if (mime === "image/gif") return "GIF";
  if (mime.startsWith("image/")) return "Picture";
  if (mime.startsWith("video/")) return "Video";
  if (mime.startsWith("audio/")) return "Voice note";
  if (mime === "application/pdf" || name?.toLowerCase().endsWith(".pdf")) return "PDF";
  return "Document";
}

function messagePreview(message: Pick<Message, "body" | "media_id" | "media_type" | "media_name" | "unsent_at"> | PinnedMessage) {
  if (message.unsent_at) return "Message unsent";
  const body = message.body?.trim() || "";
  const fallback = message.media_id ? mediaLabel(message.media_type, message.media_name) : "";
  if (message.media_id && (!body || body === "Attachment" || body === fallback)) return fallback;
  return body || "Message";
}

const reportReasons = [
  { value: "SPAM", label: "Spam" },
  { value: "HARASSMENT", label: "Harassment" },
  { value: "HATE_OR_ABUSE", label: "Hate or abuse" },
  { value: "SCAM", label: "Scam or fraud" },
  { value: "OTHER", label: "Something else" },
] as const;

function shouldShowBody(message: Message) {
  if (!message.body) return false;
  if (!message.media_id) return true;
  if (message.media_type === "image/gif" && message.body === "Picture") return false;
  return !["Attachment", mediaLabel(message.media_type, message.media_name)].includes(message.body);
}

function formatMessageTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" });
}

function ConversationSkeleton() {
  return (
    <View accessibilityLabel="Loading conversation" accessibilityState={{ busy: true }} style={{ flex: 1, justifyContent: "flex-end", gap: 16, paddingVertical: 18 }}>
      <View style={{ alignSelf: "flex-start", width: "72%", gap: 8 }}><SkeletonBlock width="100%" height={58} radius={17} /><SkeletonBlock width={42} height={9} /></View>
      <View style={{ alignSelf: "flex-end", width: "65%", gap: 8 }}><SkeletonBlock width="100%" height={76} radius={17} /><SkeletonBlock width={54} height={9} style={{ alignSelf: "flex-end" }} /></View>
      <View style={{ alignSelf: "flex-start", width: "58%", gap: 8 }}><SkeletonBlock width="100%" height={52} radius={17} /><SkeletonBlock width={38} height={9} /></View>
    </View>
  );
}

function MessageMedia({ message, mine, onLongPress, local }: { local: string | undefined; message: Message; mine: boolean; onLongPress: (event: GestureResponderEvent) => void }) {
  const [url, setUrl] = useState(() => local || (message.media_id ? warmMediaUri(message.media_id) : ""));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { theme, styles } = useThemeStyles(createStyles);
  const isImage = Boolean(message.media_type?.startsWith("image/"));
  const isAudio = Boolean(message.media_type?.startsWith("audio/"));
  const isVideo = Boolean(message.media_type?.startsWith("video/"));
  const label = mediaLabel(message.media_type, message.media_name);
  const {width:screenWidth}=useWindowDimensions();
  const imageWidth = chatMediaWidth(screenWidth, message.media_type);

  const fetchAccess = useCallback(async () => {
    if (!message.media_id) return "";
    const result = await api<{ url: string }>(`/v1/media/${message.media_id}/access`, { method: "POST" });
    return result.url;
  }, [message.media_id]);

  useEffect(() => {
    if (!message.media_id || (!isImage&&!isVideo) || local) return;
    if (isVideo && (message.size_bytes || 0) > 12 * 1024 * 1024) return;
    let cancelled = false;
    void attachmentUri(message.media_id, message.media_type || "image/jpeg")
      .then((nextUrl) => {
        if (!cancelled) setUrl(nextUrl);
      })
      .catch(() => { if (!cancelled) setError("Preview unavailable. Tap to open."); });
    return () => { cancelled = true; };
  }, [isImage, isVideo, message.media_id, message.media_type, message.size_bytes, local]);

  async function open() {
    if (!message.media_id || busy) return;
    setError("");
    if (isImage || isVideo) {
      router.push({
        pathname: "/message-media",
        params: {
          mediaId: message.media_id,
          type: message.media_type || "",
          name: message.media_name || label,
        },
      });
      return;
    }
    if (isAudio && url) return;
    setBusy(true);
    try {
      if (isAudio) setUrl(await fetchAccess());
      else await openAttachment(message.media_id,message.media_name||'document',message.media_type||'application/octet-stream');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : `${label} unavailable.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.mediaWrap}>
      {isImage && url ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Open picture" onLongPress={onLongPress} onPress={() => void open()} style={styles.pictureCard}>
          <ChatPhoto uri={url} width={imageWidth} gif={message.media_type === "image/gif"}
            name={message.media_name || "Message picture"}
            onError={() => {
              setUrl("");
              setError("Picture preview expired. Tap to load it again.");
            }}
          />
        </Pressable>
      ) : isImage ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Open picture" onLongPress={onLongPress}
          onPress={() => void open()} style={styles.pictureCard}>
          <SkeletonBlock width={imageWidth} height={imageWidth} radius={16} />
        </Pressable>
      ) : isAudio ? (
        <View style={[styles.voicePlayback, mine && styles.voicePlaybackMine]}>
          <VoicePlayback uri={local} mediaId={message.media_id!} mimeType={message.media_type} loadUri={fetchAccess} compact mine={mine} onLongPress={onLongPress} />
        </View>
      ) : isVideo ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Open video full screen" onLongPress={onLongPress} onPress={() => void open()} style={{width:imageWidth,borderRadius:20,overflow:'hidden',backgroundColor:theme.surfaceMuted}}>
          {url?<MessageVideoPreview url={url} width={imageWidth}/>:<View style={{width:imageWidth,aspectRatio:16/9,
            justifyContent:"flex-end",padding:10,backgroundColor:theme.surfaceTint}}>
            {!!message.size_bytes && <Text style={{fontFamily:theme.font.semibold,fontSize:12,color:theme.textMuted}}>
              {(message.size_bytes/1048576).toFixed(1)} MB</Text>}
          </View>}
          <View style={{position:'absolute',top:'50%',left:'50%',marginLeft:-24,marginTop:-24,width:48,height:48,borderRadius:24,backgroundColor:'rgba(41,35,31,.7)',alignItems:'center',justifyContent:'center'}}><Ionicons name="play" size={25} color="#fff"/></View>
        </Pressable>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${label}`}
          onLongPress={onLongPress}
          disabled={busy}
          onPress={() => void open()}
          style={({ pressed }) => [styles.documentCard, { width:imageWidth }, mine && styles.mediaCardMine, (pressed || busy) && styles.pressed]}
        >
          <ChatDocument name={message.media_name || label} size={message.size_bytes} busy={busy} mine={mine} />
        </Pressable>
      )}
      {error ? <Text accessibilityRole="alert" style={[styles.mediaError, mine && styles.mediaErrorMine]}>{error}</Text> : null}
    </View>
  );
}

function PictureGroup({
  onSelect,
  messages,
  mine,
  previews,
}: {
  previews: Map<string, string>;
  onSelect: (item: Message, pageY: number) => void;
  messages: Message[];
  mine: boolean;
}) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const { styles } = useThemeStyles(createStyles);
  const visible = messages.slice(0, 4);

  useEffect(() => {
    let cancelled = false;
    for (const message of visible) {
      if (!message.media_id || previews.has(message.media_id)) continue;
      void attachmentUri(message.media_id, message.media_type || "image/jpeg")
        .then(uri => { if (!cancelled) setUrls(current => ({...current, [message.id]:uri})); })
        .catch(() => { /* This tile can retry independently on open. */ });
    }
    return () => {
      cancelled = true;
    };
  }, [messages.map((message) => message.id).join("|")]);

  const open = (message: Message) => {
    if (!message.media_id) return;
    router.push({
      pathname: "/message-media",
      params: {
        mediaId: message.media_id,
        mediaIds: messages.map((entry) => entry.media_id).filter(Boolean).join(","),
        type: message.media_type || "image/jpeg",
        name: "Pictures",
      },
    });
  };

  return (
    <View style={styles.pictureGroup}>
      {visible.map((message, index) => {
        const uri = urls[message.id] || (message.media_id && (previews.get(message.media_id) || warmMediaUri(message.media_id)));
        const remaining = index === visible.length - 1 ? messages.length - visible.length : 0;
        return (
          <Pressable
            key={message.id}
            accessibilityRole="button"
            accessibilityLabel={remaining > 0 ? `Open ${messages.length} pictures` : "Open picture"}
            onPress={() => open(message)}
            onLongPress={event => onSelect(message, event.nativeEvent.pageY)}
            style={[
              styles.pictureGroupTile,
              messages.length === 2 && styles.pictureGroupTileTwo,
            ]}
          >
            {uri ? (
              <Image source={{ uri }} resizeMode="cover" style={styles.pictureGroupImage} />
            ) : (
              <View style={styles.pictureGroupPlaceholder}>
                <Ionicons name="image-outline" size={23} color={mine ? "#FFFFFF" : "#7A7A7A"} />
              </View>
            )}
            {remaining > 0 ? (
              <View style={styles.pictureGroupMore}>
                <Text style={styles.pictureGroupMoreText}>+{remaining}</Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function picturesBelongTogether(previous: Message | undefined, next: Message | undefined) {
  if (!previous || !next || previous.unsent_at || next.unsent_at || next.reactions.length || next.edited_at || next.pinned || next.story_id) return false;
  if (previous.media_type === "image/gif" || next.media_type === "image/gif" || next.reply_to_message_id || shouldShowBody(next)) return false;
  if (!previous.media_type?.startsWith("image/") || !next.media_type?.startsWith("image/")) return false;
  if (previous.sender_id !== next.sender_id) return false;
  const previousTime = new Date(previous.created_at).getTime();
  const nextTime = new Date(next.created_at).getTime();
  if (!Number.isFinite(previousTime) || !Number.isFinite(nextTime)) return false;
  return nextTime - previousTime >= 0 && nextTime - previousTime <= 15_000;
}

function SelectedMediaPreview({
  items,
  onRemove,
}: {
  items: DraftMedia[];
  onRemove: (localId: string) => void;
}) {
  const { theme, styles } = useThemeStyles(createStyles);
  if (!items.length) return null;
  return (
    <View style={styles.selectionWrap}>
      <View style={styles.selectionHeader}>
        <Text style={styles.selectionTitle}>{items.length} selected</Text>
        <Text style={styles.selectionMeta}>Maximum 10</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.selectionStrip}>
        {items.map((item) => (
          <View key={item.localId} style={styles.selectionItem}>
            {item.kind === "image" ? (
              <Image source={{ uri: item.uri }} resizeMode="cover" style={styles.selectionImage} />
            ) : (
              <View style={styles.selectionPlaceholder}>
                <Ionicons name={item.kind === "video" ? "videocam" : "document-text"} size={24} color={theme.deepBrand} />
                <Text numberOfLines={1} style={styles.selectionPlaceholderText}>{item.kind === "video" ? "Video" : mediaLabel(item.mimeType, item.name)}</Text>
              </View>
            )}
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${item.name}`} onPress={() => onRemove(item.localId)} style={styles.selectionRemove}>
              <Ionicons name="close" size={16} color="#FFFFFF" />
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function PendingMediaBubble({
  batch,
  onRetry,
}: {
  batch: PendingMediaBatch;
  onRetry: () => void;
}) {
  const { theme, styles } = useThemeStyles(createStyles);
  const { width } = useWindowDimensions();
  const remaining = batch.items.filter(item=>!item.sent);
  const single = batch.items.length === 1 ? remaining[0] : undefined;
  const previewWidth = chatMediaWidth(width, single?.mimeType);
  const sentCount = batch.items.length - remaining.length;
  if (!remaining.length && batch.status==="sending") return null;
  return (
    <View style={styles.pendingRow}>
      <View style={[styles.pendingBubble, single && { maxWidth: previewWidth + 16, minWidth: 0 }]}>
        {batch.caption && !batch.items[0]?.sent ? <Text style={styles.pendingCaption}>{batch.caption}</Text> : null}
        {single ? (
          <View style={[styles.pictureCard, { width: previewWidth }, single.kind === "document" && styles.mediaCardMine]}>
            {single.kind === "image" ? (
              <ChatPhoto uri={single.uri} name={single.name} width={previewWidth} gif={single.mimeType === "image/gif"} />
            ) : single.kind === "video" ? (
              <MessageVideoPreview url={single.uri} width={previewWidth} />
            ) : <ChatDocument name={single.name} size={single.size} mine pending />}
          </View>
        ) : <View style={styles.pendingGrid}>
          {remaining.slice(0, 4).map((item, index) => (
            <View key={item.localId} style={styles.pendingTile}>
              {item.kind === "image" ? (
                <Image source={{ uri: item.uri }} resizeMode="cover" style={styles.pendingImage} />
              ) : (
                <View style={styles.pendingPlaceholder}>
                  <Ionicons name={item.kind === "video" ? "videocam" : "document-text"} size={26} color={theme.deepBrand} />
                  <Text numberOfLines={1} style={styles.pendingPlaceholderText}>{item.kind === "video" ? "Video" : mediaLabel(item.mimeType, item.name)}</Text>
                </View>
              )}
              {index === 3 && remaining.length > 4 ? (
                <View style={styles.pendingMore}><Text style={styles.pendingMoreText}>+{remaining.length - 4}</Text></View>
              ) : null}
            </View>
          ))}
        </View>}
      </View>
      <View style={styles.pendingStatusRow}>
        {batch.status === "sending" ? (
          <>
            <Ionicons name="cloud-upload-outline" size={13} color={theme.textMuted} />
            {remaining.every(item => item.mediaId) ? <Text style={styles.pendingStatus}>Confirming delivery…</Text> : <Text style={styles.pendingStatus}>Sending {Math.min(sentCount + 1, batch.items.length)} of {batch.items.length} · {Math.round(100*batch.items.reduce((sum,item)=>sum+(item.mediaId?1:item.uploadProgress??0),0)/Math.max(1,batch.items.length))}%</Text>}
          </>
        ) : (
          <>
            <Ionicons name="alert-circle-outline" size={14} color={theme.error} />
            <Text numberOfLines={1} style={styles.pendingError}>{batch.error || "Couldn’t send media."}</Text>
            <RetryIconButton label="Retry sending media" onPress={onRetry} />
          </>
        )}
      </View>
    </View>
  );
}


export default function ConversationScreen() {
  const { id } = useLocalSearchParams<{ id:string }>();
  const { user } = useAuth();
  const { theme, styles } = useThemeStyles(createStyles);
  const [data, setData] = useState<Data | null>(null);
  const [draft, setDraft] = useState("");
  const [composerHeight, resizeComposer] = useState(44);
  const [editing, edit] = useState<Message>();
  const reduced = useReducedMotionPreference();
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [messageActionBusy, setMessageActionBusy] = useState(false);
  const [selectedMedia, setSelectedMedia] = useState<DraftMedia[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showLatest, setShowLatest] = useState(false);
  const [pendingMedia, setPendingMedia] = useState<PendingMediaBatch[]>([]);
  const [voiceActive, setVoiceActive] = useState(false);
  const [replyingTo, setReplyingTo] = useState<DraftReply | null>(null);
  const [voiceDraft, setVoiceDraft] = useState<VoiceDraft | null>(null);
  const [voiceSending,setVoiceSending]=useState(false);
  const voiceSendPending = useRef(new Set<string>());
  const [draftReady, setDraftReady] = useState(false);
  const [draftWarning, setDraftWarning] = useState("");
  const [draftRetry, setDraftRetry] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const holdMessage = useCallback((id: string) => selectDirectItem(setSelected, id, true), []);
  const selecting = selected.size > 0;
  const [reactors, seeReactions] = useState<string>();
  const [actionTarget, setActionTarget] = useState<MessageActionTarget | null>(null);
  const [forwardTarget, setForwardTarget] = useState<Message | null>(null);
  const [forwardThreads, setForwardThreads] = useState<ForwardThread[]>([]);
  const [forwardLoading, setForwardLoading] = useState(false);
  const [forwardBusyId, setForwardBusyId] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<Message | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const pending = useRef<PendingText | null>(null);
  const [pendingTextState,setPendingTextState]=useState<PendingText|null>(null);
  const listRef = useRef<FlatList<Message>>(null);
  const inputRef = useRef<TextInput>(null);
  const blurTargetRef = useRef<View | null>(null);
  const initialScrollDone = useRef(false);
  const sendingIntent = useRef(false);
  const activeBatches = useRef(new Set<string>());
  const latest = useCallback(() => {
    atBottom.current = true;
    setShowLatest(false);
    listRef.current?.scrollToOffset({ offset: 0, animated: !reduced });
  }, [reduced]);
  const atBottom = useRef(true);
  const [compact, setCompact] = useState(false);
  const startTouch = useRef({x:0,y:0});
  const focused = useRef(false);
  const readBoundary = useRef("");
  const requestNumber = useRef(0);
  const scope = `${user?cacheScopeForUser(user):'anonymous'}:${getDeviceCacheRevision()}:${id}`;
  // This map is scoped to the open thread and only stores local URIs from its own sends.
  const localPreviews = useMemo(()=>new Map<string,string>(), [scope]);
  const activeScope = useRef(scope); activeScope.current = scope;
  const draftChannel = useMemo(() => ({ ready: false, revision:getDeviceCacheRevision(), value: { text: "", media: [], reply: null, voice: null, batches: [], pendingText: null } as ConversationDraft }), [scope]);
  const activeDraftChannel=useRef(draftChannel);activeDraftChannel.current=draftChannel;
  const saveScopedConversationDraft=(account:string,thread:string,value:ConversationDraft)=>saveConversationDraft(account,thread,value,draftChannel.revision);
  if (draftChannel.ready) draftChannel.value = { text: draft, media: selectedMedia, reply: replyingTo, voice: voiceDraft, batches: pendingMedia, pendingText: pending.current };
  useEffect(() => {
    let active = true;
    draftChannel.ready = false;
    setCompact(false);
    setActionTarget(null); seeReactions(undefined); edit(undefined); resizeComposer(44);
    initialScrollDone.current = false; atBottom.current = true;
    readBoundary.current = "";
    setSelected(new Set());
    setDraftReady(false); setShowLatest(false); setPickerOpen(false); setDraftWarning(""); setData(null); setDraft(""); setSelectedMedia([]); setReplyingTo(null); setVoiceDraft(null); setVoiceSending(false); setVoiceActive(false); setSending(false); setPendingMedia([]); pending.current = null;setPendingTextState(null);
    if (!user?.id || !id) return;
    void readConversationDraft(user.id, id).then(saved => {
      if (!active) return;
      if (saved) { setDraft(saved.pendingText?.retry?saved.text:saved.pendingText?.body ?? saved.text); setSelectedMedia(saved.media); setReplyingTo(saved.reply); setVoiceDraft(saved.voice); setPendingMedia(saved.batches); pending.current = saved.pendingText;setPendingTextState(saved.pendingText); if (saved.recoveryMessage) setDraftWarning(saved.recoveryMessage); }
      draftChannel.ready = true; setDraftReady(true);
    }).catch(() => { if (active) setDraftWarning("Your saved draft could not be restored. Reopen this conversation to try again."); });
    return () => {
      active = false;
      if (draftChannel.ready) void saveScopedConversationDraft(user.id, id, draftChannel.value).catch(() => undefined);
    };
  }, [scope, user?.id, id, draftChannel, draftRetry]);
  useEffect(() => {
    if (!draftReady || !draftChannel.ready || !user?.id || !id) return;
    const timer=setTimeout(()=>{void saveScopedConversationDraft(user.id, id, draftChannel.value).then(() => { if (activeScope.current === scope) setDraftWarning(""); }).catch(() => { if (activeScope.current === scope) setDraftWarning("This draft could not be saved on your device. Keep this screen open and try again."); });},300);
    return()=>clearTimeout(timer);
  }, [draftReady, draft, selectedMedia, replyingTo, voiceDraft, pendingMedia, sending, scope, user?.id, id, draftChannel]);
  useEffect(()=>{
    if(!user?.id||!id)return;let active=true;
    const changed=onPendingTextChange(account=>{if(account!==user.id||activeScope.current!==scope)return;void readPendingText(user.id,id).then(value=>{if(active&&activeScope.current===scope){pending.current=value;setPendingTextState(value);}}).catch(()=>undefined);});
    const delivered=onTextDelivered((account,thread,messageId)=>{if(!active||account!==user.id||thread!==id||activeScope.current!==scope)return;if(pending.current?.id===messageId)pending.current=null;setPendingTextState(current=>current?.id===messageId?null:current);});
    return()=>{active=false;changed();delivered();};
  },[scope,user?.id,id]);
  const handleVoiceDraft = useCallback((voice: VoiceDraft | null) => {
    // The recorder may finish during navigation. Persist to its original thread.
    const next = { ...draftChannel.value, voice };
    draftChannel.value = next;
    if (activeScope.current === scope) setVoiceDraft(voice);
    if (draftChannel.ready && user?.id && id) void saveScopedConversationDraft(user.id, id, next).catch(() => { if (activeScope.current === scope) setDraftWarning("Your voice draft could not be saved. Keep this conversation open."); });
  }, [draftChannel, scope, user?.id, id]);
  async function persistBatch(batch: PendingMediaBatch) {
    if (!user?.id) throw new Error("Sign in again before sending this draft.");
    const batches = draftChannel.value.batches.some(value => value.id === batch.id)
      ? draftChannel.value.batches.map(value => value.id === batch.id ? batch : value)
      : [...draftChannel.value.batches, batch];
    draftChannel.value = { ...draftChannel.value, batches };
    await saveScopedConversationDraft(user.id, id, draftChannel.value);
  }

  const load = useCallback(async (before?: string, live = false) => {
    if (!id || activeScope.current !== scope) return;
    const path = `/v1/messages/threads/${id}`;
    const sequence = before ? 0 : ++requestNumber.current;
    const currentRead = () => activeScope.current === scope && (!sequence || sequence === requestNumber.current);
    try {
      const publish = (value: Data) => {
      const result = normalizeConversationData(value);
      if (!currentRead()) return;
      setData((previous) => {
        if (previous && previous.profile.history_version !== result.profile.history_version) return before ? previous : result;
        const all = new Map((previous?.messages ?? []).map((message) => [message.id, message]));
        for (const message of result.messages) all.set(message.id, message);
        const sorted = [...all.values()].sort((a, b) =>
          String(a.created_at || "").localeCompare(String(b.created_at || "")) || a.id.localeCompare(b.id));
        const messages = previous ? reconcileRows(previous.messages, sorted) : sorted;
        const nextCursor = before || !previous ? result.nextCursor : previous.nextCursor;
        const details = before && previous ? previous : result;
        if (previous && messages === previous.messages && nextCursor === previous.nextCursor &&
            JSON.stringify(details.thread) === JSON.stringify(previous.thread) &&
            JSON.stringify(details.profile) === JSON.stringify(previous.profile) &&
            JSON.stringify(details.pinnedMessage) === JSON.stringify(previous.pinnedMessage)) return previous;
        return { ...details, messages, nextCursor };
      });
      if (!live) setError("");
      };
      // Only the latest page has a restorable snapshot. A deletion can then
      // invalidate the whole local history with one account-scoped key.
      const received = before
        ? await api<Data>(path + "?before=" + encodeURIComponent(before)).then(value => { publish(value); return value; })
        : live
          ? await api<Data>(path,{cache:"no-store",timeoutMs:9000}).then(value => {
              if (currentRead()) {
                publish(value);
                void secureSnapshots.write("snapshot."+path,value,12*3600_000).catch(()=>undefined);
              }
              return value;
            })
          : await refreshScreenRead<Data>(path, publish, () => { if (currentRead()) setData(null); });
      if (!currentRead()) return;
      const awaiting=pending.current;
      if(activeScope.current===scope&&user?.id&&awaiting&&received.messages?.some(message=>message.id===awaiting.id&&message.sender_id===user.id&&message.body===awaiting.body&&(message.reply_to_message_id??null)===(awaiting.replyToMessageId??null)))void acknowledgePendingText(user.id,id,awaiting.id).catch(()=>undefined);
      // Read receipts are background bookkeeping, independent of message display.
      if (!before && focused.current && AppState.currentState === "active") {
        const lastSeen=(received.messages??[]).filter(message=>
          message.sender_id!==user?.id && !message.unsent_at && !message.read_at).at(-1);
        if (lastSeen && readBoundary.current !== lastSeen.id) {
          readBoundary.current = lastSeen.id;
          void markConversationRead(id,lastSeen.id).catch(()=>{
            if (readBoundary.current === lastSeen.id) readBoundary.current="";
          });
        }
      }
    } catch (caught) {
      if (!currentRead()) return;
      const denied = caught instanceof ApiError && caught.code!=="API_GATEWAY_BLOCKED" && [401,403,404].includes(caught.status);
      if (denied) {
        setData(null); setActionTarget(null); edit(undefined);
        void secureSnapshots.remove("snapshot."+path).catch(()=>undefined);
      }
      if (!live || denied) setError(caught instanceof Error ? caught.message : "Conversation could not load.");
    }
  }, [id, scope,user?.id]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    void load();
    return () => { focused.current=false; };
  }, [load]));

  // A socket event and the typing heartbeat can flag the same delivery.
  // Coalesce concurrent reads but keep one trailing pass for a message that
  // arrived while the first network request was in flight.
  const sync = useMemo(() => {
    let pending:Promise<void>|undefined, dirty=false;
    return () => {
      if (!focused.current || activeScope.current!==scope) return;
      if (pending) { dirty=true; return pending; }
      pending=(async()=>{
        do {
          dirty=false;
          await load(undefined,true);
        } while (dirty && focused.current && activeScope.current===scope);
      })().finally(()=>{pending=undefined;});
      return pending;
    };
  }, [scope,load]);
  useLiveRefresh(`/v1/messages/threads/${id}`, () => data ? sync() : load(), 22_000, !selecting);
  async function retryPendingText(){
    const message=pending.current;if(!message||!user?.id||actionBusy)return;
    setActionBusy(true);
    try{
      if(!message.retry&&draft===message.body){setDraft('');draftChannel.value={...draftChannel.value,text:''};await saveScopedConversationDraft(user.id,id,draftChannel.value);}
      await updatePendingTextRetry(user.id,id,message.id,{attempts:0,nextAttemptAt:Date.now(),blocked:false});
    }catch(error){if(activeDraftChannel.current===draftChannel)setError(error instanceof Error?error.message:'Could not retry. Your text is kept.');}
    finally{if(activeDraftChannel.current===draftChannel)setActionBusy(false);}
  }
  function editPendingText(){
    const message=pending.current;if(!message?.retry?.blocked||!user?.id||actionBusy)return;
    Alert.alert('Edit as a new message?',`This stops retries. The original may already have arrived.${draft.trim()?' Your current composer draft will be replaced.':''}`, [{text:'Keep pending message',style:'cancel'},{text:'Use pending text',onPress:()=>{
      const expected=draft;setActionBusy(true);
      void(async()=>{try{
        await saveScopedConversationDraft(user.id,id,{...draftChannel.value,text:expected});
        const text=await restoreBlockedText(user.id,id,message.id,expected);
        if(activeDraftChannel.current!==draftChannel)return;
        pending.current=null;setPendingTextState(null);setDraft(text);setReplyingTo(null);setData(current=>current?{...current,messages:current.messages.filter(value=>value.id!==message.id)}:current);
        draftChannel.value={...draftChannel.value,text,pendingText:null,reply:null};setError('');if(message.replyToMessageId)setDraftWarning('Choose your reply again before sending the edited message.');
      }catch(error){if(activeDraftChannel.current===draftChannel)setError(error instanceof Error?error.message:'Could not restore this text. Your drafts are kept.');}
      finally{if(activeDraftChannel.current===draftChannel)setActionBusy(false);}})();
    }}]);
  }

  async function accept(value: boolean) {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      await api(`/v1/messages/threads/${id}/accept`, { method: "PUT", body: JSON.stringify({ accept: value }) });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update request.");
    } finally {
      setActionBusy(false);
    }
  }

  function currentConversation() {
    return activeScope.current === scope && getDeviceCacheRevision() === draftChannel.revision;
  }

  function addSelectedMedia(items: DraftMedia[]) {
    if (!currentConversation()) return;
    setSelectedMedia((current) => {
      const room = Math.max(0, 10 - current.length);
      if (!room) {
        setError("You can send up to 10 pictures, videos or documents at once.");
        return current;
      }
      const next = [...current, ...items.slice(0, room)];
      if (items.length > room) setError("Only the first 10 selected items were added.");
      else setError("");
      return next;
    });
    setPickerOpen(false);
  }

  async function chooseMedia() {
    if (selectedMedia.length >= 10) {
      setError("You can send up to 10 pictures or videos at once.");
      return;
    }
    setError("");
    try {
      if(Platform.OS==="ios"){
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) throw new Error("Allow photo access to send pictures and videos.");
      }
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images", "videos"],
        allowsMultipleSelection: true,
        selectionLimit: Math.max(1, 10 - selectedMedia.length),
        quality: 1,
      });
      if (picked.canceled || !currentConversation()) return;
      const prepare = async (asset: ImagePicker.ImagePickerAsset):Promise<DraftMedia> => {
        const kind = asset.type === "video" ? "video" : "image";
        const mimeType = asset.mimeType || (kind === "video" ? "video/mp4" : "image/jpeg");
        const size = asset.fileSize ?? null;
        if (size && size > 500 * 1024 * 1024) {
          throw new Error("Choose pictures or videos up to 500 MB.");
        }
        let uri = asset.uri;
        let fileName = asset.fileName;
        let preparedType = mimeType;
        if (kind === "image" && (mimeType === "image/gif" || /\.gif$/i.test(fileName || ""))) {
          if (size && size > 15 * 1024 * 1024) throw new Error("Choose a GIF up to 15 MB.");
          preparedType = "image/gif";
          fileName ||= "picture.gif";
        }
        return {
          localId: Crypto.randomUUID(),
          uri,
          name: fileName || `${kind}-${Date.now()}.${kind === "video" ? "mp4" : "jpg"}`,
          mimeType: preparedType,
          size,
          kind,
        };
      };
      const files:DraftMedia[]=[];
      // Editors share one native presentation surface. Open them sequentially.
      for (const asset of picked.assets) {
        if (!currentConversation()) return;
        const edited = asset.mimeType === "image/gif" ? asset : await prepareChatMedia(asset, picked.assets.length===1 || asset.type==="video");
        if (edited && currentConversation()) files.push(await prepare(edited));
      }
      if (!files.length) return;
      addSelectedMedia(files);
    } catch (caught) {
      if (!currentConversation()) return;
      setError(caught instanceof Error ? caught.message : "Pictures or videos could not be selected.");
    }
  }

  async function chooseGif() {
    try {
      const file = await DocumentPicker.getDocumentAsync({ type: "image/gif", copyToCacheDirectory: true });
      if (file.canceled || !currentConversation()) return;
      const asset = file.assets[0];
      if (!asset || (asset.size ?? 0) > 15 * 1024 * 1024) throw new Error("Choose a GIF up to 15 MB.");
      addSelectedMedia([{
        localId: Crypto.randomUUID(), uri: asset.uri, kind: "image", mimeType: "image/gif",
        name: asset.name || "picture.gif", size: asset.size ?? null,
      }]);
    } catch (caught) {
      if (!currentConversation()) return;
      setError(caught instanceof Error ? caught.message : "Couldn’t open the GIF.");
    }
  }

  async function chooseDocument() {
    if (selectedMedia.length >= 10) {
      setError("You can send up to 10 items at once.");
      return;
    }
    setError("");
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: [
          "application/pdf",
          "application/msword",
          "application/vnd.ms-excel",
          "application/vnd.ms-powerpoint",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          "application/vnd.oasis.opendocument.text",
          "application/vnd.oasis.opendocument.spreadsheet",
          "application/vnd.oasis.opendocument.presentation",
          "text/plain",
          "text/csv",
          "application/rtf",
          "text/rtf",
        ],
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (picked.canceled || !currentConversation()) return;
      const files = picked.assets.map<DraftMedia>((asset) => {
        if (asset.size && asset.size > 500 * 1024 * 1024) throw new Error("Choose documents up to 500 MB.");
        return {
          localId: Crypto.randomUUID(),
          uri: asset.uri,
          name: asset.name,
          mimeType: guessDocumentMime(asset.name, asset.mimeType),
          size: asset.size ?? null,
          kind: "document",
        };
      });
      addSelectedMedia(files);
    } catch (caught) {
      if (!currentConversation()) return;
      setError(caught instanceof Error ? caught.message : "Document could not be selected.");
    }
  }

  async function uploadMedia(item: PendingMediaItem) {
    if (item.mediaId) return item.mediaId;
    if(!user?.id)throw new Error('Sign in again to send this file.');
    return uploadMessageFile(user.id,item,progress=>setPendingMedia(current=>current.map(batch=>({...batch,items:batch.items.map(part=>part.localId===item.localId?{...part,uploadProgress:progress}:part)}))));
  }

  async function processMediaBatch(initialBatch: PendingMediaBatch) {
    if (activeBatches.current.has(initialBatch.id)) return;
    activeBatches.current.add(initialBatch.id);
    try { await deliverBatch(initialBatch); }
    finally { activeBatches.current.delete(initialBatch.id); }
  }

  async function deliverBatch(initialBatch: PendingMediaBatch) {
    let working: PendingMediaBatch = {
      ...initialBatch,
      status: "sending",
      error: undefined,
      items: initialBatch.items.map((item) => ({ ...item })),
    };
    setPendingMedia((current) => current.map((batch) => batch.id === working.id ? {...working,items:[...working.items]} : batch));

    const active=()=>activeScope.current===scope && getDeviceCacheRevision()===draftChannel.revision;
    const commitBatch=async()=>{
      const next={...working,items:[...working.items]};
      setPendingMedia(current=>current.map(batch=>batch.id===next.id?next:batch));
      await persistBatch(next);
    };
    try {
      // Keep memory bounded. Send each ready pair in display order while
      // the rest of the selection is still pending.
      for (let offset=0; offset<working.items.length;) {
        if (!active()) return;
        const pair=working.items[offset]?.kind==="image" && working.items[offset+1]?.kind==="image";
        const slice=working.items.slice(offset,offset+(pair?2:1));
        const results=await Promise.allSettled(slice.map(item=>uploadMedia(item)));
        if (!active()) return;
        // Keep the other upload's receipt even if its neighbour fails.
        results.forEach((result,i)=>{
          if (result.status==="fulfilled") working.items[offset+i]={...slice[i]!,mediaId:result.value};
        });
        await commitBatch();
        for (const result of results) {
          if (!active()) return;
          if (result.status==="rejected") throw result.reason;
          const index=offset++;
          const item=working.items[index]!;
          if (item.sent) continue;
          if ((item.kind==="image" || item.kind==="video") && !item.uri.includes("/message-drafts/") && !(Platform.OS === "web" && item.uri.startsWith("blob:"))) localPreviews.set(result.value,item.uri);
          const payload={
            id:item.messageId,
            body:index===0 ? working.caption : "",
            mediaId:result.value,
            ...(index===0 && working.replyToMessageId ? {replyToMessageId:working.replyToMessageId} : {}),
          };
          const receipt=await api<{message:{id:string;created_at?:string;body?:string}}>(
            `/v1/messages/threads/${id}/messages`,{method:"POST",body:JSON.stringify(payload)});
          if (!active()) return;
          if (receipt?.message?.id!==item.messageId) throw new Error("Couldn’t confirm this attachment. Retry to check.");
          const confirmed=normalizeMessage({
            ...receipt.message,
            sender_id:user?.id,
            created_at:receipt.message.created_at??new Date().toISOString(),
            media_id:result.value,media_type:item.mimeType,media_name:item.name,size_bytes:item.size,
            reply_to_message_id:payload.replyToMessageId??null,
          });
          if (confirmed) setData(current=>current && !current.messages.some(m=>m.id===confirmed.id)
            ? {...current,messages:[...current.messages,confirmed]} : current);
          working.items[index]={...item,sent:true};
          await commitBatch();
        }
      }
      void sync();
      setPendingMedia((current) => current.filter((batch) => batch.id !== working.id));
      requestAnimationFrame(latest);
    } catch (caught) {
      if (!active()) return;
      if(caught instanceof ApiError&&caught.details?.reason==='CHAT_CONTACT_BLOCKED'){
        setPendingMedia(current=>current.filter(batch=>batch.id!==working.id));
        Alert.alert("Message removed",caught.message);void sync();return;
      }
      const message = caught instanceof Error ? caught.message : "Media could not be sent.";
      working = { ...working, status: "failed", error: message };
      setPendingMedia((current) => current.map((batch) => batch.id === working.id ? { ...working, items: [...working.items] } : batch));
    }
  }

  async function send() {
    if (sendingIntent.current) return;
    sendingIntent.current = true;
    try { await sendOnce(); }
    finally { sendingIntent.current = false; }
  }
  async function sendOnce() {
    const caption = draft.trim();
    if ((!caption && !selectedMedia.length) || !canSend || locked) return;
    onTyping("");

    if (selectedMedia.length) {
      setSending(true);
      const batch: PendingMediaBatch = {
        id: Crypto.randomUUID(),
        caption,
        status: "sending",
        ...(replyingTo?.id ? { replyToMessageId: replyingTo.id } : {}),
        items: selectedMedia.map((item) => ({
          ...item,
          messageId: Crypto.randomUUID(),
          sent: false,
        })),
      };
      const originalDraft = { text: draft, media: selectedMedia, reply: replyingTo };
      setDraft(""); setSelectedMedia([]); setPickerOpen(false); setReplyingTo(null);
      setPendingMedia(current => [...current, batch]);
      try {
        if (!user?.id) throw new Error("Sign in again before sending this draft.");
        draftChannel.value = { ...draftChannel.value, text: "", media: [], reply: null, batches: [...draftChannel.value.batches, batch] };
        await saveScopedConversationDraft(user.id, id, draftChannel.value);
      } catch {
        setDraft(originalDraft.text); setSelectedMedia(originalDraft.media); setReplyingTo(originalDraft.reply);
        setPendingMedia(current => current.filter(value => value.id !== batch.id));
        setSending(false);
        setError("This media draft could not be saved on your device. Keep this conversation open and try again.");
        return;
      }
      setSending(false);
      requestAnimationFrame(latest);
      void processMediaBatch(batch);
      return;
    }

    if(pending.current&&(pending.current.body!==caption||pending.current.replyToMessageId!==replyingTo?.id)){setError('A text message is waiting for confirmation. Finish its retry before sending the next text. Your new draft is kept.');return;}
    setSending(true);
    setError("");
    const replyToMessageId = replyingTo?.id;
    const candidate =
      pending.current?.body === caption &&
      pending.current?.replyToMessageId === replyToMessageId
        ? pending.current
        : {
            id: Crypto.randomUUID(),
            body: caption,
            ...(replyToMessageId ? { replyToMessageId } : {}),
          };
    const message:PendingText={...candidate,retry:{attempts:0,nextAttemptAt:Date.now()+16_000,blocked:false}};
    pending.current = message;setPendingTextState(message);
    const replySnapshot = replyingTo;
    const optimistic: Message = {
      id: message.id,
      sender_id: user?.id ?? "",
      body: message.body,
      read_at: null,
      created_at: new Date().toISOString(),
      media_id: null,
      media_type: null,
      media_name: null,
      reply_to_message_id: replySnapshot?.id ?? null,
      reply_sender_id: replySnapshot?.sender_id ?? null,
      reply_body: replySnapshot?.body ?? null,
      reply_media_id: replySnapshot?.media_id ?? null,
      reply_media_type: replySnapshot?.media_type ?? null,
      reply_media_name: replySnapshot?.media_name ?? null,
      reply_unsent_at: replySnapshot?.unsent_at ?? null,
      forwarded_from_message_id: null,
      unsent_at: null,
      unsent_by: null,
      pinned: false,
      reactions: [],
      my_reaction: null,
    };
    setDraft("");
    setReplyingTo(null);
    setData((current) => {
      if (!current || current.messages.some((item) => item.id === optimistic.id))
        return current;
      return { ...current, messages: [...current.messages, optimistic] };
    });
    requestAnimationFrame(latest);
    let durable=false;
    try {
      if (!user?.id) throw new Error("Sign in again before sending this draft.");
      draftChannel.value = {
        ...draftChannel.value,
        text: "",
        reply: null,
        pendingText: message,
      };
      await transferTextOnce(user.id,id,message,async checkScope=>{
        await saveScopedConversationDraft(user.id, id, draftChannel.value);
        durable=true;checkScope();
        const payload={id:message.id,body:message.body,...(message.replyToMessageId?{replyToMessageId:message.replyToMessageId}:{})};
        const receipt=await api<{message:{id:string}}>(`/v1/messages/threads/${id}/messages`, {
          method: "POST",
          body: JSON.stringify(payload),
        });
        checkScope();
        if(receipt?.message?.id!==message.id)throw new Error('Message confirmation was incomplete. Your pending text is kept.');
        await acknowledgePendingText(user.id,id,message.id);
      });
      if(activeDraftChannel.current!==draftChannel||activeScope.current!==scope)return;
      pending.current = null;setPendingTextState(null);
      draftChannel.value = { ...draftChannel.value, pendingText: null };
      void saveScopedConversationDraft(user.id, id, draftChannel.value).catch(() => undefined);
      void sync();
    } catch (caught) {
      if(activeDraftChannel.current!==draftChannel||activeScope.current!==scope)return;
      if(caught instanceof ApiError && caught.details?.reason==='CHAT_CONTACT_BLOCKED') {
        pending.current=null;setPendingTextState(null);setDraft('');setReplyingTo(null);
        draftChannel.value={...draftChannel.value,text:'',reply:null,pendingText:null};
        if(user?.id) { await acknowledgePendingText(user.id,id,message.id).catch(()=>undefined);await saveScopedConversationDraft(user.id,id,draftChannel.value).catch(()=>undefined); }
        setData(current=>current?{...current,messages:current.messages.filter(item=>item.id!==message.id)}:current);
        Alert.alert("Message removed",caught.message);void sync();return;
      }
      if(caught instanceof ApiError && caught.details?.reason==="CHAT_CONTACT_SUSPENDED") {
        Alert.alert("Conversation paused",caught.message);
      }
      if(durable&&user?.id){
        const retry={attempts:0,nextAttemptAt:Date.now()+2000,blocked:!retryableTextError(caught),error:caught instanceof Error?caught.message:'Message confirmation failed.'};
        await updatePendingTextRetry(user.id,id,message.id,retry).catch(()=>undefined);
        if(activeScope.current===scope){pending.current={...message,retry};setPendingTextState({...message,retry});setError(retry.blocked?retry.error:'Message saved. It will retry when connected.');void load();}
        return;
      }
      pending.current=null;setPendingTextState(null);
      setData((current) =>
        current
          ? { ...current, messages: current.messages.filter((item) => item.id !== message.id) }
          : current,
      );
      setDraft((current) => current || caption);
      setReplyingTo((current) => current ?? replySnapshot);
      setError(
        caught instanceof Error
          ? caught.message
          : "Message not sent. Your draft is kept.",
      );
    } finally {
      if(activeDraftChannel.current===draftChannel&&activeScope.current===scope)setSending(false);
    }
  }

  async function sendVoice(mediaId: string) {
    if (sending || voiceSendPending.current.has(scope)) throw new Error("Another message is still sending.");
    voiceSendPending.current.add(scope);
    if (activeScope.current === scope) { setSending(true); setError(""); }
    const retainedVoice = draftChannel.value.voice;
    const replyToMessageId = retainedVoice?.messageId ? retainedVoice.replyToMessageId : replyingTo?.id;
    const message = {
      id: retainedVoice?.messageId ?? Crypto.randomUUID(),
      body: "",
      mediaId,
      ...(replyToMessageId ? { replyToMessageId } : {}),
    };
    try {
      if (!user?.id || !retainedVoice) throw new Error("Your voice recording could not be saved. Record it again.");
      const nextVoice = { ...retainedVoice, mediaId, messageId: message.id, ...(replyToMessageId ? { replyToMessageId } : {}) };
      draftChannel.value = { ...draftChannel.value, voice: nextVoice };
      if (activeScope.current === scope) setVoiceDraft(nextVoice);
      await saveScopedConversationDraft(user.id, id, draftChannel.value);
      if (!currentConversation()) throw new Error("Your session changed. Open the conversation again.");
      const result = await api<{ message: Record<string, unknown> }>(`/v1/messages/threads/${id}/messages`, { method: "POST", body: JSON.stringify(message) });
      confirmedVoiceNote(result, message.id);
      if (!currentConversation()) return;
      if (Platform.OS !== "web" && !retainedVoice.uri.includes("/message-drafts/")) {
        localPreviews.set(mediaId, retainedVoice.uri);
      }
      // Both the first response and an idempotent retry confirm this message.
      // Render it immediately; thread refresh and read receipts never delay sending.
      if (activeScope.current === scope) {
        const reply = draftChannel.value.reply?.id === replyToMessageId ? draftChannel.value.reply : null;
        const confirmed = normalizeMessage({
          ...result.message,
          id: message.id,
          sender_id: user.id,
          created_at: typeof result.message?.created_at === "string" ? result.message.created_at : new Date().toISOString(),
          media_id: mediaId,
          media_type: Platform.OS === "web" ? "audio/webm" : "audio/mp4",
          media_name: "Voice note",
          reply_to_message_id: replyToMessageId ?? null,
          reply_sender_id: reply?.sender_id ?? null,
          reply_body: reply?.body ?? null,
          reply_media_id: reply?.media_id ?? null,
          reply_media_type: reply?.media_type ?? null,
          reply_media_name: reply?.media_name ?? null,
        });
        if (confirmed) setData(current => current ? {
          ...current,
          messages: [...current.messages.filter(item => item.id !== confirmed.id), confirmed],
        } : current);
        setReplyingTo(null);
        requestAnimationFrame(latest);
      }
    } catch (caught) {
      const messageText = caught instanceof ApiError ? caught.message : "Voice note not sent. Your recording is kept. Try again.";
      if (activeScope.current === scope) setError(messageText);
      throw caught instanceof ApiError ? caught : new Error(messageText);
    } finally {
      voiceSendPending.current.delete(scope);
      if (activeScope.current === scope) setSending(false);
    }
  }

  const beginReply = useCallback((message: Message) => {
    if (message.unsent_at) return;
    setActionTarget(null);
    setReplyingTo(message);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  const openActions = useCallback((message: Message, mine: boolean, pageY: number) => {
    if (message.unsent_at) return;
    Keyboard.dismiss();
    setActionTarget({
      id: message.id,
      mine,
      body: message.body,
      mediaType: message.media_type,
      mediaName: message.media_name,
      file: message.media_id ? {id: message.media_id, mime: message.media_type || "application/octet-stream", name: message.media_name, size: message.size_bytes, local: localPreviews.get(message.media_id)} : undefined,
      myReaction: message.my_reaction,
      pinned: message.pinned,
      forwarded: Boolean(message.forwarded_from_message_id),
      missedCall: Boolean(message.missed_call_id),
      createdAt: message.created_at,
      pageY,
    });
  }, [localPreviews]);

  async function reactToMessage(target: MessageActionTarget, reaction: MessageReaction | null) {
    if (messageActionBusy) return;
    setActionTarget(null);
    setMessageActionBusy(true);
    try {
      await api(`/v1/messages/threads/${id}/messages/${target.id}/reaction`, {
        method: "PUT",
        body: JSON.stringify({ reaction }),
      });
      if (activeScope.current !== scope) return;
      // The server refresh covers only the most recent page. Apply confirmed reactions
      // here as well, so changing a reaction on an older page is immediately visible.
      setData(current=>current && ({...current,messages:current.messages.map(message=>{
        if(message.id!==target.id || message.unsent_at || message.my_reaction===reaction) return message;
        const counts=new Map(message.reactions.map(item=>[item.reaction,item.count]));
        if(message.my_reaction) counts.set(message.my_reaction,(counts.get(message.my_reaction) || 1)-1);
        if(reaction) counts.set(reaction,(counts.get(reaction) || 0)+1);
        const reactions=[...counts].filter(([,count])=>count>0).map(([reaction,count])=>({reaction,count}));
        return {...message,reactions,my_reaction:reaction};
      })}));
      void sync();
    } catch (caught) {
      if (activeScope.current === scope) setError(caught instanceof Error ? caught.message : "Reaction could not be updated.");
    } finally {
      setMessageActionBusy(false);
    }
  }

  async function togglePin(target: MessageActionTarget) {
    if (messageActionBusy) return;
    setActionTarget(null);
    setMessageActionBusy(true);
    try {
      await api(`/v1/messages/threads/${id}/messages/${target.id}/pin`, {
        method: "PUT",
        body: JSON.stringify({ pinned: !target.pinned }),
      });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Pinned message could not be updated.");
    } finally {
      setMessageActionBusy(false);
    }
  }

  function unsend(target: MessageActionTarget) {
    if (target.missedCall) return;
    setActionTarget(null);
    Alert.alert("Unsend message?", "This removes the message for everyone in this chat.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Unsend for everyone",
        style: "destructive",
        onPress: () => {
          void (async () => {
            if (messageActionBusy) return;
            setMessageActionBusy(true);
            try {
              await api(`/v1/messages/threads/${id}/messages/${target.id}`, { method: "DELETE" });
              if (replyingTo?.id === target.id) setReplyingTo(null);
              await load();
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : "Message could not be unsent.");
            } finally {
              setMessageActionBusy(false);
            }
          })();
        },
      },
    ]);
  }

  async function shareMessage(target: MessageActionTarget) {
    setActionTarget(null);
    const message = data?.messages.find((item) => item.id === target.id);
    if (!message || message.unsent_at) return;
    try {
      await shareItem('message',message.id,'KampusOne message',messagePreview(message));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Message could not be shared.");
    }
  }

  async function openForward(target: MessageActionTarget) {
    setActionTarget(null);
    const message = data?.messages.find((item) => item.id === target.id);
    if (!message || message.unsent_at) return;
    setForwardTarget(message);
    setForwardLoading(true);
    setForwardThreads([]);
    try {
      const inbox = await api<ForwardInbox>("/v1/messages/inbox?filter=All");
      setForwardThreads(
        normalizeForwardThreads(inbox?.threads).filter(
          (thread) => thread.status === "ACCEPTED",
        ),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Conversations could not load.");
      setForwardTarget(null);
    } finally {
      setForwardLoading(false);
    }
  }

  async function forwardTo(targetThreadId: string) {
    if (!forwardTarget || forwardBusyId) return;
    setForwardBusyId(targetThreadId);
    try {
      await api(`/v1/messages/threads/${id}/messages/${forwardTarget.id}/forward`, {
        method: "POST",
        body: JSON.stringify({ targetThreadId }),
      });
      setForwardTarget(null);
      setForwardThreads([]);
    } catch (caught) {
      if (caught instanceof ApiError && caught.details?.reason==="CHAT_CONTACT_BLOCKED") {
        Alert.alert("Message removed",caught.message);
      } else setError(caught instanceof Error ? caught.message : "Message could not be forwarded.");
    } finally {
      setForwardBusyId(null);
    }
  }

  function openReport(target: MessageActionTarget) {
    setActionTarget(null);
    const message = data?.messages.find((item) => item.id === target.id);
    if (message) setReportTarget(message);
  }

  async function submitReport(reason: (typeof reportReasons)[number]["value"]) {
    if (!reportTarget || reportBusy) return;
    setReportBusy(true);
    try {
      await api(`/v1/messages/threads/${id}/messages/${reportTarget.id}/report`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      setReportTarget(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Report could not be submitted.");
    } finally {
      setReportBusy(false);
    }
  }

  const incoming = data?.thread.status === "REQUESTED" && data.thread.recipient_id === user?.id;
  const tutorExpired = data?.thread.kind === "TUTOR" && !data.thread.access_ends_at;
  const chatSuspended=Boolean(data?.thread.contactPolicy?.suspended_until && Date.parse(data.thread.contactPolicy.suspended_until)>Date.now());
  const canSend = !data?.thread.padi_waiting && !chatSuspended && !tutorExpired && (data?.thread.status === "ACCEPTED" || (data?.thread.status === "REQUESTED" && !incoming && !data.thread.request_sent && data.messages.length === 0));
  const canAttach = data?.thread.status === "ACCEPTED";
  const [agentReminder, setAgentReminder] = useState<Parameters<Parameters<typeof useAgentNotice>[3]>[0]>(null);
  const acknowledged = useAgentNotice(user?.id,id, Boolean(canSend && data?.thread.contactPolicy?.restricted), setAgentReminder);
  const {typing,onTyping} = useTypingPulse(id, 'direct', Boolean(data && !selecting && data.thread.status!=="DECLINED"), sync);
  const locked = !acknowledged || sending || voiceSending || actionBusy || messageActionBusy || !draftReady;
  const peerName = data?.profile?.display_name || "Conversation";
  const peerUserId = data?.profile?.user_id;
  const handleVoiceActive = useCallback((active: boolean) => {
    if (activeScope.current !== scope) return;
    setVoiceActive(active);
    if (active) Keyboard.dismiss();
  }, [scope]);
  const handleVoiceSending = useCallback((active: boolean) => {
    if (activeScope.current !== scope) return;
    setVoiceSending(active);
    if (active) requestAnimationFrame(latest);
  }, [scope, latest]);

  const messageRows = data?.messages ?? EMPTY_MESSAGES;
  // The newest item mounts first, even when older media has not measured its height.
  const {newestFirst, albums} = useMemo(() => {
    const albums = new Map<string, Message[]>();
    const rows:Message[]=[];
    let album: Message[] = [];
    for (const message of messageRows) {
      if (!selecting && album.length && album.length < 10 && picturesBelongTogether(album[album.length-1], message)) {
        album.push(message);
        albums.set(album[0]!.id, album);
      } else {
        rows.push(message);
        album = [message];
      }
    }
    return {newestFirst: rows.reverse(), albums};
  }, [messageRows, selecting]);
  const lastRowId = newestFirst[0]?.id;
  useEffect(() => {
    if (!lastRowId) return;
    if (initialScrollDone.current && atBottom.current) requestAnimationFrame(latest);
    initialScrollDone.current = true;
  }, [lastRowId, latest]);
  const single = selected.size === 1 ? messageRows.find(item => selected.has(item.id)) : undefined;
  function messagesDeleted(ids: Set<string>) {
    if (activeScope.current !== scope) return;
    setReplyingTo(reply => reply && ids.has(reply.id) ? null : reply);
    setData(current => current && ({
      ...current,
      messages: current.messages.filter(message => !ids.has(message.id)).map(message =>
        message.reply_to_message_id && ids.has(message.reply_to_message_id)
          ? { ...message, reply_to_message_id: null, reply_body: null, reply_media_id: null }
          : message),
      pinnedMessage: current.pinnedMessage && ids.has(current.pinnedMessage.id) ? null : current.pinnedMessage,
    }));
    void load();
  }
  // Keep FlatList cells untouched while the composer text changes.
  const renderMessage = useCallback(({ item, index: position }: { item: Message; index: number }) => {
    const hold = (message: Message, y: number) => {
      if (selecting || message.unsent_at) holdMessage(message.id);
      else if (pendingTextState?.id !== message.id) openActions(message, message.sender_id === user?.id, y);
    };
    const mine = item.sender_id === user?.id;
    if (item.unsent_at) {
      return (
        <Pressable style={styles.unsentRow} onLongPress={() => holdMessage(item.id)}
          onPress={selecting ? () => selectDirectItem(setSelected, item.id) : undefined}>
          {selecting ? <Ionicons name={selected.has(item.id) ? "checkmark-circle" : "ellipse-outline"} size={20} color={theme.brand} /> : null}
          <Ionicons name="arrow-undo-circle-outline" size={14} color={theme.textFaint} />
          <Text style={styles.unsentText}>
            {mine ? "You unsent a message." : `${peerName} unsent a message.`}
          </Text>
          <Text style={styles.unsentTime}>{formatMessageTime(item.created_at)}</Text>
        </Pressable>
      );
    }

    const previous = newestFirst[position + 1];
    const pictureGroup = albums.get(item.id) ?? [item];
    const groupedPictures = pictureGroup.length > 1;
    const metaMessage = pictureGroup[pictureGroup.length - 1] || item;
    const showBody = shouldShowBody(item);
    const sticker = !item.media_id && showBody ? findSticker(item.body) : undefined;
    const visual = item.media_type?.startsWith("image/") || item.media_type?.startsWith("video/");
    const time = new Date(item.created_at);
    const lastTime = previous && new Date(previous.created_at);
    const breakTime = !lastTime || time.toDateString() !== lastTime.toDateString() || +time - +lastTime >= 30 * 60000;
    const next = newestFirst[position-1];
    const endGroup = !next || next.sender_id !== item.sender_id || next.unsent_at ||
      Date.parse(next.created_at) - Date.parse(metaMessage.created_at) > 180000;
    const replyOwner = item.reply_sender_id === user?.id ? "You" : peerName;
    const replyFallback = item.reply_media_id
      ? mediaLabel(item.reply_media_type, item.reply_media_name)
      : "";
    const replyText = item.reply_unsent_at
      ? "Message unsent"
      : item.reply_body &&
          item.reply_body !== "Attachment" &&
          item.reply_body !== replyFallback
        ? item.reply_body
        : replyFallback || "Message";

    return (
      <Arrival animate={!reduced && position === 0 && Date.now() - Date.parse(item.created_at) < 4000}>
      <SwipeReplyMessage
        reduceMotion={reduced}
        mine={mine}
        disabled={messageActionBusy || selecting || pendingTextState?.id === item.id}
        selecting={selecting}
        selected={selected.has(item.id)}
        onSelect={() => selectDirectItem(setSelected, item.id)}
        onReply={() => beginReply(item)}
        onLongPress={event => hold(item, event.nativeEvent.pageY)}
      >
        {breakTime && Number.isFinite(+time) ? (
          <Text style={styles.dateDivider}>{time.toDateString() === new Date().toDateString() ? "Today" :
            time.toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })} · {formatMessageTime(item.created_at)}</Text>
        ) : null}
        <View style={[styles.messageRow, mine ? styles.messageRowMine : styles.messageRowOther]}>
          {item.story_id && !item.unsent_at ? <StoryQuote id={item.story_id} mine={mine} /> : null}
          {item.reply_to_message_id ? (
            <View style={[styles.replyContext, mine && styles.messageRowMine]}>
              <View style={styles.replyLabel}>
                <Ionicons name="arrow-undo-outline" size={13} color={theme.textMuted} />
                <Text numberOfLines={1} style={styles.replyAuthor}>
                  {mine ? "You replied to " : peerName + " replied to "}{item.reply_sender_id === item.sender_id ? mine ? "yourself" : "themselves" : replyOwner === "You" ? "you" : replyOwner}
                </Text>
              </View>
              <View style={styles.replyQuote}><Text numberOfLines={2} style={styles.replyText}>{replyText}</Text></View>
            </View>
          ) : null}
          <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleOther,
            visual && styles.mediaBubble, sticker && !item.forwarded_from_message_id && styles.stickerBubble]}>
            {item.forwarded_from_message_id ? (
              <View style={styles.forwardedLine}>
                <Ionicons name="arrow-redo-outline" size={12} color={mine ? "rgba(255,255,255,0.75)" : theme.textMuted} />
                <Text style={[styles.forwardedText, mine && styles.forwardedTextMine]}>Forwarded</Text>
              </View>
            ) : null}
            {groupedPictures ? (
              <PictureGroup previews={localPreviews} onSelect={hold} messages={pictureGroup} mine={mine} />
            ) : item.media_id && item.media_type ? (
              <MessageMedia local={item.media_id ? localPreviews.get(item.media_id) : undefined} message={item} mine={mine} onLongPress={event => hold(item, event.nativeEvent.pageY)} />
            ) : null}
            {item.missed_call_id ? (
              <View style={{ flexDirection: "row", gap: 9, alignItems: "center" }}>
                <Ionicons name="call-outline" size={19} color={mine ? "#fff" : theme.error} />
                <Text style={{ fontFamily: theme.font.semibold, color: mine ? "#fff" : theme.text }}>
                  {mine ? "No answer" : "Missed voice call"}
                </Text>
              </View>
            ) : sticker ? <DirectSticker sticker={sticker} /> : showBody ? (
              <View style={visual ? styles.mediaBody : null}><MessageBody body={item.body} mine={mine} /><LinkPreview text={item.body} mine={mine} /></View>
            ) : null}
          </View>
          {item.reactions?.length ? (
            <Pressable accessibilityRole="button" accessibilityLabel="See who reacted" onPress={() => seeReactions(item.id)} onLongPress={event => hold(item,event.nativeEvent.pageY)} hitSlop={5} style={[styles.reactionSummary, mine && styles.reactionSummaryMine]}>
              {item.reactions.slice(0, 4).map((reaction) => (
                <View key={reaction.reaction} style={[styles.reactionChip, item.my_reaction === reaction.reaction && styles.reactionChipMine]}>
                  <Text style={styles.reactionChipEmoji}>{reaction.reaction}</Text>
                  {reaction.count > 1 ? <Text style={styles.reactionCount}>{reaction.count}</Text> : null}
                </View>
              ))}
            </Pressable>
          ) : null}
          {endGroup || item.edited_at || item.pinned || pendingTextState?.id === item.id ? <View style={[styles.messageMeta, mine && styles.messageMetaMine]}>
            {item.pinned ? <Ionicons name="pin" size={11} color={theme.textFaint} /> : null}
            <Text style={styles.messageTime}>{item.edited_at ? "Edited · " : ""}{formatMessageTime(metaMessage.created_at)}</Text>
            {mine ? <Ionicons name={pendingTextState?.id===metaMessage.id?'time-outline':metaMessage.read_at ? "checkmark-done" : "checkmark"} size={14} color={metaMessage.read_at ? theme.deepBrand : theme.textFaint} /> : null}
          </View> : null}
        </View>
      </SwipeReplyMessage>
      </Arrival>
    );
  }, [newestFirst, albums, localPreviews, reduced, user?.id, messageActionBusy, openActions, peerName, pendingTextState?.id, styles, theme, beginReply, holdMessage, selecting, selected]);


  return (
    <SafeAreaView edges={["top", "bottom"]} style={styles.screen}>
      <BlurTargetView ref={blurTargetRef} style={styles.screen}>
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={0}>
        <View style={styles.shell}>
          {selecting ? <DirectSelectionBar selected={selected} setSelected={setSelected} items={messageRows}
            threadId={id} onDeleted={messagesDeleted}
            onActions={single && !single.unsent_at ? () => openActions(single, single.sender_id === user?.id, 240) : undefined} />
          : <DirectHeader threadId={canSend && canAttach ? id : undefined} name={peerName} userId={peerUserId} imageUrl={data?.profile?.profile_image_url}
              compact={compact} incoming={incoming} onChanged={()=>void load()}/>}

          {error ? (
            <View style={styles.errorBar}>
              <Text accessibilityRole="alert" numberOfLines={2} style={styles.errorText}>{error}</Text>
              <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.errorAction}>
                <Ionicons name="refresh" size={18} color={theme.deepBrand} />
              </Pressable>
            </View>
          ) : null}

          {!data ? <ConversationSkeleton /> : (
            <View style={{ flex: 1 }}>
            <ChatBackdrop />
            <FlatList
              inverted
              ref={listRef}
              data={newestFirst}
              keyExtractor={(item) => item.id}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={[styles.messages, !data.messages.length && styles.messagesEmpty]}
              onTouchStart={({nativeEvent})=>{ startTouch.current={x:nativeEvent.pageX,y:nativeEvent.pageY}; }}
              onTouchMove={({nativeEvent})=>{
                const dy=nativeEvent.pageY-startTouch.current.y;
                if (!compact && Math.abs(dy)>14 && Math.abs(dy)>Math.abs(nativeEvent.pageX-startTouch.current.x)) setCompact(true);
              }}
              onScrollBeginDrag={() => setCompact(true)}
              onScroll={({ nativeEvent }) => {
                const near = nativeEvent.contentOffset.y <= 64;
                if (near !== atBottom.current) {
                  atBottom.current = near;
                  setShowLatest(!near);
                }
              }}
              scrollEventThrottle={48}
              maintainVisibleContentPosition={showLatest ? { minIndexForVisible: 0 } : undefined}
              ListFooterComponent={(
                <View style={styles.topNotices}>
                  {data.nextCursor ? (
                    <Pressable accessibilityRole="button" disabled={locked} onPress={() => { initialScrollDone.current = true; atBottom.current = false; void load(data.nextCursor!); }} style={({ pressed }) => [styles.earlierButton, pressed && styles.pressed]}>
                      <Ionicons name="time-outline" size={16} color={theme.deepBrand} />
                      <Text style={styles.earlierText}>Load earlier messages</Text>
                    </Pressable>
                  ) : null}
                  {data.pinnedMessage ? (
                    <View style={styles.pinnedBanner}>
                      <Ionicons name="pin" size={15} color={theme.deepBrand} />
                      <View style={styles.pinnedCopy}>
                        <Text style={styles.pinnedLabel}>Pinned message</Text>
                        <Text numberOfLines={1} style={styles.pinnedText}>{messagePreview(data.pinnedMessage)}</Text>
                      </View>
                    </View>
                  ) : null}
                  {data.thread.kind === "TUTOR" ? (
                    <View style={styles.noticeCard}>
                      <Ionicons name="school-outline" size={18} color={theme.deepBrand} />
                      <Text style={styles.noticeText}>{data.thread.access_ends_at ? `Tutor access ends ${new Date(data.thread.access_ends_at).toLocaleString()}` : "This tutoring session has expired. Past messages stay visible."}</Text>
                    </View>
                  ) : null}
                </View>
              )}
              ListEmptyComponent={pendingMedia.length || pendingTextState ? null : (
                <View style={styles.emptyState}>
                  <View style={styles.emptyIcon}><Ionicons name="chatbubble-ellipses-outline" size={29} color={theme.deepBrand} /></View>
                  <Text style={styles.emptyTitle}>Start the conversation</Text>
                  <Text style={styles.emptyBody}>Send a message to {peerName}. Keep it clear and respectful.</Text>
                </View>
              )}
              ListHeaderComponent={pendingMedia.length || voiceSending || pendingTextState ? (
                <View style={styles.pendingList}>
                  {pendingTextState&&!sending?<View style={{alignSelf:'flex-end',maxWidth:300,gap:4}}>
                    {!data?.messages.some(message=>message.id===pendingTextState.id)?<Text style={{fontFamily:theme.font.body,color:theme.text}}>{pendingTextState.body}</Text>:null}
                    <View style={{flexDirection:'row',alignItems:'center',gap:8}}><Text accessibilityLiveRegion="polite" style={{flex:1,fontFamily:theme.font.body,color:theme.textMuted,fontSize:12}}>{pendingTextState.retry&&!pendingTextState.retry.blocked?'Waiting for confirmation':'Message needs attention'}</Text><RetryIconButton label="Retry sending message" busy={actionBusy} onPress={()=>void retryPendingText()} /></View>
                    {pendingTextState.retry?.blocked&&pendingTextState.retry.error?<Text style={{fontFamily:theme.font.body,color:theme.textMuted,fontSize:12}}>{pendingTextState.retry.error}</Text>:null}
                    {pendingTextState.retry?.blocked?<Pressable accessibilityRole="button" disabled={actionBusy} onPress={editPendingText} style={{minHeight:44,justifyContent:'center'}}><Text style={{fontFamily:theme.font.semibold,color:theme.deepBrand}}>Edit as new draft</Text></Pressable>:null}
                  </View>:null}
                  {voiceSending&&voiceDraft&&!data?.messages.some(message=>message.id===voiceDraft.messageId)?<View style={{alignSelf:'flex-end',width:240,borderRadius:18,padding:12,backgroundColor:theme.deepBrand}}><VoicePlayback uri={voiceDraft.uri} compact mine/><Text accessibilityLiveRegion="polite" style={{color:'#FFFFFF',fontFamily:theme.font.body,fontSize:11,marginTop:4}}>Sending voice note…</Text></View>:null}
                  {pendingMedia.map((batch) => (
                    <PendingMediaBubble key={batch.id} batch={batch} onRetry={() => void processMediaBatch(batch)} />
                  ))}
                </View>
              ) : null}
              initialNumToRender={12}
              maxToRenderPerBatch={8}
              windowSize={7}
              strictMode
              renderItem={renderMessage}
            />
            {showLatest ? <Pressable accessibilityRole="button" accessibilityLabel="Jump to latest message"
              onPress={latest}
              style={styles.jump}><Ionicons name="arrow-down" color={theme.text} size={21} /></Pressable> : null}
            </View>
          )}

          {!selecting && typing[0] && data?.thread.status==="ACCEPTED" && <DirectTyping
            name={typing[0].display_name || peerName} imageUrl={typing[0].avatar_url ?? data.profile.profile_image_url}/>}
          {selecting ? null : incoming ? (
            <View style={styles.requestDock}>
              <View style={styles.requestCopy}>
                <Text style={styles.requestTitle}>Message request</Text>
                <Text style={styles.requestBody}>Accept to reply and share pictures, videos, voice notes and documents.</Text>
              </View>
              <View style={styles.requestActions}>
                <Pressable accessibilityRole="button" disabled={actionBusy} onPress={() => void accept(false)} style={({ pressed }) => [styles.declineButton, (pressed || actionBusy) && styles.disabled]}>
                  <Text style={styles.declineText}>Decline</Text>
                </Pressable>
                <Pressable accessibilityRole="button" disabled={actionBusy} onPress={() => void accept(true)} style={({ pressed }) => [styles.acceptButton, (pressed || actionBusy) && styles.disabled]}>
                  <Text style={styles.acceptText}>{actionBusy ? "Working…" : "Accept"}</Text>
                </Pressable>
              </View>
            </View>
          ) : canSend ? (
            <View style={styles.composerDock}>
              {draftWarning ? <Text accessibilityRole="alert" style={{ color: theme.error, fontFamily: theme.font.body, fontSize: 12, padding: 10 }}>{draftWarning}</Text> : null}
              {!draftReady && draftWarning ? <Pressable accessibilityRole="button" onPress={() => setDraftRetry(value => value + 1)} style={{ padding: 12 }}><Text style={{ color: theme.accentText }}>Retry draft recovery</Text></Pressable> : null}
              {replyingTo ? (
                <View style={styles.replyDraft}>
                  <View style={styles.replyDraftAccent} />
                  <View style={styles.replyDraftCopy}>
                    <Text style={styles.replyDraftTitle}>Replying to {replyingTo.sender_id === user?.id ? "yourself" : peerName}</Text>
                    <Text numberOfLines={1} style={styles.replyDraftText}>{messagePreview(replyingTo)}</Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Cancel reply"
                    disabled={sending}
                    onPress={() => setReplyingTo(null)}
                    style={styles.replyDraftClose}
                  >
                    <Ionicons name="close" size={19} color={theme.textMuted} />
                  </Pressable>
                </View>
              ) : null}
              <SelectedMediaPreview
                items={selectedMedia}
                onRemove={(localId) => setSelectedMedia((current) => current.filter((item) => item.localId !== localId))}
              />
              {pickerOpen && !voiceActive ? (
                <ScrollView style={styles.pickerMenu} keyboardShouldPersistTaps="handled">
                  <ReactionTray onSticker={text => {
                    setDraft(old => (old ? old + " " : "") + text);
                    setPickerOpen(false);
                  }} onGif={name => {
                    try { addSelectedMedia([localGif(name)]); }
                    catch { setError("Couldn’t prepare the GIF. Try again."); }
                  }} chooseGif={() => void chooseGif()} />
                  <View style={{ flexDirection: "row", gap: 5 }}>
                    <Pressable accessibilityRole="button" onPress={() => void chooseMedia()} style={({ pressed }) => [styles.pickerAction, pressed && styles.pressed]}>
                      <Ionicons name="images-outline" size={19} color={theme.deepBrand} />
                      <Text style={styles.pickerActionTitle}>Photos & videos</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" onPress={() => void chooseDocument()} style={({ pressed }) => [styles.pickerAction, pressed && styles.pressed]}>
                      <Ionicons name="document-text-outline" size={19} color={theme.deepBrand} />
                      <Text style={styles.pickerActionTitle}>Document</Text>
                    </Pressable>
                  </View>
                </ScrollView>
              ) : null}
              <View style={styles.composerBar}>
                {!voiceActive ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={pickerOpen ? "Close media menu" : "Add a sticker, GIF, picture, video or document"}
                    disabled={!canAttach || actionBusy}
                    onPress={() => { Keyboard.dismiss(); setPickerOpen((value) => !value); }}
                    style={({ pressed }) => [styles.plusButton, (!canAttach || actionBusy) && styles.disabled, pressed && styles.pressed]}
                  >
                    <Ionicons name={pickerOpen ? "close" : "add"} size={24} color={theme.text} />
                  </Pressable>
                ) : null}
                <View style={voiceActive ? { flex: 1 } : styles.inputPill}>
                {!voiceActive ? (
                  <TextInput
                    ref={inputRef}
                    accessibilityLabel="Message"
                    placeholder={canAttach ? "Message" : "Send your message request…"}
                    placeholderTextColor={theme.textMuted}
                    value={draft}
                    editable={draftReady&&!actionBusy&&acknowledged}
                    onFocus={()=>{setPickerOpen(false);setCompact(true);}}
                    onBlur={()=>onTyping("")}
                    onChangeText={(value)=>{setDraft(value); if(canAttach)onTyping(value);}}
                    multiline
                    submitBehavior="newline"
                    scrollEnabled={!!draft && composerHeight >= 132}
                    onContentSizeChange={({ nativeEvent }) => resizeComposer(inputHeight(nativeEvent.contentSize.height))}
                    maxLength={5000}
                    selectionColor={theme.brand}
                    style={[styles.composerInput, { height: draft ? composerHeight : 44 }]}
                  />
                ) : null}
                {canAttach && !draft.trim() && !selectedMedia.length ? (
                  <MessageVoice
                    key={scope}
                    compact
                    initialDraft={voiceDraft}
                    onDraftChange={handleVoiceDraft}
                    onSendingChange={handleVoiceSending}
                    disabled={locked}
                    onActiveChange={handleVoiceActive}
                    onReady={async (mediaId) => {
                      await sendVoice(mediaId);
                    }}
                  />
                ) : null}
                </View>
                {!voiceActive && (!canAttach || Boolean(draft.trim()) || Boolean(selectedMedia.length)) ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Send message"
                    disabled={locked || (!draft.trim() && !selectedMedia.length)}
                    onPress={() => void send()}
                    style={({ pressed }) => [styles.sendButton, (sending || (!draft.trim() && !selectedMedia.length)) && styles.sendDisabled, pressed && styles.pressed]}
                  >
                    <Ionicons name="send" size={19} color="#FFFFFF" />
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : data ? (
            <View style={styles.closedDock}>
              <Ionicons name={tutorExpired ? "time-outline" : "lock-closed-outline"} size={18} color={theme.textMuted} />
              <Text style={styles.closedText}>{chatSuspended ? `This chat is suspended until ${new Date(data.thread.contactPolicy!.suspended_until!).toLocaleDateString("en-NG")}.` : tutorExpired ? "Past messages remain available. Renew tutoring access to send new messages." : data.thread.status === "DECLINED" ? "This message request was declined." : data.thread.padi_waiting ? "Padi introduction sent. Wait for a reply before messaging again." : "Your message request is waiting for acceptance."}</Text>
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
      </BlurTargetView>

      {editing && data && <ChatEditor
        key={editing.id} createdAt={editing.created_at} body={shouldShowBody(editing) ? editing.body : ""} limit={5000}
        cancel={() => edit(undefined)} save={async (body) => {
          const receipt = await api<{id: string; body: string; edited_at: string | null}>(
            `/v1/messages/threads/${id}/messages/${editing.id}`, { method: "PATCH", body: JSON.stringify({ body }) });
          if (activeScope.current !== scope) return;
          setData(current => current && ({ ...current, messages: current.messages.map(message =>
            message.id === receipt.id ? { ...message, body: receipt.body, edited_at: receipt.edited_at } : message) }));
          void sync();
        }} />}
      {reactors && data?.messages.some(m=>m.id===reactors&&!m.unsent_at) && <ReactionPeople key={reactors} path={`/v1/messages/threads/${id}/messages/${reactors}/reactions`} close={()=>seeReactions(undefined)}/>}
      <MessageActionOverlay
        target={actionTarget && data?.messages.some(m => m.id === actionTarget.id && !m.unsent_at) ? actionTarget : null}
        peerName={peerName}
        blurTarget={blurTargetRef}
        busy={messageActionBusy}
        onClose={() => setActionTarget(null)}
        onReply={(target) => {
          const message = data?.messages.find((item) => item.id === target.id);
          if (message) beginReply(message);
        }}
        onSelect={target => { setActionTarget(null); setSelected(new Set([target.id])); }}
        onEdit={target => {
          setActionTarget(null);
          if (target.missedCall || target.file || target.mediaType) return;
          if (canSend && canAttach) edit(messageRows.find(message => message.id === target.id));
          else setError("Editing is unavailable until this chat is active.");
        }}
        onReaction={(target, reaction) => void reactToMessage(target, reaction)}
        onForward={(target) => void openForward(target)}
        onShare={(target) => void shareMessage(target)}
        onPin={(target) => void togglePin(target)}
        onUnsend={unsend}
        onReport={openReport}
      />

      <Modal
        visible={Boolean(forwardTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!forwardBusyId) setForwardTarget(null);
        }}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close forward message"
            onPress={() => {
              if (!forwardBusyId) setForwardTarget(null);
            }}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.modalSheet}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <View style={styles.sheetTitleCopy}>
                <Text style={styles.sheetTitle}>Forward message</Text>
                <Text numberOfLines={1} style={styles.sheetSubtitle}>{forwardTarget ? messagePreview(forwardTarget) : ""}</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => setForwardTarget(null)} style={styles.sheetClose}>
                <Ionicons name="close" size={22} color={theme.text} />
              </Pressable>
            </View>
            {forwardLoading ? (
              <View style={styles.sheetEmpty}>
                <Text style={styles.sheetEmptyText}>Loading conversations…</Text>
              </View>
            ) : (
              <FlatList
                data={forwardThreads}
                keyExtractor={(thread) => thread.id}
                style={styles.forwardList}
                ListEmptyComponent={(
                  <View style={styles.sheetEmpty}>
                    <Text style={styles.sheetEmptyText}>No accepted conversations available yet.</Text>
                  </View>
                )}
                renderItem={({ item }) => (
                  <Pressable
                    accessibilityRole="button"
                    disabled={Boolean(forwardBusyId)}
                    onPress={() => void forwardTo(item.id)}
                    style={({ pressed }) => [styles.forwardThread, pressed && styles.pressed]}
                  >
                    <ProfileAvatar name={item.display_name} imageUrl={item.profile_image_url} size={42} />
                    <Text numberOfLines={1} style={styles.forwardName}>{item.display_name}</Text>
                    <Text style={styles.forwardAction}>{forwardBusyId === item.id ? "Sending…" : "Send"}</Text>
                  </Pressable>
                )}
              />
            )}
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(reportTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!reportBusy) setReportTarget(null);
        }}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close report"
            onPress={() => {
              if (!reportBusy) setReportTarget(null);
            }}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.reportSheet}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>Report message</Text>
            <Text style={styles.reportHelp}>Choose the reason that best describes the message. The other person is not told who submitted the report.</Text>
            <View style={styles.reportReasons}>
              {reportReasons.map((reason) => (
                <Pressable
                  key={reason.value}
                  accessibilityRole="button"
                  disabled={reportBusy}
                  onPress={() => void submitReport(reason.value)}
                  style={({ pressed }) => [styles.reportReason, pressed && styles.pressed]}
                >
                  <Text style={styles.reportReasonText}>{reason.label}</Text>
                  <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
                </Pressable>
              ))}
            </View>
          </View>
        </View>
      </Modal>
      {agentReminder && <AgentNotice reminder={agentReminder}/>}
    </SafeAreaView>
  );
}

const createStyles = (theme: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.canvas },
  shell: { flex: 1, width: "100%", maxWidth: 540, alignSelf: "center" },
  errorBar: { marginHorizontal: 12, marginTop: 8, minHeight: 44, borderRadius: 12, paddingLeft: 12, flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: theme.surfaceMuted },
  errorText: { flex: 1, color: theme.error, fontFamily: theme.font.body, fontSize: 12, lineHeight: 17 },
  errorAction: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  messages: { paddingHorizontal: 12, paddingVertical: 12, gap: 6 },
  messagesEmpty: { flexGrow: 1 },
  topNotices: { gap: 10, alignItems: "center", marginBottom: 4 },
  earlierButton: { minHeight: 38, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, borderRadius: 19, backgroundColor: theme.surfaceMuted },
  earlierText: { color: theme.deepBrand, fontFamily: theme.font.semibold, fontSize: 12 },
  noticeCard: { width: "100%", flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 12, borderRadius: 12, backgroundColor: theme.surfaceMuted },
  noticeText: { flex: 1, color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12, lineHeight: 18 },
  emptyState: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 34, paddingVertical: 54, gap: 10 },
  emptyIcon: { width: 58, height: 58, borderRadius: 29, alignItems: "center", justifyContent: "center", backgroundColor: theme.surfaceMuted },
  emptyTitle: { color: theme.text, fontFamily: theme.font.semibold, fontSize: 17 },
  emptyBody: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 13, lineHeight: 20, textAlign: "center" },
  dateDivider: { alignSelf: "center", paddingVertical: 5, marginVertical: 12, paddingHorizontal: 12, borderRadius: 12, backgroundColor: theme.surface, color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12 },
  jump: { position: "absolute", right: 14, bottom: 12, width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, alignItems: "center", justifyContent: "center" },
  mediaBubble: { padding: 2, paddingHorizontal: 2, paddingVertical: 2, overflow: "hidden" },
  mediaBody: { paddingHorizontal: 12, paddingVertical: 8 },
  stickerBubble: { paddingHorizontal: 0, paddingVertical: 0, backgroundColor: "transparent" },
  inputPill: { flex: 1, minHeight: 44, flexDirection: "row", alignItems: "flex-end", borderRadius: 22, borderColor: theme.border, borderWidth: 1, backgroundColor: theme.surface, paddingRight: 3 },
  replyContext: { gap: 4, marginTop: 4, marginBottom: -3 },
  replyLabel: { flexDirection: "row", alignItems: "center", gap: 4, marginHorizontal: 4 },
  messageRow: { maxWidth: "84%", gap: 3 },
  messageRowMine: { alignSelf: "flex-end", alignItems: "flex-end" },
  messageRowOther: { alignSelf: "flex-start", alignItems: "flex-start" },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 19, minHeight: 40, maxWidth: "100%" },
  bubbleMine: { backgroundColor: theme.deepBrand, borderBottomRightRadius: 6 },
  bubbleOther: { backgroundColor: theme.surfaceRaised, borderBottomLeftRadius: 6 },
  messageText: { color: theme.text, fontFamily: theme.font.body, fontSize: 14.5, lineHeight: 20, flexShrink: 1, maxWidth: "100%" },
  messageTextMine: { color: "#FFFFFF" },
  messageMeta: { flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 3 },
  messageMetaMine: { justifyContent: "flex-end" },
  messageTime: { color: theme.textFaint, fontFamily: theme.font.body, fontSize: 10 },
  pictureGroup: { width: 230, flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 5 },
  pictureGroupTile: { width: 113, height: 96, borderRadius: 10, overflow: "hidden", backgroundColor: theme.surfaceMuted, position: "relative" },
  pictureGroupTileTwo: { height: 132 },
  pictureGroupImage: { width: "100%", height: "100%" },
  pictureGroupPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(127,127,127,0.16)" },
  pictureGroupMore: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.52)" },
  pictureGroupMoreText: { color: "#FFFFFF", fontFamily: theme.font.bold, fontSize: 22 },
  mediaWrap: { gap: 4, minWidth: 166 },
  pictureCard: { borderRadius: 20, overflow: "hidden" },
  voicePlayback: { minWidth: 230, alignSelf: "stretch", borderRadius: 16, padding: 0 },
  voicePlaybackMine: { backgroundColor: "transparent" },
  videoCard: { minHeight: 72, maxWidth: 240, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, padding: 9, backgroundColor: theme.surfaceMuted },
  videoIcon: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: theme.deepBrand },
  documentCard: { borderRadius: 14, backgroundColor: theme.surfaceMuted },
  mediaCardMine: { backgroundColor: "rgba(255,255,255,0.14)" },
  mediaError: { color: theme.error, fontFamily: theme.font.body, fontSize: 10, lineHeight: 14 },
  mediaErrorMine: { color: "#FFE5DC" },
  pendingList: { gap: 12, paddingTop: 4 },
  pendingRow: { alignSelf: "flex-end", maxWidth: "82%", alignItems: "flex-end", gap: 4 },
  pendingBubble: { minWidth: 190, maxWidth: 250, padding: 8, borderRadius: 18, borderBottomRightRadius: 6, backgroundColor: theme.deepBrand, gap: 7 },
  pendingCaption: { color: "#FFFFFF", fontFamily: theme.font.body, fontSize: 14, lineHeight: 20 },
  pendingGrid: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  pendingTile: { width: 108, height: 86, borderRadius: 10, overflow: "hidden", backgroundColor: theme.surfaceMuted },
  pendingImage: { width: "100%", height: "100%" },
  pendingPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center", gap: 5, padding: 6, backgroundColor: "#FFFFFF" },
  pendingPlaceholderText: { color: theme.deepBrand, fontFamily: theme.font.medium, fontSize: 10 },
  pendingMore: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.52)" },
  pendingMoreText: { color: "#FFFFFF", fontFamily: theme.font.bold, fontSize: 22 },
  pendingStatusRow: { flexDirection: "row", alignItems: "center", gap: 4, maxWidth: 250, paddingHorizontal: 3 },
  pendingStatus: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 10 },
  pendingError: { flex: 1, color: theme.error, fontFamily: theme.font.body, fontSize: 10 },
  composerDock: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 6, backgroundColor: theme.canvas, gap: 7 },
  pickerMenu: { maxHeight: 284, borderRadius: 20, padding: 10, backgroundColor: theme.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border },
  pickerAction: { flex: 1, minHeight: 56, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 14 },
  pickerActionTitle: { color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 },
  selectionWrap: { gap: 6 },
  selectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 2 },
  selectionTitle: { color: theme.text, fontFamily: theme.font.semibold, fontSize: 11 },
  selectionMeta: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 10 },
  selectionStrip: { gap: 7, paddingRight: 8 },
  selectionItem: { width: 74, height: 74, borderRadius: 12, overflow: "hidden", backgroundColor: theme.surfaceMuted, position: "relative" },
  selectionImage: { width: "100%", height: "100%" },
  selectionPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center", gap: 4, padding: 5 },
  selectionPlaceholderText: { color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 9 },
  selectionRemove: { position: "absolute", right: 4, top: 4, width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.65)" },
  composerBar: { minHeight: 46, flexDirection: "row", alignItems: "flex-end", gap: 6 },
  plusButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: theme.surfaceMuted },
  composerInput: { flex: 1, minHeight: 44, maxHeight: 132, textAlignVertical: "top", paddingHorizontal: 15, paddingVertical: 10, color: theme.text, fontFamily: theme.font.body, fontSize: 15, lineHeight: 21 },
  sendButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: theme.deepBrand },
  sendDisabled: { backgroundColor: theme.peach, opacity: 0.72 },
  requestDock: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 8, backgroundColor: theme.canvas, gap: 10 },
  requestCopy: { gap: 2 },
  requestTitle: { color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 },
  requestBody: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12 },
  requestActions: { flexDirection: "row", gap: 8 },
  declineButton: { flex: 1, minHeight: 44, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: theme.surfaceMuted },
  declineText: { color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 },
  acceptButton: { flex: 1, minHeight: 44, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: theme.deepBrand },
  acceptText: { color: "#FFFFFF", fontFamily: theme.font.semibold, fontSize: 13 },
  closedDock: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border, backgroundColor: theme.canvas },
  closedText: { flex: 1, color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12, lineHeight: 18 },
  pinnedBanner: { width: "100%", minHeight: 48, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 12, backgroundColor: theme.surfaceMuted },
  pinnedCopy: { flex: 1, minWidth: 0, gap: 1 },
  pinnedLabel: { color: theme.deepBrand, fontFamily: theme.font.semibold, fontSize: 10 },
  pinnedText: { color: theme.text, fontFamily: theme.font.medium, fontSize: 12 },
  unsentRow: { alignSelf: "center", maxWidth: "88%", flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 5, paddingHorizontal: 10 },
  unsentText: { color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 11, fontStyle: "italic" },
  unsentTime: { color: theme.textFaint, fontFamily: theme.font.body, fontSize: 9 },
  forwardedLine: { flexDirection: "row", alignItems: "center", gap: 4, marginBottom: 4 },
  forwardedText: { color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 10 },
  forwardedTextMine: { color: "rgba(255,255,255,0.74)" },
  replyQuote: { maxWidth: 248, borderRadius: 19, paddingHorizontal: 13, paddingVertical: 9, backgroundColor: theme.surfaceMuted },
  replyAuthor: { color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12, flexShrink: 1 },
  replyText: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 14, lineHeight: 18 },
  reactionSummary: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: -2 },
  reactionSummaryMine: { justifyContent: "flex-end" },
  reactionChip: { minHeight: 24, flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 6, borderRadius: 12, backgroundColor: theme.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border },
  reactionChipMine: { borderColor: theme.deepBrand },
  reactionChipEmoji: { fontSize: 13 },
  reactionCount: { color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 9 },
  replyDraft: { minHeight: 48, flexDirection: "row", alignItems: "stretch", gap: 8, borderRadius: 12, paddingLeft: 9, backgroundColor: theme.surfaceMuted, overflow: "hidden" },
  replyDraftAccent: { width: 3, backgroundColor: theme.deepBrand, borderRadius: 2, marginVertical: 8 },
  replyDraftCopy: { flex: 1, minWidth: 0, justifyContent: "center", gap: 1, paddingVertical: 6 },
  replyDraftTitle: { color: theme.deepBrand, fontFamily: theme.font.semibold, fontSize: 11 },
  replyDraftText: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 11 },
  replyDraftClose: { width: 42, alignItems: "center", justifyContent: "center" },
  modalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.34)" },
  modalSheet: { maxHeight: "72%", borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 16, paddingBottom: 18, backgroundColor: theme.canvas },
  reportSheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 16, paddingBottom: 24, backgroundColor: theme.canvas },
  sheetHandle: { width: 38, height: 4, borderRadius: 2, alignSelf: "center", marginTop: 9, marginBottom: 13, backgroundColor: theme.border },
  sheetHeader: { flexDirection: "row", alignItems: "center", gap: 10, paddingBottom: 8 },
  sheetTitleCopy: { flex: 1, minWidth: 0, gap: 2 },
  sheetTitle: { color: theme.text, fontFamily: theme.font.semibold, fontSize: 18 },
  sheetSubtitle: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12 },
  sheetClose: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: theme.surfaceMuted },
  sheetEmpty: { minHeight: 120, alignItems: "center", justifyContent: "center", paddingHorizontal: 20 },
  sheetEmptyText: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 13, textAlign: "center" },
  forwardList: { flexGrow: 0 },
  forwardThread: { minHeight: 62, flexDirection: "row", alignItems: "center", gap: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
  forwardName: { flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 14 },
  forwardAction: { color: theme.deepBrand, fontFamily: theme.font.semibold, fontSize: 12 },
  reportHelp: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12, lineHeight: 18, marginTop: 6, marginBottom: 10 },
  reportReasons: { gap: 2 },
  reportReason: { minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
  reportReasonText: { color: theme.text, fontFamily: theme.font.medium, fontSize: 14 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.45 },
});
