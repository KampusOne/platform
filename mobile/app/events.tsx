import { useState, useRef, useCallback, useEffect } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  Linking,
  Platform,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { randomUUID } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { LinearGradient } from "expo-linear-gradient";
import { useAuth } from "@/src/auth/auth-context";
import { ToolPage, ToolButton } from "@/src/components/toolkit";
import { Action, Hint, Field, Tabs, row, useCampus, useAction, campus } from "@/src/components/campus-ui";
import { ActivityDatePicker } from "@/src/components/activity-date-picker";
import { DraftRecovery } from "@/src/components/draft-recovery";
import { ListSkeleton, SkeletonBlock } from "@/src/components/skeleton";
import { ContentReveal } from "@/src/components/content-reveal";
import { MediaImage } from "@/src/components/media-image";
import { SectionTabs } from "@/src/components/section-tabs";
import { useToast } from "@/src/components/toast";
import { api, currentApiUrl } from "@/src/lib/api";
import { resolveMediaLink } from "@/src/lib/media-links";
import { shareItem } from "@/src/lib/share-content";
import { validSharedId } from "@/src/lib/shared-links";
import { selectedActivityDate } from "@/src/lib/campus-activity-date";
import {
  eventPayload,
  registrationLink,
  ticketAction,
  type EventDraft,
  type TicketState,
} from "@/src/lib/event-planning";
import { csv, receiptTable, type Receipt } from "@/src/lib/contribution-file";
import { useOwnedDraftSave } from "@/src/lib/use-owned-draft-save";
import { useOwnedDraftRestore } from "@/src/lib/use-owned-draft-restore";
import { restoreCampusDraft } from "@/src/lib/form-drafts";
import { campusDraftReader } from "@/src/lib/campus-update-drafts";
import { draftRecord, draftString } from "@/src/lib/draft-fields";
import { getDeviceCacheRevision, isDeviceCacheOwner, writeCache } from "@/src/lib/device-cache";
import { pickAndUpload } from "@/src/lib/uploads";

type Likes = { liked: boolean; likes: number };
type EventRow = TicketState &
  Likes & {
    id: string;
    title: string;
    venue: string;
    starts_at: string;
    organiser: string;
    sold: number;
    cover?: string | null;
    payable_kobo: string | null;
  };
type Details = EventRow & { description: string; photos: string[]; registration_url: string | null };
type EventPage = { events: EventRow[]; popular: EventRow[]; nextOffset: number | null };
type Browse = "browse" | "popular" | "mine" | "history" | "tickets";
const money = (n: number) => "₦" + n.toLocaleString("en-US");
const when = (e: EventRow) =>
  new Date(e.starts_at).toLocaleString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
const price = (e: EventRow) => (e.price ? money(e.price) : "Announcement");
const open = (id: string) => router.push({ pathname: "/events", params: { id } });
const create = () => router.push({ pathname: "/events", params: { create: "1" } });
const checkout = (id: string) => router.push({ pathname: "/contribute", params: { id } });
const fallback = "Couldn’t load events. Check your connection and try again.";
const errorText = (problem: unknown) => (problem instanceof Error ? problem.message : fallback);

export default function Events() {
  const { id, create } = useLocalSearchParams<{ id?: string; create?: string }>();
  const { user } = useAuth();
  const scope = user?.id + "." + user?.universityId;
  if (id)
    return validSharedId(id) ? (
      <EventDetail key={scope + id} id={id} />
    ) : (
      <ToolPage title="Events">
        <Hint>This event link is invalid.</Hint>
      </ToolPage>
    );
  return create === "1" ? <Editor key={scope} owner={user?.id ?? ""} /> : <Directory key={scope} />;
}

