import { usePostBookmark } from "@/src/components/post-bookmark";
import { UploadActivity } from "@/src/components/upload-activity";
import { ProfileRefresh } from "@/src/components/profile-rail";
import { ProfileRail, useProfileRail } from "@/src/components/profile-rail";
import { SafeAreaView } from "react-native-safe-area-context";
import { ImageViewer } from "@/src/components/image-viewer";
import { ProfileSummary } from "@/src/components/profile-summary";
import { SlideIn } from "@/src/components/slide-in";
import { hasPublicBadge } from "@/src/lib/public-badges";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Haptics from "@/src/lib/haptics";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  Platform,
  Image,
  Modal,
  Pressable,
  ScrollView,
  RefreshControl,
  StyleSheet,
  Text,
  LayoutAnimation,
  View,
} from "react-native";

import { useAuth } from "@/src/auth/auth-context";
import {
  EmptyResult,
  InlineFeedback,
  ProductScreen,
  useReducedMotionPreference,
} from "@/src/components/product-ui";
import { CourseRepShortcut, useDashboardLinks } from "@/src/components/agent-shortcuts";
import { usePreferences } from "@/src/lib/preferences";
import { SectionHeading } from "@/src/components/section-heading";
import { ProfileAvatar } from "@/src/components/profile-avatar";
import { isStudentAvatar } from "@/src/lib/student-avatars";
import { ProfileCoverGradient, AvatarPicker } from "@/src/components/avatar-picker";
import { VerifiedBadge } from "@/src/components/visual-system";
import { refreshProfileResources, profileFailureMessage } from "@/src/lib/profile-refresh";
import { ApiError, api, peekApiCache } from "@/src/lib/api";
import { pickAndUpload } from "@/src/lib/uploads";
import { useToast } from "@/src/components/toast";
import { FeedPost as FeedPostCard } from "@/src/components/feed-post";
import { PostLinkDialog } from "@/src/components/post-menu";
import { sharePostLink, type FeedPostData } from "@/src/lib/feed-posts";
import { shareItem } from "@/src/lib/share-content";
import { mergeById, safeCount, type SocialFeedPost } from "@/src/lib/feed-social";
import { ProfileSkeleton, ListSkeleton, FeedSkeleton } from "@/src/components/skeleton";

type StudentProfile = {
  id: string;
  email: string;
  email_verified_at: string | null;
  username: string | null;
  display_name: string;
  first_name: string | null;
  last_name: string | null;
  biography: string | null;
  profile_image_url: string | null;
  cover_image_url: string | null;
  university_name: string | null;
  faculty_name: string | null;
  department_name: string | null;
  course_name: string | null;
  current_level: string | null;
  graduation_year: number | null;
  verification_status: string | null;
  public_badge_kind?: string | null;
  public_badge_verified?: boolean | null;
  follower_count?: number | null;
  following_count?: number | null;
};

type AcademicTerm = {
  id?: string;
  label?: string;
  term?: string;
  semester?: string;
  gpa?: string | number | null;
};
type Academic = {
  summary: {
    cgpa: string | number | null;
    total_units: string | number | null;
  } | null;
  terms: AcademicTerm[];
};
type Booking = {
  id: string;
  title: string;
  course_code: string;
  tutor_name: string;
  amount_kobo?: number | string | null;
  status: string;
  created_at: string;
};
type Order = {
  id: string;
  vendor_name: string;
  status: string;
  total_kobo?: number | string | null;
  created_at: string;
};
type Purchases = { tutorialBookings: Booking[]; orders: Order[] };
type FeedPost = {
  id: string;
  title: string;
  source_name: string;
  source_verified?: boolean;
  source_badge_kind?: string | null;
  bookmarked: boolean;
  published_at: string;
};
type Feed = { posts: FeedPost[] };
type TimelinePage = { posts: SocialFeedPost[]; nextCursor?: string | null };
type ProfilePayload = { profile: StudentProfile };
type Tab = "Posts" | "Overview" | "Reposts" | "Activity" | "Classes" | "Transactions";
type ResourceState = "idle" | "ready" | "stale" | "error";
type ActivityItem = {
  id: string;
  kind: "booking" | "order";
  resourceId: string;
  amount: string | null;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  detail: string;
  date: string;
};

const tabIcons = {
  Posts: "reader-outline",
  Overview: "grid-outline",
  Reposts: "repeat-outline",
  Activity: "time-outline",
  Classes: "book-outline",
  Transactions: "wallet-outline",
} as const;

const naira = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});
const nairaWithKobo = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function activityAmount(kobo: number | string | null | undefined) {
  if (kobo == null || (typeof kobo === "string" && !kobo.trim())) return null;
  const amount = Number(kobo);
  if (!Number.isSafeInteger(amount) || amount < 0) return null;
  return (amount % 100 === 0 ? naira : nairaWithKobo).format(amount / 100);
}

function safeArrayLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

function safeActivityDate(value: string): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "Recently";
  try {
    return new Intl.DateTimeFormat("en-NG", {
      day: "numeric",
      month: "short",
    }).format(new Date(timestamp));
  } catch {
    return "Recently";
  }
}

export default function ProfileScreen() {
  const { user } = useAuth();
  return <MyProfile key={user?.id ?? "signed-out"} />;
}

