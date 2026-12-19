import { prepareChatMedia } from "@/src/lib/chat-media-editor";
import { GroupTyping, GroupKiraAvatar } from "./group-gestures";
import { ReactionTray, localGif } from "./direct-reactions";
import { MessageVoice } from "./message-voice";
import { confirmedGroupPost, inputHeight } from "@/src/lib/chat-layout";
import * as ImagePicker from "expo-image-picker";
import { groupBase, tagAtCursor, insertTag, mentionsKira } from "@/src/lib/group-study";
import { groupAction, getMembers, type Member } from "@/src/lib/group-thread";
import { ProfileAvatar } from "./profile-avatar";
import { useToast } from "./toast";
import { useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Image, Pressable, Keyboard, ScrollView, Platform } from "react-native";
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
  preview,
}: {
  group: CircleGroup;
  reply: CirclePost | undefined;
  clear: () => void;
  sent: () => Promise<void>;
  hidden: boolean;
  onTyping: (text: string) => void;
  preview: (post: CirclePost | undefined, requestId: string) => void;
}) {
  const [text, type] = useState(""),
    [height, resize] = useState(44),
    [recording, record] = useState(false),
    [tray, show] = useState(false),
    [form, open] = useState<"poll" | "question">(),
    [options, setOptions] = useState(["", ""]),
    [answer, explain] = useState("");
  const [file, attach] = useState<Staged>(),
    [progress, update] = useState(0);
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
    [members, setMembers] = useState<Member[]>([]),
    [pending, queue] = useState(0),
    [urgent, priority] = useState(false),
    [venue, place] = useState("");
  const toast = useToast(),
    latest = useRef(sent),
    live = useRef(true);
  latest.current = sent;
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
  useEffect(() => {
    setMembers([]);
    if (tag === undefined) return;
    let active = true;
    const timer = setTimeout(
      () =>
        void getMembers(base, tag)
          .then((result) => {
            if (active)
              setMembers(
                result.members
                  .filter((m) => m.username && !["kira","all"].includes(m.username.toLowerCase()) && m.user_id !== user?.id)
                  .slice(0, 3),
              );
          })
          .catch(() => {
            if (active) fail("Member search failed. You can still send a message.");
          }),
      180,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [base, tag, user?.id, fail]);
  function mention(username: string) {
    const next = insertTag(text, cursor, username);
    changed();
    type(next);
    move(next.length);
    input.current?.focus();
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
  const unique = new Set(choices.map((v) => v.toLowerCase())).size === choices.length;
  const disabled =
    busy ||
    (!text.trim() && (!file || !!form)) ||
    (form === "poll" && (choices.length < 2 || !unique)) ||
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
  async function send() {
    if (disabled || !user || sending.current) return;
    sending.current = true;
    const requestId = key.current;
    const optimistic: CirclePost = {
      id: requestId,
      request_id: requestId,
      sending: true,
      author: user.id,
      display_name: profile?.display_name || "You",
      avatar: profile?.profile_image_url || undefined,
      admin: info,
      body: text.trim(),
      created_at: new Date().toISOString(),
      ...(file ? {
        localAttachment: file.uri, content_type: file.mimeType, original_name: file.name,
        ...(file.size ? { size_bytes: file.size } : {}),
      } : {}),
      ...(reply ? { reply_to: reply.id, reply_body: reply.body, reply_author: reply.display_name } : {}),
    };
    preview(optimistic, requestId);
    show(false);
    onTyping("");
    try {
      let mediaId = file?.mediaId;
      if (file) {
        if (file.revision !== getDeviceCacheRevision())
          throw Error("Your session changed. Attach the file again.");
        if (!mediaId) {
          update(0);
          mediaId = await uploadMessageFile(user.id, file, update);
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
              pollOptions: form === "poll" ? choices : [],
              urgent,
              venue: urgent && venue.trim() ? venue.trim() : undefined,
            }
          : form
            ? { kind: form, ...(form === "poll" ? { options: choices } : {}) }
            : {}),
        ...(form === "question" && answer.trim() ? { answer: answer.trim() } : {}),
      });
      const postId = confirmedGroupPost(result);
      preview({ ...optimistic, ...(mediaId ? { media_id: mediaId } : {}), id: postId, sending: false }, requestId);
      if (kira && postId && live.current) void answerInGroup(postId);
      priority(false);
      place("");
      type("");
      move(0);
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
        open("question");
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
  const status =
    busy && file && !file.mediaId ? (
      <Text accessibilityLiveRegion="polite" style={{ ...sub, textAlign: "center" }}>
        {"Uploading · " + Math.round(progress * 100) + "%"}
      </Text>
    ) : error ? (
      <Hint>{error}</Hint>
    ) : null;
  return (
    <View
      style={{
        display: hidden ? "none" : "flex",
        paddingHorizontal: 10,
        paddingVertical: 5,
        gap: 6,
        backgroundColor: t.canvas,
        borderTopWidth: 1,
        borderColor: line,
      }}
    >
      {!form && status}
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
      {tag !== undefined && (suggestKira || suggestAll || !!members.length) && (
        <View style={{ backgroundColor: t.surface, borderRadius: 14, paddingHorizontal: 10 }}>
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
        </View>
      )}
      {kira && (
        <Text style={sub}>
          Sending shares this question, quoted message and picture with Kira. The answer appears here and uses
          your Kira allowance.
        </Text>
      )}
      {reply && (
        <View
          style={{
            ...row,
            paddingLeft: 10,
            backgroundColor: pale,
            borderLeftColor: clay,
            borderLeftWidth: 3,
            borderRadius: 9,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ ...label, color: clay }} numberOfLines={1}>
              {reply.display_name}
            </Text>
            <Text style={sub} numberOfLines={1}>
              {reply.body || reply.original_name || "Attachment"}
            </Text>
          </View>
          <Action icon="close" variant="link" hint="Cancel reply" disabled={busy} onPress={clear} />
        </View>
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
            borderWidth: recording ? 0 : 1,
            borderColor: line,
            backgroundColor: recording ? "transparent" : t.surface,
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
              editable={!busy}
              value={text}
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
                paddingRight: 10,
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
                  ...(reply ? { reply_to: reply.id, reply_body: reply.body, reply_author: reply.display_name } : {}),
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
          <Action icon="send" hint="Send" disabled={disabled} onPress={() => void run(send)} />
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
          title={form === "poll" ? "Create poll" : "Question & answer"}
          busy={busy}
          close={() => {
            open(undefined);
            changed();
          }}
        >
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
          {form === "poll" ? (
            <>
              <Text style={sub}>Add 2 to 6 choices. Each member can choose one or change their vote.</Text>
              {options.map((value, i) => (
                <View style={row} key={i}>
                  <View style={{ flex: 1 }}>
                    <Field
                      title={"Choice " + (i + 1)}
                      editable={!busy}
                      value={value}
                      onChangeText={(v) => {
                        changed();
                        setOptions(options.map((entry, j) => (i === j ? v : entry)));
                      }}
                    />
                  </View>
                  {i > 1 && (
                    <Action
                      variant="link"
                      disabled={busy}
                      icon="remove-circle-outline"
                      hint={"Remove choice " + (i + 1)}
                      onPress={() => {
                        changed();
                        setOptions(options.filter((_, j) => j !== i));
                      }}
                    />
                  )}
                </View>
              ))}
              {options.length < 6 && (
                <Action
                  text="Add choice"
                  disabled={busy}
                  variant="soft"
                  icon="add"
                  onPress={() => setOptions([...options, ""])}
                />
              )}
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
            text={form === "poll" ? "Send poll" : "Send question"}
            icon="send"
            disabled={disabled}
            onPress={() => void run(send)}
          />
        </CirclePanel>
      )}
    </View>
  );
}