function Cover({
  url,
  height = 140,
  large = false,
  date,
}: {
  date?: string;
  url: string | null | undefined;
  height?: number;
  large?: boolean;
}) {
  const [failed, setFailed] = useState("");
  const { clay, pale, title, sub, d } = useCampus();
  const day = date && Number.isFinite(Date.parse(date)) ? new Date(date) : null;
  if (url && failed !== url)
    return (
      <MediaImage
        accessibilityLabel="Event photo"
        uri={resolveMediaLink(url, currentApiUrl())}
        resizeMode={large ? "contain" : "cover"}
        onError={() => setFailed(url)}
        style={{ height, width: "100%", borderRadius: 16, backgroundColor: pale }}
      />
    );
  return (
    <LinearGradient colors={d ? ["#532E20","#33231B"] : ["#FFE7CC","#FFCEB0"]}
      start={{x:0,y:0}} end={{x:1,y:1}}
      style={{height,borderRadius:16,alignItems:"center",justifyContent:"center",backgroundColor:pale}}>
      {day ? <>
        <Text style={{...sub,color:clay,letterSpacing:1.2}}>{day.toLocaleDateString("en-NG",{month:"short"}).toUpperCase()}</Text>
        <Text style={{...title,fontSize:height>100?43:28,lineHeight:height>100?48:33}}>{day.getDate()}</Text>
      </> : <Ionicons name="calendar-outline" size={height > 100 ? 48 : 28} color={clay} />}
    </LinearGradient>
  );
}

function EventsSkeleton({hero=false}:{hero?:boolean}){
  return <View accessibilityLabel="Loading events" accessibilityState={{busy:true}} style={{gap:14,paddingTop:6}}>
    {hero && <><SkeletonBlock width="44%" height={18}/><SkeletonBlock height={158} radius={18}/>
      <SkeletonBlock width="72%" height={16}/><SkeletonBlock width="52%" height={12}/></>}
    {[1,2,3].map(n=><View key={n} style={{...row,gap:14}}>
      <SkeletonBlock width={84} height={84} radius={16}/>
      <View style={{flex:1,gap:9}}>
        <SkeletonBlock width="62%" height={11}/><SkeletonBlock width="91%" height={17}/>
        <SkeletonBlock width="73%" height={11}/><SkeletonBlock width="42%" height={11}/>
      </View>
    </View>)}
  </View>;
}

