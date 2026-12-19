import { BlurTargetView } from "expo-blur";
import { ReactionPeople } from "./reaction-people";
import { useEffect, useCallback, useMemo, useRef, useState } from "react";
import {
  AppState,
  Keyboard,
  View,
  Text,
  TextInput,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Image,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { randomUUID } from "expo-crypto";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { api, ApiError, currentApiUrl } from "@/src/lib/api";
import { groupAction } from "@/src/lib/group-thread";
import { pickAndUpload, type UploadedFile } from "@/src/lib/uploads";
import { useAuth } from "@/src/auth/auth-context";
import { KeyboardModal } from "./keyboard-viewport";
import { Action, Hint, row, useCampus } from "./campus-ui";
import { ProfileAvatar } from "./profile-avatar";
import { RelativeTime } from "./relative-time";
import { SwipeReply } from "./group-gestures";
import { GroupMessageActions } from "./group-message-actions";
import { ChatEditor } from "./chat-surface";
import { LinkPreview } from "./link-preview";
import { StudyAnswer } from "./study-answer";
import { inputHeight, reconcileRows } from "@/src/lib/chat-layout";
import { ListSkeleton } from "./skeleton";
import type { CirclePost } from "./circle-content";

type Comment = {
  id: string;
  body: string;
  author_user_id: string;
  display_name: string;
  avatar_url?: string | null | undefined;
  media_id?: string | null;
  created_at: string;
  edited_at?: string | null;
  reactions?: Record<string, number> | null;
  my_reaction?: string | null;
  parent_id?: string | null;
  parent_body?: string | null;
  parent_name?: string | null;
};

export function CommunityComments({
  base,
  post,
  legacy,
  admin,
  onClose,
  onUpdated,
  onQuote,
}: {
  base: string;
  post: CirclePost;
  legacy: boolean;
  admin: boolean;
  onClose: () => void;
  onUpdated: () => void;
  onQuote: (comment: Comment) => void;
}) {
  const { t, label, sub, copy, clay, line, pale, muted, d } = useCampus();
  const { user, profile } = useAuth();
  const path = base + "/posts/" + post.id + "/discussion";
  const [comments, set] = useState<Comment[]>(),
    [more, history] = useState(false),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const [text, type] = useState(""),
    [parent, reply] = useState<Comment>(),
    [photo, attach] = useState<UploadedFile>(),
    [deleting, confirm] = useState<Comment>();
  const blur=useRef<View>(null);
  const [reactors, people]=useState<string>();
  const [held, hold] = useState<{ id: string; pageY: number }>();
  const [editing, edit] = useState<Comment>();
  const [height, resize] = useState(44);
  const selected = held && comments?.find((comment) => comment.id === held.id);
  const [sending, preview] = useState<Comment>();
  const input = useRef<TextInput>(null),
    list = useRef<FlatList<Comment>>(null),
    version = useRef(0),
    key = useRef(randomUUID()),
    reading = useRef(false),
    mutating = useRef(false);
  const load = useCallback(
    async (before?: string) => {
      const turn = ++version.current;
      reading.current = true;
      try {
        const { comments: next } = await api<{ comments: Comment[] }>(
          path + (before ? "?before=" + before : ""),
          { cache: "no-store" },
        );
        if (turn !== version.current) return;
        if (turn === 1 || before || next.length < 60) history(next.length === 60);
        set((old) => {
          if (!old) return next;
          if (before) return [...new Map([...next, ...old].map((c) => [c.id, c])).values()];
          const start = old.findIndex((c) => c.id === next[0]?.id);
          return reconcileRows(old, start > 0 && next.length === 60 ? [...old.slice(0, start), ...next] : next);
        });
        preview((p) => (p && next.some((c) => c.id === p.id) ? undefined : p));
      } catch (e) {
        if (turn !== version.current) return;
        if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
          set([]);
          hold(undefined);
          edit(undefined);
        }
        fail(e instanceof Error ? e.message : "Comments unavailable. Try again.");
      } finally {
        if (turn === version.current) reading.current = false;
      }
    },
    [path],
  );
  useEffect(() => {
    void load();
    const interval = setInterval(() => {
      if (!reading.current && !mutating.current && AppState.currentState === "active") void load();
    }, 3000);
    return () => {
      clearInterval(interval);
      version.current++;
    };
  }, [load]);
  function changed() {
    key.current = randomUUID();
    fail("");
  }
  function respond(c: Comment) {
    if (busy) return;
    changed();
    reply(c);
    input.current?.focus();
  }
  async function act(fn: () => Promise<void>) {
    if (mutating.current) return;
    mutating.current = true;
    wait(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Could not save. Try again.");
    } finally {
      wait(false);
      mutating.current = false;
    }
  }
  const ready = !!user && !busy && !!(text.trim() || photo);
  async function send() {
    if (!ready || !user) return;
    const optimistic: Comment = {
      id: key.current,
      body: text.trim(),
      display_name: profile?.display_name || "You",
      author_user_id: user.id,
      avatar_url: profile?.profile_image_url,
      created_at: new Date().toISOString(),
      ...(photo ? { media_id: photo.id } : {}),
      ...(parent ? { parent_id: parent.id, parent_name: parent.display_name, parent_body: parent.body } : {}),
    };
    preview(optimistic);
    list.current?.scrollToOffset({ offset: 0, animated: false });
    try {
      const r = await groupAction<{ id: string }>(path, "", {
        body: optimistic.body,
        parentId: parent?.id,
        mediaId: photo?.id,
        requestId: key.current,
      });
      preview(undefined);
      set((old) => [...(old || []).filter((c) => c.id !== r.id), { ...optimistic, id: r.id }]);
      type("");
      reply(undefined);
      attach(undefined);
      changed();
      void load();
      onUpdated();
    } catch (e) {
      preview(undefined);
      throw e;
    }
  }
  const rows = useMemo(() => {
    const visible = comments?.slice().reverse() || [];
    if (sending) visible.unshift(sending);
    return visible;
  }, [comments, sending]);
  return (
    <KeyboardModal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => {
        if (!busy) onClose();
      }}
    >
      <SafeAreaView style={{ flex: 1, backgroundColor: t.canvas }}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={{ flex: 1, width: "100%", maxWidth: 620, alignSelf: "center" }}
        >
          <BlurTargetView style={{flex:1}} ref={blur}>
          <View style={{ ...row, paddingHorizontal: 8, paddingVertical: 6 }}>
            <Action
              icon="arrow-back"
              hint="Back to announcements"
              variant="link"
              onPress={onClose}
              disabled={busy}
            />
            <Text
              accessibilityRole="header"
              style={{ ...label, fontFamily: t.font.displayStrong, fontSize: 19, flex: 1 }}
            >
              Comments
            </Text>
          </View>
          <View style={{ ...row, paddingHorizontal: 18, paddingVertical: 12, backgroundColor: pale }}>
            <ProfileAvatar name={post.display_name} imageUrl={post.avatar} size={33} />
            <View style={{ flex: 1 }}>
              <Text style={{ ...label, color: clay }} numberOfLines={1}>
                {post.display_name}
              </Text>
              <Text style={copy} numberOfLines={2}>
                {post.body || post.original_name || "Announcement"}
              </Text>
            </View>
          </View>
          <FlatList
            ref={list}
            inverted
            data={rows}
            maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 60 }}
            keyExtractor={(c) => c.id}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              !comments ? (
                <ListSkeleton count={3} />
              ) : (
                <Text style={{ ...sub, textAlign: "center", padding: 24 }}>Be the first to comment.</Text>
              )
            }
            ListFooterComponent={
              more ? (
                <Action variant="link" text="Earlier comments" onPress={() => void load(comments?.[0]?.id)} />
              ) : null
            }
            renderItem={({ item: c }) => (
              <SwipeReply disabled={busy} onReply={() => respond(c)}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={"Actions for " + c.display_name + "’s comment"}
                  disabled={busy || c.id === sending?.id}
                  delayLongPress={300}
                  onLongPress={(event) => {
                    Keyboard.dismiss();
                    hold({ id: c.id, pageY: event.nativeEvent.pageY });
                  }}
                  style={{
                    ...row,
                    alignItems: "flex-start",
                    marginHorizontal: 17,
                    marginLeft: c.parent_id ? 42 : 17,
                    paddingVertical: 12,
                    borderBottomColor: line,
                    borderBottomWidth: 0.5,
                  }}
                >
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={"View " + c.display_name}
                    onPress={() => {
                      onClose();
                      router.push({ pathname: "/student-profile", params: { id: c.author_user_id } });
                    }}
                  >
                    <ProfileAvatar name={c.display_name} imageUrl={c.avatar_url} size={31} />
                  </Pressable>
                  <View style={{ flex: 1, gap: 5 }}>
                    <View style={{ ...row, gap: 7 }}>
                      <Text style={{ ...label, flexShrink: 1 }} numberOfLines={1}>
                        {c.display_name}
                      </Text>
                      {c.edited_at && <Text style={sub}>Edited</Text>}
                      <RelativeTime value={c.created_at} style={{ ...sub, fontSize: 11 }} />
                      {(admin || c.author_user_id === user?.id) && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Delete comment"
                          disabled={busy}
                          onPress={() => confirm(c)}
                          hitSlop={10}
                          style={{ marginLeft: "auto", paddingHorizontal: 5 }}
                        >
                          <Ionicons name="trash-outline" size={16} color={muted} />
                        </Pressable>
                      )}
                    </View>
                    {!!c.parent_name && (
                      <View style={{ borderLeftWidth: 2, borderLeftColor: clay, paddingLeft: 9 }}>
                        <Text numberOfLines={1} style={{ ...sub, fontFamily: t.font.semibold, color: clay }}>
                          {c.parent_name}
                        </Text>
                        <Text numberOfLines={2} style={sub}>
                          {c.parent_body || "Photo"}
                        </Text>
                      </View>
                    )}
                    {!!c.body && (
                      <View style={{ gap: 5 }}>
                        <StudyAnswer value={c.body} compact />
                        <LinkPreview text={c.body} mine={false} />
                      </View>
                    )}
                    {!!c.media_id && (
                      <Image
                        source={{ uri: currentApiUrl() + "/v1/media/" + c.media_id }}
                        style={{ width: "100%", aspectRatio: 1.65, borderRadius: 10 }}
                      />
                    )}
                    {!!c.reactions && (
                      <View style={{ ...row, flexWrap: "wrap" }}>
                        {Object.entries(c.reactions).map(([emoji, count]) => (
                          <Pressable
                            key={emoji}
                            accessibilityRole="button"
                            accessibilityLabel={emoji + " · " + count + " reactions"}
                            onPress={()=>people(c.id)}
                            onLongPress={(event) => {
                              Keyboard.dismiss();
                              hold({ id: c.id, pageY: event.nativeEvent.pageY });
                            }}
                            style={{
                              backgroundColor: c.my_reaction === emoji ? pale : t.surface,
                              borderRadius: 14,
                              borderColor: line,
                              borderWidth: 1,
                              paddingVertical: 4,
                              paddingHorizontal: 9,
                            }}
                          >
                            <Text style={sub}>
                              {emoji} {count}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    )}
                    <View style={row}>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => respond(c)}
                        style={{ ...row, minHeight: 34, gap: 5 }}
                      >
                        <Ionicons name="return-down-back-outline" size={15} color={muted} />
                        <Text style={sub}>Reply</Text>
                      </Pressable>
                      {admin && (
                        <Pressable
                          accessibilityRole="button"
                          disabled={busy}
                          onPress={() => onQuote(c)}
                          style={{ ...row, minHeight: 34, gap: 5 }}
                        >
                          <Ionicons name="repeat-outline" size={15} color={clay} />
                          <Text style={{ ...sub, color: clay }}>Quote and post</Text>
                        </Pressable>
                      )}
                    </View>
                  </View>
                </Pressable>
              </SwipeReply>
            )}
          />
          {!!error && (
            <Hint
              retry={() => {
                fail("");
                void load();
              }}
            >
              {error}
            </Hint>
          )}
          {deleting ? (
            <View style={{ padding: 16, gap: 5 }}>
              <Text style={label}>Delete this comment?</Text>
              <Text style={sub} numberOfLines={2}>
                {deleting.body || "Photo"}
              </Text>
              <View style={row}>
                <Action variant="link" text="Keep" disabled={busy} onPress={() => confirm(undefined)} />
                <Action
                  text="Delete"
                  disabled={busy}
                  onPress={() =>
                    void act(async () => {
                      await groupAction(path, "/" + deleting.id, {}, "DELETE");
                      set((old) => old?.filter((c) => c.id !== deleting.id));
                      if (parent?.id === deleting.id) reply(undefined);
                      confirm(undefined);
                      void load();
                      onUpdated();
                    })
                  }
                />
              </View>
            </View>
          ) : (
            <View
              style={{
                padding: 10,
                borderTopColor: line,
                borderTopWidth: 1,
                gap: 6,
                backgroundColor: t.surface,
              }}
            >
              {parent && (
                <View style={{ ...row, paddingLeft: 10, backgroundColor: pale, borderRadius: 11 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ ...sub, color: clay }} numberOfLines={1}>
                      Replying to {parent.display_name}
                    </Text>
                    <Text style={sub} numberOfLines={1}>
                      {parent.body || "Photo"}
                    </Text>
                  </View>
                  <Action
                    icon="close"
                    hint="Cancel reply"
                    variant="link"
                    disabled={busy}
                    onPress={() => {
                      changed();
                      reply(undefined);
                    }}
                  />
                </View>
              )}
              {photo && (
                <View style={row}>
                  <Image source={{ uri: photo.url }} style={{ width: 58, height: 58, borderRadius: 10 }} />
                  <Action
                    variant="link"
                    text="Remove photo"
                    disabled={busy}
                    onPress={() => {
                      changed();
                      attach(undefined);
                    }}
                  />
                </View>
              )}
              <View style={{ ...row, gap: 6 }}>
                {legacy && (
                  <Action
                    variant="link"
                    hint="Attach photo"
                    icon="image-outline"
                    disabled={busy}
                    onPress={() =>
                      void act(async () => {
                        const image = await pickAndUpload("post");
                        if (image) {
                          changed();
                          attach(image);
                        }
                      })
                    }
                  />
                )}
                <TextInput
                  ref={input}
                  placeholder={parent ? "Write a reply" : "Add a comment"}
                  accessibilityLabel={parent ? "Reply" : "Comment"}
                  placeholderTextColor={muted}
                  value={text}
                  editable={!busy}
                  onChangeText={(v) => {
                    changed();
                    type(v);
                  }}
                  multiline
                  scrollEnabled={!!text && height >= 132}
                  submitBehavior="newline"
                  onContentSizeChange={(event) => resize(inputHeight(event.nativeEvent.contentSize.height))}
                  maxLength={2000}
                  style={{
                    ...copy,
                    backgroundColor: d ? t.canvas : t.surfaceMuted,
                    paddingHorizontal: 15,
                    paddingVertical: 10,
                    minHeight: 44,
                    height: text ? height : 44,
                    textAlignVertical: "top",
                    borderRadius: 22,
                    flex: 1,
                  }}
                />
                <Action icon="arrow-up" hint="Send comment" disabled={!ready} onPress={() => void act(send)} />
              </View>
            </View>
          )}
          </BlurTargetView>
          {reactors && <ReactionPeople key={reactors} path={path+"/"+reactors+"/reactions"} close={()=>people(undefined)}/>}
          {selected && held && (
            <GroupMessageActions
              key={selected.id}
              post={{ ...selected, public_media:true }}
              blurTarget={blur}
              mine={selected.author_user_id === user?.id}
              pageY={held.pageY}
              busy={busy}
              close={() => hold(undefined)}
              edit={() => edit(selected)}
              react={(emoji) =>
                void act(async () => {
                  await groupAction(path, "/" + selected.id + "/reaction", { emoji }, "PUT");
                  await load();
                })
              }
              actions={[
                { key: "reply", label: "Reply", icon: "arrow-undo-outline", action: () => respond(selected) },
                ...(admin
                  ? [
                      {
                        key: "quote",
                        label: "Quote and post",
                        icon: "repeat-outline" as const,
                        action: () => onQuote(selected),
                      },
                    ]
                  : []),
                ...(admin || selected.author_user_id === user?.id
                  ? [
                      {
                        key: "remove",
                        label: "Delete comment",
                        icon: "trash-outline" as const,
                        danger: true,
                        action: () => confirm(selected),
                      },
                    ]
                  : []),
              ]}
            />
          )}
          {editing && (
            <ChatEditor
              key={editing.id}
              body={editing.body}
              createdAt={editing.created_at}
              limit={2000}
              cancel={() => edit(undefined)}
              save={async (body) => {
                const receipt = await groupAction<{ id: string; body: string; edited_at: string }>(
                  path,
                  "/" + editing.id,
                  { body },
                  "PATCH",
                );
                set((rows) => rows?.map((c) => (c.id === receipt.id ? { ...c, ...receipt } : c)));
                void load();
                onUpdated();
              }}
            />
          )}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </KeyboardModal>
  );
}
