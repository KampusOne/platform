import { useEffect, useState, useRef } from "react";
import { Image, Pressable, View, Text, Platform, ScrollView, useWindowDimensions, Alert } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import * as Picker from "expo-image-picker";
import { withRequestDeadline } from "@/src/lib/request-deadline";
import { preparePadiPhoto } from "@/src/lib/padi-photo";
import { useOwnedDraftRestore } from "@/src/lib/use-owned-draft-restore";
import { useOwnedDraftSave } from "@/src/lib/use-owned-draft-save";
import { getDeviceCacheRevision, isDeviceCacheOwner, writeCache } from "@/src/lib/device-cache";
import { DraftRecovery } from "@/src/components/draft-recovery";
import { useToast } from "@/src/components/toast";
import { useAuth } from "@/src/auth/auth-context";
import { ToolPage } from "@/src/components/toolkit";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { ProfileAvatar } from "@/src/components/profile-avatar";
import { Reveal } from "@/src/components/kira-design";
import { Action, Tabs, Hint, Field, row, useCampus, campus, useAction } from "@/src/components/campus-ui";
import { secureSnapshots } from "@/src/lib/secure-snapshots.native-adapter";
import {
  defaults,
  profileReady,
  type PadiProfile,
  validRoom,
  emptyRoom,
  listingPayload,
  restoreRoom,
  setRoomPhoto,
  introduction,
} from "@/src/lib/padi";