function MyProfile() {
  const saveBookmark = usePostBookmark();
  const { theme, styles } = useThemeStyles(createStyles);

  const { user, profile: sessionProfile, reloadProfile } = useAuth();
  const toast = useToast();
  const { hideCgpa } = usePreferences();
  const { dashboards, courseRep, hasActiveProfile } = useDashboardLinks();
  const [uploading, setUploading] = useState(false);
  const [viewPhoto, setViewPhoto] = useState<{uri:string;label:string}|null>(null);
  const [profile, setProfile] = useState<StudentProfile | null>(() =>
    peekApiCache<ProfilePayload>("/v1/student/me")?.profile ?? (sessionProfile as StudentProfile | null));
  const loadVersion = useRef(0);
  const [academics, setAcademics] = useState<Academic | null>(null);
  const [purchases, setPurchases] = useState<Purchases | null>(null);
  const [dismissedActivityIds, setDismissedActivityIds] = useState<string[]>([]);
  const [bookmarks, setBookmarks] = useState<FeedPost[]>([]);
  const [timeline, setTimeline] = useState<SocialFeedPost[]>([]);
  const [timelineCursor, setTimelineCursor] = useState<string | null>(null);
  const [timelineState, setTimelineState] = useState<ResourceState>("idle");
  const [timelineError, setTimelineError] = useState("");
  const [timelineLoadingMore, setTimelineLoadingMore] = useState(false);
  const timelineLoadVersion = useRef(0);
  const timelinePaging = useRef(false);
  const timelineLoaded = useRef(false);
  const [copyId, setCopyId] = useState<string | null>(null);
  const [academicState, setAcademicState] = useState<ResourceState>("idle");
  const [purchasesState, setPurchasesState] = useState<ResourceState>("idle");
  const [feedState, setFeedState] = useState<ResourceState>("idle");
  const [activeTab, setActiveTab] = useState<Tab>("Overview");
  const [refreshing, setRefreshing] = useState(false);
  const rail = useProfileRail(user?.id ?? "");
  const isTimeline = activeTab === "Posts" || activeTab === "Reposts";
  const timelinePath = "/v1/student/feed?" + (activeTab === "Posts" ? "author=" : "repostedBy=") + encodeURIComponent(user?.id ?? "") + "&limit=10";
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [dataNotice, setDataNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const reducedMotion = useReducedMotionPreference();

  const load = useCallback(async (refresh = false) => {
    const version = ++loadVersion.current;
    try {
      setError("");
      setDataNotice("");
      const [gpa, bought, feed] = await refreshProfileResources<ProfilePayload, Academic, Purchases, Feed>(refresh ? path => api(path, {cache: "reload"}) : api, (result) => {
        if (version !== loadVersion.current) return;
        if (result.status === "fulfilled") setProfile(result.value?.profile ?? null);
        else setError(profileFailureMessage(result.reason));
        setLoading(false);
      });
      if (version !== loadVersion.current) return;
      if (gpa.status === "fulfilled") {
        setAcademics({
          summary:
            gpa.value?.summary && typeof gpa.value.summary === "object"
              ? gpa.value.summary
              : null,
          terms: Array.isArray(gpa.value?.terms) ? gpa.value.terms : [],
        });
        setAcademicState("ready");
      } else {
        setAcademicState((current) =>
          current === "ready" || current === "stale" ? "stale" : "error",
        );
      }
      if (bought.status === "fulfilled") {
        const tutorialBookings = Array.isArray(bought.value?.tutorialBookings)
          ? bought.value.tutorialBookings
              .filter((booking) => Boolean(booking && typeof booking.id === "string"))
              .map((booking) => ({
                ...booking,
                course_code:
                  typeof booking.course_code === "string"
                    ? booking.course_code
                    : "Tutorial",
                tutor_name:
                  typeof booking.tutor_name === "string"
                    ? booking.tutor_name
                    : "Tutor",
                status:
                  typeof booking.status === "string" ? booking.status : "UNKNOWN",
                created_at:
                  typeof booking.created_at === "string"
                    ? booking.created_at
                    : "",
              }))
          : [];
        const orders = Array.isArray(bought.value?.orders)
          ? bought.value.orders
              .filter((order) => Boolean(order && typeof order.id === "string"))
              .map((order) => ({
                ...order,
                vendor_name:
                  typeof order.vendor_name === "string"
                    ? order.vendor_name
                    : "Vendor",
                status:
                  typeof order.status === "string" ? order.status : "UNKNOWN",
                created_at:
                  typeof order.created_at === "string"
                    ? order.created_at
                    : "",
              }))
          : [];
        setPurchases({ tutorialBookings, orders });
        setPurchasesState("ready");
      } else {
        setPurchasesState((current) =>
          current === "ready" || current === "stale" ? "stale" : "error",
        );
      }
      if (feed.status === "fulfilled") {
        const posts = Array.isArray(feed.value?.posts) ? feed.value.posts : [];
        setBookmarks(posts.filter((post) => post?.bookmarked));
        setFeedState("ready");
      } else {
        setFeedState((current) =>
          current === "ready" || current === "stale" ? "stale" : "error",
        );
      }
      const unavailable = [
        gpa.status === "rejected" ? "academics" : "",
        bought.status === "rejected" ? "purchases" : "",
        feed.status === "rejected" ? "saved posts" : "",
      ].filter(Boolean);
      if (unavailable.length) {
        setDataNotice(
          typeof navigator !== "undefined" && navigator.onLine === false
            ? "You’re offline. Reconnect to refresh your statistics."
            : `${unavailable.join(", ")} could not be refreshed. Previously loaded information remains visible where available.`,
        );
      }
    } catch (caught) {
      if (version !== loadVersion.current) return;
      setError(profileFailureMessage(caught));
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, []);

  const loadTimeline = useCallback(async (refresh = false) => {
    if (!user?.id) return;
    const version = ++timelineLoadVersion.current;
    timelinePaging.current = false;
    setTimelineLoadingMore(false);
    setTimelineError("");
    if (!refresh) setTimelineState((current) => current === "ready" ? "ready" : "idle");
    try {
      const page = await api<TimelinePage>(
        timelinePath,
        { cache: refresh ? "reload" : "default", timeoutMs: 15_000 },
      );
      if (version !== timelineLoadVersion.current) return;
      setTimeline(Array.isArray(page?.posts) ? page.posts : []);
      setTimelineCursor(page.nextCursor ?? null);
      timelineLoaded.current = true;
      setTimelineState("ready");
    } catch (caught) {
      if (version !== timelineLoadVersion.current) return;
      setTimelineError(
        caught instanceof ApiError
          ? caught.message
          : "Posts could not load. Check your connection.",
      );
      setTimelineState((current) => current === "ready" ? "stale" : "error");
    }
  }, [user?.id, timelinePath]);

  useFocusEffect(
    useCallback(() => {
      void load();
      const retry = () => { void load(); };
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") retry();
      });
      if (Platform.OS === "web" && typeof window !== "undefined") window.addEventListener("online", retry);
      return () => {
        loadVersion.current++;
        subscription.remove();
        if (Platform.OS === "web" && typeof window !== "undefined") window.removeEventListener("online", retry);
      };
    }, [load]),
  );

  useFocusEffect(
    useCallback(() => {
      if (isTimeline) void loadTimeline(timelineLoaded.current);
      return () => { timelineLoadVersion.current++; };
    }, [isTimeline, loadTimeline]),
  );

  useEffect(() => {
    let active = true;
    if (!user?.id) {
      setDismissedActivityIds([]);
      return () => { active = false; };
    }
    const storageKey = `kampusone.profile.activity-hidden.v1:${user.id}`;
    void AsyncStorage.getItem(storageKey)
      .then((value) => {
        if (!active) return;
        const parsed = value ? JSON.parse(value) : [];
        setDismissedActivityIds(
          Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [],
        );
      })
      .catch(() => {
        if (active) setDismissedActivityIds([]);
      });
    return () => { active = false; };
  }, [user?.id]);

  const rawName =
    profile?.display_name ?? sessionProfile?.display_name ?? "Student";
  const name =
    typeof rawName === "string" && rawName.trim() ? rawName : "Student";
  const [avatarPicker,setAvatarPicker]=useState(false);
  const hasPhoto=profile?.profile_image_url&&!isStudentAvatar(profile.profile_image_url);
  const academicsKnown = academicState === "ready" || academicState === "stale";
  const purchasesKnown =
    purchasesState === "ready" || purchasesState === "stale";
  const feedKnown = feedState === "ready" || feedState === "stale";
  const transactions = useMemo(() => {
    const rows = [
      ...(purchases?.tutorialBookings ?? []).map((booking) => ({
        id: `booking-${booking.id}`,
        kind: "booking" as const,
        resourceId: booking.id,
        amount: activityAmount(booking.amount_kobo),
        icon: "school-outline" as const,
        title: `${booking.course_code} tutorial with ${booking.tutor_name}`,
        detail: booking.status.replaceAll("_", " "),
        date: booking.created_at,
      })),
      ...(purchases?.orders ?? []).map((order) => ({
        id: `order-${order.id}`,
        kind: "order" as const,
        resourceId: order.id,
        amount: activityAmount(order.total_kobo),
        icon: "bag-handle-outline" as const,
        title: order.vendor_name,
        detail: order.status.replaceAll("_", " "),
        date: order.created_at,
      })),
    ];
    return rows
      .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
  }, [purchases]);
  const activities = transactions.filter((activity) => !dismissedActivityIds.includes(activity.id));

  async function removeActivity(activity: ActivityItem) {
    if (!user?.id) return;
    const previous = dismissedActivityIds;
    const next = Array.from(new Set([...dismissedActivityIds, activity.id]));
    setDismissedActivityIds(next);
    try {
      await AsyncStorage.setItem(
        `kampusone.profile.activity-hidden.v1:${user.id}`,
        JSON.stringify(next),
      );
      toast("Activity hidden", "success");
    } catch {
      setDismissedActivityIds(previous);
      toast("Could not hide activity.", "error");
    }
  }

  async function loadMoreTimeline() {
    if (!timelineCursor || timelinePaging.current || timelineLoadingMore || !user?.id) return;
    timelinePaging.current = true;
    setTimelineLoadingMore(true);
    const version = timelineLoadVersion.current;
    try {
      const page = await api<TimelinePage>(
        timelinePath + "&cursor=" + encodeURIComponent(timelineCursor),
        { timeoutMs: 15_000 },
      );
      if (version !== timelineLoadVersion.current) return;
      const incoming = Array.isArray(page?.posts) ? page.posts.filter(post => typeof post?.id === "string") : [];
      setTimeline((current) => mergeById(current, incoming));
      setTimelineCursor(page.nextCursor ?? null);
      setTimelineError("");
    } catch (caught) {
      if (version === timelineLoadVersion.current)
        toast(caught instanceof Error ? caught.message : "Older posts could not load.", "error");
    } finally {
      timelinePaging.current = false;
      if (version === timelineLoadVersion.current) setTimelineLoadingMore(false);
    }
  }

  async function bookmarkTimelinePost(post: FeedPostData) {
    const next = !post.bookmarked;
    setTimeline((current) =>
      current.map((item) => item.id === post.id ? { ...item, bookmarked: next } : item),
    );
    try {
      await saveBookmark(post.id, next);
    } catch (caught) {
      setTimeline((current) =>
        current.map((item) => item.id === post.id ? { ...item, bookmarked: !next } : item),
      );
      toast(
        caught instanceof Error ? caught.message : "Saved posts could not be updated.",
        "error",
      );
    }
  }

  async function shareTimelinePost(post: FeedPostData) {
    try {
      const result = await sharePostLink(post);
      if (result === "copied") toast("Post link copied", "success");
      else if (result === "manual") setCopyId(post.id);
    } catch {
      toast("The post link could not be shared.", "error");
    }
  }

  function changedTimelinePost(post: SocialFeedPost) {
    setTimeline((current) =>
      activeTab === "Posts" || post.reposted
        ? current.map((item) => item.id === post.id ? { ...item, ...post } : item)
        : current.filter((item) => item.id !== post.id),
    );
  }

  function explain(message: string) {
    void Haptics.selectionAsync();
    setNotice(message);
  }
  async function uploadPhoto(avatarId?:number) {
    if (uploading) return;
    setUploading(true);
    setAvatarPicker(false);
    try {
      const url = avatarId ? (await api<{profileImage:string}>("/v1/account/avatar",{method:"PUT",body:JSON.stringify({avatarId})})).profileImage : (await pickAndUpload("avatar"))?.url;
      if (url) {
        setProfile((p) => (p ? { ...p, profile_image_url:url } : p));
        await reloadProfile();
        toast("Photo updated", "success");
      }
    } catch (caught) {
      toast(
        caught instanceof Error ? caught.message : "Could not upload photo",
        "error",
      );
    } finally {
      setUploading(false);
    }
  }

  if (loading && !profile) return <ProductScreen style={styles.screen}><ProfileSkeleton /></ProductScreen>;

  return (
    <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: theme.surface }}>
      <View style={{ flex: 1, width: "100%", maxWidth: 580, alignSelf: "center" }}>
      <ProfileRail collapsed={rail.collapsed} name={name} cover={profile?.cover_image_url}
        caption={profile?.username ? "@" + profile.username : "Profile"}
        onShare={user?.id ? () => void shareItem("profile", user.id, name).catch(() => toast("Sharing could not open.", "error")) : undefined}
        menu={<UploadActivity />} settings={() => router.push("/settings")} />
      <ScrollView onScroll={rail.onScroll} scrollEventThrottle={24} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} colors={[theme.deepBrand]} tintColor={theme.accentText} onRefresh={() => {
          setRefreshing(true);
          void Promise.allSettled([load(true), isTimeline ? loadTimeline(true) : Promise.resolve()]).finally(() => setRefreshing(false));
        }} />}
        contentContainerStyle={[styles.screen, { paddingBottom: 124 }]}>
      <View onLayout={rail.measure} style={styles.profileTop}>
        <View style={styles.cover}>
          {profile?.cover_image_url ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="View cover photo"
              onPress={() => setViewPhoto({ uri: profile.cover_image_url!, label: "Your cover photo" })}
              style={StyleSheet.absoluteFill}
            >
              <Image accessible={false} source={{ uri: profile.cover_image_url }} style={styles.coverImage} />
            </Pressable>
          ) : (
            <ProfileCoverGradient />
          )}
          <View pointerEvents="none" style={styles.coverShade} />
          <ProfileRefresh cover={profile?.cover_image_url} active={refreshing} pull={rail.pull} />
        </View>

        <View style={styles.identity}>
          <Pressable
            accessibilityLabel={hasPhoto?"View profile photo":"Choose a profile picture"}
            accessibilityRole="button"
            disabled={uploading}
            onPress={() =>
              hasPhoto && profile?.profile_image_url
                ? setViewPhoto({ uri: profile.profile_image_url, label: "Your profile photo" })
                : setAvatarPicker(true)
            }
            style={styles.avatarWrap}
          >
            <ProfileAvatar name={name} imageUrl={profile?.profile_image_url} size={80}/>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit profile photo"
              onPress={(event) => {
                event.stopPropagation();
                setAvatarPicker(true);
              }}
              style={styles.camera}
            >
              <Ionicons color="#FFFFFF" name="camera" size={17} />
            </Pressable>
          </Pressable>
          <View style={styles.nameRow}>
            <Text style={styles.name}>{name}</Text>
            {hasPublicBadge(profile) ? <VerifiedBadge kind={profile?.public_badge_kind} size={16} /> : null}
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Edit profile"
            onPress={() => router.push("/account-edit")}
            style={({ pressed }) => [styles.editNameButton, pressed && styles.pressed]}>
            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>Edit profile</Text>
          </Pressable>
          <Text style={styles.username}>@{profile?.username ?? "student"}</Text>
          {profile?.biography ? <Text style={styles.bio}>{profile.biography}</Text> : null}
          <View accessibilityLabel="Profile social counts" style={styles.socialCounts}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`View ${safeCount(profile?.follower_count)} followers`}
              disabled={!user?.id}
              hitSlop={8}
              onPress={() =>
                user?.id &&
                router.push({ pathname: "/social-connections", params: { id: user.id, kind: "followers" } })
              }
            >
              <Text style={styles.socialCountText}>
                <Text style={styles.socialCountValue}>{safeCount(profile?.follower_count)}</Text> followers
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`View ${safeCount(profile?.following_count)} following`}
              disabled={!user?.id}
              hitSlop={8}
              onPress={() =>
                user?.id &&
                router.push({ pathname: "/social-connections", params: { id: user.id, kind: "following" } })
              }
            >
              <Text style={styles.socialCountText}>
                <Text style={styles.socialCountValue}>{safeCount(profile?.following_count)}</Text> following
              </Text>
            </Pressable>
          </View>
          <View style={styles.metaRow}>
            <Meta
              icon="person-outline"
              text={profile?.current_level ? `${profile.current_level} Level` : "Level not set"}
            />
            <Meta
              icon="book-outline"
              text={profile?.course_name ?? profile?.department_name ?? "Programme not set"}
            />
            {profile?.faculty_name ? <Meta icon="school-outline" text={profile.faculty_name} /> : null}
            <Meta icon="business-outline" text={profile?.university_name ?? "University not set"} />
            {profile?.graduation_year ? (
              <Meta icon="calendar-outline" text={`Graduating ${profile.graduation_year}`} />
            ) : null}
          </View>
        </View>
      </View>

      {notice ? (
        <View style={styles.notice}>
          <InlineFeedback message={notice} />
        </View>
      ) : null}
      {dataNotice ? (
        <View style={styles.notice}>
          <InlineFeedback message={dataNotice} />
        </View>
      ) : null}
          {error ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setLoading(true);
            void load();
          }}
          style={({ pressed }) => [styles.error, pressed && styles.pressed]}
        >
          <Ionicons color={theme.deepBrand} name="cloud-offline-outline" size={20} />
          <Text style={styles.errorText}>{error} Tap to retry.</Text>
        </Pressable>
      ) : null}

      {profile || sessionProfile ? (
        <>
            <ScrollView contentContainerStyle={styles.tabs} horizontal showsHorizontalScrollIndicator={false}>
              {(["Overview", "Posts", "Reposts", "Activity", "Classes", "Transactions"] as const).map((tab) => (
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected: activeTab === tab }}
                  key={tab}
                  onPress={() => {
                    if (activeTab === tab) return;
                    void Haptics.selectionAsync();
                    timelineLoadVersion.current++;
                    setTimeline([]);
                    setTimelineError("");
                    setTimelineCursor(null);
                    setTimelineState("idle");
                    timelineLoaded.current = false;
                    setActiveTab(tab);
                  }}
                  style={({ pressed }) => [styles.tab, activeTab === tab && styles.tabActive, pressed && styles.pressed]}
                >
                  <View style={styles.tabIcon}>
                    <Ionicons
                      name={tabIcons[tab]}
                      size={17}
                      color={activeTab === tab ? theme.accentText : theme.textMuted}
                    />
                  </View>
                  <Text
                    android_hyphenationFrequency="none"
                    numberOfLines={1}
                    style={[styles.tabText, activeTab === tab && styles.tabTextActive]}
                    textBreakStrategy="simple"
                  >
                    {tab}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          {activeTab === "Overview" ? <ProfileSummary
            dashboards={dashboards}
            reduced={reducedMotion}
            semesters={academicsKnown ? safeArrayLength(academics?.terms) : null}
            cgpa={hideCgpa ? "Hidden" : academicsKnown ? String(academics?.summary?.cgpa ?? "—") : "—"}
          >{null}</ProfileSummary> : null}


          {activeTab === "Overview" || activeTab === "Activity" ? (
            <View style={styles.activityList}>
              <View style={styles.activityHeading}>
                <Text style={styles.eyebrow}>
                  {activeTab === "Overview" ? "Recent activity" : "Account activity"}
                </Text>
                {purchasesKnown && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => router.push("/purchases")}
                    style={styles.orderLink}
                  >
                    <Text style={styles.orders}>
                      {purchases?.orders.length} {purchases?.orders.length === 1 ? "order" : "orders"}
                    </Text>
                    <Ionicons name="arrow-forward" size={14} color={theme.accentText} />
                  </Pressable>
                )}
              </View>
              {purchasesState === "idle" ? (
                <ListSkeleton count={2} />
              ) : (
                <ActivityList
                  key={user?.id}
                  activities={activities}
                  preview={activeTab === "Overview"}
                  reduced={reducedMotion}
                  emptyMessage={purchasesKnown ? undefined : "Bookings and orders could not be loaded."}
                  onRemove={(activity) => void removeActivity(activity)}
                />
              )}
            </View>
          ) : null}

          {activeTab === "Overview" ? (
            <>
              <View style={styles.section}>
                <SectionHeading
                  meta="Open Feed"
                  onPress={() => router.push("/feed")}
                  title={feedKnown ? `Recently saved (${bookmarks.length})` : "Recently saved"}
                />
                {feedState === "idle" ? (
                  <ListSkeleton count={2} />
                ) : !feedKnown ? (
                  <Text style={styles.quietState}>
                    Saved posts are unavailable right now. Other profile details remain available.
                  </Text>
                ) : bookmarks.length ? (
                  <ScrollView
                    contentContainerStyle={styles.savedRail}
                    horizontal
                    showsHorizontalScrollIndicator={false}
                  >
                    {bookmarks.slice(0, 4).map((post) => (
                      <Pressable
                        accessibilityRole="button"
                        key={post.id}
                        onPress={() => router.push({ pathname: "/post", params: { id: post.id } })}
                        style={({ pressed }) => [styles.savedCard, pressed && styles.pressed]}
                      >
                        <View style={styles.savedTop}>
                          <View style={styles.sourceDot} />
                          <Ionicons color={theme.deepBrand} name="bookmark" size={18} />
                        </View>
                        <Text numberOfLines={3} style={styles.savedTitle}>
                          {post.title}
                        </Text>
                        <View style={styles.savedSourceRow}>
                          <Text numberOfLines={1} style={styles.savedSource}>
                            {post.source_name}
                          </Text>
                          {post.source_verified ? (
                            <VerifiedBadge
                              kind={post.source_badge_kind}
                              size={14}
                              label={`${post.source_name}, verified`}
                            />
                          ) : null}
                        </View>
                      </Pressable>
                    ))}
                  </ScrollView>
                ) : (
                  <Text style={styles.quietState}>Recent posts you bookmark in Feed will appear here.</Text>
                )}
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push("/guidelines")}
                style={({ pressed }) => [styles.agentLink, pressed && styles.pressed]}
              >
                <View style={styles.agentIcon}>
                  <Ionicons name="document-text-outline" color={theme.accentText} size={21} />
                </View>
                <View style={styles.agentCopy}>
                  <Text style={styles.agentTitle}>Campus guidelines</Text>
                  <Text style={styles.agentBody}>Faculty and department guidelines</Text>
                </View>
                <Ionicons name="chevron-forward" size={17} color={theme.accentText} />
              </Pressable>
            </>
          ) : null}

          {isTimeline ? (
            <View style={styles.timelinePanel}>
              {timelineState === "idle" ? (
                <FeedSkeleton count={2} />
              ) : timelineError && !timeline.length ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void loadTimeline(true)}
                  style={({ pressed }) => [styles.error, styles.timelineError, pressed && styles.pressed]}
                >
                  <Ionicons color={theme.deepBrand} name="cloud-offline-outline" size={20} />
                  <Text style={styles.errorText}>{timelineError} Tap to retry.</Text>
                </Pressable>
              ) : timeline.length ? (
                <>
                  {timelineError ? (
                    <Text accessibilityRole="alert" style={styles.timelineNotice}>
                      {timelineError}
                    </Text>
                  ) : null}
                  {timeline.map((post) => (
                    <FeedPostCard
                      key={post.id}
                      post={post}
                      onBookmark={(item) => void bookmarkTimelinePost(item)}
                      onShare={(item) => void shareTimelinePost(item)}
                      onDeleted={(postId) =>
                        setTimeline((current) => current.filter((item) => item.id !== postId))
                      }
                      onFeedback={(message) => toast(message)}
                      onChanged={changedTimelinePost}
                    />
                  ))}
                  {timelineCursor ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ disabled: timelineLoadingMore }}
                      disabled={timelineLoadingMore}
                      onPress={() => void loadMoreTimeline()}
                      style={({ pressed }) => [styles.loadMore, pressed && styles.pressed]}
                    >
                      {timelineLoadingMore ? (
                        <FeedSkeleton count={1} />
                      ) : (
                        <Text style={styles.loadMoreText}>{activeTab === "Posts" ? "Load older posts" : "Load older reposts"}</Text>
                      )}
                    </Pressable>
                  ) : null}
                </>
              ) : (
                <EmptyResult
                  actionLabel="Open Feed"
                  body={activeTab === "Posts" ? "Share an update with your campus from Feed." : "Posts you repost will appear here, newest first."}
                  icon={activeTab === "Posts" ? "reader-outline" : "repeat-outline"}
                  onAction={() => router.push("/feed")}
                  title={activeTab === "Posts" ? "No posts yet" : "No reposts yet"}
                />
              )}
            </View>
          ) : null}

          {activeTab === "Classes" ? (
            <View style={styles.tabPanel}>
              <EmptyResult
                actionLabel="Open timetable"
                body="Your current classes, venues and reminders live in Timetable Manager."
                icon="calendar-outline"
                onAction={() => router.push("/timetable")}
                title="Your class history"
              />
            </View>
          ) : null}
          {activeTab === "Transactions" ? (
            <View style={styles.tabPanel}>
              {purchasesState === "idle" ? <ListSkeleton count={3} /> : (
                <View style={styles.section}>
                  <View style={{flexDirection:"row", alignItems:"center", justifyContent:"space-between",gap:8}}>
                    <Text style={{color:theme.text,fontFamily:theme.font.displayStrong,fontSize:19,flex:1}}>Purchases</Text>
                    <Pressable style={styles.orderLink} accessibilityRole="link" accessibilityLabel="View bookings and orders" onPress={()=>router.push("/purchases")}>
                      <Text style={styles.orders}>View all</Text>
                      <Ionicons name="arrow-forward" size={14} color={theme.accentText}/>
                    </Pressable>
                  </View>
                  <ActivityList activities={transactions} preview={false} reduced={reducedMotion}
                    emptyMessage={purchasesKnown ? "You have no orders or tutorial bookings yet." : "Couldn’t load your transactions. Pull down to retry."} />
                </View>
              )}
              {hasActiveProfile && <WithdrawalList key={user?.id}/>}
            </View>
          ) : null}

          {activeTab === "Overview" && <>
          {courseRep && <CourseRepShortcut />}
          {!dashboards.some(d=>d.role==="RIDER") && <Pressable
            accessibilityRole="button"
            onPress={() => router.push({pathname:"/agent-join",params:{role:"RIDER"}})}
            style={({ pressed }) => [styles.agentLink, pressed && styles.pressed]}
          >
            <View style={styles.agentIcon}>
              <Ionicons color={theme.deepBrand} name="bicycle-outline" size={21} />
            </View>
            <View style={styles.agentCopy}>
              <Text style={styles.agentTitle}>Apply to be a rider</Text>
              <Text style={styles.agentBody}>Submit your details and track your application here.</Text>
            </View>
            <Ionicons color={theme.deepBrand} name="chevron-forward" size={18} />
          </Pressable>}
          </>}
        </>
      ) : null}
      </ScrollView>

      <PostLinkDialog id={copyId} onClose={() => setCopyId(null)} />

      <AvatarPicker visible={avatarPicker} name={name} imageUrl={profile?.profile_image_url} busy={uploading}
        onPortrait={url=>setProfile(p=>p?{...p,profile_image_url:url}:p)}
        onClose={()=>setAvatarPicker(false)} onSelect={id=>void uploadPhoto(id)} onUpload={()=>void uploadPhoto()}/>
      <ImageViewer
        uri={viewPhoto?.uri ?? null}
        label={viewPhoto?.label ?? "Your photo"}
        onClose={() => setViewPhoto(null)}
      />
      </View>
    </SafeAreaView>
  );
}


