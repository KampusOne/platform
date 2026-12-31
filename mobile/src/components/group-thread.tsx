import {useKeyboardViewport} from "./keyboard-viewport";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  BackHandler,
  FlatList,
  Keyboard,
  Pressable,
  View,
  Text,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { BlurTargetView } from "expo-blur";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useAuth } from "@/src/auth/auth-context";
import { shareContent, shareItem } from "@/src/lib/share-content";
import { sharedLink, validSharedId } from "@/src/lib/shared-links";
import { Action, Hint, useAction, useCampus, row } from "@/src/components/campus-ui";
import { GroupTyping, GroupSkeleton, ReactionMenu, ReducedGroupMotion } from "./group-gestures";
import { useGroupTyping } from "@/src/lib/group-typing";
import { ChatBackdrop, ChatEditor, Arrival } from "./chat-surface";
import { GroupMessageActions } from "./group-message-actions";
import { reconcileRows } from "@/src/lib/chat-layout";
import { VoiceCallAction } from "./voice-calls";
import { SkeletonBlock } from "./skeleton";
import { useToast } from "@/src/components/toast";
import { MessageDelete } from "./message-delete";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { groupPreviewId, removedText } from "@/src/lib/inbox-projection";
import { inboxPreview } from "@/src/lib/inbox-session";
import { useBulkSelection } from "@/src/components/bulk-selection";
import { HeaderMenu } from "@/src/components/header-menu";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { api, ApiError } from "@/src/lib/api";
import { normalizeAlarms, syncAlarms, type Alarm } from "@/src/lib/alarms";
import {
  CircleAvatar, GroupFile,
  CircleBubble,
  countLabel,
  dayLabel,
  groupKind,
  type CirclePost,
  type CircleData,
} from "@/src/components/circle-content";
import { CirclePanel, CircleDetails, EditCircle } from "@/src/components/circle-settings";
import { CircleComposer } from "@/src/components/circle-composer";
import { KeyboardScrollView } from "@/src/components/keyboard-viewport";

import { groupBase } from "@/src/lib/group-study";
import { groupAction, readThread } from "@/src/lib/group-thread";
import { CommunityRequestInbox } from "./community-requests";
import { Members, SharedFiles } from "./group-profile-tools";
import { PreviewScope } from "./group-previews";
import { pushSetupAvailability, registerPushDevice } from "@/src/lib/push-registration";
import { CommunityComments } from "./community-comments";

