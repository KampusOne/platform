import {ChatName} from "@/src/lib/chat-nicknames";
import { UploadActivity } from "@/src/components/upload-activity";
import { inboxReceipt } from "@/src/lib/inbox-projection";
import { inboxPreview, peekDirect, rememberDirect, invalidateDirect } from "@/src/lib/inbox-session";
import { rememberHeader, threadMuted, rememberThreadMute } from "@/src/lib/conversation-warmth";
import { useLiveRefresh } from "@/src/lib/live-updates";
import {unreadRead,updateUnreadCount} from '@/src/lib/unread-counts';
import {getDeviceCacheRevision} from '@/src/lib/device-cache';
import { KeyboardScrollView as ScrollView } from '@/src/components/keyboard-viewport';
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import {
  Animated,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { CircleAvatar } from "@/src/components/circle-content";
import { useInboxGreeting, useInboxGroups } from "@/src/components/inbox-header";
import { groupThreads, type JoinedGroup } from "@/src/lib/inbox-groups";
import { DirectStories } from "@/src/components/direct-stories";
import { DirectSelectionBar, selectDirectItem } from "@/src/components/direct-selection";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ProfileAvatar } from "@/src/components/profile-avatar";
import { SkeletonBlock } from "@/src/components/skeleton";
import { api, ApiError, peekApiCache } from "@/src/lib/api";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { useAuth } from "@/src/auth/auth-context";
import { onMessageDraftChange, readDraftSummaries, type DraftSummary } from "@/src/lib/message-drafts";

type Thread = {
  group?: JoinedGroup;
  muted?: boolean;
  user_id?:string|undefined;
  id: string;
  display_name: string;
  profile_image_url?: string | null;
  last_message: string | null;
  last_sender_id?:string|null;last_read_at?:string|null;
  unread_count: number;
  updated_at: string;
  status: string;
};
type Inbox = { threads: Thread[]; nextCursor: string | null;unreadCount?:number };
function OutgoingReceipt({item,me,muted}:{item:Thread;me:string|undefined;muted:string}) {
  const state = inboxReceipt(item,me,inboxPreview.current(item.id));
  if (!state) return null;
  return <Ionicons accessibilityLabel={state==="read"?"Read":state==="sent"?"Sent":"Sending"}
    name={state==="pending"?"time-outline":state==="read"?"checkmark-done":"checkmark"}
    color={state==="read"?"#2185EC":muted} size={16}/>;
}
function normalizeThreads(value: unknown): Thread[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const raw = item as Record<string, unknown>;
    if (typeof raw.id !== "string" || !raw.id) return [];
    return [{
      id: raw.id,
      ...(typeof raw.muted === "boolean" ? { muted: raw.muted } : {}),
      user_id:typeof raw.user_id==="string"?raw.user_id:undefined,
      display_name:
        typeof raw.display_name === "string" && raw.display_name.trim()
          ? raw.display_name
          : "KampusOne user",
      profile_image_url:
        typeof raw.profile_image_url === "string" ? raw.profile_image_url : null,
      last_sender_id: typeof raw.last_sender_id==="string"?raw.last_sender_id:null,
      last_read_at: typeof raw.last_read_at==="string"?raw.last_read_at:null,
      last_message:
        typeof raw.last_message === "string" ? raw.last_message : null,
      unread_count: Math.max(0, Math.trunc(Number(raw.unread_count) || 0)),
      updated_at: typeof raw.updated_at === "string" ? raw.updated_at : "",
      status: typeof raw.status === "string" ? raw.status : "ACTIVE",
    } satisfies Thread];
  });
}
const filters = ["All", "Unread", "Community", "Requests", "Tutor", "Vendor", "Rider"] as const;
type Filter = (typeof filters)[number];

function formatThreadTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  if (diff < 60_000) return "Now";
  if (diff < 60 * 60_000) return `${Math.max(1, Math.floor(diff / 60_000))}m`;
  if (diff < 24 * 60 * 60_000) return `${Math.max(1, Math.floor(diff / (60 * 60_000)))}h`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString("en-NG", { day: "numeric", month: "short" });
  }
  return date.toLocaleDateString("en-NG", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

function MessagesSkeleton() {
  return (
    <View accessibilityLabel="Loading messages" accessibilityState={{ busy: true }} style={{ gap: 20, paddingTop: 12 }}>
      {Array.from({ length: 6 }, (_, index) => (
        <View key={index} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <SkeletonBlock width={52} height={52} radius={26} />
          <View style={{ flex: 1, gap: 8 }}>
            <SkeletonBlock width={index % 2 ? "48%" : "62%"} height={14} />
            <SkeletonBlock width={index % 3 ? "82%" : "68%"} height={11} />
          </View>
          <SkeletonBlock width={34} height={10} />
        </View>
      ))}
    </View>
  );
}

export default function MessagesScreen() {
  const { user } = useAuth();
  return <ScopedMessages key={user?.id + "." + user?.universityId + "." + getDeviceCacheRevision()} />;
}

function ScopedMessages() {
  const { theme, styles } = useThemeStyles(createStyles);
  const { user } = useAuth();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const selecting = selected.size > 0;
  const account = user?.id ? user.id + "." + user.universityId : "";
  const greeting = useInboxGreeting(account);
  const community = useInboxGroups(account);
  const [initial] = useState(() => peekDirect<Inbox>(account) ?? peekApiCache<Inbox>("/v1/messages/inbox?filter=All", {allowStale:true}));
  const [threads, setThreads] = useState<Thread[]>(() => normalizeThreads(initial?.threads));
  const previewRevision = useSyncExternalStore(inboxPreview.subscribe, inboxPreview.revision, inboxPreview.revision);
  const [drafts, setDrafts] = useState<Record<string, DraftSummary>>({});
  useFocusEffect(useCallback(() => {
    let active = true;
    setDrafts({});
    setSelected(new Set());
    const refresh = () => { if (user?.id) void readDraftSummaries(user.id).then(value => { if (active) setDrafts(value); }).catch(() => undefined); };
    refresh();
    const unsubscribe = onMessageDraftChange(account => { if (account === user?.id) refresh(); });
    return () => { active = false; unsubscribe(); };
  }, [user?.id]));
  const [filter, setFilter] = useState<Filter>("All");
  const searchEditor=useRef<TextInput>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!initial);
  const refreshStories = useRef<(() => Promise<void>) | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [moreBusy, setMoreBusy] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const epoch = useRef(0);
  const loadingRef = useRef(false);
  const paged = useRef(false);
  const loadedScope = useRef("");

  const load = useCallback(async (before?: string, force = false) => {
    if (filter === "Community" || loadingRef.current) return;
    const version = epoch.current;
    const started = inboxPreview.revision();
    const revision=getDeviceCacheRevision();
    const badgeRead=unreadRead('messages');
    loadingRef.current = true;
    if (before) setMoreBusy(true);
    try {
      let savedCopy=false;
      const r = await api<Inbox>(`/v1/messages/inbox?filter=${filter}${before ? `&before=${encodeURIComponent(before)}` : ""}`, {
        ...(force || !before ? {cache:"no-cache" as const} : {}),
        onSnapshot:()=>{ savedCopy=true; },
      });
      if (version !== epoch.current||revision!==getDeviceCacheRevision()) return;
      if (savedCopy && !before && filter === 'All' && peekDirect(account)) return;
      if(!savedCopy && typeof r.unreadCount==='number')updateUnreadCount('messages',r.unreadCount,revision,badgeRead.version);
      const incoming = normalizeThreads(r?.threads);
      if (!savedCopy && !before && user?.id) for (const row of incoming) {
        if (typeof row.muted==="boolean") rememberThreadMute(user.id,row.id,row.muted);
      }
      if (filter === "All" && !before && !savedCopy) {
        inboxPreview.reconcile(started, id => !id.startsWith("group:"));
        rememberDirect(account, { threads:incoming, nextCursor:r.nextCursor });
      }
      setThreads((current) =>
        before
          ? [...current, ...incoming.filter((thread) => !current.some((old) => old.id === thread.id))]
          : incoming,
      );
      setCursor(typeof r?.nextCursor === "string" ? r.nextCursor : null);
      setError("");
      paged.current = Boolean(before);
    } catch (caught) {
      if (version === epoch.current && revision===getDeviceCacheRevision()) {
        if (caught instanceof ApiError && [401,403].includes(caught.status) && caught.code!=="API_GATEWAY_BLOCKED") {
          invalidateDirect();
          inboxPreview.clear();
          setThreads([]);
          setCursor(null);
        }
        setError(caught instanceof Error ? caught.message : "Messages could not load.");
      }
    } finally {
      if (version === epoch.current) {
        loadingRef.current = false;
        setLoading(false);
        setMoreBusy(false);
      }
    }
  }, [filter, user?.id, account]);

  useFocusEffect(useCallback(() => {
    epoch.current += 1;
    loadingRef.current = false;
    paged.current = false;
    const scope = `${user?.id ?? ""}:${filter}`;
    if (loadedScope.current !== scope) {
      const saved = filter === "Community" ? null : (filter === "All" ? peekDirect<Inbox>(account) : null) ?? peekApiCache<Inbox>(`/v1/messages/inbox?filter=${filter}`, { allowStale: true });
      setThreads(normalizeThreads(saved?.threads));
      setCursor(typeof saved?.nextCursor === "string" ? saved.nextCursor : null);
      setLoading(!saved && filter !== "Community");
      loadedScope.current = scope;
    }
    setError("");
    void load();

    return () => {
      epoch.current += 1;
      loadingRef.current = false;

    };
  }, [load]));

  useLiveRefresh("/v1/messages/inbox", () => !paged.current ? load() : undefined, 90_000, !selecting);

  const visibleThreads = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("en-NG");
    const groups = groupThreads(community.groups, user?.id ?? "");
    const items: Thread[] = filter === "All" ? [...threads, ...groups] :
      filter === "Community" ? groups.filter(g => g.group.kind !== "chat") :
      filter === "Unread" ? [...threads, ...groups.filter(g => g.unread_count > 0)] : threads;
    if (filter === "All") {
      const ids = new Set(items.map(row => row.id));
      for (const row of inboxPreview.seeds()) if (!ids.has(row.id)) items.push(row);
    }
    return items.map(row => inboxPreview.apply(row)).filter(row => filter !== "Unread" || row.unread_count > 0)
      .filter(thread => !needle || `${thread.display_name} ${thread.last_message ?? ""} ${drafts[thread.id]?.preview ?? ""}`.toLocaleLowerCase("en-NG").includes(needle))
      .sort((a,b) => Math.max(Date.parse(b.updated_at) || 0, Date.parse(drafts[b.id]?.updatedAt ?? "") || 0) - Math.max(Date.parse(a.updated_at) || 0, Date.parse(drafts[a.id]?.updatedAt ?? "") || 0));
  }, [query, threads, drafts, filter, community.groups, user?.id, previewRevision]);

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <View style={styles.shell} {...greeting.handlers}>
        <LinearGradient colors={["#AD512C", "#A73B20", "#732E27"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0.96 }} style={styles.gradient}>
          <SafeAreaView edges={["top"]}>
            {selecting ? <DirectSelectionBar selected={selected} setSelected={setSelected} inverse items={visibleThreads.filter(thread => !thread.group)}
              onDeleted={ids => {
                epoch.current++;
                loadingRef.current = false;
                setMoreBusy(false);
                invalidateDirect();
                ids.forEach(id => inboxPreview.discard(id));
                setThreads(items => items.filter(item => !ids.has(item.id)));
              }} /> : <View style={styles.header}>
              <Pressable accessibilityRole="button" accessibilityLabel="Go back"
                onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))} style={styles.headerButton}>
                <Ionicons name="chevron-back" size={25} color="#fff" />
              </Pressable>
              <Pressable accessible={false} onPress={()=>searchEditor.current?.focus()} style={styles.searchBar}>
                <Ionicons name="search-outline" size={18} color="#fff" />
                <TextInput ref={searchEditor} accessibilityLabel="Search messages" placeholder="Search chats" placeholderTextColor="#FFEBDD"
                  value={query} onChangeText={setQuery} selectionColor="#70ADFF"
                  style={styles.searchInput} returnKeyType="search" />
                {query ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery("")} style={styles.clearSearch}>
                  <Ionicons name="close-circle" size={18} color="#fff" />
                </Pressable> : null}
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Group chats" style={styles.headerButton}
                onPress={() => router.push({ pathname: "/communities", params: { chat: "1" } })}>
                <Ionicons name="people-outline" color="#fff" size={23} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Create group chat" style={styles.headerButton}
                onPress={() => router.push({ pathname: "/communities", params: { chat: "1", create: "1" } })}>
                <Ionicons name="person-add-outline" color="#fff" size={21} />
              </Pressable>
            </View>}
            <Animated.View style={{
              overflow: "hidden",
              height: greeting.reveal.interpolate({ inputRange: [0, 1], outputRange: [0, 116], extrapolate: "clamp" }),
              opacity: greeting.reveal.interpolate({ inputRange: [0.55, 1], outputRange: [0, 1], extrapolate: "clamp" }),
            }}>
              <Text accessibilityRole="header" accessibilityLabel="Messages. Let’s connect" maxFontSizeMultiplier={1.08}
                style={styles.heading}>Let’s{"\n"}connect</Text>
            </Animated.View>
            {user?.id && <UploadActivity stories/>}
            {user?.id ? <DirectStories key={user.id + ":" + user.universityId} userId={user.id} refresher={refreshStories} disabled={selecting} /> : null}
          </SafeAreaView>
        </LinearGradient>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filters}
          style={styles.filterScroll}
        >
          {filters.map((item) => {
            const selected = item === filter;
            return (
              <Pressable
                key={item}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                disabled={selecting}
                onPress={() => { setFilter(item); }}
                style={[styles.filter, selected && styles.filterSelected]}
              >
                <Text style={[styles.filterText, selected && styles.filterTextSelected]}>{item}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {error ? (
          <View style={styles.errorCard}>
            <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>
            <Pressable accessibilityRole="button" onPress={() => { setLoading(true); void load(); }} style={styles.retryButton}>
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : null}

        {community.error && ["All","Unread","Community"].includes(filter) ? (
          <Pressable accessibilityRole="button" onPress={() => void community.refresh()} style={styles.errorCard}>
            <Text style={styles.errorText}>Some groups couldn’t load. Tap to retry.</Text>
          </Pressable>
        ) : null}
        {loading || (["All","Unread","Community"].includes(filter) && community.loading) ? <View style={{ paddingHorizontal: 18 }}><MessagesSkeleton /></View> : (
          <FlatList
            key={filter}
            data={visibleThreads}
            refreshing={refreshing}
            onRefresh={selecting ? undefined : () => {
              if (refreshing) return;
              setRefreshing(true);
              void Promise.allSettled([refreshStories.current?.(),
                community.refresh(), load(undefined, true)
              ]).finally(() => setRefreshing(false));
            }}
            scrollEventThrottle={16}
            onScroll={({ nativeEvent }) => { if (nativeEvent.contentOffset.y > 9) greeting.collapse(); }}
            keyExtractor={(item) => item.id}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[styles.listContent, !visibleThreads.length && styles.emptyList]}
            renderItem={({ item }) => item.group ? (
              <Pressable accessibilityRole="button" disabled={selecting}
                accessibilityLabel={"Open " + item.display_name}
                style={({ pressed }) => [styles.thread, pressed && styles.threadPressed, selecting && styles.disabled]}
                onPress={() => {
                  const group = item.group!;
                  const mention = group.tag_post ? {post:group.tag_post} : {};
                  if (group.kind === "study" || group.kind === "info" || group.kind === "chat")
                    router.push({ pathname: "/circle", params: { id: group.id,...mention } });
                  else router.push({ pathname: "/community", params: { id: group.id, kind: group.kind,...mention } });
                }}>
                <CircleAvatar group={item.group} size={52} />
                <View style={styles.threadCopy}>
                  <View style={styles.threadTopLine}>
                    <Text numberOfLines={1} style={[styles.threadName, item.unread_count > 0 && styles.threadNameUnread]}>{item.display_name}</Text>
                    <Text style={styles.threadTime}>{formatThreadTime(item.updated_at)}</Text>
                  </View>
                  <View style={styles.threadBottomLine}>
                    <Text numberOfLines={1} style={[styles.preview, item.unread_count > 0 && styles.previewUnread, item.last_message?.endsWith("This message was deleted") && {fontStyle:"italic",color:theme.textMuted}]}>{item.last_message}</Text>
                    {item.unread_count > 0 ? <View accessibilityLabel="Unread" style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: theme.brand }} /> : null}
                  </View>
                </View>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole={selecting ? "checkbox" : "button"}
                accessibilityState={selecting ? { checked: selected.has(item.id) } : {}}
                accessibilityLabel={selecting ? item.display_name : `Open conversation with ${item.display_name}`}
                accessibilityHint={selecting ? "Tap to change selection" : "Press and hold to select"}
                delayLongPress={310}
                onLongPress={() => selectDirectItem(setSelected, item.id, true)}
                onPress={() => {
                  if (selecting) return selectDirectItem(setSelected, item.id);
                  rememberHeader(account, item);
                  router.push({ pathname: "/conversation", params: { id: item.id } });
                }}
                style={({ pressed }) => [styles.thread, selected.has(item.id) && styles.checked, pressed && styles.threadPressed]}
              >
                {selecting ? <Ionicons name={selected.has(item.id) ? "checkmark-circle" : "ellipse-outline"} color={theme.brand} size={22} /> : null}
                <ProfileAvatar name={item.display_name} imageUrl={item.profile_image_url} size={52} />
                <View style={styles.threadCopy}>
                  <View style={styles.threadTopLine}>
                    <Text numberOfLines={1} style={[styles.threadName, item.unread_count > 0 && styles.threadNameUnread]}><ChatName peer={item.user_id} fallback={item.display_name}/></Text>
                    {threadMuted(user?.id ?? "", item.id,item.muted) && (
                      <Ionicons name="notifications-off-outline" accessibilityLabel="Conversation muted" size={15} color={theme.textMuted} />
                    )}
                    <Text style={[styles.threadTime, item.unread_count > 0 && styles.threadTimeUnread]}>{formatThreadTime(item.updated_at)}</Text>
                  </View>
                  <View style={styles.threadBottomLine}>
                    <Text numberOfLines={1} style={[styles.preview, item.unread_count > 0 && styles.previewUnread, item.last_message?.endsWith("This message was deleted") && {fontStyle:"italic",color:theme.textMuted}]}>
                      {drafts[item.id] && (!inboxPreview.current(item.id) || (!drafts[item.id]!.sending && Date.parse(drafts[item.id]!.updatedAt) > Date.parse(item.updated_at))) ? <><Text style={{ color: theme.accentText, fontFamily: theme.font.semibold }}>Draft: </Text>{drafts[item.id]!.preview}</> : <><OutgoingReceipt item={item} me={user?.id} muted={theme.textMuted}/> {item.last_message || (item.status === "REQUESTED" ? "Message request" : "Start a conversation")}</>}
                    </Text>
                    {item.unread_count > 0 ? (
                      <View accessibilityLabel={`${item.unread_count} unread messages`} style={styles.unreadBadge}>
                        <Text style={styles.unreadText}>{item.unread_count > 99 ? "99+" : item.unread_count}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              </Pressable>
            )}
            ListEmptyComponent={(
              <View style={styles.emptyState}>
                <View style={styles.emptyIcon}><Ionicons name="chatbubble-ellipses-outline" size={28} color={theme.deepBrand} /></View>
                <Text style={styles.emptyTitle}>{query ? "No matching conversations" : filter === "Community" ? "No communities yet" : filter === "Requests" ? "No message requests" : "No conversations yet"}</Text>
                <Text style={styles.emptyBody}>{query ? "Try another name or message." : filter === "Community" ? "Your study groups, info and class communities appear here." : "When you start messaging people on KampusOne, your conversations will appear here."}</Text>
              </View>
            )}
            ListFooterComponent={cursor ? (
              <Pressable accessibilityRole="button" disabled={moreBusy} onPress={() => void load(cursor)} style={[styles.loadMore, moreBusy && styles.disabled]}>
                <Text style={styles.loadMoreText}>{moreBusy ? "Loading older conversations…" : "Load older conversations"}</Text>
              </Pressable>
            ) : <View style={{ height: 24 }} />}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

const createStyles = (theme: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.canvas },
  shell: { flex: 1, width: "100%", maxWidth: 540, alignSelf: "center" },
  gradient: { borderBottomLeftRadius: 28, borderBottomRightRadius: 28, overflow: "hidden" },
  header: { minHeight: 56, paddingHorizontal: 6, flexDirection: "row", alignItems: "center" },
  headerButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  heading: { color: "#FFF8F2", fontFamily: theme.font.displayStrong, marginTop: 12, marginLeft: 24, fontSize: 42, lineHeight: 46, letterSpacing: -1.35 },
  searchBar: { flex: 1, minWidth: 0, marginRight: 8, minHeight: 40, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, borderRadius: 20, backgroundColor: "rgba(50,15,10,0.28)" },
  searchInput: { flex: 1, minHeight: 40, color: "#fff", fontFamily: theme.font.body, fontSize: 14, paddingVertical: 0 },
  clearSearch: { width: 32, height: 38, alignItems: "center", justifyContent: "center" },
  filterScroll: { flexGrow: 0, flexShrink: 0, minHeight: 44, marginTop: 6 },
  filters: { paddingHorizontal: 18, gap: 19 },
  filter: { minHeight: 44, alignItems: "center", justifyContent: "center", borderBottomWidth: 2, borderColor: "transparent" },
  filterSelected: { borderBottomColor: theme.brand },
  filterText: { color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 },
  filterTextSelected: { color: theme.accentText, fontFamily: theme.font.bold },
  checked: { backgroundColor: theme.surfaceTint, borderRadius: 16 },
  errorCard: { marginHorizontal: 16, marginTop: 8, backgroundColor: theme.surfaceMuted, borderRadius: 14, padding: 12, flexDirection: "row", alignItems: "center", gap: 12 },
  errorText: { flex: 1, color: theme.error, fontFamily: theme.font.body, fontSize: 13, lineHeight: 19 },
  retryButton: { minHeight: 36, paddingHorizontal: 12, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: theme.surface },
  retryText: { color: theme.deepBrand, fontFamily: theme.font.semibold, fontSize: 12 },
  listContent: { paddingHorizontal: 16, paddingBottom: 28 },
  emptyList: { flexGrow: 1 },
  thread: { minHeight: 78, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 4, paddingVertical: 12 },
  threadPressed: { opacity: 0.72 },
  threadCopy: { flex: 1, minWidth: 0, gap: 5 },
  threadTopLine: { flexDirection: "row", alignItems: "center", gap: 10 },
  threadBottomLine: { flexDirection: "row", alignItems: "center", gap: 10 },
  threadName: { flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 16 },
  threadNameUnread: { fontFamily: theme.font.bold },
  threadTime: { color: theme.textFaint, fontFamily: theme.font.body, fontSize: 11 },
  threadTimeUnread: { color: theme.deepBrand, fontFamily: theme.font.semibold },
  preview: { flex: 1, color: theme.textMuted, fontFamily: theme.font.body, fontSize: 13, lineHeight: 18 },
  previewUnread: { color: theme.text, fontFamily: theme.font.medium },
  unreadBadge: { minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: theme.deepBrand },
  unreadText: { color: "#FFFFFF", fontFamily: theme.font.bold, fontSize: 10 },
  emptyState: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 30, paddingVertical: 48, gap: 10 },
  emptyIcon: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center", backgroundColor: theme.surfaceMuted, marginBottom: 4 },
  emptyTitle: { color: theme.text, fontFamily: theme.font.semibold, fontSize: 17, textAlign: "center" },
  emptyBody: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 13, lineHeight: 20, textAlign: "center" },
  loadMore: { minHeight: 46, alignItems: "center", justifyContent: "center", marginTop: 10 },
  loadMoreText: { color: theme.deepBrand, fontFamily: theme.font.semibold, fontSize: 13 },
  disabled: { opacity: 0.5 },
});