function Meta({
  icon,
  text,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
}) {
  const { theme, styles } = useThemeStyles(createStyles);

  return (
    <View style={styles.meta}>
      <Ionicons color={theme.deepBrand} name={icon} size={16} />
      <Text numberOfLines={2} style={styles.metaText}>
        {text}
      </Text>
    </View>
  );
}

const previewSize = 2;

function WithdrawalList() {
  const { theme, styles } = useThemeStyles(createStyles);
  type Receipt = { id:string; agent_profile_id?:string; amount_kobo:number|string; status:string; requested_at:string; returned_to_wallet?:boolean };
  const [receipts,setReceipts]=useState<Receipt[]>();
  const [error,setError]=useState("");
  useFocusEffect(useCallback(()=>{
    const controller=new AbortController();
    setError("");
    void api<{payoutRequests:Receipt[]}>("/v1/agents/earnings",{signal:controller.signal,cache:"no-store"})
      .then(result=>{
        if(!Array.isArray(result.payoutRequests))throw Error("Withdrawal history unavailable.");
        if(!controller.signal.aborted)setReceipts(result.payoutRequests);
      }).catch(()=>{if(!controller.signal.aborted)setError("Couldn’t load withdrawals. Open Earnings to retry.")});
    return ()=>controller.abort();
  },[]));
  return <View style={styles.section}>
    <Pressable accessibilityRole="link" onPress={()=>router.push("/earnings")} style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",minHeight:44}}>
      <Text style={{fontFamily:theme.font.displayStrong,fontSize:19,color:theme.text}}>Withdrawals</Text>
      <Text style={styles.orders}>Earnings →</Text>
    </Pressable>
    {!!error && <Text accessibilityRole="alert" style={styles.quietState}>{error}</Text>}
    {!error && !receipts && <ListSkeleton count={2}/>}
    {!error && !receipts?.length && receipts && <Text style={styles.quietState}>You haven’t requested a withdrawal yet.</Text>}
    {receipts?.map(row=><Pressable key={row.id} accessibilityRole="link" onPress={()=>router.push({pathname:"/earnings",params:{profileId:row.agent_profile_id??""}})}
      style={{flexDirection:"row",alignItems:"center",gap:12,paddingVertical:12}}>
      <View style={styles.activityIcon}><Ionicons name="wallet-outline" size={20} color={theme.accentText}/></View>
      <View style={styles.activityCopy}>
        <Text style={styles.activityTitle}>{row.returned_to_wallet?"Returned to wallet":row.status.replaceAll("_"," ").toLowerCase().replace(/^./,c=>c.toUpperCase())}</Text>
        <Text style={styles.activityDetail}>{safeActivityDate(row.requested_at)}</Text>
      </View>
      <Text style={styles.amount}>{activityAmount(row.amount_kobo)}</Text>
    </Pressable>)}
  </View>;
}

