import { usePostBookmark } from "@/src/components/post-bookmark";
import { FeedSkeleton } from "@/src/components/skeleton";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "@/src/lib/haptics";
import { useFocusEffect, useLocalSearchParams, router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Animated, Image, Platform, Pressable, RefreshControl, StyleSheet, Text, useWindowDimensions, View, type ViewToken } from "react-native";
import { useScrollAnalytics } from "@/src/lib/scroll-analytics";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "@/src/auth/auth-context";
import { FeedTabs, type FeedTopic } from "@/src/components/feed-tabs";
import { FeedOutbox } from "@/src/components/feed-outbox";
import { FeedMotion, FeedCell } from "@/src/components/feed-motion";
import { followedAccounts, followedPosts, followingPage } from "@/src/lib/following-feed";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { SlideIn } from "@/src/components/slide-in";
import { FeedPost } from "@/src/components/feed-post";
import { PostCreationMenu } from "@/src/components/post-creation-menu";
import type { MediaPlaybackHandle } from "@/src/components/media-preview";
import { PostLinkDialog } from "@/src/components/post-menu";
import { ApiError, api, peekApiCache } from "@/src/lib/api";
import { sharePostLink, wasPostDeleted, type FeedPostData } from "@/src/lib/feed-posts";
import { mergeById, refreshVisibleFeed, type FeedPage, type SocialFeedPost } from "@/src/lib/feed-social";
import { recordPostView } from "@/src/lib/post-views";
import { applyPostViewCounts } from "@/src/lib/feed-view-state";

import {opportunityTypes,opportunityLabels} from '../../../packages/contracts/src/opportunities';
import {ChoiceField} from '@/src/components/choice-field';