function Reactions({ event, update }: { event: EventRow; update: (value: Likes) => void }) {
  const { clay, sub, muted } = useCampus(),
    toast = useToast();
  const [busy, wait] = useState(false),
    lock = useRef(false);
  async function like() {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    try {
      const changes = await api<Likes>("/v1/events/" + event.id + "/like", {
        method: "POST",
        body: JSON.stringify({ liked: !event.liked }),
      });
      update(changes);
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  return (
    <View style={{ ...row, gap: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={(event.liked ? "Unlike " : "Like ") + event.title + ", " + event.likes + " likes"}
        accessibilityState={{ selected: event.liked, disabled: busy }}
        disabled={busy}
        onPress={() => void like()}
        style={{ ...row, minHeight: 44, minWidth: 44, gap: 5, opacity: busy ? 0.45 : 1 }}
      >
        <Ionicons
          name={event.liked ? "heart" : "heart-outline"}
          size={21}
          color={event.liked ? clay : muted}
        />
        <Text style={{ ...sub, color: event.liked ? clay : muted }}>{event.likes}</Text>
      </Pressable>
      <Action
        icon="share-outline"
        hint={"Share " + event.title}
        variant="link"
        onPress={() =>
          void shareItem(
            "event",
            event.id,
            event.title,
            [event.title, when(event), event.venue, price(event)].join(" · "),
          ).catch((err) => toast(errorText(err), "error"))
        }
      />
    </View>
  );
}

function Directory() {
  const { title, sub, label, ...theme } = useCampus();
  const { t, card, clay, muted, copy, line } = theme;
  const [view, choose] = useState<Browse>("browse"),
    [query, change] = useState("");
  const [page, setPage] = useState<EventPage>(),
    [error, fail] = useState(""),
    [loading, setLoading] = useState(true);
  const [refresh, reload] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const [focused, focus] = useState(false);
  const { width } = useWindowDimensions(),
    cardWidth = Math.min(315, Math.max(210, width * 0.73));
  const dashboard = view === "mine" || view === "history";
  const browse = view === "browse" || view === "popular";
  const refreshPage = () => reload((n) => n + 1);
  const load = useCallback(
    async (offset = 0) => {
      controller.current?.abort();
      const current = new AbortController();
      controller.current = current;
      setLoading(true);
      fail("");
      try {
        const result = await api<EventPage>(
          "/v1/events?view=" + view + "&offset=" + offset + "&q=" + encodeURIComponent(query.trim()),
          { cache: "no-store", signal: current.signal },
        );
        if (current.signal.aborted) return;
        setPage((prev) =>
          offset && prev
            ? {
                ...result,
                events: [...new Map([...prev.events, ...result.events].map((e) => [e.id, e])).values()],
                popular: prev.popular,
              }
            : result,
        );
      } catch (err) {
        if (!current.signal.aborted) fail(errorText(err));
      } finally {
        if (!current.signal.aborted) setLoading(false);
      }
    },
    [query, view],
  );
  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      const timer = setTimeout(() => void load(), query ? 280 : 0);
      return () => {
        clearTimeout(timer);
        controller.current?.abort();
      };
    }, [query, load, refresh]),
  );

  function switchView(next: Browse) {
    if (next === view) return;
    choose(next);
    change("");
    setPage(undefined);
    fail("");
    setLoading(true);
  }
  function update(id: string, changes: Likes) {
    const patch = (event: EventRow) => (event.id === id ? { ...event, ...changes } : event);
    setPage((prev) =>
      prev ? { ...prev, events: prev.events.map(patch), popular: prev.popular.map(patch) } : prev,
    );
  }
  const heading =
    view === "popular"
      ? "Popular events"
      : view === "tickets"
        ? "My tickets"
        : dashboard
          ? "Organiser dashboard"
          : query
            ? "Search results"
            : "Coming up";
  return (
    <ToolPage
      title="Events"
      onRefresh={refreshPage}
      refreshing={!!page && loading}
      action={<Action text="Create" icon="add" onPress={create} />}
    >
      <View style={{ gap: 16 }}>
        <SectionTabs
          options={["Discover", "My tickets", "Dashboard"]}
          value={dashboard ? 2 : view === "tickets" ? 1 : 0}
          choose={(n) => switchView(n === 2 ? "mine" : n === 1 ? "tickets" : "browse")}
        />
        {browse && (
          <LinearGradient colors={theme.d ? ["#422418","#703421"] : ["#FFF0DD","#FFCBAA"]}
            start={{x:0,y:0}} end={{x:1,y:0.5}} style={{padding:19,borderRadius:19,gap:14}}>
            <Text style={{ ...title, fontSize:26, lineHeight:32 }}>What’s on campus?</Text>
            <View
              style={{
                ...row,
                minHeight: 48,
                gap: 8,
                paddingHorizontal: 12,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: focused ? clay : "transparent",
                backgroundColor: t.surface,
              }}
            >
              <Ionicons name="search" size={20} color={clay} />
              <TextInput
                accessibilityLabel="Find events"
                placeholder="Search events or venues"
                placeholderTextColor={muted}
                value={query}
                onChangeText={(value) => {
                  change(value);
                  setPage(undefined);
                  fail("");
                }}
                onFocus={() => focus(true)}
                onBlur={() => focus(false)}
                style={{ ...copy, flex:1, minWidth:0, minHeight:44 }}
                maxLength={80}
                returnKeyType="search"
              />
              {!!query && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                  onPress={() => {
                    change("");
                    setPage(undefined);
                  }}
                  hitSlop={10}
                >
                  <Ionicons name="close-circle" size={21} color={muted} />
                </Pressable>
              )}
            </View>
          </LinearGradient>
        )}
        <ContentReveal key={view} style={{gap:16}}>
        {view === "browse" && !query.trim() && !!page?.popular.length && (
          <View style={{ gap: 4 }}>
            <View style={{ ...row, justifyContent: "space-between" }}>
              <Text accessibilityRole="header" style={{ ...title, fontSize: 19 }}>
                Popular events
              </Text>
              <Action text="View all" variant="link" onPress={() => switchView("popular")} />
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 12 }}
              snapToInterval={cardWidth + 12}
              decelerationRate="fast"
            >
              {page.popular.map((e) => (
                <View key={e.id} style={{ ...card, width: cardWidth, padding: 8, paddingBottom: 0, gap: 3 }}>
                  <Pressable accessibilityRole="button" onPress={() => open(e.id)} style={{ gap: 6 }}>
                    <Cover url={e.cover} date={e.starts_at} height={Math.round(cardWidth * 0.53)} />
                    <Text
                      style={{ ...label, paddingHorizontal: 5, fontSize: 16, lineHeight: 23 }}
                      numberOfLines={1}
                    >
                      {e.title}
                    </Text>
                    <Text style={{ ...sub, paddingHorizontal: 5 }} numberOfLines={1}>
                      {when(e)}
                    </Text>
                    <View style={{ ...row, gap: 4, paddingHorizontal: 4 }}>
                      <Ionicons name="location-outline" color={clay} size={15} />
                      <Text style={{ ...sub, flex: 1 }} numberOfLines={1}>
                        {e.venue}
                      </Text>
                    </View>
                  </Pressable>
                  <View style={{ ...row, paddingLeft: 5 }}>
                    <Text style={{ ...sub, color: clay, fontFamily: t.font.bold, flex: 1 }}>
                      {price(e)}
                      {e.price ? " · " + e.sold + " sold" : ""}
                    </Text>
                    <Reactions event={e} update={(patch) => update(e.id, patch)} />
                  </View>
                </View>
              ))}
            </ScrollView>
          </View>
        )}
        <View style={{ ...row, justifyContent: "space-between" }}>
          <Text accessibilityRole="header" style={{ ...title, flex: 1, fontSize: 19 }}>
            {heading}
          </Text>
          {view === "popular" && (
            <Action text="By date" variant="link" onPress={() => switchView("browse")} />
          )}
        </View>
        {dashboard && (
          <SectionTabs small
            options={["Upcoming", "History"]}
            value={view === "mine" ? 0 : 1}
            choose={(n) => switchView(n ? "history" : "mine")}
          />
        )}
        {view === "popular" && <Text style={sub}>Ranked by confirmed tickets and likes.</Text>}
        {error && <Hint retry={refreshPage}>{error}</Hint>}
        {loading && !page && <EventsSkeleton hero={browse && !query.trim()}/>}
        {!loading && !error && !page?.events.length && (
          <View style={{alignItems:"center",paddingVertical:42,gap:14}}>
            <Ionicons name={view==="tickets"?"ticket-outline":query?"search-outline":"calendar-outline"} size={36} color={clay}/>
            <Text style={{...copy,color:muted,textAlign:"center",maxWidth:252}}>
            {query
              ? "No matches. Try a venue or another name."
              : view === "tickets"
                ? "Your tickets and pending checkouts will appear here."
                : view === "history"
                  ? "Your past events will appear here."
                  : view === "mine"
                    ? "You have no upcoming events. Tap Create to publish one."
                    : "No upcoming events yet. Be the first to share one."}
            </Text>
            {view==="tickets" && <Action text="Explore events" variant="soft" onPress={()=>switchView("browse")}/>}
          </View>
        )}
        {page?.events.map((e) => (
          <View key={e.id} style={{ borderBottomWidth: 1, borderColor: line, paddingBottom: 5 }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => open(e.id)}
              style={{ ...row, alignItems: "flex-start", gap: 12 }}
            >
              <View style={{ width: 85 }}>
                <Cover url={e.cover} date={e.starts_at} height={85} />
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={{ ...sub, color: clay, fontFamily: t.font.semibold }}>{when(e)}</Text>
                <Text style={{ ...label, fontSize: 16, lineHeight: 22 }} numberOfLines={2}>
                  {e.title}
                </Text>
                <Text style={sub} numberOfLines={1}>
                  {e.venue} · {e.organiser}
                </Text>
                <Text style={sub}>
                  {price(e)}
                  {e.price ? " · " + e.sold + " sold" : ""}
                  {e.closed ? " · Sales closed" : ""}
                </Text>
                {dashboard && e.payable_kobo !== null && (
                  <Text style={label}>{money(Number(e.payable_kobo) / 100)} payable</Text>
                )}
              </View>
              <Ionicons name="chevron-forward" color={muted} size={18} />
            </Pressable>
            <View style={{ ...row, justifyContent: "space-between" }}>
              <Reactions event={e} update={(patch) => update(e.id, patch)} />
              <Action
                text={
                  dashboard
                    ? "Manage"
                    : e.ticket_no
                      ? "Ticket #" + e.ticket_no
                      : e.pending
                        ? "Check payment"
                        : "Details"
                }
                variant="link"
                onPress={() => open(e.id)}
              />
            </View>
          </View>
        ))}
        {loading && page && page.nextOffset!==null && <ListSkeleton count={2}/>}
        {page && page.nextOffset !== null && (
          <Action
            text="Show more"
            variant="soft"
            disabled={loading}
            onPress={() => void load(page.nextOffset!)}
          />
        )}
        </ContentReveal>
      </View>
    </ToolPage>
  );
}

