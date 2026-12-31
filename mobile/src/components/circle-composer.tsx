import { adjustTags, selectTag, mentionSpans, type ChosenTag } from "@/src/lib/mention-ranges";
import { inboxPreview } from "@/src/lib/inbox-session";
import { groupPreviewId } from "@/src/lib/inbox-projection";
import { discardGroupText, recoverGroupTexts, sendGroupText, type GroupText } from "@/src/lib/group-text-outbox";
import { ChoiceFields } from "./chat-ballot";
import { ReplyCard } from "./chat-cards";
import { prepareChatMedia } from "@/src/lib/chat-media-editor";
import { GroupTyping, GroupKiraAvatar } from "./group-gestures";
import { ReactionTray, localGif } from "./direct-reactions";
import { MessageVoice } from "./message-voice";
import { confirmedGroupPost, inputHeight, mentionMatches } from "@/src/lib/chat-layout";
import * as ImagePicker from "expo-image-picker";
import { groupBase, tagAtCursor, insertTag, mentionsKira } from "@/src/lib/group-study";
import { groupAction, getMembers, type Member } from "@/src/lib/group-thread";
import { ProfileAvatar } from "./profile-avatar";
import { useToast } from "./toast";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, View, Text, TextInput, Image, Pressable, Keyboard, ScrollView, Platform } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { randomUUID } from "expo-crypto";
import { getDocumentAsync } from "expo-document-picker";
import { useAuth } from "@/src/auth/auth-context";
import { pickPhoto } from "@/src/lib/uploads";
import { guessDocumentMime, uploadMessageFile } from "@/src/lib/message-upload";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { Action, Field, Hint, row, useCampus, useAction } from "./campus-ui";
import { CirclePanel } from "./circle-settings";
import type { CirclePost, CircleGroup } from "./circle-content";
import type { Glyph } from "./kira-design";
type Staged = { name: string; uri: string; mimeType: string; revision: number; mediaId?: string; size?: number | undefined };
export function CircleComposer({
  group,
  reply,
  clear,
  sent,
  hidden,
  onTyping,
  preview: updateThread,
  insideThread,
}: {
  insideThread: boolean;
  group: CircleGroup;
  reply: CirclePost | undefined;
  clear: () => void;
  sent: () => Promise<void>;
  hidden: boolean;
  onTyping: (text: string) => void;
  preview: (post: CirclePost | undefined, requestId: string) => void;
}) {
  const [text, setText] = useState(""),
    [tags,setTags] = useState<ChosenTag[]>([]),
    [height, resize] = useState(44),
    [recording, record] = useState(false),
    [tray, show] = useState(false),
    [form, open] = useState<"poll" | "question" | "quiz">(),
    [correct, mark] = useState<number|null>(null),
    [options, setOptions] = useState(["", ""]),
    [answer, explain] = useState("");
  const [file, attach] = useState<Staged>();
  const [unsent, keep] = useState<GroupText[]>([]);
  const submitted = useRef(new Set<string>());
  // Prevent repeated presses from consuming a single rendered draft twice.
  const typed = useRef("");
  typed.current = text;
  const sending = useRef(false),
    key = useRef(randomUUID()),
    input = useRef<TextInput>(null),
    { user, profile } = useAuth();
  const { run, busy, fail, error } = useAction(),
    { copy, label, sub, t, clay, pale, line, muted } = useCampus();
  const info = group.kind === "info",
    choices = options.map((v) => v.trim()).filter(Boolean);
  const base = groupBase(group.id, group.legacy),
    isStudy = group.kind === "study";
  const [cursor, move] = useState(0),
    [roster, setRoster] = useState<Member[]>(),
    [searchResult, setSearchResult] = useState<{tag:string; rows:Member[]}>(),
    [pending, queue] = useState(0),
    [urgent, priority] = useState(false),
    [venue, place] = useState("");
  const toast = useToast(),
    latest = useRef(sent),
    live = useRef(true);
  latest.current = sent;
  const revision = getDeviceCacheRevision();
  const scope = { owner: user?.id ?? "", group: group.id, legacy: !!group.legacy, base, revision };
  useEffect(() => {
    let active = true;
    if (scope.owner) void recoverGroupTexts(scope).then(items => {
      if (active) keep(previous => [...items, ...previous.filter(item => !items.some(saved => saved.requestId === item.requestId))]);
    }).catch(() => {
      if (active) fail("Couldn't restore pending messages. Reopen the group to retry.");
    });
    return () => { active = false; };
  }, [scope.owner, scope.group, scope.legacy, scope.revision]);
  const inboxId = groupPreviewId(group.id, group.kind, group.legacy);
  function preview(post:CirclePost|undefined, requestId:string) {
    if (revision !== getDeviceCacheRevision()) return;
    if (post?.sending) {
      const mime = post.content_type ?? "";
      const summary = post.body || (mime.startsWith("image/") ? "Photo" : mime.startsWith("video/") ? "Video" :
        mime.startsWith("audio/") ? "Voice note" : "Attachment");
      inboxPreview.stage(inboxId, requestId, summary, post.created_at);
    } else inboxPreview.settle(inboxId, requestId, !post);
    if (live.current) updateThread(post, requestId);
  }
  // When a mention is present RN renders styled children. Clear after that tree
  // has committed, so a late native selection event cannot restore the old span.
  const clearOnCommit=useRef(false);
  useLayoutEffect(()=>{
    if (!clearOnCommit.current) return;
    clearOnCommit.current=false;
    if (!text && Platform.OS!=="web") input.current?.clear();
  },[text]);
  function consumeText() {
    typed.current="";
    clearOnCommit.current=true;
    if (Platform.OS!=="web") input.current?.clear();
    setText("");
    setTags([]);
    move(0);
    resize(44);
  }
  function type(next:string) {
    setTags(previous => adjustTags(text,next,previous));
    setText(next);
    if (!next && Platform.OS !== "web") input.current?.clear();
  }
  const tag = !form ? tagAtCursor(text, cursor) : undefined,
    kira = isStudy && !form && mentionsKira(text);
  const suggestAll = tag !== undefined && "all".startsWith(tag.toLowerCase());
  const suggestKira = isStudy && tag !== undefined && "kira".startsWith(tag.toLowerCase());
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  // Fetch while the conversation opens. Filter locally as the cursor moves.
  // The API limits each page to 100. Search the remainder on demand only.
  useEffect(() => {
    let active = true;
    setRoster(undefined);
    setSearchResult(undefined);
    void getMembers(base, "").then(result => {
      if (active) setRoster(result.members);
    }).catch(() => { if (active) setRoster([]); });
    return () => { active = false; };
  }, [base, user?.id, group.members]);
  useEffect(() => {
    if (!tag || !roster || (roster.length > 0 && roster.length < 100)) return;
    let active = true;
    const timer = setTimeout(() => {
      void getMembers(base, tag).then(result => {
        if (active) setSearchResult({tag, rows:result.members});
      }).catch(() => { if (active) fail("Member search is offline. Try again."); });
    }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [base, tag, roster, fail]);
  const members = tag === undefined ? [] : mentionMatches(
    [...(roster ?? []), ...(searchResult?.tag === tag ? searchResult.rows : [])], tag, user?.id,
  );
  function mention(username: string) {
    const next = insertTag(text, cursor, username);
    changed();
    if (next.length > 3000) { fail("Shorten your message to add this mention."); return; }
    const after = text.lastIndexOf("@", cursor - 1) + username.length + 2;
    setTags(previous => selectTag(text,next,previous,cursor,username));
    setText(next);
    move(after);
    input.current?.focus();
    requestAnimationFrame(() => input.current?.setSelection?.(after,after));
  }
  async function answerInGroup(postId: string) {
    queue((n) => n + 1);
    try {
      await groupAction(base, "/kira", { postId, consent: true });
      if (live.current) await latest.current();
    } catch (err) {
      if (live.current)
        toast(err instanceof Error ? err.message : "Your message was posted. Kira couldn’t reply.", "error");
    } finally {
      if (live.current) queue((n) => n - 1);
    }
  }
  const balloting=form==="poll"||form==="quiz";
  const unique = new Set(choices.map((v) => v.toLowerCase())).size === choices.length;
  const disabled =
    busy ||
    (!text.trim() && (!file || !!form)) ||
    (balloting && (choices.length < 2 || !unique || choices.length!==options.length)) ||
    (form==="quiz" && (!group.quiz_enabled || correct==null)) ||
    (info && form === "question" && !answer.trim());
  useEffect(() => {
    key.current = randomUUID();
  }, [reply?.id, reply?.quoteCommentId]);
  useEffect(() => {
    if (reply && !hidden) {
      show(false);
      input.current?.focus();
    }
  }, [reply?.id, reply?.quoteCommentId, hidden]);
  function changed() {
    key.current = randomUUID();
    fail("");
  }
  async function pick(kind: "gallery" | "camera" | "file" | "gif" | "video") {
    const revision = getDeviceCacheRevision();
    const stillHere = () => live.current && revision === getDeviceCacheRevision();
    show(false);
    if (kind === "video") {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["videos"] });
      if (result.canceled || !stillHere()) return;
      const video = result.assets[0] && await prepareChatMedia(result.assets[0]);
      if (!video || !stillHere()) return;
      if ((video.fileSize || 0) > 500 * 1024 * 1024) throw Error("Choose a video up to 500 MB.");
      attach({
        name: video.fileName || "Video.mp4",
        uri: video.uri,
        size: video.fileSize,
        mimeType: video.mimeType || "video/mp4",
        revision,
      });
    } else if (kind === "file" || kind === "gif") {
      const result = await getDocumentAsync({
        multiple: false,
        copyToCacheDirectory: true,
        type: kind === "gif" ? "image/gif" : "*/*",
      });
      if (result.canceled || !stillHere()) return;
      const asset = result.assets[0];
      if (!asset) return;
      if ((asset.size || 0) > 500 * 1024 * 1024) throw Error("Choose a file up to 500 MB.");
      if (kind === "gif" && (asset.size || 0) > 15 * 1024 * 1024) throw Error("Choose a GIF up to 15 MB.");
      attach({
        name: asset.name,
        uri: asset.uri,
        size: asset.size,
        mimeType: kind === "gif" ? "image/gif" : guessDocumentMime(asset.name, asset.mimeType),
        revision,
      });
    } else {
      const image = await pickPhoto("post", kind === "camera" ? "camera" : "library");
      if (!image || !stillHere()) return;
      attach({ name: image.name, uri: image.uri, mimeType: image.type, revision });
    }
    changed();
  }
  function deliverText(message: GroupText, initial?: CirclePost) {
    const requestId = message.requestId;
    if (submitted.current.has(requestId) || !user) return;
    submitted.current.add(requestId);
    const optimistic: CirclePost = initial ?? {
      id: requestId, request_id: requestId, sending: true, author: user.id,
      display_name: profile?.display_name || "You", avatar: profile?.profile_image_url || undefined,
      admin: info, body: message.body, created_at: new Date().toISOString(),
      ...(message.replyTo ? {reply_to: message.replyTo} : {}),
    };
    preview(optimistic, requestId);
    const current = () => live.current && revision === getDeviceCacheRevision();
    void sendGroupText(scope, message).then(postId => {
      preview({ ...optimistic, id: postId, sending: false }, requestId);
      if (!current()) return;
      keep(items => items.filter(item => item.requestId !== requestId));
      if (isStudy && mentionsKira(message.body)) void answerInGroup(postId);
      void sent();
    }).catch(e => {
      preview(undefined, requestId);
      if (!current()) return;
      keep(items => items.some(item => item.requestId === requestId) ? items : [...items, message]);
      fail(e instanceof Error ? e.message : "Couldn't confirm delivery. Tap Retry.");
    }).finally(() => { submitted.current.delete(requestId); });
  }
  async function send() {
    if (disabled || !user || sending.current || typed.current !== text) return;
    const requestId = key.current;
    const optimistic: CirclePost = {
      id: requestId,
      request_id: requestId,
      sending: true,
      author: user.id,
      display_name: profile?.display_name || "You",
      avatar: profile?.profile_image_url || undefined,
      admin: info,
      ...(balloting?{kind:"poll" as const,options:choices,quiz:form==="quiz"}:{}),
      body: text.trim(),
      created_at: new Date().toISOString(),
      ...(file ? {
        localAttachment: file.uri, content_type: file.mimeType, original_name: file.name,
        ...(file.size ? { size_bytes: file.size } : {}),
      } : {}),
      ...(reply ? { reply_to: reply.id, reply_body: reply.body, reply_author: reply.display_name,
        ...(reply.media_id && !reply.quoteCommentId ? {reply_media_id:reply.media_id, reply_media_type:reply.content_type ?? "",
          reply_media_kind:reply.public_media ? "post" : "message"} : {}) } : {}),
    };
    show(false);
    onTyping("");
    if (!file && !form) {
      consumeText();
      priority(false);
      place("");
      if (!insideThread) clear();
      changed();
      deliverText({
        requestId, body: optimistic.body,
        ...(reply ? { replyTo: reply.id } : {}),
        ...(reply?.quoteCommentId ? { quoteCommentId: reply.quoteCommentId } : {}),
        ...(group.legacy ? { urgent, ...(urgent && venue.trim() ? { venue: venue.trim() } : {}) } : {}),
      }, optimistic);
      return;
    }
    sending.current = true;
    preview(optimistic, requestId);
    try {
      let mediaId = file?.mediaId;
      if (file) {
        if (file.revision !== getDeviceCacheRevision())
          throw Error("Your session changed. Attach the file again.");
        if (!mediaId) {
          mediaId = await uploadMessageFile(user.id, file, () => {});
          if (file.revision !== getDeviceCacheRevision())
            throw Error("Your session changed. Attach the file again.");
          attach({ ...file, mediaId });
        }
      }
      const result = await groupAction<{ id?: string; post?: { id: string } }>(base, "/posts", {
        requestId,
        body: text.trim(),
        mediaId,
        replyTo: reply?.id,
        quoteCommentId: reply?.quoteCommentId,
        ...(group.legacy
          ? {
              question: form === "question",
              pollOptions: balloting ? choices : [],
              urgent,
              venue: urgent && venue.trim() ? venue.trim() : undefined,
            }
          : form
            ? { kind: balloting ? "poll" : form, ...(balloting ? { options: choices } : {}) }
            : {}),
        ...(form==="quiz" && correct!=null ? {correct}:{}),
        ...(form === "question" && answer.trim() ? { answer: answer.trim() } : {}),
      });
      const postId = confirmedGroupPost(result);
      preview({ ...optimistic, ...(mediaId ? { media_id: mediaId } : {}), id: postId, sending: false }, requestId);
      if (kira && postId && live.current) void answerInGroup(postId);
      priority(false);
      place("");
      consumeText();
      mark(null);
      setOptions(["", ""]);
      explain("");
      attach(undefined);
      open(undefined);
      show(false);
      clear();
      changed();
      void sent();
    } catch (e) {
      preview(undefined, requestId);
      throw e;
    } finally {
      sending.current = false;
    }
  }
  const actions: [Glyph, string, () => void][] = [
    ["camera-outline", "Camera", () => void run(() => pick("camera"))],
    ["image-outline", "Photo", () => void run(() => pick("gallery"))],
    ["videocam-outline", "Video", () => void run(() => pick("video"))],
    ["document-attach-outline", "File", () => void run(() => pick("file"))],
    [
      "stats-chart-outline",
      "Poll",
      () => {
        changed();
        show(false);
        open("poll");
      },
    ],
    [
      "chatbubbles-outline",
      "Q&A",
      () => {
        changed();
        show(false);
        open(group.quiz_enabled ? "quiz" : "question");
      },
    ],
  ];
  if (group.legacy && info)
    actions.push([
      "megaphone-outline",
      urgent ? "Normal" : "Urgent",
      () => {
        show(false);
        changed();
        priority(!urgent);
      },
    ]);
  if (isStudy)
    actions.push([
      "at-outline",
      "Mention",
      () => {
        show(false);
        const next = text.trimEnd() + (text.trim() ? " " : "") + "@";
        type(next);
        move(next.length);
        changed();
        input.current?.focus();
      },
    ]);
  const status = error ? <Hint>{error}</Hint> : null;
  return (
    <View
      style={{
        display: hidden ? "none" : "flex",
        paddingHorizontal: 10,
        paddingVertical: 5,
        gap: 6,
        backgroundColor: "transparent",
      }}
    >
      {!form && status}
      {!form && unsent[0] && (
        <View style={{ ...row, paddingHorizontal: 8, gap: 8 }}>
          <Text style={{ ...sub, flex: 1 }} numberOfLines={2}>
            {unsent.length > 1 ? unsent.length + " pending · " : "Unsent · "}{unsent[0].body}
          </Text>
          <Action variant="link" icon="close-outline" hint="Discard pending message" onPress={()=>{
            const intent = unsent[0];
            if (!intent || submitted.current.has(intent.requestId)) return;
            Alert.alert("Stop retrying?", "This removes the pending copy. A message already delivered stays in the conversation.", [
              {text:"Keep",style:"cancel"},
              {text:"Discard",style:"destructive",onPress:()=>void run(async()=>{
                await discardGroupText(scope, intent.requestId);
                keep(items => items.filter(item => item.requestId !== intent.requestId));
              })},
            ]);
          }}/>
          <Action variant="link" text="Retry" disabled={busy} onPress={() => { if (unsent[0]) { fail(""); deliverText(unsent[0]); } }} />
        </View>
      )}
      {pending > 0 && <GroupTyping kira />}
      {urgent && (
        <Field
          title="Urgent update · venue (optional)"
          value={venue}
          maxLength={180}
          onChangeText={(v) => {
            changed();
            place(v);
          }}
        />
      )}
      {tag !== undefined && roster && (suggestKira || suggestAll || !!members.length) && (
        <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="always" style={{ maxHeight:210, backgroundColor:t.surface, borderRadius:18 }}
          contentContainerStyle={{paddingHorizontal:13, paddingVertical:4}}>
          {suggestAll && <Pressable disabled={busy} accessibilityRole="button" accessibilityLabel="Mention everyone" style={{...row,minHeight:44}} onPress={()=>mention("all")}>
            <Ionicons name="people-outline" size={23} color={clay}/><Text style={label}>@all</Text><Text style={sub}>Everyone in this group</Text>
          </Pressable>}
          {suggestKira && (
            <Pressable
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Mention Kira"
              style={{ ...row, minHeight: 40 }}
              onPress={() => mention("Kira")}
            >
              <GroupKiraAvatar/>
              <Text style={label}>@Kira</Text>
              <Text style={sub}>AI tutor</Text>
            </Pressable>
          )}
          {members.map((m) => (
            <Pressable
              key={m.user_id}
              disabled={busy}
              accessibilityRole="button"
              style={{ ...row, minHeight: 40 }}
              onPress={() => mention(m.username)}
            >
              <ProfileAvatar size={24} name={m.display_name} imageUrl={m.avatar_url} />
              <Text style={label}>@{m.username}</Text>
              <Text style={{ ...sub, flex: 1 }} numberOfLines={1}>
                {m.display_name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
      {kira && (
        <Text style={sub}>
          Sending shares this question, quoted message and picture with Kira. The answer appears here and uses
          your Kira allowance.
        </Text>
      )}
      {reply && (
        <ReplyCard author={"Replying to " + reply.display_name} body={reply.body}
          mediaId={reply.quoteCommentId ? null : reply.media_id} mime={reply.content_type}
          publicFile={reply.public_media} local={reply.localAttachment}
          disabled={busy} clear={clear} />
      )}
      {file && (
        <View style={{ ...row, paddingLeft: 7 }}>
          {file.mimeType.startsWith("image/") ? (
            <Image source={{ uri: file.uri }} style={{ width: 46, height: 46, borderRadius: 8 }} />
          ) : (
            <Ionicons name={file.mimeType.startsWith("video/") ? "videocam-outline" : "document-text-outline"} color={clay} size={23} />
          )}
          <Text numberOfLines={1} style={{ ...copy, flex: 1 }}>
            {file.name}
          </Text>
          <Action
            variant="link"
            icon="close"
            hint="Remove attachment"
            disabled={busy}
            onPress={() => {
              attach(undefined);
              changed();
            }}
          />
        </View>
      )}
      <View style={{ ...row, gap: 7, alignItems: "flex-end" }}>
        <View
          style={{
            ...row,
            gap: 0,
            flex: 1,
            borderRadius: 23,
            borderWidth: 0,
            borderColor: line,
            backgroundColor: "transparent",
            alignItems: "flex-end",
          }}
        >
          {!recording && (
            <Action
              icon={tray ? "close" : "add"}
              variant="link"
              hint={tray ? "Close tools" : "Attach, create a poll or ask a question"}
              disabled={busy}
              onPress={() => {
                Keyboard.dismiss();
                show(!tray);
              }}
            />
          )}
          {!recording && (
            <TextInput
              ref={input}
              selectionColor="#70ADFF"
              editable={!busy}
              {...(Platform.OS === "web" || !tags.length ? {value:text} : {
                children: <Text style={{fontFamily:t.font.body,color:t.text}}>{mentionSpans(text,tags).map((part,index) =>
                  part.bold ? <Text key={index} style={{fontFamily:t.font.bold,color:clay}}>{part.text}</Text> : part.text
                )}</Text>,
              })}
              onSelectionChange={(e) => move(e.nativeEvent.selection.end)}
              onFocus={() => show(false)}
              onChangeText={(v) => {
                changed();
                type(v);
                onTyping(v);
                move(v.length);
              }}
              submitBehavior="newline"
              onContentSizeChange={(e) => resize(inputHeight(e.nativeEvent.contentSize.height))}
              scrollEnabled={!!text && height >= 132}
              multiline
              maxLength={3000}
              accessibilityLabel="Message"
              placeholder={
                reply?.kind === "question"
                  ? "Your answer"
                  : reply?.quoteCommentId
                    ? "Add an announcement"
                    : reply
                      ? "Reply"
                      : info
                        ? "Announcement"
                        : "Message"
              }
              placeholderTextColor={muted}
              style={{
                ...copy,
                flex: 1,
                minHeight: 44,
                height: text ? height : 44,
                maxHeight: 132,
                textAlignVertical: "top",
                paddingVertical: 11,
                paddingHorizontal: 15,
                borderRadius: 22,
                backgroundColor: t.surface,
                fontSize: 15, lineHeight: 21,
              }}
            />
          )}
          {!recording && !text && !file && (
            <Action
              icon="camera-outline"
              variant="link"
              hint="Take a photo"
              disabled={busy}
              onPress={() => void run(() => pick("camera"))}
            />
          )}
          {!text && !file && !form && !urgent && (
            <MessageVoice
              compact
              disabled={busy}
              onActiveChange={record}
              onReady={async (mediaId, _, recording) => {
                // An uncertain delivery can be retried with the same ID. Discarding
                // that recording and making a new one must never reuse its ID.
                const requestId = recording.localId;
                if (!user) throw Error("Sign in again to send your recording.");
                const optimistic: CirclePost = {
                  id: requestId, request_id: requestId, sending: true, body: "",
                  author: user.id, display_name: profile?.display_name || "You", admin: info,
                  created_at: new Date().toISOString(), original_name: "Voice note", media_id: mediaId,
                  content_type: Platform.OS === "web" ? "audio/webm" : "audio/mp4",
                  localAttachment: recording.uri,
                  ...(reply ? { reply_to: reply.id, reply_body: reply.body, reply_author: reply.display_name,
        ...(reply.media_id && !reply.quoteCommentId ? {reply_media_id:reply.media_id, reply_media_type:reply.content_type ?? "",
          reply_media_kind:reply.public_media ? "post" : "message"} : {}) } : {}),
                };
                preview(optimistic, requestId);
                try {
                  const result = await groupAction<{ id?: string; post?: { id: string } }>(base, "/posts", {
                    requestId,
                    body: "",
                    mediaId,
                    replyTo: reply?.id,
                    quoteCommentId: reply?.quoteCommentId,
                  });
                  const postId = confirmedGroupPost(result);
                  keep(items => items.filter(item => item.requestId !== requestId));
      preview({ ...optimistic, id: postId, sending: false }, requestId);
                } catch (error) {
                  preview(undefined, requestId);
                  throw error;
                }
                clear();
                changed();
                void sent();
              }}
            />
          )}
        </View>
        {(!!text || !!file || !!form || urgent) && (
          <Action icon="send" hint="Send" disabled={disabled} onPress={() => void (file || form ? run(send) : send())} />
        )}
      </View>
      {tray && !recording && (
        <ScrollView
          style={{ maxHeight: 295 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            ...row,
            justifyContent: "space-around",
            gap: 3,
            paddingVertical: 10,
            flexWrap: "wrap",
          }}
        >
          <View style={{ width: "100%", paddingBottom: 12 }}>
            <ReactionTray
              onSticker={(value) => {
                changed();
                type((text.trim() ? text.trimEnd() + " " : "") + value);
                show(false);
              }}
              onGif={(name) => {
                void run(async () => {
                  const asset = localGif(name);
                  changed();
                  attach({ ...asset, revision: getDeviceCacheRevision() });
                  show(false);
                });
              }}
              chooseGif={() => void run(() => pick("gif"))}
            />
          </View>
          {actions.map(([icon, name, onPress]) => (
            <Pressable
              key={name}
              accessibilityLabel={name}
              onPress={onPress}
              accessibilityRole="button"
              disabled={busy}
              style={{ gap: 6, alignItems: "center", minWidth: 48, minHeight: 50 }}
            >
              <View style={{ padding: 10, borderRadius: 15, backgroundColor: pale }}>
                <Ionicons name={icon} size={22} color={clay} />
              </View>
              <Text style={sub}>{name}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
      {form && (
        <CirclePanel
          title={form === "poll" ? "Create poll" : form==="quiz"?"Create quiz":"Open question"}
          busy={busy}
          close={() => {
            open(undefined);
            changed();
          }}
        >
          {group.quiz_enabled && form !== "poll" && <View style={{...row,gap:6}}>
            <Action disabled={busy} variant={form==="quiz"?"soft":"link"} text="Multiple choice" icon="list-outline"
              onPress={()=>{open("quiz");changed();}}/>
            <Action disabled={busy} variant={form==="question"?"soft":"link"} text="Open answer"
              onPress={()=>{open("question");changed();}}/>
          </View>}
          <Field
            title="Question"
            autoFocus
            editable={!busy}
            multiline
            maxLength={3000}
            value={text}
            placeholder="What would you like to ask?"
            onChangeText={(v) => {
              changed();
              type(v);
            }}
          />
          {balloting ? (
            <>
              <ChoiceFields options={options} quiz={form==="quiz"} correct={correct} busy={busy}
                change={(next,chosen)=>{setOptions(next);mark(chosen);changed();}}/>
              {!unique && <Hint>Each option needs different text.</Hint>}
            </>
          ) : (
            <>
              <Field
                title={info ? "Answer" : "Answer · optional"}
                editable={!busy}
                multiline
                maxLength={3000}
                value={answer}
                onChangeText={(v) => {
                  changed();
                  explain(v);
                }}
              />
              <Text style={sub}>
                {info
                  ? "Members tap to reveal your answer. Only you can post."
                  : "Members can reply with answers. Add your own for them to reveal."}
              </Text>
            </>
          )}
          {file && <Text style={sub}>Includes {file.name}</Text>}
          {status}
          <Action
            text={form === "poll" ? "Send poll" : form==="quiz"?"Send quiz":"Send question"}
            icon="send"
            disabled={disabled}
            onPress={() => void run(send)}
          />
        </CirclePanel>
      )}
    </View>
  );
}