const emptyFeedIllustration = require("@/assets/illustrations/feed-empty-v2.png");
function safePosts(page: FeedPage | null | undefined): SocialFeedPost[] {
  return Array.isArray(page?.posts)
    ? page.posts.filter((post) => Boolean(post && typeof post.id === "string"))
    : [];
}
function FeedEmptyState({ filtered }: { filtered: boolean }) {
  const { styles } = useThemeStyles(createStyles);
  return <View style={styles.emptyState}><Image accessible={false} resizeMode="contain" source={emptyFeedIllustration} style={styles.emptyIllustration} /><Text style={styles.emptyTitle}>{filtered ? "No matching posts" : "No posts here yet"}</Text><Text style={styles.emptyBody}>{filtered ? "Try another search or choose a different update type." : "Student posts, campus updates and conversations will appear here."}</Text></View>;
}
export default function FeedScreen() {
  const saveBookmark = usePostBookmark();
  const recordScroll = useScrollAnalytics("/feed");
  const { theme, styles } = useThemeStyles(createStyles);
  const reduced=useReducedMotionPreference();
  const scroll=useRef(new Animated.Value(0)).current;
  const [height,setHeight]=useState(0);
  const motion=useMemo(()=>({scroll,height,reduced}),[scroll,height,reduced]);
  const scrollMotion = useMemo(()=>Animated.event([{nativeEvent:{contentOffset:{y:scroll}}}],{
    useNativeDriver:true,listener:recordScroll,
  }),[scroll,recordScroll]);
  const { width } = useWindowDimensions();
  const { user, state: authState } = useAuth();
  const [posts, setPosts] = useState<SocialFeedPost[]>([]);
  const { hashtag } = useLocalSearchParams<{ hashtag?: string }>();
  const [query, setQuery] = useState(hashtag ?? "");
  useEffect(() => { if (typeof hashtag === "string") { setQuery(hashtag); setSelected("All"); } }, [hashtag]);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<FeedTopic>("All");
  const [opportunityType,setOpportunityType] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pageError, setPageError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [copyId, setCopyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const loadVersion = useRef(0);
  const paging = useRef(false);
  const loadedScope = useRef("");
  const pendingBookmarks = useRef(new Set<string>());
  const viewer = useRef<string | null>(null);
  const videoHandles = useRef(new Map<string, MediaPlaybackHandle>());
  const visibleVideoId = useRef<string | null>(null);
  const visiblePosts = useRef<string[]>([]);
  const feedFocused = useRef(false);
  const appActive = useRef(AppState.currentState === "active");
  viewer.current = authState === "authenticated" ? user?.id ?? null : null;

  const setVideoPlayback = useCallback((postId: string | null) => {
    for (const [id, handle] of videoHandles.current) {
      handle.setViewportVisible(id === postId);
    }
  }, []);

  // FlatList already computes visibility natively. Reuse that signal for autoplay
  // instead of measuring every mounted video during every scroll frame.
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 70, minimumViewTime: 250 }).current;
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const viewerId = viewer.current;
    const viewCounts: Promise<readonly [string, number | null]>[] = [];
    const ids: string[] = [];
    for (const token of viewableItems) {
      const post = token.item as SocialFeedPost;
      if (!token.isViewable || !post?.id) continue;
      ids.push(post.id);
      if (viewerId) {
        viewCounts.push(recordPostView(post.id, viewerId).then(count => [post.id, count] as const));
      }
    }
    // A mixed post on its photo slide must not claim the active player.
    visiblePosts.current = ids;
    const nextVideoId = ids.find(id => videoHandles.current.has(id)) ?? null;
    visibleVideoId.current = nextVideoId;
    setVideoPlayback(feedFocused.current && appActive.current ? nextVideoId : null);
    if (viewCounts.length) void Promise.all(viewCounts).then(entries => {
      if (viewer.current !== viewerId) return;
      const counts = new Map(entries.filter((entry): entry is readonly [string, number] => entry[1] !== null));
      if (counts.size) setPosts(items => applyPostViewCounts(items, counts));
    });
  }).current;

  const registerVideoHandle = useCallback((postId: string, handle: MediaPlaybackHandle | null) => {
    if (!handle) {
      // The child unregisters during teardown, after Expo may have released its
      // player. Unregistering is bookkeeping; the native hook owns its release.
      videoHandles.current.delete(postId);
    } else {
      videoHandles.current.set(postId, handle);
    }
    const nextVideoId = visiblePosts.current.find(id => videoHandles.current.has(id)) ?? null;
    visibleVideoId.current = nextVideoId;
    setVideoPlayback(feedFocused.current && appActive.current ? nextVideoId : null);
  }, [setVideoPlayback]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      appActive.current = state === "active";
      setVideoPlayback(appActive.current && feedFocused.current ? visibleVideoId.current : null);
    });
    return () => subscription.remove();
  }, [setVideoPlayback]);

  useEffect(() => () => setVideoPlayback(null), [setVideoPlayback]);

  useEffect(() => { const timer = setTimeout(() => setSearch(query.trim()), 300); return () => clearTimeout(timer); }, [query]);
  const following = selected === "Following";
  const accounts = useRef(new Set<string>());
  const filteredByServer = useRef(false);
  const completedScope = useRef("");
  const requests = useRef<AbortController | null>(null);
  const path = useMemo(() => `/v1/student/feed?limit=${selected==="Following"?40:20}&q=${encodeURIComponent(search)}${selected === "All" && !search ? "&order=ranked" : ""}${selected === "All" || selected==="Following" ? "" : `&category=${selected.toUpperCase()}`}${selected === "Opportunity" && opportunityType ? `&opportunityType=${opportunityType}` : ""}`, [search, selected, opportunityType]);
  const scope = JSON.stringify([user?.id,user?.universityId,selected,path]);
  const load = useCallback(async (refresh = false) => {
    const version = ++loadVersion.current;
    requests.current?.abort();
    const controller = new AbortController();
    requests.current = controller;
    const read = <T,>(url:string) => api<T>(url,{signal:controller.signal,timeoutMs:15_000,cache:refresh?"reload":"default"});
    paging.current = false; setLoadingMore(false); setPageError("");
    const newScope = loadedScope.current !== scope;
    const cached = !following && !refresh ? peekApiCache<FeedPage>(path, { allowStale: true }) : undefined;
    if (newScope) {
      completedScope.current = "";
      loadedScope.current = scope;
      setPosts(safePosts(cached).filter((post) => !wasPostDeleted(post.id)));
      setCursor(cached?.nextCursor ?? null);
    }
    if (refresh) setRefreshing(true); else if (newScope) setLoading(!cached);
    setError("");
    try {
      let response:FeedPage;
      if (following && user) {
        const page=await followedPosts(path,null,read);
        if (version!==loadVersion.current) return;
        filteredByServer.current=!!page;
        if (page) response=page;
        else {
          const ids=await followedAccounts(user.id,read);
          if (version!==loadVersion.current) return;
          accounts.current=ids;
          response=await followingPage(path,ids,null,read);
        }
      } else response=following?{posts:[]}:await read<FeedPage>(path);
      if (version === loadVersion.current) {
        completedScope.current = scope;
        const incoming = safePosts(response).filter((post) => !wasPostDeleted(post.id));
        // Returning from a conversation refreshes visible data without discarding loaded pages.
        setPosts((current) => newScope || refresh || following
          ? mergeById([], incoming)
          : refreshVisibleFeed(current, incoming).filter((post) => !wasPostDeleted(post.id)));
        if (newScope || refresh || following) setCursor(response.nextCursor ?? null);
      }
    } catch (caught) { if (version === loadVersion.current) setError(caught instanceof ApiError ? caught.message : "Posts could not be loaded. Check your connection."); }
    finally { if (version === loadVersion.current) { setLoading(false); setRefreshing(false); } }
  }, [path, scope, following, user?.id]);
  useFocusEffect(useCallback(() => {
    feedFocused.current = true;
    setVideoPlayback(appActive.current ? visibleVideoId.current : null);
    // Tab switches preserve both the page cursor and the exact card under the
    // reader's finger. A failed or aborted first load still retries on return.
    if (completedScope.current !== scope) void load();
    else {
      const controller = new AbortController();
      requests.current = controller;
      paging.current = false;
      setLoadingMore(false);
      setRefreshing(false);
      setPosts(items => items.some(post=>wasPostDeleted(post.id))
        ? items.filter(post=>!wasPostDeleted(post.id)) : items);
    }
    return () => {
      feedFocused.current = false;
      requests.current?.abort();
      loadVersion.current++;
      setVideoPlayback(null);
    };
  }, [load, scope, setVideoPlayback]));
  async function loadMore() {
    if (!cursor || paging.current || loading || refreshing) return;
    paging.current = true; setLoadingMore(true); setPageError("");
    const version = loadVersion.current;
    try {
      const signal=requests.current?.signal;
      const read=<T,>(url:string)=>api<T>(url,{ timeoutMs: 15_000, ...(signal ? {signal} : {}) });
      const response = following ? (filteredByServer.current ? await followedPosts(path,cursor,read) : null) ?? await followingPage(path,accounts.current,cursor,read)
        : await read<FeedPage>(path+"&cursor="+encodeURIComponent(cursor));
      if (version === loadVersion.current) { setPosts((items) => mergeById(items, safePosts(response)).filter((post) => !wasPostDeleted(post.id))); setCursor(response.nextCursor ?? null); setError(""); }
    } catch (caught) { if (version === loadVersion.current) setPageError(caught instanceof ApiError ? caught.message : "Couldn’t load older posts."); }
    finally { if (version === loadVersion.current) { paging.current = false; setLoadingMore(false); } }
  }
  useEffect(() => { if (!feedback) return; const timeout = setTimeout(() => setFeedback(""), 4500); return () => clearTimeout(timeout); }, [feedback]);
  // Server owns filtering, including exact hashtag boundaries and tenant visibility.
  const filtered = loadedScope.current === scope ? posts : [];
  const toggleBookmark = useCallback(async (post: FeedPostData) => {
    if (pendingBookmarks.current.has(post.id)) return;
    pendingBookmarks.current.add(post.id); void Haptics.selectionAsync();
    const next = !post.bookmarked;
    setPosts((items) => items.map((item) => item.id === post.id ? { ...item, bookmarked: next } : item));
    try { await saveBookmark(post.id, next); }
    catch { setPosts((items) => items.map((item) => item.id === post.id ? { ...item, bookmarked: !next } : item)); setFeedback("Saved posts could not be updated. Your previous state was restored."); }
    finally { pendingBookmarks.current.delete(post.id); }
  }, [saveBookmark]);
  const sharePost = useCallback(async (post: FeedPostData) => {
    void Haptics.selectionAsync();
    try { const result = await sharePostLink(post); if (result === "copied") setFeedback("Post link copied."); if (result === "manual") setCopyId(post.id); }
    catch { setFeedback("The share menu could not open. Use Copy link in the post menu."); }
  }, []);
  const removePost = useCallback((id: string) => {
    loadVersion.current++; paging.current = false; setLoadingMore(false); setLoading(false); setRefreshing(false);
    setPosts((items) => items.filter((post) => post.id !== id).map((post) => post.quoted_post_id === id ? { ...post, quoted_post: null } : post));
  }, []);
  const changedPost = useCallback((changed: SocialFeedPost) => { setPosts((items) => items.map((post) => post.id === changed.id ? { ...post, ...changed } : post)); }, []);
  const bookmarkAction = useCallback((post: FeedPostData) => { void toggleBookmark(post); }, [toggleBookmark]);
  const shareAction = useCallback((post: FeedPostData) => { void sharePost(post); }, [sharePost]);
  const renderPost = useCallback(({ item }: { item: SocialFeedPost }) => <FeedPost post={item} onBookmark={bookmarkAction} onShare={shareAction} onDeleted={removePost} onFeedback={setFeedback} onChanged={changedPost} onVideoHandle={registerVideoHandle} videoAutoPlay />, [bookmarkAction, shareAction, removePost, changedPost, registerVideoHandle]);
  const compact = width < 360;
  const createButton = <Pressable accessibilityLabel="Share a post, event, sport or opportunity" accessibilityRole="button"
    onPress={() => setCreating(true)} style={({ pressed }) => [
      compact ? styles.composeInHeader : [styles.composeFab, { right: Math.max(22, (width - 540) / 2 + 22) }],
      pressed && styles.pressed,
    ]}>
    <Ionicons color="#FFFFFF" name="add" size={compact ? 24 : 29} />
  </Pressable>;
  return <SafeAreaView edges={["top"]} style={styles.screen}>
    <FeedOutbox owner={user?.id} onSent={()=>{if(feedFocused.current)void load();}}/>
    <FeedMotion.Provider value={motion}>
    <Animated.FlatList<SocialFeedPost> CellRendererComponent={FeedCell} onLayout={e=>setHeight(e.nativeEvent.layout.height)}
      onScroll={reduced?recordScroll:scrollMotion} scrollEventThrottle={reduced?250:16} contentContainerStyle={styles.listContent} data={filtered} initialNumToRender={4} keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" keyExtractor={(post) => post.id}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={theme.accentText} colors={[theme.deepBrand]} progressBackgroundColor={theme.surface} />} viewabilityConfig={viewabilityConfig} onViewableItemsChanged={onViewableItemsChanged}
      ListEmptyComponent={!loading && !error && !cursor ? following ? <Text style={styles.followEmpty}>No posts from accounts you follow yet.</Text> : <FeedEmptyState filtered={Boolean(search) || selected !== "All"} /> : null}
      ListHeaderComponent={<><SlideIn from={-12} reduced={reduced}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Search posts and people" onPress={()=>router.push({pathname:"/feed-search",params:{q:query}})} style={[styles.find,{backgroundColor:theme.surfaceTint,flex:1}]}>
          <Ionicons name="search-outline" size={20} color={theme.accentText}/>
          <Text numberOfLines={1} style={styles.findLabel}>{query || "Search"}</Text>
          {query ? <Pressable accessibilityRole="button" accessibilityLabel="Clear feed keyword" hitSlop={9} onPress={e=>{e.stopPropagation();setQuery("");}}>
            <Ionicons name="close-circle" size={21} color={theme.textMuted}/>
          </Pressable> : <Ionicons name="options-outline" size={19} color={theme.accentText}/>}
        </Pressable>
        {compact && createButton}
        </View>
        <FeedTabs selected={selected} onSelect={setSelected} reduced={reduced}/>
      </SlideIn>{selected === "Opportunity" ? <ChoiceField label="Opportunity category" value={opportunityType} options={[{value:"",label:"All opportunities"},...opportunityTypes.map(value=>({value,label:opportunityLabels[value]}))]} onChange={setOpportunityType}/> : null}{loading ? <FeedSkeleton /> : null}{error ? <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.error}><Ionicons color={theme.deepBrand} name="cloud-offline-outline" size={20} /><Text style={styles.errorText}>{error} Tap to retry.</Text></Pressable> : null}</>}
      onEndReachedThreshold={1.25}
      onEndReached={() => { if (!pageError && feedFocused.current && loadedScope.current===scope) void loadMore(); }}
      ListFooterComponent={cursor && pageError ? <Pressable accessibilityRole="button" accessibilityLabel="Retry older posts" onPress={()=>void loadMore()} style={styles.more}>
        <Text style={styles.moreText}>{pageError} Tap to retry.</Text>
      </Pressable> : loadingMore ? <FeedSkeleton count={1} /> : null}
      maxToRenderPerBatch={5} removeClippedSubviews={Platform.OS === "android"} updateCellsBatchingPeriod={40}
      renderItem={renderPost}
      showsVerticalScrollIndicator={false} style={[styles.list, { width: Math.min(width, 540) }]} windowSize={5} />
    </FeedMotion.Provider>
    {feedback ? <View pointerEvents="none" style={styles.feedbackRail}><View accessibilityRole="alert" style={styles.feedback}><Text style={styles.feedbackText}>{feedback}</Text></View></View> : null}
    {!compact && createButton}
    <PostCreationMenu visible={creating} onClose={() => setCreating(false)} />
    <PostLinkDialog id={copyId} onClose={() => setCopyId(null)} />
  </SafeAreaView>;
}
const createStyles = (theme: Theme) => StyleSheet.create({
  screen: { backgroundColor: theme.surface, flex: 1 }, list: { alignSelf: "center" }, listContent: { paddingBottom: 118, paddingHorizontal: 12, paddingTop: 8 }, find:{minHeight:45,borderRadius:17,marginHorizontal:3,marginBottom:4,flexDirection:"row",alignItems:"center",gap:11,paddingHorizontal:15},
  composeInHeader: { width: 44, height: 44, borderRadius: 18, marginBottom: 4, alignItems: "center", justifyContent: "center", backgroundColor: theme.deepBrand },
  findLabel:{color:theme.textMuted,fontFamily:theme.font.body,fontSize:14,flex:1},
  followEmpty:{textAlign:"center",padding:30,color:theme.textMuted,fontFamily:theme.font.medium,lineHeight:21},
  loading: { alignItems: "center", gap: 9, paddingVertical: 30 }, loadingText: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12.5 }, error: { alignItems: "center", backgroundColor: theme.surfaceMuted, borderRadius: 14, flexDirection: "row", gap: 11, marginTop: 18, minHeight: 72, padding: 14 }, errorText: { color: theme.textMuted, flex: 1, fontFamily: theme.font.body, fontSize: 12, lineHeight: 18 },
  emptyState: { alignItems: "center", minHeight: 450, paddingHorizontal: 20, paddingTop: 55 }, emptyIllustration: { height: 235, width: "100%" }, emptyTitle: { color: theme.text, fontFamily: theme.font.display, fontSize: 24, marginTop: 18, textAlign: "center" }, emptyBody: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 14, lineHeight: 21, marginTop: 8, maxWidth: 330, textAlign: "center" }, feedbackRail: { alignItems: "center", bottom: 176, left: 18, position: "absolute", right: 18 }, feedback: { backgroundColor: theme.surfaceGlassStrong, borderColor: theme.border, borderRadius: 14, borderWidth: 1, maxWidth: 500, padding: 13, width: "100%", ...theme.floatingShadow }, feedbackText: { color: theme.text, fontFamily: theme.font.medium, fontSize: 12, lineHeight: 18 }, composeFab: { alignItems: "center", backgroundColor: theme.deepBrand, borderRadius: 27, bottom: 106, height: 54, justifyContent: "center", position: "absolute", width: 54, ...theme.floatingShadow }, pressed: { opacity: 0.72 }, more: { minHeight: 48, alignItems: "center", justifyContent: "center", marginTop: 14 }, moreText: { color: theme.deepBrand, fontFamily: theme.font.semibold, fontSize: 13 },
});