function EventDetail({ id }: { id: string }) {
  const { title, sub, copy, label, clay, pale, t } = useCampus(),
    { busy, run, status } = useAction();
  const [event, setEvent] = useState<Details>(),
    [error, fail] = useState(""),
    [loading, setLoading] = useState(true);
  const [width, measure] = useState(0),
    [refresh, reload] = useState(0);
  const refreshPage = () => reload((n) => n + 1);
  useFocusEffect(
    useCallback(() => {
      const controller = new AbortController();
      setLoading(true);
      fail("");
      void api<{ event: Details }>("/v1/events/" + id, { cache: "no-store", signal: controller.signal })
        .then((response) => {
          if (!controller.signal.aborted) setEvent(response.event);
        })
        .catch((err) => {
          if (!controller.signal.aborted) {
            setEvent(undefined);
            fail(errorText(err));
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
      return () => controller.abort();
    }, [id, refresh]),
  );
  const action = event && ticketAction(event);
  const salesClosed = event && (event.closed || event.started) && !event.ticket_no && !event.pending;
  const link = event?.registration_url;
  return (
    <ToolPage
      title="Event"
      refreshing={loading && !!event}
      onRefresh={refreshPage}
      action={
        event ? (
          <Reactions
            event={event}
            update={(likes) => setEvent((prev) => (prev ? { ...prev, ...likes } : prev))}
          />
        ) : null
      }
      footer={
        event?.collection_id && action ? (
          <ToolButton
            label={action}
            disabled={!!salesClosed || loading}
            onPress={() => checkout(event.collection_id!)}
          />
        ) : link && event && !event.started ? (
          <ToolButton
            label="Open registration"
            disabled={busy}
            onPress={() => void run(() => Linking.openURL(registrationLink(link)))}
          />
        ) : null
      }
    >
      {loading && !event && <EventsSkeleton hero/>}
      {!!error && <Hint retry={refreshPage}>{error}</Hint>}
      {event && (
        <View style={{ gap: 17 }}>
          {event.photos.length > 0 && (
            <View onLayout={(e) => measure(Math.round(e.nativeEvent.layout.width))} style={{ gap: 5 }}>
              {width > 0 && (
                <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false}>
                  {event.photos.map((photo, i) => (
                    <View key={photo} style={{ width }}>
                      <Cover url={photo} height={Math.round(width * 0.8)} large />
                      {event.photos.length > 1 && (
                        <Text style={{ ...sub, textAlign: "center", paddingTop: 5 }}>
                          {i + 1} / {event.photos.length} · Swipe to see photos
                        </Text>
                      )}
                    </View>
                  ))}
                </ScrollView>
              )}
            </View>
          )}
          <View style={{ gap: 6 }}>
            <Text style={{ ...sub, color: clay, fontFamily: t.font.bold }}>
              {price(event)}
              {event.price ? " per ticket · " + event.sold + " sold" : ""}
              {event.started ? " · Started" : ""}
            </Text>
            <Text accessibilityRole="header" style={{ ...title, fontSize: 27, lineHeight: 33 }}>
              {event.title}
            </Text>
            <Text style={sub}>Hosted by {event.organiser}</Text>
          </View>
          <View style={{ ...row, backgroundColor: pale, borderRadius: 16, padding: 14 }}>
            <Ionicons name="calendar-outline" size={24} color={clay} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={label}>{when(event)}</Text>
              <Text style={copy}>{event.venue}</Text>
            </View>
          </View>
          {event.ticket_no !== null && <Hint>Payment confirmed · Ticket #{event.ticket_no}</Hint>}
          {event.pending && (
            <Hint>Waiting for payment confirmation. Check your payment to see your ticket.</Hint>
          )}
          {event.mine && event.collection_id && (
            <Sales event={event} collection={event.collection_id} key={refresh} />
          )}
          <Text style={label}>About this event</Text>
          <Text selectable style={copy}>
            {event.description}
          </Text>
          {!!link && (
            <Text selectable style={sub}>
              {link}
            </Text>
          )}
          {status}
        </View>
      )}
    </ToolPage>
  );
}

function Sales({ event, collection }: { event: Details; collection: string }) {
  const { title, sub, label, card, clay, line } = useCampus(),
    { run, busy, status } = useAction();
  const [buyers, show] = useState<Receipt[]>(),
    [error, fail] = useState("");
  const [retry, again] = useState(0);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      fail("");
      if (event.sold)
        void campus<{ rows: Receipt[] }>("collections/" + collection + "/receipts")
          .then((r) => {
            if (active) show(r.rows.slice(0, 6));
          })
          .catch((e) => {
            if (active) fail(errorText(e));
          });
      return () => {
        active = false;
      };
    }, [collection, event.sold, retry]),
  );

  async function exportTickets() {
    const revision = getDeviceCacheRevision();
    const all: Receipt[] = [];
    let after = 0;
    while (true) {
      const result = await campus<{ rows: Receipt[] }>(
        "collections/" + collection + "/receipts?after=" + after,
      );
      if (getDeviceCacheRevision() !== revision) return;
      all.push(...result.rows);
      if (result.rows.length < 150) break;
      const last = result.rows.at(-1)?.receipt_no ?? 0;
      if (last <= after) throw Error("Couldn’t load all ticket buyers. Refresh and retry.");
      after = last;
    }
    if (!all.length || all.length < event.sold)
      throw Error("Couldn’t confirm all ticket buyers. Refresh and retry.");
    const data = csv(receiptTable([{ label: "Ticket holder", type: "text", options: [] }], all));
    const filename = "Tickets-" + event.id.slice(0, 8) + "-" + randomUUID().slice(0, 8) + ".csv";
    if (Platform.OS === "web") {
      const url = URL.createObjectURL(new Blob([data], { type: "text/csv;charset=utf-8" }));
      const download = document.createElement("a");
      download.href = url;
      download.download = filename;
      download.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }
    if (!(await Sharing.isAvailableAsync())) throw Error("File sharing isn’t available on this device.");
    if (getDeviceCacheRevision() !== revision) return;
    const file = new File(Paths.cache, filename);
    try {
      file.create();
      file.write(data);
      await Sharing.shareAsync(file.uri, { mimeType: "text/csv", dialogTitle: "Export ticket buyers" });
    } finally {
      if (file.exists) file.delete();
    }
  }

  return (
    <View style={card}>
      <Text style={{ ...label, color: clay }}>Organiser dashboard</Text>
      <Text style={title}>{money(Number(event.payable_kobo) / 100)} payable</Text>
      <Text style={sub}>
        {event.sold} verified tickets · {event.started || event.closed ? "Sales closed" : "On sale"}
      </Text>
      {!!event.sold && (
        <Hint>
          Pending settlement. This amount comes from confirmed receipts. A payout has yet to be recorded.
        </Hint>
      )}
      <Text style={label}>Ticket buyers</Text>
      {!event.sold ? (
        <Text style={sub}>No confirmed payments yet.</Text>
      ) : error ? (
        <Hint retry={() => again((n) => n + 1)}>{error}</Hint>
      ) : !buyers ? (
        <ListSkeleton count={3}/>
      ) : !buyers.length ? (
        <Hint retry={()=>again(n=>n+1)}>No ticket receipts returned. Refresh to check again.</Hint>
      ) : (
        buyers.map((buyer) => (
          <View
            key={buyer.receipt_no}
            style={{ ...row, borderBottomWidth: 1, borderColor: line, paddingBottom: 8 }}
          >
            <Text style={label}>#{buyer.receipt_no}</Text>
            <View style={{ flex: 1 }}>
              <Text style={label}>{buyer.answers[0] || buyer.payer}</Text>
              <Text style={sub}>{new Date(buyer.paid_at).toLocaleString("en-NG")}</Text>
            </View>
            <Text style={sub}>{money(buyer.price)}</Text>
          </View>
        ))
      )}
      <View style={{ ...row, flexWrap: "wrap" }}>
        <Action
          text="Buyers CSV"
          icon="download-outline"
          disabled={busy || !event.sold}
          onPress={() => void run(exportTickets)}
        />
        <Action text="Manage sales" variant="link" onPress={() => checkout(collection)} />
      </View>
      {status}
    </View>
  );
}

