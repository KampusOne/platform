import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { unreadRead, updateUnreadCount } from "@/src/lib/unread-counts";
import { useAuth } from "@/src/auth/auth-context";
import { cacheScopeForUser } from "@/src/lib/request-policy";
import { useLiveRefresh } from "@/src/lib/live-updates";
import { useCallback, useState, useRef } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { updateNotificationCount, changeNotificationCount } from "@/src/lib/notification-state";
import { router, useFocusEffect, type Href } from "expo-router";
import { ToolPage, ToolButton } from "@/src/components/toolkit";
import { EmptyResult } from "@/src/components/product-ui";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { ProfileAvatar } from "@/src/components/profile-avatar";
import { useAppearance } from "@/src/lib/appearance";
import { useToast } from "@/src/components/toast";
import { noticeDate, notificationButton, notificationPath } from "@/src/lib/notification-routing";
import { ContentReveal } from "@/src/components/content-reveal";
import { SectionTabs } from "@/src/components/section-tabs";
import { api } from "@/src/lib/api";
type Notice = {
  id: string;
  title: string;
  body: string;
  path: string | null;
  /** The words on its button, when it has one. */
  button: string | null;
  created_at: string | null;
  read_at: string | null;
  actor_user_id: string | null;
  actor_name: string | null;
  actor_profile_image_url: string | null;
};
function normalizeNotices(value: unknown): Notice[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const raw = entry as Record<string, unknown>;
    if (typeof raw.id !== "string" || !raw.id) return [];
    return [
      {
        id: raw.id,
        title: typeof raw.title === "string" && raw.title.trim() ? raw.title : "KampusOne notification",
        body: typeof raw.body === "string" ? raw.body : "",
        path: notificationPath(raw.path),
        button: notificationButton(raw.path),
        created_at: typeof raw.created_at === "string" ? raw.created_at : null,
        read_at: typeof raw.read_at === "string" ? raw.read_at : null,
        actor_user_id: typeof raw.actor_user_id === "string" ? raw.actor_user_id : null,
        actor_name: typeof raw.actor_name === "string" ? raw.actor_name : null,
        actor_profile_image_url:
          typeof raw.actor_profile_image_url === "string" ? raw.actor_profile_image_url : null,
      } satisfies Notice,
    ];
  });
}
export default function Notifications() {
  const { user } = useAuth();
  const scope = user ? cacheScopeForUser(user) : null;
  const pendingReads = useRef(new Set<string>());
  const loadedScope = useRef<string | null>(null);
  const toast = useToast();
  const { theme } = useAppearance();
  const [items, setItems] = useState<Notice[]>([]);
  const [tab, setTab] = useState(0);
  const [marking, setMarking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const extended = useRef(false);
  const [moreBusy, setMoreBusy] = useState(false);
  const load = useCallback(async () => {
    const lease = unreadRead("notifications");
    setError("");
    try {
      const result = await api<{ notifications: Notice[]; unreadCount: number; nextCursor: string | null }>(
        "/v1/notifications/inbox",
        { cache: "no-store", timeoutMs: 8000 },
      );
      if (lease.revision !== getDeviceCacheRevision()) return;
      const incoming = normalizeNotices(result?.notifications);
      setItems((current) => {
        const previous = new Map(current.map((n) => [n.id, n]));
        const updated = incoming.map((n) => {
          const local = previous.get(n.id);
          return local?.read_at && !n.read_at ? { ...n, read_at: local.read_at } : n;
        });
        return extended.current
          ? [...updated, ...current.filter((n) => !updated.some((f) => f.id === n.id))]
          : updated;
      });
      const unread = Number(result?.unreadCount);
      updateUnreadCount(
        "notifications",
        Number.isFinite(unread) ? Math.max(0, Math.trunc(unread)) : incoming.filter((n) => !n.read_at).length,
        lease.revision,
        lease.version,
      );
      if (!extended.current) setNextCursor(typeof result?.nextCursor === "string" ? result.nextCursor : null);
    } catch (e) {
      if (lease.revision !== getDeviceCacheRevision()) return;
      setError(e instanceof Error ? e.message : "Notifications could not load.");
    } finally {
      if (lease.revision === getDeviceCacheRevision()) setReady(true);
    }
  }, [scope]);
  useFocusEffect(
    useCallback(() => {
      if (loadedScope.current !== scope) {
        setItems([]);
        setTab(0);
        setMoreBusy(false);
        setMarking(false);
        setNextCursor(null);
        setReady(false);
        extended.current = false;
        pendingReads.current.clear();
        loadedScope.current = scope;
      }
      void load();
    }, [load, scope]),
  );
  useLiveRefresh("/v1/notifications/inbox", () => load(), 90_000);
  async function loadMore() {
    if (!nextCursor || moreBusy) return;
    const revision = getDeviceCacheRevision();
    setMoreBusy(true);
    try {
      const result = await api<{ notifications: Notice[]; nextCursor: string | null }>(
        "/v1/notifications/inbox?before=" + encodeURIComponent(nextCursor),
        { cache: "no-store", timeoutMs: 8_000 },
      );
      if (revision !== getDeviceCacheRevision()) return;
      extended.current = true;
      const incoming = normalizeNotices(result?.notifications);
      setItems((current) => [...current, ...incoming.filter((n) => !current.some((old) => old.id === n.id))]);
      setNextCursor(typeof result?.nextCursor === "string" ? result.nextCursor : null);
    } catch {
      if (revision === getDeviceCacheRevision()) toast("Could not load older notifications", "error");
    } finally {
      if (revision === getDeviceCacheRevision()) setMoreBusy(false);
    }
  }

  async function markAll() {
    if (marking) return;
    const revision = getDeviceCacheRevision();
    setMarking(true);
    const visible = new Set(items.map((item) => item.id));
    try {
      const result = await api<{ unreadCount: number }>("/v1/notifications/read-all", {
        method: "POST",
        timeoutMs: 8000,
      });
      if (revision !== getDeviceCacheRevision()) return;
      const read_at = new Date().toISOString();
      setItems((current) =>
        current.map((item) => (visible.has(item.id) && !item.read_at ? { ...item, read_at } : item)),
      );
      updateNotificationCount(result.unreadCount, revision);
    } catch {
      if (revision === getDeviceCacheRevision()) toast("Could not mark notifications as read", "error");
    } finally {
      if (revision === getDeviceCacheRevision()) setMarking(false);
    }
  }
  async function open(n: Notice, profile = false) {
    const revision = getDeviceCacheRevision();
    if (pendingReads.current.has(n.id)) return;
    const wasUnread = !n.read_at;
    if (wasUnread) pendingReads.current.add(n.id);
    const openedAt = new Date().toISOString();
    if (wasUnread) {
      setItems((current) => current.map((i) => (i.id === n.id ? { ...i, read_at: openedAt } : i)));
      changeNotificationCount(-1, revision);
    }
    const optimistic = unreadRead("notifications");
    const readRequest = wasUnread
      ? api<{ unreadCount: number }>("/v1/notifications/inbox/" + n.id + "/read", {
          method: "PATCH",
          timeoutMs: 8000,
        })
      : null;
    if (profile && n.actor_user_id) {
      router.push({pathname:"/student-profile",params:{id:n.actor_user_id}});
    } else if (n.path?.startsWith("/") && !n.path.startsWith("//")) {
      try {
        router.push(n.path as Href);
      } catch {
        toast("Could not open notification", "error");
      }
    }
    if (!readRequest) return;
    try {
      const result = await readRequest;
      updateUnreadCount("notifications", result.unreadCount, revision, optimistic.version);
    } catch (e) {
      if (revision !== getDeviceCacheRevision()) return;
      setItems((current) => current.map((i) => (i.id === n.id ? { ...i, read_at: null } : i)));
      if (unreadRead("notifications").version === optimistic.version) changeNotificationCount(1, revision);
      else void load();
      toast(e instanceof Error ? e.message : "Could not mark notification as read", "error");
    } finally {
      pendingReads.current.delete(n.id);
    }
  }
  // Keep the previous account's data hidden during the focus effect handoff.
  if (!scope || loadedScope.current !== scope) {
    return (
      <ToolPage title="Notifications">
        <ScreenSkeleton variant="list" />
      </ToolPage>
    );
  }
  const unseen = items.filter((n) => !n.read_at);
  const filtered = tab === 1 ? unseen : items;
  const now = new Date();
  const dated = filtered.map((n) => ({ n, ...noticeDate(n.created_at, now) }));
  return (
    <ToolPage
      title="Notifications"
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void load().finally(() => setRefreshing(false));
      }}
      action={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Notification settings"
          onPress={() => router.push("/notification-preferences")}
          style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name="options-outline" size={23} color={theme.text} />
        </Pressable>
      }
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap:"wrap",
          borderBottomWidth: 1,
          borderBottomColor: theme.border,
        }}
      >
        <SectionTabs small options={["All", "Unread"]} value={tab} choose={setTab} />
        {!!unseen.length && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mark all as read"
            accessibilityState={{ disabled: marking, busy: marking }}
            disabled={marking}
            style={{
              minHeight: 44,
              alignItems: "center",
              flexDirection: "row",
              gap: 4,
              opacity: marking ? 0.55 : 1,
            }}
            onPress={() => void markAll()}
          >
            <Ionicons name="checkmark-done" color={theme.accentText} size={18} />
            <Text style={{ fontFamily: theme.font.semibold, fontSize: 12, color: theme.accentText }}>
              Mark all as read
            </Text>
          </Pressable>
        )}
      </View>
      {!!error && (
        <View style={{ gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: theme.error, fontFamily: theme.font.body }}>
            {error}
          </Text>
          <ToolButton secondary label="Retry notifications" onPress={() => void load()} />
        </View>
      )}
      {!ready ? (
        <ScreenSkeleton variant="list" />
      ) : !dated.length && !error ? (
        <EmptyResult
          title={
            tab
              ? nextCursor
                ? "No unread updates on this page"
                : "You're all caught up"
              : "No notifications yet"
          }
        />
      ) : (
        <ContentReveal key={tab}>
          {dated.map(({ n, group, time }, index) => {
            const path = n.path ?? "";
            const actor = n.actor_user_id ? (n.actor_name || "Student") : null;
            const title = actor && n.title.startsWith(actor + " ") ? n.title.slice(actor.length).trim() : n.title;
            const icon = path.startsWith("/support")
              ? "chatbubbles-outline"
              : path.includes("order") || path.includes("purchase")
                ? "bag-handle-outline"
                : path.includes("event")
                  ? "ticket-outline"
                  : path.includes("alarm")
                    ? "alarm-outline"
                    : path.includes("community") || path.includes("circle")
                      ? "people-outline"
                      : "notifications-outline";
            return (
              <View key={n.id}>
                {group !== dated[index - 1]?.group && (
                  <Text
                    accessibilityRole="header"
                    style={{
                      marginTop: index ? 22 : 16,
                      marginBottom: 8,
                      fontSize: 17,
                      color: theme.text,
                      fontFamily: theme.font.displayStrong,
                    }}
                  >
                    {group}
                  </Text>
                )}
                <View style={{paddingVertical:12,paddingHorizontal:10,flexDirection:"row",alignItems:"flex-start",gap:12,
                  marginBottom:5,borderRadius:18,backgroundColor:n.read_at?"transparent":theme.surfaceTint}}>
                  {actor ? (
                    <Pressable accessibilityRole="link" accessibilityLabel={"View "+actor+"’s profile"} hitSlop={5}
                      onPress={()=>void open(n,true)}>
                      <ProfileAvatar name={actor} imageUrl={n.actor_profile_image_url} size={44}/>
                    </Pressable>
                  ) : (
                    <View
                      style={{
                        width: 43,
                        height: 43,
                        borderRadius: 15,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: n.read_at ? theme.surfaceMuted : theme.surfaceTint,
                      }}
                    >
                      <Ionicons
                        name={icon}
                        color={n.read_at ? theme.textMuted : theme.accentText}
                        size={21}
                      />
                    </View>
                  )}
                  <View style={{flex:1,gap:3}}>
                    <View style={{flexDirection:"row",gap:8,alignItems:"center"}}>
                      {actor ? (
                        <Pressable accessibilityRole="link" accessibilityLabel={"Open profile for "+actor} hitSlop={{top:5,bottom:2}}
                          onPress={()=>void open(n,true)} style={{flexShrink:1}}>
                          <Text numberOfLines={1} style={{fontFamily:theme.font.bold,fontSize:14,color:theme.text}}>{actor}</Text>
                        </Pressable>
                      ) : (
                        <Pressable onPress={()=>void open(n)} accessibilityRole="button" style={{flex:1}}>
                          <Text numberOfLines={2} style={{fontFamily:theme.font.bold,fontSize:14,color:theme.text}}>{title}</Text>
                        </Pressable>
                      )}
                      <Text style={{marginLeft:"auto",fontFamily:theme.font.medium,fontSize:11,color:theme.textMuted}}>{time}</Text>
                      {!n.read_at && <View style={{width:7,height:7,borderRadius:4,backgroundColor:theme.brand}}/>}
                    </View>
                    <Pressable accessibilityRole="button" onPress={()=>void open(n)}
                      accessibilityLabel={[!n.read_at?"Unread":"",n.title,n.body,time].filter(Boolean).join(". ")}
                      style={({pressed})=>({opacity:pressed?0.62:1,gap:4,minHeight:actor?30:0})}>
                      {!!actor && <Text style={{fontFamily:theme.font.medium,color:theme.text,fontSize:14,lineHeight:20}}>{title}</Text>}
                    {!!n.body && (
                      <Text
                        numberOfLines={n.path && !n.button ? 3 : undefined}
                        style={{
                          fontFamily: theme.font.body,
                          fontSize: 13,
                          lineHeight: 20,
                          color: n.read_at ? theme.textMuted : theme.text,
                        }}
                      >
                        {n.body}
                      </Text>
                    )}
                    {path.startsWith("/support") && (
                      <Text
                        style={{ fontFamily: theme.font.semibold, fontSize: 12, color: theme.accentText }}
                      >
                        Open conversation
                      </Text>
                    )}
                    </Pressable>
                    {!!n.button && (
                      <Pressable accessibilityRole="button" onPress={()=>void open(n)}
                        style={({pressed})=>({alignSelf:"flex-start",justifyContent:"center",minHeight:44,marginTop:6,paddingHorizontal:18,
                          borderRadius:14,backgroundColor:theme.deepBrand,opacity:pressed?0.62:1})}>
                        <Text style={{fontFamily:theme.font.semibold,fontSize:14,color:"#fff"}}>{n.button}</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              </View>
            );
          })}
        </ContentReveal>
      )}
      {ready && !error && (
        <View style={{paddingTop:8,paddingBottom:18,alignItems:"center",gap:8}}>
          {nextCursor ? (
            <Pressable accessibilityRole="button" accessibilityState={{busy:moreBusy}} disabled={moreBusy}
              style={{flexDirection:"row",alignItems:"center",gap:5,justifyContent:"center",minHeight:46,paddingHorizontal:16,
                backgroundColor:theme.surfaceMuted,borderRadius:18}} onPress={()=>void loadMore()}>
              <Text style={{fontFamily:theme.font.semibold,color:theme.text,fontSize:14}}>{moreBusy?"Loading…":"Older notifications"}</Text>
              <Ionicons name="chevron-down" size={16} color={theme.text}/>
            </Pressable>
          ) : dated.length > 0 ? (
            <View style={{flexDirection:"row",alignItems:"center",gap:9,paddingTop:6}}>
              <View style={{height:1,width:34,backgroundColor:theme.border}}/>
              <Text style={{fontFamily:theme.font.medium,fontSize:12,color:theme.textMuted}}>End of updates</Text>
              <View style={{height:1,width:34,backgroundColor:theme.border}}/>
            </View>
          ) : null}
          <Pressable accessibilityRole="button" onPress={()=>router.push("/notification-preferences")}
            style={{minHeight:44,alignItems:"center",flexDirection:"row",gap:7}}>
            <Ionicons name="options-outline" size={17} color={theme.accentText}/>
            <Text style={{fontFamily:theme.font.semibold,color:theme.accentText,fontSize:13}}>Manage alerts</Text>
          </Pressable>
        </View>
      )}
    </ToolPage>
  );
}