type Intro = ReturnType<typeof introduction>;
type Room = {
  id: string;
  owner: string;
  intro: Intro;
  area: string;
  description: string;
  price: number;
  cover: string;
  photos?: string[];
  status?: string;
  avatar: string | null;
};
type Request = { id: string; user_id: string; intro: Intro; status: string; avatar: string | null };
type Page = "start" | "intro" | "board" | "host" | "detail" | "preview" | "inbox";
export default function Padi() {
  const { user } = useAuth();
  return <Directory key={user?.id + "." + user?.universityId} />;
}
function Directory() {
  const { id: roomId } = useLocalSearchParams<{ id?: string }>();
  const { profile, user } = useAuth(),
    { t, clay, ink, pale, d, line, sub, title, label, copy, card } = useCampus();
  const { busy, run, status, fail } = useAction();
  const toast = useToast();
  const key = "profile.padi." + user?.id + "." + user?.universityId;
  const draftKey = "padi-draft." + user?.id + "." + user?.universityId;
  const [directoryError, setDirectoryError] = useState(""),
    [loading, setLoading] = useState(false),
    [introWarning, warn] = useState(""),
    [photoNotice, notice] = useState(""),
    [preparing, progress] = useState("");
  const loadVersion = useRef(0),
    introTouched = useRef(false);
  const [page, setPage] = useState<Page>("start"),
    [after, setAfter] = useState<Page>("board"),
    [form, edit] = useState({ ...defaults, name: profile?.display_name || "" }),
    [saved, keep] = useState<PadiProfile | null>(null);
  const [draft, update] = useState(emptyRoom),
    [optional, show] = useState(false),
    [rooms, list] = useState<Room[]>([]),
    [selected, select] = useState<Room>(),
    [requests, inbox] = useState<Request[]>([]),
    [offset, next] = useState(0),
    [ready, loaded] = useState(false),
    [query, search] = useState(""),
    [index, focus] = useState(0),
    [mine, own] = useState<Room>();
  const [replaceId, replace] = useState<string>();
  const replacing = !!mine && mine.id === replaceId;
  const [inMemory, keepInMemory] = useState(false);
  const restored = useOwnedDraftRestore<unknown>(
    draftKey,
    (value) => {
      if (value !== null) update(restoreRoom(value));
    },
    !!user?.id && !inMemory,
  );
  const storage = useOwnedDraftSave(draftKey, draft, restored.ready && (!mine || replacing) && draft !== emptyRoom, 450);
  const alive = useRef(true),
    { width } = useWindowDimensions(),
    galleryWidth = Math.min(width - 66, 480);
  const profileText = [
    (profile as { gender?: string } | null)?.gender,
    profile?.department_name,
    profile?.faculty_name,
  ]
    .filter(Boolean)
    .join(" · ");
  function go(p: Page) {
    fail("");
    focus(0);
    setPage(p);
  }
  async function load(start = 0) {
    const version = ++loadVersion.current;
    setLoading(true);
    setDirectoryError("");
    try {
      const data = await campus<{ rooms: Room[]; mine?: Room }>("rooms?offset=" + start);
      if (!alive.current || version !== loadVersion.current) return;
      list((old) =>
        start ? [...new Map([...old, ...data.rooms].map((r) => [r.id, r])).values()] : data.rooms,
      );
      own(data.mine);
      next(data.rooms.length === 10 ? start + 10 : 0);
      loaded(true);
    } catch (err) {
      if (!alive.current || version !== loadVersion.current) return;
      setDirectoryError(
        err instanceof Error ? err.message : "Couldn’t refresh rooms. Check your connection.",
      );
    } finally {
      if (alive.current && version === loadVersion.current) setLoading(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    let active = true;
    // Browsing, photo selection and draft recovery work independently.
    setPage("board");
    void load();
    void secureSnapshots
      .read<PadiProfile>(key, { requireIntegrity: true })
      .then((v) => {
        if (!active || introTouched.current || !profileReady(v?.data)) return;
        keep(v.data);
        edit(v.data);
      })
      .catch(() => {
        if (active) warn("Your saved intro couldn’t be opened. You can still browse or add a new intro.");
      });
    return () => {
      active = false;
      alive.current = false;
      loadVersion.current++;
    };
  }, [key]);
  useEffect(() => {
    if (!user?.id || typeof roomId !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(roomId)) return;
    let active = true;
    void campus<{ room: Room }>("rooms/" + roomId).then(({ room }) => {
      if (!active) return;
      select(room);
      focus(0);
      setPage("detail");
    }).catch(() => { if (active) toast("That room is no longer available.", "error"); });
    return () => { active = false; };
  }, [roomId, user?.id]);
  function back() {
    if (busy) return;
    if (page === "board" || page === "start") {
      if (router.canGoBack()) router.back();
      else router.replace("/(tabs)");
      return;
    }
    go(
      page === "preview" || page === "inbox"
        ? "host"
        : page === "intro" && after === "detail"
          ? "detail"
          : "board",
    );
  }
  function intro(p: Page) {
    setAfter(p);
    edit(saved || { ...defaults, name: profile?.display_name || "" });
    go("intro");
  }
  async function save() {
    if (!profileReady(form)) throw Error("Add your full name, age, interests and shared space preferences.");
    introTouched.current = true;
    const revision = getDeviceCacheRevision();
    warn("");
    if (Platform.OS !== "web") {
      try {
        await secureSnapshots.write(key, form, 90 * 86400000);
        const proof = (await secureSnapshots.read<PadiProfile>(key, { requireIntegrity: true }))?.data;
        if (JSON.stringify(proof) !== JSON.stringify(form)) throw Error("Couldn’t confirm saved intro.");
      } catch {
        warn("Your intro is available on this screen only. You can still list a room or send requests.");
      }
    }
    if (!alive.current || revision !== getDeviceCacheRevision()) return;
    keep(form);
    go(after);
  }
  async function pick(i?: number) {
    const selfie = i === undefined;
    const replace = !selfie && i < draft.photos.length;
    const count = selfie || replace ? 1 : 5 - draft.photos.length;
    if (count < 1 || (!selfie && !restored.ready && !inMemory)) return;
    const revision = getDeviceCacheRevision();
    const active = () => alive.current && revision === getDeviceCacheRevision();
    notice("");
    let picked: Picker.ImagePickerResult;
    try {
      picked = await Picker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: selfie,
        ...(selfie ? { aspect: [1, 1] as [number, number] } : {}),
        allowsMultipleSelection: count > 1,
        selectionLimit: count,
        quality: 1,
      });
    } catch {
      throw Error("Couldn’t open photos. Check gallery access and choose again.");
    }
    if (picked.canceled || !active()) return;
    if(!picked.assets.length)throw Error("No photos could be read. Choose another photo.");
    if (selfie) {
      const photo = await withRequestDeadline(()=>preparePadiPhoto(picked.assets[0]!, true),30000);
      if (active()) {
        introTouched.current = true;
        edit((v) => ({ ...v, selfie: photo }));
      }
      return;
    }
    let photos = draft.photos;
    const skipped: string[] = [];
    const selected = picked.assets.slice(0, count);
    try {
      for (const [index, asset] of selected.entries()) {
        if (!active()) return;
        progress("Preparing photo " + (index + 1) + " of " + selected.length + "…");
        try {
          const image = await withRequestDeadline(()=>preparePadiPhoto(asset),30000);
          if (!active()) return;
          photos = setRoomPhoto(photos, replace ? i! : photos.length, image);
          const current = { ...draft, photos };
          update(current);
          // Retain each successful item even if another photo is damaged or
          // Android interrupts this batch. A storage failure leaves it in RAM.
          if (restored.ready) await storage.persist(current).catch(() => undefined);
        } catch {
          skipped.push(String(index + 1));
        }
      }
      if (active() && skipped.length)
        notice(
          "Skipped selection " +
            skipped.join(", ") +
            ". Choose a different photo or retry. Your other photos are still here.",
        );
    } finally {
      if (active()) progress("");
    }
  }

  async function publish() {
    if (!saved || (!restored.ready && !inMemory)) return;
    const revision = getDeviceCacheRevision();
    const data = listingPayload(draft, saved);
    if (mine && !replacing) throw Error("Refresh and check your current listing before replacing it.");
    const result = await campus<{ room: { id: string } }>("rooms", replacing ? {...data,replaceId} : data);
    if (!alive.current || revision !== getDeviceCacheRevision()) return;
    if (!result.room?.id) throw Error("Couldn’t confirm the listing. Your draft is kept. Try again.");
    loadVersion.current++;
    storage.discard();
    replace(undefined);
    inbox([]);
    select(undefined);
    update(emptyRoom);
    notice("");
    own({
      ...data,
      id: result.room.id,
      cover: data.photos[0]!,
      owner: user!.id,
      avatar: profile?.profile_image_url ?? null,
    });
    go("host");
    toast(replacing ? "Room replaced" : "Room listed on Padi", "success");
    if (restored.ready) await writeCache(draftKey, null);
    if (alive.current && revision === getDeviceCacheRevision()) void load();
  }
  async function open(r: Room) {
    const { room } = await campus<{ room: Room }>("rooms/" + r.id);
    select(room);
    go("detail");
  }
  async function message(target: string, room: boolean) {
    const { thread } = await campus<{thread:{id:string}}>("padi-messages/open",
      room ? {roomId:target, ...(saved ? {intro:introduction(saved)} : {})} : {requestId:target});
    if (!alive.current || !user || !thread?.id) return;
    router.push({ pathname: "/padi-messages", params: {id:thread.id} });
  }
  const lead = (a: string, b: string) => (
    <Text style={{ ...title, fontSize: 28, lineHeight: 37 }}>
      {a} <Text style={{ fontFamily: t.font.calligraphy, color: clay, fontSize: 34 }}>{b}</Text>
    </Text>
  );
  const profileAction = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="My introduction"
      disabled={busy}
      onPress={() => intro(page === "host" ? "host" : "board")}
      style={{ padding: 5 }}
    >
      {saved?.selfie ? (
        <Image source={{ uri: saved.selfie }} style={{ width: 36, height: 36, borderRadius: 18 }} />
      ) : (
        <ProfileAvatar name={form.name} imageUrl={profile?.profile_image_url} size={36} />
      )}
    </Pressable>
  );
  const price = (n: number) => (n ? "₦" + n.toLocaleString("en-US") + " / year" : "Free");
  const foot = (text: string, press: () => void, disabled = false) => (
    <View style={{ ...row, justifyContent: "flex-end" }}>
      <Action text={text} icon="arrow-forward" disabled={busy || disabled} onPress={press} />
    </View>
  );
  const field = (k: keyof PadiProfile, name: string, placeholder: string) => (
    <Field
      title={name}
      editable={!busy}
      value={form[k]}
      placeholder={placeholder}
      maxLength={k === "age" ? 3 : 100}
      keyboardType={k === "age" ? "number-pad" : "default"}
      onChangeText={(v) => {
        introTouched.current = true;
        edit({ ...form, [k]: v });
      }}
    />
  );
  const profileCard = (v: Intro, url?: string | null) => (
    <View style={{ ...row, alignItems: "flex-start" }}>
      <ProfileAvatar name={v.name || ""} imageUrl={url} size={44} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={label}>
          {v.name}, {v.age}
        </Text>
        <Text style={sub}>Enjoys {v.hobbies}</Text>
        <Text style={sub}>Prefers to avoid {v.dislikes}</Text>
      </View>
    </View>
  );
  const roomCard = (r: Room) => (
    <Pressable
      key={r.id}
      accessibilityRole="button"
      onPress={() => void run(() => open(r))}
      style={{ gap: 10, marginBottom: 10 }}
    >
      <View>
        <Image
          source={{ uri: r.cover }}
          style={{ width: "100%", aspectRatio: 1.58, borderRadius: 23, backgroundColor: line }}
        />
        <View
          style={{
            ...row,
            position: "absolute",
            bottom: 12,
            right: 12,
            paddingHorizontal: 10,
            paddingVertical: 5,
            backgroundColor: "#211712bf",
            borderRadius: 18,
            gap: 5,
          }}
        >
          <Ionicons name="images-outline" color="white" size={14} />
          <Text style={{ ...sub, color: "white" }}>5</Text>
        </View>
      </View>
      <View style={row}>
        <ProfileAvatar name={r.intro.name || ""} imageUrl={r.avatar} size={39} />
        <View style={{ flex: 1 }}>
          <Text style={label}>{r.area}</Text>
          <Text style={sub}>Share with {r.intro.name}</Text>
        </View>
        <Text style={{ ...label, color: clay }}>{price(r.price)}</Text>
      </View>
    </Pressable>
  );
  const preview = page === "preview",
    r: Room | undefined =
      preview && saved
        ? {
            ...draft,
            cover: draft.photos[0] || "",
            intro: introduction(saved),
            price: draft.free ? 0 : Number(draft.price),
            owner: user?.id || "",
            avatar: profile?.profile_image_url || null,
            id: "",
            status: "",
          }
        : selected;
  const results = rooms.filter((r) =>
    (r.area + " " + r.description).toLowerCase().includes(query.trim().toLowerCase()),
  );
  async function readInbox() {
    inbox((await campus<{ requests: Request[] }>("requests")).requests);
    go("inbox");
  }
  const main = page === "host" || page === "board";
  return (
    <ToolPage
      key={page}
      title={
        page === "intro"
          ? "Your intro"
          : page === "inbox"
            ? "Room requests"
            : page === "detail"
              ? "Room details"
              : preview
                ? "Preview listing"
                : "Padi"
      }
      onBack={back}
      action={main ? (
        <View style={{...row,gap:3}}>
          <Action icon="chatbubbles-outline" variant="link" hint="Open Padi messages"
            onPress={() => router.push("/padi-messages")} />
          {profileAction}
        </View>
      ) : undefined}
      {...(main && !busy ? { refreshing: loading && ready, onRefresh: () => void load() } : {})}
    >
      <Reveal style={{ gap: 15, paddingBottom: 24 }}>
        {main && (
          <>
            {lead("Find your", "roommate.")}
            <Tabs
              options={["I need a room", "I have a room"]}
              value={page === "board" ? 0 : 1}
              choose={(i) => {
                if (busy) return;
                go(i ? "host" : "board");
                if (!ready && !loading) void load();
              }}
            />
            {!!introWarning && <Hint>{introWarning}</Hint>}
            {!!directoryError && (
              <Hint retry={() => void load()}>
                {directoryError}
                {page === "host" && !mine ? " You can keep editing here." : ""}
              </Hint>
            )}
          </>
        )}
        {page === "start" ? (
          <ScreenSkeleton />
        ) : page === "intro" ? (
          <>
            <LinearGradient
              colors={d ? ["#48291f", "#251a16"] : ["#ffe2cc", "#fcf0e6"]}
              style={{ ...row, padding: 14, borderRadius: 21 }}
            >
              <Pressable
                accessibilityLabel="Choose a selfie"
                accessibilityRole="button"
                onPress={() => void run(() => pick())}
              >
                {form.selfie ? (
                  <Image source={{ uri: form.selfie }} style={{ width: 60, height: 60, borderRadius: 30 }} />
                ) : (
                  <ProfileAvatar name={form.name} imageUrl={profile?.profile_image_url} size={60} />
                )}
                <View
                  style={{
                    backgroundColor: clay,
                    borderRadius: 16,
                    padding: 5,
                    position: "absolute",
                    right: -2,
                    bottom: 0,
                  }}
                >
                  <Ionicons name="camera" size={14} color={t.surface} />
                </View>
              </Pressable>
              <View style={{ flex: 1 }}>
                <Text style={label}>{profile?.display_name}</Text>
                <Text style={sub}>{profileText}</Text>
              </View>
            </LinearGradient>
            <View style={row}>
              <View style={{ flex: 1 }}>{field("name", "Full name", "Include your middle name")}</View>
              <View style={{ width: 74 }}>{field("age", "Age", "Age")}</View>
            </View>
            {field("hobbies", "What do you enjoy?", "Music, cooking, reading…")}
            {field("dislikes", "What would you avoid at home?", "Late nights, loud music…")}
            <View style={row}>
              <Action
                variant="link"
                text="Private details"
                icon={optional ? "chevron-up" : "chevron-down"}
                onPress={() => show(!optional)}
              />
              <Text style={sub}>Optional · only on this phone</Text>
            </View>
            {optional && (
              <>
                {field("tribe", "Tribe", "Optional")}
                {field("religion", "Religion", "Optional")}
              </>
            )}
            <Text style={sub}>
              Only your first name, age, preferences and account photo accompany a listing or request. Your
              selfie stays on this phone.
            </Text>
            {foot("Save intro", () => void run(save))}
          </>
        ) : page === "board" ? (
          <>
            <Field
              title="Find a place"
              placeholder="Hostel or neighbourhood"
              value={query}
              onChangeText={search}
            />
            {!saved && (
              <View style={{ ...row, justifyContent: "space-between" }}>
                <Text style={{ ...sub, flex: 1 }}>Introduce yourself before requesting a room.</Text>
                <Action
                  variant="soft"
                  text="Add intro"
                  icon="person-add-outline"
                  onPress={() => intro("board")}
                />
              </View>
            )}
            {loading && !ready && <ScreenSkeleton />}
            {ready && !results.length && !busy && !directoryError && (
              <Hint>
                {query ? "No matches here. Try another area." : "No rooms available on your campus yet."}
              </Hint>
            )}
            {results.map(roomCard)}
            {!!offset && (
              <Action
                variant="soft"
                text="More rooms"
                disabled={busy || loading}
                onPress={() => void load(offset)}
              />
            )}
            {!ready && !busy && !loading && !directoryError && (
              <Action
                variant="link"
                text="Refresh rooms"
                icon="refresh"
                onPress={() => void run(() => load())}
              />
            )}
          </>
        ) : page === "host" ? (
          <>
            {!ready && loading ? <ScreenSkeleton /> : mine && !replacing ? (
              <>
                <View style={{ ...row, justifyContent: "space-between" }}>
                  <Text style={label}>Your listing</Text>
                  <Action
                    text="Requests"
                    icon="mail-outline"
                    variant="soft"
                    onPress={() => void run(readInbox)}
                  />
                </View>
                {roomCard(mine)}
                <Text style={sub}>You can have one active room. Your current listing stays live until you publish a replacement.</Text>
                <Action text="Replace listing" icon="swap-horizontal-outline" variant="soft" disabled={busy}
                  onPress={() => { storage.begin(); replace(mine.id); notice(""); fail(""); }}/>
                <Action
                  text="Close listing"
                  variant="link"
                  icon="checkmark-circle-outline"
                  onPress={() =>
                    Alert.alert(
                      "Close this room?",
                      "This removes the listing, its requests and its Padi conversations.",
                      [
                        { text: "Keep open" },
                        {
                          text: "Close",
                          onPress: () =>
                            void run(async () => {
                              await campus("rooms/" + mine.id + "/close", {});
                              own(undefined);
                              replace(undefined);
                              inbox([]);
                              storage.begin();
                              void load();
                            }),
                        },
                      ],
                    )
                  }
                />
              </>
            ) : !restored.ready && !inMemory ? (
              <>
                <DraftRecovery error={restored.error} loading={restored.loading} onRetry={restored.retry} />
                {!!restored.error && isDeviceCacheOwner(user?.id ?? "") && (
                  <Action
                    variant="soft"
                    text="Continue without saving"
                    onPress={() => keepInMemory(true)}
                  />
                )}
              </>
            ) : (
              <>
                {replacing && (
                  <View style={card}>
                    <Text style={label}>Replacing {mine.area}</Text>
                    <Text style={sub}>Your current room is still visible to students.</Text>
                    <Action text="Keep current listing" variant="link" disabled={busy}
                      onPress={()=>{ replace(undefined); fail(""); }}/>
                  </View>
                )}
                {inMemory && (
                  <Hint>Keep this screen open until you list the room. Your older draft will be preserved.</Hint>
                )}
                <View style={{ ...row, justifyContent: "space-between" }}>
                  <Text style={label}>Room photos · {draft.photos.length}/5</Text>
                  {draft.photos.length < 5 && (
                    <Action
                      variant="soft"
                      text="Add photos"
                      icon="images-outline"
                      disabled={busy}
                      onPress={() => void run(() => pick(draft.photos.length))}
                    />
                  )}
                </View>
                <View style={{ ...row, gap: 6, alignItems: "flex-start" }}>
                  {Array.from({ length: 5 }, (_, i) => (
                    <View key={i} style={{ flex: 1, alignItems: "center" }}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={
                          (draft.photos[i] ? "Replace" : "Choose") + " room photo " + (i + 1)
                        }
                        disabled={busy}
                        onPress={() => void run(() => pick(Math.min(i, draft.photos.length)))}
                        style={{
                          width: "100%",
                          aspectRatio: 0.72,
                          alignItems: "center",
                          justifyContent: "center",
                          borderWidth: 1,
                          borderColor: line,
                          borderRadius: 12,
                          backgroundColor: pale,
                          overflow: "hidden",
                        }}
                      >
                        {draft.photos[i] ? (
                          <Image
                            style={{ width: "100%", height: "100%" }}
                            source={{ uri: draft.photos[i] }}
                          />
                        ) : (
                          <Ionicons name={i === 0 ? "camera-outline" : "add"} size={22} color={clay} />
                        )}
                      </Pressable>
                      {draft.photos[i] && (
                        <Action
                          variant="link"
                          icon="close-circle-outline"
                          hint={"Remove room photo " + (i + 1)}
                          disabled={busy}
                          onPress={() => {
                            notice("");
                            fail("");
                            update((current) => ({
                              ...current,
                              photos: setRoomPhoto(current.photos, i, null),
                            }));
                          }}
                        />
                      )}
                    </View>
                  ))}
                </View>
                {!!preparing && (
                  <Text accessibilityLiveRegion="polite" style={label}>
                    {preparing}
                  </Text>
                )}
                {!!photoNotice && <Hint>{photoNotice}</Hint>}
                {!!storage.warning && <Hint>{storage.warning}</Hint>}
                <Text style={sub}>
                  Choose five different views. The first is your cover. Tap a photo to replace it or × to
                  remove it.
                </Text>
                <Field
                  editable={!busy}
                  title="Hostel or area"
                  placeholder="Leave out your room number"
                  maxLength={80}
                  value={draft.area}
                  onChangeText={(area) => update({ ...draft, area })}
                />
                <Field
                  editable={!busy}
                  title="About the room"
                  placeholder="Space, water, power and who you’d like to share with"
                  multiline
                  maxLength={700}
                  value={draft.description}
                  onChangeText={(description) => update({ ...draft, description })}
                />
                <Tabs
                  options={["Free", "Shared rent"]}
                  value={draft.free ? 0 : 1}
                  choose={(i) => {
                    if (!busy) update({ ...draft, free: !i });
                  }}
                />
                {!draft.free && (
                  <Field
                    editable={!busy}
                    title="Their yearly share (₦)"
                    keyboardType="number-pad"
                    value={draft.price}
                    onChangeText={(v) => update({ ...draft, price: v.replace(/\D/g, "") })}
                    maxLength={8}
                  />
                )}
                {foot(saved ? "Preview room" : "Add your intro", () => {
                  if (!saved) return intro("host");
                  if (!validRoom(draft))
                    return fail(
                      "Add five photos, an area, at least 10 characters about the room and a valid rent.",
                    );
                  go("preview");
                })}
              </>
            )}
          </>
        ) : page === "inbox" ? (
          <>
            {!requests.length && <Hint>No requests yet.</Hint>}
            {requests.map((q) => (
              <View key={q.id} style={card}>
                {profileCard(q.intro, q.avatar)}
                {q.status !== "declined" && (
                  <Text style={sub}>Messages stay in your Padi inbox.</Text>
                )}
                <View style={{ ...row, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {q.status === "pending" ? (
                    ["decline", "accept"].map((decision) => (
                      <Action
                        key={decision}
                        text={decision === "accept" ? "Accept" : "Decline"}
                        variant={decision === "accept" ? "solid" : "link"}
                        onPress={() =>
                          void run(async () => {
                            await campus("requests/" + q.id, { decision });
                            await readInbox();
                          })
                        }
                      />
                    ))
                  ) : (
                    <Text style={sub}>{q.status}</Text>
                  )}
                  {q.status !== "declined" && (
                    <Action
                      text="Message"
                      variant="soft"
                      onPress={() => void run(() => message(q.id, false))}
                    />
                  )}
                </View>
              </View>
            ))}
          </>
        ) : r ? (
          <>
            <View style={{ alignSelf: "center", width: galleryWidth, borderRadius: 23, overflow: "hidden" }}>
              <ScrollView
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={(e) => focus(Math.round(e.nativeEvent.contentOffset.x / galleryWidth))}
              >
                {r.photos?.map((uri, i) => (
                  <Image
                    key={i}
                    source={{ uri }}
                    style={{ width: galleryWidth, height: galleryWidth * 0.87 }}
                  />
                ))}
              </ScrollView>
              <View
                style={{
                  ...row,
                  position: "absolute",
                  bottom: 12,
                  alignSelf: "center",
                  gap: 5,
                  padding: 7,
                  backgroundColor: "#20191188",
                  borderRadius: 12,
                }}
              >
                {r.photos?.map((_, i) => (
                  <View
                    key={i}
                    style={{
                      height: 6,
                      width: index === i ? 17 : 6,
                      borderRadius: 6,
                      backgroundColor: i === index ? "white" : "#ffffff70",
                    }}
                  />
                ))}
              </View>
            </View>
            <View style={row}>
              <Text style={{ ...title, flex: 1 }}>{r.area}</Text>
              <Text style={{ ...label, color: clay }}>{price(r.price)}</Text>
            </View>
            <Text style={copy}>{r.description}</Text>
            <View style={card}>{profileCard(r.intro, r.avatar)}</View>
            {preview ? (
              <>
                <Text style={sub}>Visible to students at your university in Padi only.</Text>
                {!!storage.warning && <Hint>{storage.warning}</Hint>}
                {foot(replacing ? "Replace room" : "List room", () => {
                  if (!replacing) return void run(publish);
                  Alert.alert("Replace your room?", "Your new listing will replace the current room and remove its requests and Padi conversations.", [
                    {text:"Cancel",style:"cancel"},
                    {text:"Replace",style:"destructive",onPress:()=>void run(publish)},
                  ]);
                })}
              </>
            ) : r.owner !== user?.id ? (
              <View style={{ ...row, justifyContent: "flex-end", flexWrap: "wrap" }}>
                {r.status !== "declined" && (saved || r.status) && (
                  <>
                    <Text style={[sub, { width: "100%" }]}>Only your Padi introduction is shared here. Messages stay separate from your campus inbox.</Text>
                    <Action
                      icon="chatbubble-ellipses-outline"
                      variant="soft"
                      text="Message"
                      onPress={() => void run(() => message(r.id, true))}
                    />
                  </>
                )}
                {r.status === "accepted" || r.status === "declined" ? (
                  <Text style={label}>
                    {r.status === "accepted" ? "Request accepted" : "Request declined"}
                  </Text>
                ) : (
                  <Action
                    text={!saved ? "Add intro" : r.status === "pending" ? "Withdraw request" : "Request room"}
                    onPress={() => {
                      if (!saved) return intro("detail");
                      void run(async () => {
                        const withdraw = r.status === "pending";
                        await campus("rooms/" + r.id + "/request", { intro: introduction(saved), withdraw });
                        select({ ...r, status: withdraw ? "" : "pending" });
                      });
                    }}
                  />
                )}
              </View>
            ) : (
              <Action text="See requests" variant="soft" onPress={() => void run(readInbox)} />
            )}
          </>
        ) : null}
        {status}
      </Reveal>
    </ToolPage>
  );
}