function ActivityList({
  activities,
  emptyMessage,
  preview,
  reduced,
  onRemove,
}: {
  activities: ActivityItem[];
  emptyMessage?: string | undefined;
  preview: boolean;
  reduced: boolean;
  onRemove?: (activity: ActivityItem) => void;
}) {
  const { theme, styles } = useThemeStyles(createStyles);
  const [selected, setSelected] = useState<ActivityItem | null>(null);
  const [expanded, setExpanded] = useState(false);
  const canExpand = preview && activities.length > previewSize;

  function toggle() {
    if (!reduced) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    void Haptics.selectionAsync();
    setExpanded((previous) => !previous);
  }

  if (!activities.length) {
    return (
      <View style={styles.activityEmpty}>
        <Ionicons
          color={theme.accentText}
          name={emptyMessage?.includes("load") ? "cloud-offline-outline" : "time-outline"}
          size={24}
        />
        <Text style={styles.quietState}>{emptyMessage ?? "Your bookings and orders will appear here."}</Text>
      </View>
    );
  }

  function row(activity: ActivityItem) {
    const status = activity.detail.toLowerCase();
    return (
      <View key={activity.id} style={styles.activity}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[
            activity.kind === "order" ? `Order from ${activity.title}` : activity.title,
            status,
            safeActivityDate(activity.date),
            activity.amount,
          ]
            .filter(Boolean)
            .join(", ")}
          onPress={() =>
            activity.kind === "order"
              ? router.push({ pathname: "/order-detail", params: { id: activity.resourceId } })
              : router.push("/purchases")
          }
          style={({ pressed }) => [styles.activityMain, pressed && styles.pressed]}
        >
          <View style={styles.activityIcon}>
            <Ionicons color={theme.accentText} name={activity.icon} size={20} />
          </View>
          <View style={styles.activityCopy}>
            <Text numberOfLines={2} style={styles.activityTitle}>
              {activity.title}
            </Text>
            <Text style={styles.activityDetail}>
              {status.charAt(0).toUpperCase() + status.slice(1)} · {safeActivityDate(activity.date)}
            </Text>
          </View>
          {activity.amount && (
            <Text numberOfLines={1} adjustsFontSizeToFit style={styles.amount}>
              {activity.amount}
            </Text>
          )}
        </Pressable>
        {onRemove && <Pressable
          accessibilityLabel={`Activity options for ${activity.title}`}
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync();
            setSelected(activity);
          }}
          style={({ pressed }) => [styles.activityMore, pressed && styles.pressed]}
        >
          <Ionicons color={theme.textMuted} name="ellipsis-vertical" size={16} />
        </Pressable>}
      </View>
    );
  }

  return (
    <>
      {canExpand ? activities.slice(0, previewSize).map(row) : activities.map(row)}
      {canExpand && expanded && (
        <SlideIn reduced={reduced} from={12}>
          {activities.slice(previewSize).map(row)}
        </SlideIn>
      )}
      {canExpand && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={expanded ? "See less" : "See all"}
          onPress={toggle}
          style={({ pressed }) => [styles.expand, pressed && styles.pressed]}
        >
          <Text style={styles.expandText}>{expanded ? "See less" : "See all"}</Text>
          <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={15} color={theme.accentText} />
        </Pressable>
      )}
      <Modal
        animationType={reduced ? "none" : "fade"}
        onRequestClose={() => setSelected(null)}
        statusBarTranslucent
        transparent
        visible={Boolean(selected)}
      >
        <View style={styles.activityMenuBackdrop}>
          <Pressable
            accessibilityLabel="Close activity options"
            accessibilityRole="button"
            onPress={() => setSelected(null)}
            style={StyleSheet.absoluteFill}
          />
          <View accessibilityViewIsModal style={styles.activityMenuPanel}>
            <Text numberOfLines={2} style={styles.activityMenuTitle}>
              {selected?.title}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                if (!selected) return;
                const activity = selected;
                setSelected(null);
                onRemove?.(activity);
              }}
              style={({ pressed }) => [styles.activityDelete, pressed && styles.pressed]}
            >
              <Ionicons color={theme.deepBrand} name="trash-outline" size={20} />
              <Text style={styles.activityDeleteText}>Hide from activity</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    screen: { paddingHorizontal: 0, paddingTop: 0, backgroundColor: theme.canvas === "#000000" ? theme.canvas : theme.surface },
    profileTop: { position: "relative" },
    cover: {
      backgroundColor: theme.sand,
      height: 132,
      overflow: "hidden",
      position: "relative",
    },
    coverImage: { height: "100%", width: "100%" },
    coverShade: {
      backgroundColor: "rgba(41,35,31,0.08)",
      bottom: 0,
      left: 0,
      position: "absolute",
      right: 0,
      top: 0,
    },
    identity: {
      backgroundColor: theme.canvas === "#000000" ? theme.canvas : theme.surface,
      paddingHorizontal: 18,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      marginTop: -21,
      paddingTop: 56,
      paddingBottom: 8,
    },
    avatarWrap: {
      borderColor: theme.surface, borderRadius: 46, borderWidth: 4, height: 88,
      left: 20, position: "absolute", top: -44, width: 88,
    },
    camera: {
      alignItems: "center",
      backgroundColor: theme.midnight,
      borderColor: "#FFFFFF",
      borderRadius: 18,
      borderWidth: 3,
      bottom: -2,
      height: 36,
      justifyContent: "center",
      position: "absolute",
      right: -4,
      width: 36,
    },
    nameRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 4,
      maxWidth: "100%",
    },
    name: {
      color: theme.text,
      flexShrink: 1,
      fontFamily: theme.font.displayStrong,
      fontSize: 25,
      letterSpacing: -0.4,
    },
    editNameButton: {
      position: "absolute", top: 10, right: 18, borderWidth: 1,
      borderColor: theme.border, paddingHorizontal: 17, borderRadius: 22, minHeight: 42,
      alignItems: "center", justifyContent: "center",
    },
    username: {
      color: theme.textMuted,
      fontFamily: theme.font.medium,
      fontSize: 13.5,
    },
    bio: {
      color: theme.text,
      fontFamily: theme.font.body,
      fontSize: 14,
      lineHeight: 21,
      marginTop: 10,
    },
    socialCounts: {
      flexWrap: "wrap",
      alignItems: "center",
      flexDirection: "row",
      gap: 18,
      marginTop: 12,
    },
    socialCountText: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 13,
    },
    socialCountValue: {
      color: theme.text,
      fontFamily: theme.font.semibold,
    },
    metaRow: { flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 1, paddingTop: 6 },
    meta: { alignItems: "center", flexDirection: "row", gap: 6, minHeight: 25, maxWidth: "100%" },
    metaText: {
      color: theme.textMuted,
      fontFamily: theme.font.medium,
      fontSize: 11.5,
      flexShrink: 1,
    },
    notice: { marginHorizontal: 20, marginTop: 14 },
    loading: { alignItems: "center", gap: 9, paddingVertical: 38 },
    loadingText: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 12.5,
    },
    error: {
      alignItems: "center",
      backgroundColor: theme.surfaceSoft,
      borderRadius: 16,
      flexDirection: "row",
      gap: 8,
      marginHorizontal: 20,
      marginTop: 16,
      padding: 13,
    },
    errorText: {
      color: theme.deepBrand,
      flex: 1,
      fontFamily: theme.font.medium,
      fontSize: 12,
    },
    tabs: { gap: 20, paddingHorizontal: 18, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
    tab: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 48, borderBottomWidth: 2, borderBottomColor: "transparent" },
    tabIcon: { alignItems: "center", justifyContent: "center" },
    tabActive: { borderBottomColor: theme.deepBrand },
    tabText: { color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12 },
    tabTextActive: { color: theme.accentText, fontFamily: theme.font.semibold },
    section: { marginHorizontal: 20, marginTop: 18 },
    savedRail: { gap: 10, paddingRight: 20 },
    savedCard: {
      backgroundColor: theme.surfaceGlassStrong,
      borderColor: theme.border,
      borderRadius: 17,
      borderWidth: 1,
      minHeight: 130,
      padding: 13,
      width: 174,
    },
    savedTop: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    sourceDot: {
      backgroundColor: theme.brand,
      borderRadius: 14,
      height: 28,
      width: 28,
    },
    savedTitle: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 13,
      lineHeight: 18,
      marginTop: 12,
    },
    savedSourceRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 7 },
    savedSource: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 10.5,
      flexShrink: 1,
    },
    quietState: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 13,
      lineHeight: 20,
      paddingVertical: 18,
    },
    activityEmpty: { flexDirection: "row", gap: 10, alignItems: "center", paddingRight: 32 },
    activityList: {
      marginHorizontal: 16,
      paddingLeft: 16,
      paddingRight: 6,
      paddingTop: 5,
      paddingBottom: 6,
      borderRadius: 24,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
    },
    activityHeading: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      minHeight: 44,
      justifyContent: "space-between",
      marginRight: 10,
    },
    eyebrow: {
      fontFamily: theme.font.bold,
      color: theme.text,
      textTransform: "uppercase",
      letterSpacing: 1.3,
      fontSize: 11,
    },
    orderLink: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 5 },
    orders: { color: theme.accentText, fontFamily: theme.font.semibold, fontSize: 12 },
    activity: { alignItems: "center", flexDirection: "row" },
    activityMain: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 11,
      minHeight: 70,
      paddingVertical: 10,
    },
    activityIcon: {
      alignItems: "center",
      backgroundColor: theme.surfaceTint,
      borderRadius: 14,
      height: 40,
      justifyContent: "center",
      width: 40,
    },
    activityCopy: { flex: 1, minWidth: 0, gap: 4 },
    activityMore: { alignItems: "center", height: 44, justifyContent: "center", width: 40 },
    activityTitle: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 14,
      lineHeight: 19,
      letterSpacing: -0.25,
    },
    activityDetail: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 11.5, lineHeight: 16 },
    amount: {
      maxWidth: "38%",
      color: theme.text,
      fontFamily: theme.font.bold,
      fontSize: 14,
      fontVariant: ["tabular-nums"],
    },
    expand: {
      flexDirection: "row",
      marginTop: 4,
      marginRight: 10,
      minHeight: 46,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderTopColor: theme.border,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    expandText: { fontFamily: theme.font.semibold, color: theme.accentText, fontSize: 13 },
    activityMenuBackdrop: {
      backgroundColor: "rgba(41,35,31,0.22)",
      flex: 1,
      justifyContent: "flex-end",
      padding: 16,
    },
    activityMenuPanel: {
      backgroundColor: theme.surfaceGlassStrong,
      borderColor: theme.border,
      borderRadius: 20,
      borderWidth: 1,
      padding: 14,
      ...theme.floatingShadow,
    },
    activityMenuTitle: {
      color: theme.textMuted,
      fontFamily: theme.font.medium,
      fontSize: 12,
      lineHeight: 17,
      paddingHorizontal: 4,
      paddingBottom: 10,
    },
    activityDelete: {
      alignItems: "center",
      borderTopColor: theme.border,
      borderTopWidth: 1,
      flexDirection: "row",
      gap: 10,
      minHeight: 52,
      paddingHorizontal: 4,
    },
    activityDeleteText: {
      color: theme.deepBrand,
      fontFamily: theme.font.semibold,
      fontSize: 14,
    },
    tabPanel: { marginHorizontal: 20 },
    timelinePanel: { marginHorizontal: 16, paddingBottom: 8 },
    timelineError: { marginHorizontal: 0, marginTop: 0 },
    timelineNotice: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 12,
      lineHeight: 18,
      paddingHorizontal: 4,
      paddingVertical: 10,
    },
    loadMore: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 50,
      paddingVertical: 8,
    },
    loadMoreText: {
      color: theme.deepBrand,
      fontFamily: theme.font.semibold,
      fontSize: 13,
    },
    agentLink: {
      alignItems: "center",
      borderColor: theme.border,
      borderRadius: 17,
      borderWidth: 1,
      flexDirection: "row",
      marginHorizontal: 20,
      marginTop: 24,
      minHeight: 72,
      padding: 12,
    },
    agentIcon: {
      alignItems: "center",
      backgroundColor: "rgba(233,177,142,0.18)",
      borderRadius: 13,
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    agentCopy: { flex: 1, marginLeft: 10 },
    agentTitle: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 13,
    },
    agentBody: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 10.5,
      marginTop: 3,
    },
    pressed: { opacity: 0.75, transform: [{ scale: 0.98 }] },
  });
