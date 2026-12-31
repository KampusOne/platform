import { usePostBookmark } from "@/src/components/post-bookmark";
import { readMigratedPrivateCache } from "@/src/lib/private-cache-migration";
import { SearchLoading } from "@/src/components/search-loading";
import { KeyboardScrollView as ScrollView } from "@/src/components/keyboard-viewport";
import { KeyboardModal as Modal } from "@/src/components/keyboard-viewport";
import { readCache, writeCache } from "@/src/lib/device-cache";
import { Ionicons } from "@expo/vector-icons";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import { FlatList, Image, Keyboard, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "@/src/auth/auth-context";
import { FeedPost } from "@/src/components/feed-post";
import { ProfileAvatar } from "@/src/components/profile-avatar";
import { SearchField, useReducedMotionPreference } from "@/src/components/product-ui";
import { FeedSkeleton, InlineLoading } from "@/src/components/skeleton";
import { useToast } from "@/src/components/toast";
import { VerifiedBadge } from "@/src/components/verified-badge";
import { api } from "@/src/lib/api";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import {
  activities,
  discoveryPath,
  searchTerm,
  initialSearch,
  searchAcross,
  type SearchRequest,
  emptySearchFilters,
  languages,
  mergeSearchResults,
  searchFilterError,
  searchTabs,
  type SearchFilters,
  type SearchPage,
  type SearchResult,
  type SearchTab,
} from "@/src/lib/discovery";
import { sharePostLink, type FeedPostData } from "@/src/lib/feed-posts";

type TrendingPost = { id: string; title: string; author: string; image: string | null; video: boolean; likes: number; comments: number; views: number; news?: boolean | null };
/** One dot in the search field lists what this person has seen. */
const HISTORY = ".";

export default function FeedSearch() {
  const saveBookmark = usePostBookmark();
  const { q } = useLocalSearchParams<{ q?: string }>();
  const { state, user } = useAuth(),
    { theme, styles } = useThemeStyles(createStyles),
    toast = useToast(),
    reduced = useReducedMotionPreference();
  const [query, setQuery] = useState(typeof q === "string" ? q.slice(0, 200) : ""),
    [term, setTerm] = useState(query),
    [tab, setTab] = useState<SearchTab>("ALL");
  const [filters, setFilters] = useState<SearchFilters>(emptySearchFilters),
    [draft, setDraft] = useState(filters),
    [filterOpen, setFilterOpen] = useState(false),
    [filterError, setFilterError] = useState("");
  const [rows, setRows] = useState<SearchResult[]>([]),
    [loadedScope, setLoadedScope] = useState(""),
    [remaining, setRemaining] = useState<SearchRequest[]>([]),
    [warning, setWarning] = useState(""),
    [loading, setLoading] = useState(false),
    [more, setMore] = useState(false),
    [error, setError] = useState(""),
    [ready, setReady] = useState(true),
    [retry, setRetry] = useState(0),
    [recents, setRecents] = useState<string[]>([]),
    [trending, setTrending] = useState<TrendingPost[]>([]);
  const generation = useRef(0),
    paging = useRef(false),
    bookmarkLocks = useRef(new Set<string>()),
    recentRef = useRef<string[]>([]);
  const requestPage = useCallback(
    (requests: SearchRequest[], signal: AbortSignal) =>
      searchAcross(requests, ({ source, cursor }) =>
        api<SearchPage>(discoveryPath(searchTerm(term, source), source, filters, cursor), {
          signal,
          cache: "no-store",
          timeoutMs: 15000,
        }),
      ),
    [term, filters],
  );
  const requestController = useRef<AbortController | null>(null);
  const scope = JSON.stringify([user?.id, user?.universityId, term, tab, filters]),
    active = useRef(scope);
  active.current = scope;
  const preparingSearch = Boolean(query.trim()) && query.trim() !== term;
  const recentKey = `search-recents.${user?.id ?? "anonymous"}`;
  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    let live = true;
    recentRef.current = [];
    setRecents([]);
    if (user)
      void readMigratedPrivateCache(`k1.search.recents.v1.${user?.id}`, recentKey, user!.id)
        .then((raw) => {
          if (!live || !raw) return;
          try {
            const parsed: unknown = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              const safe = parsed
                .filter((s): s is string => typeof s === "string" && s.length <= 200)
                .slice(0, 8);
              recentRef.current = safe;
              setRecents(safe);
            }
          } catch {
            /* Ignore an incomplete local history. */
          }
        })
        .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [recentKey, user?.id]);
  useEffect(() => {
    if (!user?.id) return;
    const controller = new AbortController();
    // A quiet extra: without a connection the page simply starts with the search field.
    api<{ posts: TrendingPost[] }>("/v1/discovery/trending", { signal: controller.signal, timeoutMs: 12000 })
      .then((result) => { if (!controller.signal.aborted) setTrending(result.posts ?? []); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [user?.id, user?.universityId]);
  function remember() {
    const value = query.trim();
    if (!user || !value || value === HISTORY) return;
    const next = [value, ...recentRef.current.filter((r) => r !== value)].slice(0, 8);
    recentRef.current = next;
    setRecents(next);
    void writeCache(recentKey, JSON.stringify(next)).catch(() => undefined);
  }
  useEffect(() => {
    const version = ++generation.current,
      controller = new AbortController();
    paging.current = false;
    setMore(false);
    setError("");
    setRemaining([]);
    setWarning("");
    requestController.current = controller;
    if (!user || !term.replace(/^@+/, "").trim() || query.trim() !== term) {
      setLoading(false);
      return () => controller.abort();
    }
    setLoading(true);
    void requestPage(initialSearch(tab), controller.signal)
      .then((page) => {
        if (controller.signal.aborted || generation.current !== version || active.current !== scope) return;
        setRows(page.results);
        setRemaining(page.next);
        setWarning(page.warning);
        setReady(page.ready);
        setLoadedScope(scope);
      })
      .catch((e) => {
        if (!controller.signal.aborted && generation.current === version) {
          setError(
            e instanceof Error ? e.message : "Search could not load. Check your connection and retry.",
          );
        }
      })
      .finally(() => {
        if (generation.current === version) setLoading(false);
      });
    return () => controller.abort();
  }, [requestPage, scope, retry, term, query, tab, user?.id]);
  const visible = query.trim() && !preparingSearch && loadedScope === scope ? rows : [];
  function changeQuery(value: string) {
    setQuery(value.slice(0, 200));
    setTab("ALL");
  }
  async function next() {
    if (
      !remaining.length ||
      !requestController.current ||
      loading ||
      paging.current ||
      query.trim() !== term ||
      loadedScope !== scope
    )
      return;
    paging.current = true;
    setMore(true);
    const version = generation.current;
    try {
      const page = await requestPage(remaining, requestController.current.signal);
      if (version === generation.current && active.current === scope) {
        setRows((old) => mergeSearchResults(old, page.results));
        setRemaining(page.next);
        setWarning(page.warning);
        setError("");
      }
    } catch (e) {
      if (version === generation.current)
        toast(e instanceof Error ? e.message : "Could not load more results.", "error");
    } finally {
      if (version === generation.current) {
        paging.current = false;
        setMore(false);
      }
    }
  }
  const bookmark = useCallback(
    async (post: FeedPostData) => {
      if (bookmarkLocks.current.has(post.id)) return;
      bookmarkLocks.current.add(post.id);
      const currentScope = active.current;
      try {
        await saveBookmark(post.id, !post.bookmarked);
        if (active.current === currentScope)
          setRows((old) =>
            old.map((r) =>
              r.kind === "POST" && r.id === post.id
                ? { ...r, post: { ...r.post, bookmarked: !post.bookmarked } }
                : r,
            ),
          );
      } catch (e) {
        toast(e instanceof Error ? e.message : "Could not update saved posts.", "error");
      } finally {
        bookmarkLocks.current.delete(post.id);
      }
    },
    [toast, saveBookmark],
  );
  const render = ({ item }: { item: SearchResult }) => {
    if (item.kind === "POST")
      return (
        <FeedPost
          post={item.post}
          onBookmark={(p) => void bookmark(p)}
          onShare={(p) => void sharePostLink(p).catch(() => toast("Could not open sharing.", "error"))}
          onDeleted={(id) => setRows((old) => old.filter((r) => r.id !== id))}
          onFeedback={toast}
          onChanged={(post) =>
            setRows((old) => old.map((r) => (r.kind === "POST" && r.id === post.id ? { ...r, post } : r)))
          }
        />
      );
    if (item.kind === "PERSON")
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View ${item.name}'s profile`}
          onPress={() =>
            router.push({
              pathname: "/student-profile",
              params: { id: item.id },
            })
          }
          style={styles.result}
        >
          <ProfileAvatar size={48} name={item.name} imageUrl={item.avatarUrl} />
          <View style={styles.resultCopy}>
            <View style={styles.nameRow}>
              <Text style={styles.name}>{item.name}</Text>
              {item.verified ? <VerifiedBadge kind={item.badge_kind} size={14} /> : null}
            </View>
            <Text style={styles.muted}>
              @{item.username ?? "student"}
              {item.followed ? " · Following" : ""}
            </Text>
            {item.bio ? (
              <Text numberOfLines={2} style={styles.body}>
                {item.bio}
              </Text>
            ) : null}
            {item.university ? (
              <Text numberOfLines={1} style={styles.muted}>
                {item.university}
              </Text>
            ) : null}
          </View>
          <Ionicons name="chevron-forward" color={theme.textMuted} size={18} />
        </Pressable>
      );
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open reply by ${item.name}`}
        onPress={() =>
          router.push({
            pathname: "/post",
            params: { id: item.postId, reply: item.id },
          })
        }
        style={styles.result}
      >
        <ProfileAvatar size={38} name={item.name} imageUrl={item.avatarUrl} />
        <View style={styles.resultCopy}>
          <Text style={styles.name}>
            {item.name} <Text style={styles.muted}>@{item.username}</Text>
          </Text>
          <Text style={styles.muted}>Reply in {item.parentTitle}</Text>
          <Text style={styles.body}>{item.body}</Text>
        </View>
      </Pressable>
    );
  };
  const filterCount = Object.keys(filters).filter(
    (key) => filters[key as keyof SearchFilters] !== emptySearchFilters[key as keyof SearchFilters],
  ).length;
  if (state === "anonymous") return <Redirect href="/(auth)/welcome" />;
  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <View style={styles.page}>
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/feed"))}
            style={styles.icon}
          >
            <Ionicons name="arrow-back" color={theme.text} size={23} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <SearchField
              autoFocus
              value={query}
              onChangeText={changeQuery}
              placeholder="Search"
              onSubmitEditing={() => {
                remember();
                setTerm(query.trim());
              }}
              onFilterPress={
                tab === "PEOPLE"
                  ? undefined
                  : () => {
                      setDraft(filters);
                      setFilterError("");
                      setFilterOpen(true);
                      Keyboard.dismiss();
                    }
              }
            />
          </View>
        </View>
        <View style={styles.tabs}>
          {searchTabs.map((value) => (
            <Pressable
              key={value}
              accessibilityRole="tab"
              aria-selected={tab === value}
              onPress={() => {
                setTab(value);
                remember();
              }}
              style={[styles.tab, tab === value && styles.activeTab]}
            >
              <Text style={[styles.tabText, tab === value && { color: theme.accentText }]}>
                {value[0] + value.slice(1).toLowerCase()}
              </Text>
            </Pressable>
          ))}
        </View>
        {tab !== "PEOPLE" && filterCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setDraft(filters);
              setFilterOpen(true);
            }}
            style={styles.applied}
          >
            <Ionicons name="options-outline" size={15} color={theme.brand} />
            <Text style={styles.muted}>
              {filterCount} active {filterCount === 1 ? "filter" : "filters"}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear all search filters"
              onPress={() => setFilters(emptySearchFilters)}
              style={styles.clear}
            >
              <Text style={styles.link}>Clear</Text>
            </Pressable>
          </Pressable>
        ) : null}
        <FlatList
          key={scope}
          data={visible}
          keyExtractor={(item) => `${item.kind}:${item.id}`}
          renderItem={render}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={styles.list}
          ListHeaderComponent={
            preparingSearch || loading ? (
              <SearchLoading
                label={
                  term === HISTORY ? "Opening what you viewed…" : tab === "ALL"
                    ? "Searching people and posts…"
                    : tab === "PEOPLE"
                      ? "Searching people…"
                      : "Searching posts and replies…"
                }
                shape={tab === "PEOPLE" ? "list" : "posts"}
                hasResults={visible.length > 0}
              />
            ) : error ? (
              <View style={styles.empty}>
                <Text accessibilityRole="alert" style={styles.body}>
                  {error}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setRetry((n) => n + 1)}
                  style={styles.button}
                >
                  <Text style={styles.buttonText}>Retry search</Text>
                </Pressable>
              </View>
            ) : term === HISTORY && visible.length ? (
              <View style={styles.history}>
                <Text accessibilityRole="header" style={styles.heading}>Viewed by you</Text>
                <Text style={styles.muted}>Newest first. Only you can see this list.</Text>
              </View>
            ) : null
          }
          ListEmptyComponent={
            !loading &&
            !preparingSearch &&
            !error &&
            !warning &&
            (!term.replace(/^@+/, "").trim() || loadedScope === scope) ? (
              <View style={styles.empty}>
                <Ionicons
                  name={!term ? "search-outline" : "file-tray-outline"}
                  color={theme.brand}
                  size={32}
                />
                <Text style={styles.heading}>
                  {!term.replace(/^@+/, "").trim()
                    ? "Find your campus conversation"
                    : !ready
                      ? "Search is being connected"
                      : term === HISTORY
                        ? "Nothing viewed yet"
                        : "No results yet"}
                </Text>
                <Text style={styles.muted}>
                  {!term.replace(/^@+/, "").trim()
                    ? "Search a word, a name, or use @ for usernames."
                    : !ready
                      ? "Try again shortly."
                      : term === HISTORY
                        ? "Posts you read and videos you watch are listed here."
                        : "Try another word or adjust your filters."}
                </Text>
                {!term ? (
                  <Pressable accessibilityRole="button" accessibilityHint="You can also type a full stop in the search field" onPress={() => changeQuery(HISTORY)} style={styles.historyLink}>
                    <Ionicons name="eye-outline" size={20} color={theme.accentText} />
                    <Text style={[styles.name, { flex: 1 }]}>What you viewed before</Text>
                    <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
                  </Pressable>
                ) : null}
                {!term && trending.length ? (
                  <View style={{ alignSelf: "stretch", marginTop: 26 }}>
                    <Text accessibilityRole="header" style={styles.name}>Trending on your campus</Text>
                    {trending.map((post, index) => (
                      <Pressable key={post.id} accessibilityRole="button" accessibilityLabel={`Number ${index + 1}: ${post.title}, by ${post.author}`} onPress={() => router.push({ pathname: "/post", params: { id: post.id } })} style={styles.trend}>
                        <Text style={styles.trendRank}>{index + 1}</Text>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text numberOfLines={2} style={styles.body}>{post.title}</Text>
                          <Text numberOfLines={1} style={styles.muted}>{post.author}{post.comments ? `, ${post.comments} ${post.comments === 1 ? "person" : "people"} talking` : post.likes ? `, ${post.likes} ${post.likes === 1 ? "like" : "likes"}` : ""}</Text>
                        </View>
                        {post.image ? <Image source={{ uri: post.image }} resizeMode="cover" style={styles.trendPicture} /> : post.video ? <Ionicons name="play-circle-outline" size={26} color={theme.textMuted} /> : null}
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                {!term && recents.length ? (
                  <View style={{ alignSelf: "stretch", marginTop: 24 }}>
                    <View style={styles.nameRow}>
                      <Text style={styles.name}>Recent searches</Text>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => {
                          recentRef.current = [];
                          setRecents([]);
                          void writeCache(recentKey, null).catch(() => undefined);
                        }}
                        style={styles.clear}
                      >
                        <Text style={styles.link}>Clear</Text>
                      </Pressable>
                    </View>
                    {recents.map((value) => (
                      <Pressable
                        key={value}
                        accessibilityRole="button"
                        onPress={() => changeQuery(value)}
                        style={styles.recent}
                      >
                        <Ionicons name="time-outline" size={18} color={theme.textMuted} />
                        <Text style={styles.body}>{value}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null
          }
          ListFooterComponent={
            remaining.length > 0 && !preparingSearch && !loading && !error ? (
              <Pressable
                accessibilityRole="button"
                disabled={more}
                onPress={() => void next()}
                style={styles.more}
              >
                {more ? (
                  <InlineLoading color={theme.brand} />
                ) : (
                  <Text style={styles.link}>{warning ? warning + " Retry" : "Load more results"}</Text>
                )}
              </Pressable>
            ) : null
          }
          initialNumToRender={5}
          maxToRenderPerBatch={5}
          windowSize={5}
        />
      </View>
      <Modal
        transparent
        animationType={reduced ? "none" : "slide"}
        visible={filterOpen}
        onRequestClose={() => setFilterOpen(false)}
      >
        <View style={styles.scrim}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close search filters"
            onPress={() => setFilterOpen(false)}
            style={StyleSheet.absoluteFill}
          />
          <SafeAreaView edges={["bottom"]} style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.heading}>Search filters</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close filters"
                onPress={() => setFilterOpen(false)}
                style={styles.icon}
              >
                <Ionicons name="close" size={23} color={theme.text} />
              </Pressable>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
              <Text style={styles.label}>Posted by</Text>
              <View style={styles.searchControl}>
                <Ionicons name="at" size={19} color={theme.accentText} />
                <TextInput
                  accessibilityLabel="From username"
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={41}
                  placeholder="Username"
                  placeholderTextColor={theme.textMuted}
                  value={draft.from}
                  onChangeText={(from) => setDraft((old) => ({ ...old, from }))}
                  style={styles.input}
                />
              </View>
              <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
                {(["since", "until"] as const).map((key) => (
                  <View key={key} style={{ flexGrow: 1, flexBasis: 136 }}>
                    <Text style={styles.label}>{key === "since" ? "From" : "Through"} (UTC)</Text>
                    <View style={styles.searchControl}>
                      <Ionicons name="calendar-outline" color={theme.accentText} size={17} />
                      <TextInput
                        accessibilityLabel={key + " date YYYY-MM-DD"}
                        keyboardType="number-pad"
                        maxLength={10}
                        placeholder="YYYY-MM-DD"
                        placeholderTextColor={theme.textMuted}
                        value={draft[key]}
                        onChangeText={(value) => {
                          const digits = value.replace(/\D/g, "").slice(0, 8);
                          const date = [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6)]
                            .filter(Boolean)
                            .join("-");
                          setDraft((old) => ({ ...old, [key]: date }));
                        }}
                        style={styles.input}
                      />
                    </View>
                  </View>
                ))}
              </View>
              <Text style={styles.label}>Language</Text>
              <View style={styles.choices}>
                {languages.map(([key, label]) => (
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ checked: draft.language === key }}
                    key={key}
                    onPress={() => setDraft((old) => ({ ...old, language: key }))}
                    style={[styles.choice, draft.language === key && styles.chosen]}
                  >
                    <Text style={[styles.body, draft.language === key && { color: theme.brand }]}>
                      {label}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.label}>Your activity</Text>
              {activities.map(([key, label]) => (
                <Pressable
                  key={key}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: draft.activity === key }}
                  onPress={() => setDraft((old) => ({ ...old, activity: key }))}
                  style={[
                    styles.activity,
                    {
                      paddingHorizontal: 10,
                      borderRadius: 14,
                      backgroundColor: draft.activity === key ? theme.surfaceTint : "transparent",
                    },
                  ]}
                >
                  <Ionicons
                    name={draft.activity === key ? "checkmark-circle" : "ellipse-outline"}
                    color={draft.activity === key ? theme.brand : theme.textMuted}
                    size={22}
                  />
                  <Text style={styles.body}>{label}</Text>
                </Pressable>
              ))}
              <View style={styles.activity}>
                <Text style={[styles.body, { flex: 1 }]}>Exclude replies</Text>
                <Switch
                  accessibilityLabel="Exclude replies"
                  value={draft.excludeReplies}
                  onValueChange={(value) => setDraft((old) => ({ ...old, excludeReplies: value }))}
                  trackColor={{ true: theme.deepBrand }}
                />
              </View>
              {filterError ? (
                <Text accessibilityRole="alert" style={{ color: theme.error }}>
                  {filterError}
                </Text>
              ) : null}
            </ScrollView>
            <View style={styles.sheetFooter}>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setDraft(emptySearchFilters);
                  setFilterError("");
                }}
                style={styles.clear}
              >
                <Text style={styles.link}>Reset</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  const invalid = searchFilterError(draft);
                  if (invalid) {
                    setFilterError(invalid);
                    return;
                  }
                  setFilters(draft);
                  setFilterOpen(false);
                  remember();
                }}
                style={[styles.button, { flex: 1 }]}
              >
                <Text style={styles.buttonText}>Apply filters</Text>
              </Pressable>
            </View>
          </SafeAreaView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
const createStyles = (theme: Theme) =>
  StyleSheet.create({
    safe: { backgroundColor: theme.canvas, flex: 1 },
    page: { alignSelf: "center", width: "100%", maxWidth: 620, flex: 1 },
    header: { flexDirection: "row", alignItems: "center", padding: 10, gap: 5 },
    icon: {
      minWidth: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    tabs: {
      flexDirection: "row",
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.border,
    },
    tab: {
      flex: 1,
      minHeight: 48,
      alignItems: "center",
      justifyContent: "center",
      borderBottomWidth: 2,
      borderBottomColor: "transparent",
    },
    activeTab: { borderBottomColor: theme.brand },
    tabText: {
      color: theme.textMuted,
      fontFamily: theme.font.semibold,
      fontSize: 13,
    },
    list: { paddingHorizontal: 15, paddingBottom: 35 },
    result: {
      flexDirection: "row",
      gap: 11,
      paddingVertical: 18,
      borderBottomColor: theme.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    resultCopy: { flex: 1, gap: 4 },
    nameRow: { flexDirection: "row", alignItems: "center", gap: 5 },
    name: {
      fontFamily: theme.font.semibold,
      fontSize: 14,
      color: theme.text,
      flexShrink: 1,
    },
    body: {
      fontFamily: theme.font.body,
      fontSize: 14,
      lineHeight: 21,
      color: theme.text,
    },
    muted: {
      fontFamily: theme.font.body,
      fontSize: 12,
      lineHeight: 19,
      color: theme.textMuted,
    },
    link: { fontFamily: theme.font.semibold, fontSize: 13, color: theme.brand },
    clear: { padding: 12, marginLeft: "auto", minHeight: 44 },
    applied: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingLeft: 16,
      backgroundColor: theme.surfaceMuted,
    },
    heading: {
      fontFamily: theme.font.display,
      fontSize: 23,
      color: theme.text,
      marginVertical: 8,
    },
    empty: {
      alignItems: "center",
      paddingVertical: 45,
      paddingHorizontal: 18,
      gap: 8,
    },
    history: { gap: 3, paddingBottom: 14 },
    historyLink: { alignSelf: "stretch", marginTop: 22, minHeight: 50, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border },
    trend: { minHeight: 60, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 9 },
    trendRank: { width: 24, textAlign: "center", color: theme.accentText, fontFamily: theme.font.bold, fontSize: 17 },
    trendPicture: { width: 52, height: 52, borderRadius: 10, backgroundColor: theme.surfaceMuted },
    recent: {
      flexDirection: "row",
      alignItems: "center",
      gap: 13,
      minHeight: 52,
    },
    button: {
      backgroundColor: theme.deepBrand,
      borderRadius: 13,
      alignItems: "center",
      justifyContent: "center",
      minHeight: 50,
      paddingHorizontal: 20,
      marginTop: 10,
    },
    buttonText: {
      color: "white",
      fontFamily: theme.font.semibold,
      fontSize: 14,
    },
    more: { minHeight: 54, alignItems: "center", justifyContent: "center" },
    scrim: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,.45)",
      justifyContent: "flex-end",
    },
    sheet: {
      backgroundColor: theme.surface,
      maxHeight: "92%",
      borderTopLeftRadius: 30,
      borderTopRightRadius: 30,
      width: "100%",
      maxWidth: 640,
      alignSelf: "center",
    },
    sheetHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingVertical: 8,
    },
    form: { paddingHorizontal: 22, paddingBottom: 10 },
    label: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 13,
      marginTop: 17,
      marginBottom: 9,
    },
    input: { flex: 1, color: theme.text, fontSize: 13, paddingVertical: 12, fontFamily: theme.font.body },
    searchControl: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: 15,
      minHeight: 50,
      paddingHorizontal: 10,
      backgroundColor: theme.surfaceMuted,
    },
    choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    choice: {
      paddingHorizontal: 12,
      minHeight: 44,
      justifyContent: "center",
      borderRadius: 16,
      borderColor: theme.border,
      borderWidth: 1,
    },
    chosen: { backgroundColor: theme.surfaceTint, borderColor: theme.brand },
    activity: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minHeight: 48,
    },
    sheetFooter: {
      flexDirection: "row",
      gap: 15,
      alignItems: "center",
      padding: 16,
    },
  });