function Editor({ owner }: { owner: string }) {
  const toast = useToast(),
    { label, sub, clay, pale, t } = useCampus(),
    { busy, run, status, fail } = useAction();
  const key = "campus-activity-draft.events." + owner;
  const [draft, setDraft] = useState<EventDraft>(() => ({
    kind: "EVENT",
    requestId: randomUUID(),
    title: "",
    description: "",
    venue: "",
    date: "",
    time: "",
    images: [],
    ticketed: false,
    link: "",
    price: "",
  }));
  const restored = useOwnedDraftRestore<unknown>(
    key,
    (value) => {
      if (value === null) return;
      const saved = restoreCampusDraft(value),
        record = draftRecord(value);
      if (saved.kind !== "EVENT") throw Error("This draft belongs to a different campus update.");
      setDraft({
        ...saved,
        kind: "EVENT",
        ticketed: record.ticketed === true,
        price: draftString(record, "price", "", 6),
        requestId: saved.requestId ?? randomUUID(),
      });
    },
    !!owner,
    campusDraftReader(owner, true),
  );
  const saving = useOwnedDraftSave(key, draft, restored.ready);
  const disabled = !restored.ready || busy;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function edit(next: Partial<EventDraft>) {
    fail("");
    setDraft((prev) => ({ ...prev, ...next, requestId: randomUUID() }));
  }
  async function photo(source: "library" | "camera") {
    const image = await pickAndUpload("post", source);
    if (image && mounted.current && !draft.images.some((item) => item.id === image.id))
      edit({ images: [...draft.images, image].slice(0, 5) });
  }
  async function publish() {
    const revision = getDeviceCacheRevision();
    const payload = eventPayload(draft, selectedActivityDate(draft.date, draft.time));
    await saving.persist(draft);
    if (!mounted.current || getDeviceCacheRevision() !== revision || !isDeviceCacheOwner(owner)) return;
    const result = await api<{ id: string }>("/v1/events", {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: 45000,
    });
    if (!validSharedId(result.id)) throw Error("Couldn’t confirm this event. Retry to check publication.");
    if (getDeviceCacheRevision() !== revision || !isDeviceCacheOwner(owner)) return;
    saving.discard();
    await writeCache(key, null);
    if (!mounted.current || getDeviceCacheRevision() !== revision) return;
    toast("Event published", "success");
    router.replace({ pathname: "/events", params: { id: result.id } });
  }
  return (
    <ToolPage title="Create event">
      <DraftRecovery loading={restored.loading} error={restored.error} onRetry={restored.retry} />
      <View style={{ gap: 17 }}>
        <Tabs
          options={["Announcement", "Sell tickets"]}
          value={draft.ticketed ? 1 : 0}
          choose={(n) => {
            if (!disabled) edit({ ticketed: !!n });
          }}
        />
        <Text style={sub}>
          {draft.ticketed
            ? "Set one price. Each student can buy one ticket. Sales close when the event starts."
            : "Share the details with your campus. Add a registration link if students need to sign up."}
        </Text>
        <View style={{ gap: 10 }}>
          <Text style={label}>Event photos · {draft.images.length}/5</Text>
          {draft.images.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
              {draft.images.map((photo, i) => (
                <View key={photo.id} style={{ width: 165 }}>
                  <Cover url={photo.url} height={126} />
                  {i === 0 && <Text style={{ ...sub, color: clay, paddingTop: 4 }}>Cover photo</Text>}
                  <View style={{ position: "absolute", right: 4, top: 4 }}>
                    <Action
                      icon="close"
                      hint={"Remove photo " + (i + 1)}
                      variant="soft"
                      disabled={disabled}
                      onPress={() => edit({ images: draft.images.filter((item) => item.id !== photo.id) })}
                    />
                  </View>
                </View>
              ))}
            </ScrollView>
          ) : null}
          {draft.images.length < 5 && (
            <View
              style={{
                ...row,
                backgroundColor: pale,
                borderRadius: 16,
                padding: 9,
                justifyContent: "center",
                flexWrap: "wrap",
              }}
            >
              <Action
                text="Add photo"
                icon="images-outline"
                disabled={disabled}
                variant="link"
                onPress={() => void run(() => photo("library"))}
              />
              <Action
                text="Camera"
                icon="camera-outline"
                disabled={disabled}
                variant="link"
                onPress={() => void run(() => photo("camera"))}
              />
            </View>
          )}
        </View>
        <Field
          title="Event name"
          value={draft.title}
          maxLength={100}
          editable={!disabled}
          onChangeText={(title) => edit({ title })}
          placeholder="What’s happening?"
        />
        <Field
          title="Description"
          value={draft.description}
          maxLength={5000}
          multiline
          editable={!disabled}
          onChangeText={(description) => edit({ description })}
          placeholder="What should attendees know?"
        />
        <Field
          title="Venue"
          value={draft.venue}
          maxLength={200}
          editable={!disabled}
          onChangeText={(venue) => edit({ venue })}
          placeholder="Building, room or meeting point"
        />
        <ActivityDatePicker
          label="Date"
          value={draft.date}
          disabled={disabled}
          onChange={(date) => edit({ date })}
        />
        <ActivityDatePicker
          label="Start time · local time"
          mode="time"
          value={draft.time}
          disabled={disabled}
          onChange={(time) => edit({ time })}
        />
        {draft.ticketed ? (
          <Field
            title="Price per ticket (₦)"
            value={draft.price}
            keyboardType="number-pad"
            placeholder="100 to 500,000"
            maxLength={6}
            editable={!disabled}
            onChangeText={(v) => edit({ price: v.replace(/\D/g, "") })}
          />
        ) : (
          <Field
            title="Registration link (optional)"
            autoCapitalize="none"
            keyboardType="url"
            value={draft.link}
            maxLength={2000}
            editable={!disabled}
            onChangeText={(link) => edit({ link })}
            placeholder="https://…"
          />
        )}
        {saving.warning && (
          <Text accessibilityRole="alert" style={{ ...sub, color: t.error }}>
            {saving.warning}
          </Text>
        )}
        {status}
        <ToolButton
          disabled={disabled}
          label={draft.ticketed ? "Publish ticketed event" : "Publish announcement"}
          onPress={() => void run(publish)}
        />
      </View>
    </ToolPage>
  );
}