export function Thread({
  target,
  byInvite,
  legacy = false,
}: {
  target: string;
  byInvite: boolean;
  legacy?: boolean;
}) {
  const {keyboardVisible}=useKeyboardViewport();
  const { user } = useAuth(),
    { t, label, sub, ink, clay, line, pale, d } = useCampus(),
    toast = useToast(),
    reduced = useReducedMotionPreference();
  const { run, busy, status, fail } = useAction();
  const [data, set] = useState<CircleData>(),
    [error, report] = useState(""),
    [older, history] = useState(false),
    [loading, loadingMore] = useState(false);
  const [reply, quote] = useState<CirclePost>(),
    [thread, filter] = useState<CirclePost>(),
    [panel, show] = useState<"details" | "edit" | "reminder" | "members" | "files" | "requests">(),
    [away, jump] = useState(false);
  const {post: noticeId} = useLocalSearchParams<{post?:string}>();
  const [notice, present] = useState<CirclePost>();
  const displayed = useRef("");
  const blur = useRef<View>(null);
  const [menu, chooseMessage] = useState<{ id: string; pageY: number }>();
  const [editing, edit] = useState<CirclePost>();
  const [comments, openComments] = useState<CirclePost>();
  const [optimistic, preview] = useState<CirclePost[]>([]);
  const version = useRef(0),
    active = useRef(false),
    list = useRef<FlatList<CirclePost>>(null),
    known = useRef(""),
    reading = useRef(false);
  const scope = useRef<"me" | "everyone">("me");
  const g = data?.group,
    joined = g?.state === "joined",
    owner = !!user && (g?.owner === user.id || (legacy && !!g?.admin)),
    admin = owner || !!g?.admin,
    readonly = g?.kind === "info" && !admin;
  const posts = data?.posts ?? [],
    base = groupBase(g?.id || target, legacy),
    pending = (g?.pending_requests ?? 0) + (data?.requests.length ?? 0);
  const needsRefresh = useRef(false);
  const focusedMessage = menu && posts.find((item) => item.id === menu.id && !item.removed);
  const atBottom = useRef(true);
  const lastMessage = useRef("");
  const load = useCallback(
    async (before?: string, reset = false) => {
      if (!validSharedId(target)) {
        report("Invalid group link.");
        return;
      }
      const token = ++version.current;
      reading.current = true;
      loadingMore(!!before);
      try {
        const r = await readThread(known.current || target, legacy, {
          invite: !known.current && byInvite,
          knownMember: !!known.current,
          before,
          replies: thread?.id,
        });
        if (!active.current || token !== version.current) return;
        if (r.group.state === "joined") known.current = r.group.id;
        report("");
        const withdrawn = new Set(r.posts.filter(row => row.removed).map(row => row.id));
        if (withdrawn.size) {
          quote(prev => prev && withdrawn.has(prev.id) ? undefined : prev);
          edit(prev => prev && withdrawn.has(prev.id) ? undefined : prev);
          openComments(prev => prev && withdrawn.has(prev.id) ? undefined : prev);
          present(prev => prev && withdrawn.has(prev.id) ? undefined : prev);
          chooseMessage(prev => prev && withdrawn.has(prev.id) ? undefined : prev);
        }
        if (before || reset || r.posts.length < 60) history(r.posts.length === 60);
        set((prev) => {
          if (!prev || reset || r.group.state !== "joined") return r;
          if (before)
            return {
              ...r,
              events: Array.from(new Map([...(r.events ?? []), ...(prev.events ?? [])].map(e => [e.id,e])).values()),
              posts: Array.from(new Map([...r.posts, ...prev.posts].map((p) => [p.id, p])).values()),
            };
          // Refresh replaces the overlapping page so other people's deletions disappear.
          const start = prev.posts.findIndex((p) => p.id === r.posts[0]?.id);
          const posts = reconcileRows(
            prev.posts,
            start > 0 && r.posts.length === 60 ? [...prev.posts.slice(0, start), ...r.posts] : r.posts,
          );
          if (
            posts === prev.posts &&
            JSON.stringify(r.events) === JSON.stringify(prev.events) &&
            JSON.stringify(r.group) === JSON.stringify(prev.group) &&
            JSON.stringify(r.requests) === JSON.stringify(prev.requests)
          )
            return prev;
          return { ...r, posts };
        });
      } catch (e) {
        if (active.current && token === version.current) {
          if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
            set(undefined);
            show(undefined);
            openComments(undefined);
            chooseMessage(undefined);
            edit(undefined);
            preview([]);
          }
          report(e instanceof Error ? e.message : "Unable to load the conversation.");
        }
      } finally {
        if (token === version.current) {
          reading.current = false;
          loadingMore(false);
          if (needsRefresh.current && active.current) {
            needsRefresh.current = false;
            void load();
          }
        }
      }
    },
    [target, byInvite, thread, legacy],
  );
  const refresh = useCallback(() => {
    if (!active.current) return;
    if (reading.current) {
      needsRefresh.current = true;
      return;
    }
    void load();
  }, [load]);
  const { typing, onTyping } = useGroupTyping(g?.id || target, legacy, joined && !panel && !comments, refresh);
  const seen = useRef(new Set<string>());
  const markVisible = useRef((items: CirclePost[]) => {});
  markVisible.current = (items) => {
    if (
      !active.current ||
      !joined ||
      AppState.currentState !== "active" ||
      panel ||
      comments
    )
      return;
    const ids = items
      .filter((p) => !p.sending && !p.removed && !p.event && p.author !== user?.id && !seen.current.has(p.id))
      .map((p) => p.id)
      .slice(0, 60);
    if (!ids.length) return;
    ids.forEach((value) => seen.current.add(value));
    void groupAction(base, "/seen", { ids }).catch(() => ids.forEach((value) => seen.current.delete(value)));
  };
  useEffect(()=>{
    if (!joined || !noticeId || !validSharedId(noticeId) || displayed.current===noticeId) return;
    let current=true;
    const display = (post?:CirclePost)=>{
      if(!current) return;
      displayed.current=noticeId;
      if(!post) { toast("This message is no longer available.","info"); return; }
      present(post);
      markVisible.current([post]);
    };
    const found=posts.find(p=>p.id===noticeId);
    if (found) display(found);
    else void readThread(target,legacy,{post:noticeId,knownMember:true})
      .then(res=>display(res.posts.find(p=>p.id===noticeId)))
      .catch(()=>{if(current)toast("Couldn’t open this message. Try again.","error");});
    return ()=>{current=false;};
  },[joined,noticeId,target,legacy,posts,toast]);
  const viewability = useRef({ minimumViewTime: 500, viewAreaCoveragePercentThreshold: 35 }).current;
  const onVisible = useCallback(
    ({ viewableItems }: { viewableItems: { item: CirclePost }[] }) =>
      markVisible.current(viewableItems.map((v) => v.item)),
    [],
  );
  useFocusEffect(
    useCallback(() => {
      active.current = true;
      void load();
      const timer = setInterval(() => {
        if (!reading.current && AppState.currentState === "active") void load();
      }, 16000);
      return () => {
        active.current = false;
        version.current++;
        clearInterval(timer);
      };
    }, [load]),
  );
  const selectable = posts.filter(p => !p.removed);
  const selection = useBulkSelection(
    selectable.map((p) => p.id),
    async (ids) => {
      for (let i = 0; i < ids.length; i += 500) {
        const batch = ids.slice(i, i + 500);
        const revision = getDeviceCacheRevision();
        const result = await groupAction<{ deleted: number }>(base, "/delete", {
          ids: batch,
          scope: scope.current,
        });
        if (result.deleted !== batch.length) throw Error("Couldn’t confirm deletion. Refresh to check.");
        // A completed removal must reach the inbox even if the chat has unmounted.
        const last = posts.at(-1);
        if (!thread && g && last && batch.includes(last.id) && revision === getDeviceCacheRevision()) {
          const id = groupPreviewId(g.id,g.kind,legacy);
          const key = "delete:" + last.id;
          const prior = [...posts].reverse().find(p => !ids.includes(p.id));
          inboxPreview.stage(id,key,scope.current === "everyone" ? removedText : prior?.body || "",
            scope.current === "everyone" ? last.created_at : prior?.created_at ?? "");
          inboxPreview.settle(id,key);
        }
        set((current) =>
          current ? { ...current, posts: scope.current === "me" ? current.posts.filter((p) => !batch.includes(p.id)) :
              current.posts.map((p) => batch.includes(p.id) ?
                {id:p.id,created_at:p.created_at,author:p.author,display_name:"",removed:true,body:p.author!==user?.id?"This message was deleted by an admin":removedText} :
                p.reply_to && batch.includes(p.reply_to) ? withoutReplyMedia(p) : p) } : current,
        );
        if (reply && batch.includes(reply.id)) quote(undefined);
      }
      await load(undefined, true);
      toast("Messages deleted", "success");
    },
    "messages",
  );
  const selected = selectable.filter((p) => selection.checked.has(p.id)),
    one = selected.length === 1 ? selected[0] : undefined;
  const allowed = selected.length > 0 && (owner || selected.every((p) => p.author === user?.id));
  const current = selection.active;
  useEffect(() => {
    if (current) Keyboard.dismiss();
  }, [current]);
  const activeThread = useRef<string | undefined>(undefined);
  function switchThread(post?: CirclePost) {
    activeThread.current = post?.id;
    preview([]);
    filter(post);
    chooseMessage(undefined);
    edit(undefined);
    atBottom.current = true;
    lastMessage.current = "";
    quote(undefined);
    selection.cancel();
    jump(false);
    history(false);
    set((prev) => (prev ? { ...prev, posts: [] } : prev));
  }
  useFocusEffect(
    useCallback(() => {
      const handler = BackHandler.addEventListener("hardwareBackPress", () => {
        if (current) {
          selection.cancel();
          return true;
        }
        if (thread) {
          switchThread();
          return true;
        }
        if (reply) {
          quote(undefined);
          return true;
        }
        return false;
      });
      return () => handler.remove();
    }, [current, thread, reply, selection.cancel]),
  );
  const exit = () => (router.canGoBack() ? router.back() : router.replace("/communities"));
  function details() {
    Keyboard.dismiss();
    fail("");
    show("details");
  }
  function invite() {
    if (legacy && g) {
      show(undefined);
      void run(() => shareItem(g.kind === "study" ? "study-group" : "community", g.id, g.name));
      return;
    }
    if (!g?.invite) return;
    show(undefined);
    void run(() =>
      shareContent({
        title: g.name,
        message: "Join " + g.name + " on KampusOne",
        url: sharedLink("circle", g.invite!),
      }),
    );
  }
  function study() {
    if (g?.kind !== "study" || !joined) return;
    show(undefined);
    router.push({
      pathname: "/study-history",
      params: { id: g.id, name: g.name, circle: legacy ? "0" : "1" },
    });
  }
  function respond(p: CirclePost) {
    if (thread) switchThread();
    else selection.cancel();
    quote(p);
  }
  function askDelete(value: "me" | "everyone") {
    scope.current = value;
    selection.requestDelete();
  }
  function bottom() {
    atBottom.current = true;
    jump(false);
    list.current?.scrollToOffset({ offset: 0, animated: !reduced });
  }
  async function remind(minutes: number) {
    if (!g || !one) return;
    const time = new Date(Date.now() + minutes * 60000);
    await api("/v1/learning/alarms", {
      method: "POST",
      body: JSON.stringify({
        label: ("Study · " + g.name + " · " + (one.body || one.original_name || "Attachment"))
          .replace(/\s+/g, " ")
          .slice(0, 120),
        time: [time.getHours(), time.getMinutes()].map((value) => String(value).padStart(2, "0")).join(":"),
        firesAt: time.toISOString(),
        days: [],
        enabled: true,
        sound: "silent",
        vibration: true,
        snoozeMinutes: 5,
      }),
    });
    selection.cancel();
    show(undefined);
    const scheduled = await api<{ alarms: Alarm[] }>("/v1/learning/alarms", { cache: "no-store" })
      .then((r) => syncAlarms(normalizeAlarms(r.alarms), true))
      .catch(() => false);
    toast(
      scheduled ? "Study reminder set" : "Saved. Check permissions in Alarms to receive reminders.",
      scheduled ? "success" : "info",
      () => router.push("/alarms"),
    );
  }
  const moreIcon = <Ionicons name="ellipsis-vertical" size={21} color={ink} />;
  const actions = data ? (
    <CircleDetails
      data={data}
      busy={busy}
      owner={owner}
      manage={g && g.owner===user?.id ? change => void run(async()=>{
        await groupAction(base,"/ownership",change);
        show(undefined);
        if(change.action==="delete"){toast("Group deleted","success");exit();}
        else {toast("Ownership transferred","success"); await load(undefined,true);}
      }) : undefined}
      invite={invite}
      study={study}
      files={() => show("files")}
      members={() => show("members")}
      inbox={() => show("requests")}
      notifications={(enabled) =>
        void run(async () => {
          await groupAction(base, "/notifications", { enabled }, legacy ? "PATCH" : "POST");
          await load();
          if (enabled && user?.id && pushSetupAvailability().available) await registerPushDevice(user.id, true);
        })
      }
      edit={() => show("edit")}
      join={() =>
        void run(async () => {
          await groupAction(
            base,
            "/join",
            legacy && g?.kind === "info"
              ? { profileOnly: true, guidelinesVersion: g.guidelines_version, guidelinesAccepted: true }
              : byInvite
                ? { invite: target }
                : {},
          );
          await load(undefined, true);
        })
      }
      leave={() =>
        void run(async () => {
          await groupAction(base, legacy ? "/join" : "/leave", {}, legacy ? "DELETE" : "POST");
          show(undefined);
          exit();
        })
      }
      review={(member, accept) =>
        void run(async () => {
          await groupAction(base, "/review", { member, accept });
          await load();
        })
      }
      renew={() =>
        void run(async () => {
          await groupAction(base, "/renew-invite", {});
          await load();
          show(undefined);
          toast("Invite link reset", "success");
        })
      }
    />
  ) : null;
  const ordered = useMemo(() => {
    const rows = posts.slice().reverse();
    if (data?.events?.length) {
      for (const item of data.events) rows.push({...item,author:"",body:item.event === "joined"
        ? item.display_name+" joined" : item.display_name+" reacted "+(item.emoji ?? "")+" to a message"});
      rows.sort((a,b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    }
    for (const pending of optimistic) {
      if (!posts.some(p => p.id === pending.id || (p.author === pending.author && p.request_id === pending.request_id))) {
        rows.unshift(pending);
      }
    }
    return rows;
  }, [posts, optimistic, data?.events]);
  const newest = ordered[0]?.request_id || ordered[0]?.id;
  useEffect(() => {
    if (!newest) return;
    if (lastMessage.current && newest !== lastMessage.current && atBottom.current)
      requestAnimationFrame(() => list.current?.scrollToOffset({ offset: 0, animated: !reduced }));
    lastMessage.current = newest;
  }, [newest, reduced]);
  useEffect(() => {
    if (!optimistic.length) return;
    const unresolved = optimistic.filter(pending => !posts.some(p =>
      p.id === pending.id || (p.author === pending.author && p.request_id === pending.request_id)
    ));
    if (unresolved.length !== optimistic.length) preview(unresolved);
  }, [optimistic, posts]);
  function react(post: CirclePost, emoji: string | null) {
    selection.cancel();
    const reactions = { ...post.reactions };
    if (post.my_reaction) reactions[post.my_reaction] = Math.max(0, (reactions[post.my_reaction] ?? 0) - 1);
    if (emoji) reactions[emoji] = (reactions[emoji] ?? 0) + 1;
    set((prev) =>
      prev
        ? {
            ...prev,
            posts: prev.posts.map((p) => (p.id === post.id ? { ...p, my_reaction: emoji, reactions } : p)),
          }
        : prev,
    );
    void groupAction(base, "/posts/" + post.id + "/reaction", { emoji }).catch(() => {
      toast("Reaction could not be saved.", "error");
      refresh();
    });
  }
  return (
    <ReducedGroupMotion.Provider value={reduced}>
      <PreviewScope.Provider value={[user?.id, user?.universityId, base].join(":")}>
        <SafeAreaView edges={keyboardVisible?["top","left","right"]:["top","left","right","bottom"]} style={{ flex: 1, backgroundColor: t.canvas }}>
          <KeyboardAvoidingView
            style={{ flex: 1, maxWidth: 650, width: "100%", alignSelf: "center" }}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <BlurTargetView style={{flex:1}} ref={blur}>
            <ChatBackdrop group />
            <View
              style={{
                ...row,
                paddingHorizontal: 5,
                paddingVertical: 3,
                gap: 4,
                borderBottomWidth: 1,
                borderColor: line,
                backgroundColor: t.surface,
              }}
            >
              {current ? (
                <>
                  <Action
                    icon="close"
                    hint="Cancel selection"
                    disabled={selection.busy}
                    onPress={selection.cancel}
                    variant="link"
                  />
                  <Text
                    accessibilityLiveRegion="polite"
                    style={{ ...label, fontSize: 17, flex: 1 }}
                    numberOfLines={1}
                  >
                    {selected.length} selected
                  </Text>
                  <Action
                    text={selected.length === selectable.length ? "Deselect all" : "Select all"}
                    variant="link"
                    disabled={!selectable.length || selection.busy}
                    onPress={selection.selectAll}
                  />
                  <HeaderMenu
                    dropdown
                    label="Selection options"
                    trigger={moreIcon}
                    disabled={selection.busy}
                    items={[
                      ...(one && g?.kind !== "info"
                        ? [
                            {
                              label: "Reply",
                              icon: "return-down-back-outline" as const,
                              onPress: () => respond(one),
                            },
                          ]
                        : []),
                      ...(one && g?.kind === "study"
                        ? [
                            {
                              label: "Remind me",
                              icon: "alarm-outline" as const,
                              onPress: () => show("reminder"),
                            },
                          ]
                        : []),
                      ...(allowed
                        ? [
                            {
                              label: "Delete for everyone",
                              icon: "trash-outline" as const,
                              destructive: true,
                              onPress: () => askDelete("everyone"),
                            },
                          ]
                        : []),
                      {
                        label: "Delete for me",
                        icon: "trash-outline",
                        destructive: true,
                        disabled: !selected.length,
                        onPress: () => askDelete("me"),
                      },
                    ]}
                  />
                </>
              ) : (
                <>
                  <Action
                    icon="arrow-back"
                    hint="Go back"
                    onPress={() => (thread ? switchThread() : exit())}
                    variant="link"
                  />
                  <Pressable
                    style={{ ...row, flex: 1 }}
                    accessibilityRole="button"
                    accessibilityLabel="Group details"
                    disabled={!joined}
                    onPress={details}
                  >
                    {g && <CircleAvatar group={g} size={39} />}
                    <View style={{ flex: 1 }}>
                      {g ? (
                        <Text style={{ ...label, fontSize: 16 }} numberOfLines={1}>
                          {g.name}
                        </Text>
                      ) : (
                        <View style={{ ...row, gap: 11 }}>
                          <SkeletonBlock width={39} height={39} radius={14} />
                          <View style={{ flex: 1, gap: 7 }}>
                            <SkeletonBlock width="64%" height={14} radius={7} />
                            <SkeletonBlock width="35%" height={10} radius={5} />
                          </View>
                        </View>
                      )}
                      {g && (
                        <Text style={sub} numberOfLines={1}>
                          {thread
                            ? thread.kind === "question"
                              ? "Answers"
                              : "Replies"
                            : g.kind === "info"
                              ? "Announcements"
                              : groupKind(g) + " · " + countLabel(g.members, "member")}
                        </Text>
                      )}
                    </View>
                  </Pressable>
                  {joined && (
                    <>
                      {g?.kind === "study" && (
                        <Action variant="link" icon="timer-outline" hint="Study timer" onPress={study} />
                      )}
                      {pending ? (
                        <Action
                          variant="soft"
                          icon="person-add-outline"
                          text={String(pending)}
                          hint="Review join requests"
                          onPress={details}
                        />
                      ) : null}
                      <HeaderMenu
                        label="Group options"
                        dropdown
                        trigger={moreIcon}
                        disabled={busy}
                        items={[
                          { label: "Group profile", icon: "information-circle-outline", onPress: details },
                          {
                            label: "Media and documents",
                            icon: "images-outline",
                            onPress: () => show("files"),
                          },
                          { label: "Members", icon: "people-outline", onPress: () => show("members") },
                          ...(owner
                            ? [
                                {
                                  label: "Edit group",
                                  icon: "create-outline" as const,
                                  onPress: () => show("edit"),
                                },
                              ]
                            : []),
                          {
                            label: "Invite by link",
                            icon: "share-social-outline",
                            onPress: invite,
                            disabled: !legacy && !g?.invite,
                          },
                          {
                            label: "Select messages",
                            icon: "checkmark-circle-outline",
                            disabled: !selectable.length,
                            onPress: selection.open,
                          },
                          { label: "Refresh", icon: "refresh-outline", onPress: () => void load() },
                        ]}
                      />
                    </>
                  )}
                </>
              )}
            </View>
            {joined && g && g.kind !== "info" && !current && !thread && (
              <VoiceCallAction kind="group" threadId={g.id} />
            )}
            {one && <ReactionMenu current={one.my_reaction} choose={(emoji) => react(one, emoji)} />}
            {!!error && <Hint retry={() => void load(undefined, true)}>{error}</Hint>}
            {!g && !error ? (
              <GroupSkeleton />
            ) : g && !joined ? (
              <KeyboardScrollView contentContainerStyle={{ padding: 17, gap: 17 }}>
                {actions}
              </KeyboardScrollView>
            ) : null}
            {joined && (
              <>
                {thread && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => switchThread()}
                    style={{ ...row, paddingHorizontal: 15, paddingVertical: 10, backgroundColor: pale }}
                  >
                    <Text style={{ ...label, flex: 1 }} numberOfLines={2}>
                      {thread.body || thread.original_name}
                    </Text>
                    <Ionicons name="close" color={clay} size={18} />
                  </Pressable>
                )}
                <View style={{ flex: 1 }}>
                  <FlatList
                    ref={list}
                    onViewableItemsChanged={onVisible}
                    viewabilityConfig={viewability}
                    inverted
                    keyboardShouldPersistTaps="handled"
                    style={{ flex: 1 }}
                    data={ordered}
                    keyExtractor={(p) =>
                      p.author === user?.id && p.request_id && !p.is_kira ? "local:" + p.request_id : p.id
                    }
                    initialNumToRender={12}
                    maxToRenderPerBatch={8}
                    windowSize={7}
                    maintainVisibleContentPosition={away ? { minIndexForVisible: 0 } : undefined}
                    contentContainerStyle={{ paddingVertical: 9 }}
                    onScroll={(event) => {
                      const near = event.nativeEvent.contentOffset.y < 66;
                      if (atBottom.current !== near) {
                        atBottom.current = near;
                        jump(!near);
                      }
                    }}
                    scrollEventThrottle={48}
                    ListFooterComponent={
                      older ? (
                        <Action
                          text={loading ? "Loading…" : "Load earlier messages"}
                          disabled={loading}
                          onPress={() => void load(posts[0]?.id)}
                          variant="link"
                        />
                      ) : null
                    }
                    ListEmptyComponent={
                      <View
                        style={{ paddingVertical: 36, paddingHorizontal: 25, alignItems: "center", gap: 10 }}
                      >
                        <Ionicons
                          name={readonly ? "megaphone-outline" : "chatbubbles-outline"}
                          size={28}
                          color={clay}
                        />
                        <Text style={label}>
                          {thread
                            ? "No replies yet"
                            : readonly
                              ? "No announcements yet"
                              : g?.kind === "info"
                                ? "Post the first announcement"
                                : "Start the conversation"}
                        </Text>
                        <Text style={{ ...sub, textAlign: "center" }}>
                          {readonly
                            ? "Announcements from the admins will appear here."
                            : g?.kind === "study"
                              ? "Everyone can talk here. Hold a message to set a study reminder."
                              : "Use + for files, polls and Q&A."}
                        </Text>
                      </View>
                    }
                    renderItem={({ item, index }) => {
                      const day = dayLabel(item.created_at),
                        before = ordered[index + 1], after=ordered[index-1];
                      if (item.removed) return (
                        <View style={{paddingVertical:4,paddingHorizontal:14}}>
                          {(!before || dayLabel(before.created_at)!==day) && <Text style={{...sub,textAlign:"center",marginVertical:8}}>{day}</Text>}
                          <View style={{flexDirection:"row",alignItems:"center",gap:7,
                            alignSelf:g.kind==="info"?"stretch":item.author===user?.id?"flex-end":"flex-start",
                            backgroundColor:t.surface,paddingHorizontal:14,paddingVertical:11,borderRadius:18}}>
                            <Ionicons name="ban-outline" color={t.textMuted} size={15}/>
                            <Text style={{fontStyle:"italic",fontSize:14,color:t.textMuted,flexShrink:1}}>{item.body==="This message was deleted by an admin"?item.body:removedText}</Text>
                            <Text style={{...sub,fontSize:11}}>{new Date(item.created_at).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})}</Text>
                          </View>
                        </View>
                      );
                      if (item.event) return (
                        <View style={{alignItems:"center",paddingVertical:4,paddingHorizontal:16}}>
                          {(!before || dayLabel(before.created_at)!==day) && <Text style={{...sub,marginVertical:8}}>{day}</Text>}
                          <View style={{backgroundColor:t.surfaceMuted,paddingHorizontal:12,paddingVertical:6,borderRadius:14}}>
                            <Text style={{...sub,color:t.textMuted,textAlign:"center",fontSize:12}}>
                              {item.body}
                            </Text>
                          </View>
                        </View>
                      );
                      return (
                        <Arrival
                          animate={!reduced && index === 0 && Date.now() - Date.parse(item.created_at) < 4000}
                        >
                          <CircleBubble
                            post={item}
                            onActions={(pageY) => {
                              Keyboard.dismiss();
                              chooseMessage({ id: item.id, pageY });
                            }}
                            mine={!item.is_kira && item.author === user?.id}
                            owner={!item.is_kira && (item.author === g?.owner || !!item.admin)}
                            comments={openComments}
                            group={g!}
                            continues={!!after && !after.removed && dayLabel(after.created_at)===day && after.author===item.author &&
                              !after.is_kira && !item.is_kira && !after.reply_to && !after.sending &&
                              after.kind!=="poll" && item.kind!=="poll" && Date.parse(after.created_at)-Date.parse(item.created_at)<300000}
                            consecutive={
                              !!before && !before.removed &&
                              dayLabel(before.created_at) === day &&
                              before.author === item.author &&
                              !!before.is_kira === !!item.is_kira &&
                              Date.parse(item.created_at) - Date.parse(before.created_at) < 300000
                            }
                            day={before && dayLabel(before.created_at) === day ? "" : day}
                            selection={selection}
                            busy={busy}
                            canReply={!readonly}
                            reply={() => respond(item)}
                            replies={() => switchThread(item)}
                            thread={!!thread}
                            vote={(choice) =>
                              void run(async () => {
                                const receipt=await groupAction<{correct?:number|null}>(
                                  base,
                                  "/posts/" + item.id + "/vote",
                                  legacy ? { optionIndex: choice } : { choice },
                                );
                                set((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        posts: prev.posts.map((p) => {
                                          if (p.id !== item.id) return p;
                                          const votes = { ...p.votes };
                                          if (p.my_vote != null)
                                            votes[p.my_vote] = Math.max(0, (votes[p.my_vote] || 0) - 1);
                                          votes[choice] = (votes[choice] || 0) + 1;
                                          return { ...p, votes, my_vote: choice,correct:receipt.correct??null };
                                        }),
                                      }
                                    : prev,
                                );
                                await load();
                              })
                            }
                          />
                        </Arrival>
                      );
                    }}
                  />
                  {away && (
                    <View style={{ position: "absolute", right: 10, bottom: 11 }}>
                      <Action icon="chevron-down" hint="Jump to latest" variant="soft" onPress={bottom} />
                    </View>
                  )}
                </View>
              </>
            )}
            {!panel && status}
            {!current && joined && typing[0] && <GroupTyping actor={typing[0]} />}
            {joined &&
              g &&
              (readonly ? (
                !current && (
                  <Text style={{ ...sub, textAlign: "center", padding: 14 }}>
                    You can comment on announcements. Only{" "}
                    <Text style={{ color: clay, fontFamily: t.font.semibold }}>community admins</Text> can
                    publish them.
                  </Text>
                )
              ) : (
                <CircleComposer
                  key={(user?.id ?? "") + "." + g.id}
                  insideThread={!!thread}
                  group={g}
                  hidden={current}
                  onTyping={onTyping}
                  preview={(post, requestId) => {
                    if (activeThread.current !== thread?.id) return;
                    preview(previous => {
                      if (!post) return previous.filter(p => p.request_id !== requestId);
                      // Acknowledging the first of several queued texts must
                      // replace its own row, never jump past newer messages.
                      if (previous.some(p => p.request_id === requestId))
                        return previous.map(p => p.request_id === requestId ? post : p);
                      return [...previous, post];
                    });
                    if (post?.sending) bottom();
                  }}
                  reply={thread ?? reply}
                  clear={() => { if (activeThread.current === thread?.id) thread ? switchThread() : quote(undefined); }}
                  sent={async () => {
                    if (activeThread.current !== thread?.id) return;
                    await load();
                    bottom();
                  }}
                />
              ))}
            </BlurTargetView>
            {menu && focusedMessage && joined && g && (
              <GroupMessageActions
                key={focusedMessage.id}
                blurTarget={blur}
                post={focusedMessage}
                announcement={g.kind === "info" ? (
                  <CircleBubble focused post={focusedMessage} group={g} day="" consecutive={false}
                    selection={selection} busy={busy} mine={focusedMessage.author === user?.id} owner
                    onActions={() => {}} canReply={!readonly} thread={!!thread} vote={() => {}}
                    comments={post => { chooseMessage(undefined); openComments(post); }}
                    reply={() => { chooseMessage(undefined); respond(focusedMessage); }}
                    replies={() => { chooseMessage(undefined); switchThread(focusedMessage); }}
                  />
                ) : undefined}
                busy={busy}
                mine={focusedMessage.author === user?.id && !focusedMessage.is_kira}
                pageY={menu.pageY}
                close={() => chooseMessage(undefined)}
                react={(emoji) => react(focusedMessage, emoji)}
                edit={!readonly && focusedMessage.kind !== "poll" ? () => edit(focusedMessage) : undefined}
                actions={[
                  {
                    key: "reply",
                    icon: "arrow-undo-outline",
                    label: readonly ? "Comment" : "Reply",
                    action: () => (readonly ? openComments(focusedMessage) : respond(focusedMessage)),
                  },
                  ...(g.kind === "info" && !readonly
                    ? [
                        {
                          key: "comments",
                          icon: "chatbubbles-outline" as const,
                          label: "Comments",
                          action: () => openComments(focusedMessage),
                        },
                      ]
                    : []),
                  ...(g.kind === "study"
                    ? [
                        {
                          key: "remind",
                          icon: "alarm-outline" as const,
                          label: "Remind me",
                          action: () => {
                            selection.start(focusedMessage.id);
                            show("reminder");
                          },
                        },
                      ]
                    : []),
                  {
                    key: "select",
                    icon: "checkmark-circle-outline",
                    label: "Select messages",
                    action: () => selection.start(focusedMessage.id),
                  },
                  ...(owner || (focusedMessage.author === user?.id && !focusedMessage.is_kira)
                    ? [
                        {
                          key: "all",
                          icon: "trash-outline" as const,
                          label: "Delete for everyone",
                          danger: true,
                          action: () => {
                            scope.current = "everyone";
                            selection.requestDeleteOne(focusedMessage.id);
                          },
                        },
                      ]
                    : []),
                  {
                    key: "delete",
                    icon: "trash-outline",
                    label: "Delete for me",
                    danger: true,
                    action: () => {
                      scope.current = "me";
                      selection.requestDeleteOne(focusedMessage.id);
                    },
                  },
                ]}
              />
            )}
            {editing && joined && !readonly && (
              <ChatEditor
                key={editing.id}
                limit={legacy ? 5000 : 3000}
                body={editing.legacyPost?.body ?? editing.body}
                createdAt={editing.created_at}
                cancel={() => edit(undefined)}
                save={async (body) => {
                  const receipt = await groupAction<{ id: string; body: string; edited_at: string }>(
                    base,
                    "/posts/" + editing.id,
                    { body },
                    "PATCH",
                  );
                  set(
                    (prev) =>
                      prev && {
                        ...prev,
                        posts: prev.posts.map((p) =>
                          p.id === receipt.id
                            ? {
                                ...p,
                                ...receipt,
                                ...(p.legacyPost ? { legacyPost: { ...p.legacyPost, body } } : {}),
                              }
                            : p,
                        ),
                      },
                  );
                  refresh();
                }}
              />
            )}
            {panel === "requests" && legacy && owner && (
              <CommunityRequestInbox
                visible
                base={base}
                onClose={() => show(undefined)}
                onSaved={() => load()}
              />
            )}
            {comments && joined && (
              <CommunityComments
                key={comments.id}
                base={base}
                legacy={legacy}
                post={comments}
                admin={admin}
                onQuote={(c) => {
                  openComments(undefined);
                  respond({ ...comments, body: c.body, quoteCommentId: c.id, display_name: c.display_name });
                }}
                onClose={() => openComments(undefined)}
                onUpdated={() => void load()}
              />
            )}
            {notice && joined && g && (
              <CirclePanel title="Message" close={()=>present(undefined)}>
                <View style={{backgroundColor:t.surface,borderRadius:18,padding:15,gap:10}}>
                  <Text style={{...label,color:clay}}>{notice.display_name}</Text>
                  {!!notice.media_id && <GroupFile post={notice} hold={()=>{}}/>}
                  {!!notice.body && <Text selectable={false} style={{fontFamily:t.font.body,color:ink,fontSize:15,lineHeight:22}}>{notice.body}</Text>}
                  <Text style={sub}>{new Date(notice.created_at).toLocaleString()}</Text>
                </View>
                <Action icon="arrow-undo-outline" text={readonly?"Comment":"Reply"} onPress={()=>{
                  present(undefined);
                  if(readonly)openComments(notice); else respond(notice);
                }}/>
              </CirclePanel>
            )}
            {panel === "members" && joined && g && (
              <CirclePanel title="Members" close={() => show(undefined)}>
                <Members group={g} close={() => show(undefined)} refresh={() => load()} />
              </CirclePanel>
            )}
            {panel === "files" && joined && g && (
              <CirclePanel title="Media and documents" close={() => show(undefined)}>
                <SharedFiles group={g} />
              </CirclePanel>
            )}
            {panel === "details" && joined && (
              <CirclePanel
                title={
                  g?.kind === "study"
                    ? "Study group"
                    : g?.kind === "info"
                      ? "Community profile"
                      : "Group profile"
                }
                close={() => show(undefined)}
                busy={busy}
              >
                {actions}
                {status}
              </CirclePanel>
            )}
            {panel === "edit" && g && owner && (
              <EditCircle group={g} close={() => show(undefined)} saved={() => load()} />
            )}
            {panel === "reminder" && (
              <CirclePanel title="Remind me" busy={busy} close={() => show(undefined)}>
                <Text style={label} numberOfLines={3}>
                  {one?.body || one?.original_name}
                </Text>
                <Text style={sub}>
                  Only you get this reminder. The message may appear on your lock screen. Change or cancel it in
                  Alarms.
                </Text>
                {[15, 60, 180, 1440].map((n) => (
                  <Action
                    key={n}
                    disabled={busy || !one}
                    text={
                      n === 1440
                        ? "Tomorrow at this time"
                        : n === 15
                          ? "In 15 minutes"
                          : n === 60
                            ? "In 1 hour"
                            : "In 3 hours"
                    }
                    variant="soft"
                    icon="alarm-outline"
                    onPress={() => void run(() => remind(n))}
                  />
                ))}
                {status}
              </CirclePanel>
            )}
            {selection.confirm && (
              <MessageDelete count={selection.selected.length} everyone={scope.current==="everyone"}
                busy={selection.busy} error={selection.error} cancel={selection.dismissConfirm}
                remove={() => void selection.deleteSelected()}
              />
            )}
          </KeyboardAvoidingView>
        </SafeAreaView>
      </PreviewScope.Provider>
    </ReducedGroupMotion.Provider>
  );
}

function withoutReplyMedia(post: CirclePost): CirclePost {
  const {reply_media_id,reply_media_kind,reply_media_type,comment_quote,...rest}=post;
  return {...rest,reply_body:"This message was deleted"};
}
