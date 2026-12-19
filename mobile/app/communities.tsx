import { LinearGradient } from "expo-linear-gradient";
import { Entrance } from "@/src/components/chat-surface";
import { GroupNameStep } from "@/src/components/group-name-step";
import { useCallback, useRef, useState } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import { View, Text, Pressable, Switch, useWindowDimensions } from "react-native";
import { useFocusEffect, useLocalSearchParams, router } from "expo-router";
import { randomUUID } from "expo-crypto";
import { Ionicons } from "@expo/vector-icons";
import { ToolPage } from "@/src/components/toolkit";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { CircleAvatar, countLabel } from "@/src/components/circle-content";
import { CirclePanel } from "@/src/components/circle-settings";
import { approvedSharedUrl } from "@/src/lib/shared-links";
import { Action, Tabs, Field, row, useAction, useCampus, campus, Hint } from "@/src/components/campus-ui";
import { api } from "@/src/lib/api";
import { useAuth } from "@/src/auth/auth-context";

type Group = {
  id: string;
  name: string;
  description?: string;
  kind: "CLASS" | "COMMUNITY" | "STUDY_GROUP" | "info" | "study" | "chat";
  state?: string;
  members: number;
  private?: boolean;
  manual?: boolean;
  body?: string;
  joined_at?: string | null;
  avatar_url?: string;
  avatar_media_id?: string;
  cover_media_id?: string;
  created_at?: string;
};
function joined(g: Group) {
  return g.state === "joined" || !!g.joined_at;
}
function open(g: Group) {
  if (g.kind === "chat" || g.kind === "info" || g.kind === "study")
    router.push({ pathname: "/circle", params: { id: g.id } });
  else router.push({ pathname: "/community", params: { id: g.id, kind: g.kind } });
}
export default function Communities() {
  const { user } = useAuth(),
    { chat } = useLocalSearchParams<{ chat?: string }>();
  return <Directory key={[user?.id, user?.universityId, chat].join(":")} />;
}
function Directory() {
  const { width, fontScale } = useWindowDimensions();
  const narrow = width / Math.max(1, fontScale) < 355;
  const { chat, create } = useLocalSearchParams<{ chat?: string; create?: string }>(),
    chats = chat === "1";
  const { card, sub, label, clay, t, ink, copy, muted, line, pale, d } = useCampus();
  const [creating, setCreate] = useState(create === "1"),
    [tab, choose] = useState(0),
    [kind, setKind] = useState(0),
    [access, restrict] = useState(0),
    [manual, approve] = useState(false);
  const [inviteOpen, openInvite] = useState(false),
    [link, setLink] = useState("");
  const [name, setName] = useState(""),
    [description, describe] = useState(""),
    [guidelines, setGuidelines] = useState(""),
    [groups, fill] = useState<Group[]>([]),
    [query, search] = useState(""),
    [filter, category] = useState(0),
    [loading, wait] = useState(true),
    [error, report] = useState("");
  const { run, busy, status, fail } = useAction(),
    key = useRef(randomUUID()),
    version = useRef(0);
  const load = useCallback(async () => {
    const token = ++version.current;
    report("");
    const [recent, legacy] = await Promise.allSettled([
      campus<{ groups: Group[] }>("circles?chat=" + chats + "&q=" + encodeURIComponent(query.trim())),
      chats
        ? Promise.resolve({ rows: [] })
        : api<{ rows: Group[] }>("/v1/communities?q=" + encodeURIComponent(query.trim()), {
            cache: "no-store",
          }),
    ]);
    if (token !== version.current) return;
    wait(false);
    const current =
      recent.status === "fulfilled" && Array.isArray(recent.value?.groups) ? recent.value.groups : null;
    const classes =
      legacy.status === "fulfilled" && Array.isArray(legacy.value?.rows) ? legacy.value.rows : null;
    const rows = [...(current ?? []), ...(classes ?? [])].filter(
      (group) => typeof group?.id === "string" && typeof group?.name === "string",
    );
    if (rows.length || (current && classes)) fill(rows);
    if (!current)
      report((recent.status === "rejected" && recent.reason?.message) || "Couldn’t load your groups.");
    else if (!classes) report("Couldn’t load your class communities.");
  }, [chats, query]);
  useFocusEffect(
    useCallback(() => {
      if (creating) return;
      const timer = setTimeout(() => void load(), query ? 260 : 0);
      return () => {
        clearTimeout(timer);
        version.current++;
      };
    }, [load, creating]),
  );
  async function save() {
    const g = await campus<{ id: string }>("circles", {
      name,
      description,
      ...(guidelines.trim() ? { guidelines } : {}),
      kind: chats ? "chat" : kind === 0 ? "info" : "study",
      private: chats || !!access,
      manual: (chats || !!access) && manual,
      requestId: key.current,
    });
    if (!g.id) throw Error("Couldn’t create this group.");
    key.current = randomUUID();
    setCreate(false);
    setName("");
    describe("");
    setGuidelines("");
    search("");
    choose(0);
    category(0);
    router.push({ pathname: "/circle", params: { id: g.id } });
  }
  const match = groups
    .filter((g) => filter === 0 || (g.kind === "study" || g.kind === "STUDY_GROUP") === (filter === 2))
    .filter(
      (g) =>
        !query.trim() ||
        (g.name + " " + (g.description || "")).toLowerCase().includes(query.trim().toLowerCase()),
    );
  const pending = match.filter((g) => g.state === "pending"),
    mine = match.filter(joined),
    discover = match.filter((g) => !joined(g) && g.state !== "pending" && !g.private && g.kind !== "chat");
  const inviteId = approvedSharedUrl(link.trim())
    ? /\/s\/circle\/([\da-f-]+)$/i.exec(link.trim())?.[1]
    : undefined;
  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)");
  };
  if (creating && chats)
    return (
      <GroupNameStep
        name={name}
        description={description}
        manual={manual}
        onName={(value) => {
          setName(value);
          key.current = randomUUID();
        }}
        onDescription={(value) => {
          describe(value);
          key.current = randomUUID();
        }}
        onManual={(value) => {
          approve(value);
          key.current = randomUUID();
        }}
        onBack={() => {
          fail("");
          if (create) back();
          else setCreate(false);
        }}
        onCreate={() => void run(save)}
        busy={busy}
        status={status}
      />
    );
  if (creating)
    return (
      <ToolPage
        title={chats ? "New group chat" : "Create community"}
        onBack={() => {
          fail("");
          if (create) back();
          else setCreate(false);
        }}
      >
        <View style={{ gap: 17 }}>
          {!chats && (
            <Tabs
              options={["Info community", "Study group"]}
              value={kind}
              choose={(i) => {
                setKind(i);
                key.current = randomUUID();
              }}
            />
          )}
          <Text style={sub}>
            {chats
              ? "Invite friends by link. Everyone can chat."
              : kind
                ? "Everyone can send messages, polls and questions. Members only get reminders they set."
                : "Only you can post announcements, polls and Q&A. Members get alerts and can vote."}
          </Text>
          <Field
            title="Name"
            placeholder={chats ? "Your group name" : "e.g. Computer Engineering 200L"}
            maxLength={90}
            value={name}
            onChangeText={(v) => {
              setName(v);
              key.current = randomUUID();
            }}
          />
          <Field
            title="Description · optional"
            multiline
            placeholder="What brings everyone together?"
            value={description}
            maxLength={500}
            onChangeText={(v) => {
              describe(v);
              key.current = randomUUID();
            }}
          />
          {!chats && (
            <Field
              title="Guidelines · optional"
              placeholder="What should people know before joining?"
              multiline
              maxLength={1500}
              value={guidelines}
              onChangeText={(v) => {
                setGuidelines(v);
                key.current = randomUUID();
              }}
            />
          )}
          {!chats && (
            <Tabs
              options={["Public", "Private"]}
              value={access}
              choose={(i) => {
                restrict(i);
                key.current = randomUUID();
              }}
            />
          )}
          {access || chats ? (
            <View style={row}>
              <View style={{ flex: 1 }}>
                <Text style={label}>Approve manually</Text>
                <Text style={sub}>
                  {manual
                    ? "This group stays out of Explore. You review each request made by link."
                    : "Hidden from Explore. Anyone at your school with the link can join."}
                </Text>
              </View>
              <Switch
                accessibilityLabel="Approve manually"
                value={manual}
                onValueChange={(v) => {
                  approve(v);
                  key.current = randomUUID();
                }}
                trackColor={{ true: "#aa492b", false: line }}
              />
            </View>
          ) : (
            <Text style={sub}>Anyone at your school can find and join this community.</Text>
          )}
          {status}
          <Action
            disabled={busy || name.trim().length < 3}
            icon="add"
            text={chats ? "Create group" : "Create community"}
            onPress={() => void run(save)}
          />
        </View>
      </ToolPage>
    );
  const subtitle = (g: Group) =>
    g.kind === "CLASS"
      ? "Class"
      : g.kind === "study" || g.kind === "STUDY_GROUP"
        ? "Study group"
        : g.kind === "chat"
          ? "Group chat"
          : g.kind === "info"
            ? "Info community"
            : "Community";
  function item(g: Group) {
    const stamp = g.created_at && new Date(g.created_at);
    const study = g.kind === "study" || g.kind === "STUDY_GROUP";
    return (
      <Pressable
        accessibilityRole="button"
        key={g.id}
        onPress={() => open(g)}
        style={({ pressed }) => ({
          ...row,
          alignItems: "flex-start",
          gap: 13,
          paddingVertical: 14,
          paddingHorizontal: 4,
          backgroundColor: pressed ? pale : "transparent",
          borderBottomWidth: 0.6,
          borderColor: line,
        })}
      >
        <View>
          <CircleAvatar group={g} size={51} />
          {!chats && (
            <View
              style={{
                position: "absolute",
                bottom: -4,
                right: -4,
                padding: 4,
                borderWidth: 2,
                borderColor: t.canvas,
                borderRadius: 12,
                backgroundColor: study ? (d ? "#325552" : "#DCEDE8") : pale,
              }}
            >
              <Ionicons
                name={study ? "book-outline" : g.kind === "CLASS" ? "school-outline" : "megaphone-outline"}
                size={12}
                color={study ? (d ? "#C1ECE0" : "#266456") : clay}
              />
            </View>
          )}
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <View style={{ ...row, gap: 5 }}>
            <Text style={{ ...label, fontSize: 16, letterSpacing: -0.22, flex: 1 }} numberOfLines={1}>
              {g.name}
            </Text>
            {stamp ? (
              <Text style={{ ...sub, fontSize: 11 }}>
                {stamp.toDateString() === new Date().toDateString()
                  ? stamp.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
                  : stamp.toLocaleDateString(undefined, { day: "numeric", month: "short" })}
              </Text>
            ) : (
              <Ionicons name="chevron-forward" size={15} color={muted} />
            )}
          </View>
          <View style={{ ...row, gap: 4 }}>
            {g.private && <Ionicons name="lock-closed-outline" color={muted} size={12} />}
            <Text style={{ ...sub, flex: 1 }} numberOfLines={1}>
              {g.state === "pending"
                ? "Waiting for approval"
                : subtitle(g) + " · " + countLabel(g.members, "member")}
            </Text>
          </View>
          {!!(g.body || g.description) && (
            <Text style={{ ...copy, color: tab ? muted : ink }} numberOfLines={tab ? 2 : 1}>
              {g.body || g.description}
            </Text>
          )}
        </View>
      </Pressable>
    );
  }
  const inviteButton = (
    <Action icon="link-outline" hint="Join with invite link" variant="link" onPress={() => openInvite(true)} />
  );
  return (
    <ToolPage
      title={chats ? "Group chats" : "Communities"}
      refreshing={loading && !!groups.length}
      onRefresh={() => {
        wait(true);
        void load();
      }}
      action={
        <View style={{ ...row, gap: 0 }}>
          {!narrow && inviteButton}
          <Action
            icon="add"
            hint={chats ? "New group chat" : "Create community"}
            variant="soft"
            onPress={() => setCreate(true)}
          />
        </View>
      }
    >
      <View style={{ gap: 13 }}>
        <LinearGradient
          colors={d ? ["#332520", "#241F1D", t.canvas] : ["#FBE9DE", "#F9F1E9", t.canvas]}
          start={{ x: 0.05, y: 0 }}
          end={{ x: 0.85, y: 1 }}
          style={{ borderRadius: 24, padding: 13, gap: 15 }}
        >
          {!chats && (
            <View accessibilityRole="tablist" style={{ ...row, gap: 5 }}>
              {["Joined", "Explore"].map((name, i) => (
                <Pressable
                  accessibilityRole="tab"
                  key={name}
                  accessibilityState={{ selected: tab === i }}
                  onPress={() => {
                    choose(i);
                    search("");
                  }}
                  style={{
                    ...row,
                    gap: 7,
                    flex: 1,
                    minHeight: 44,
                    borderRadius: 15,
                    justifyContent: "center",
                    backgroundColor: tab === i ? t.surface : "transparent",
                  }}
                >
                  <Ionicons
                    name={i === 0 ? "people-outline" : "compass-outline"}
                    color={tab === i ? clay : muted}
                    size={18}
                  />
                  <Text style={{ ...label, color: tab === i ? ink : muted }}>{name}</Text>
                  {i === 0 && mine.length > 0 && <Text style={{ ...sub, color: clay }}>{mine.length}</Text>}
                </Pressable>
              ))}
            </View>
          )}
          <View
            style={{
              ...row,
              gap: 8,
              backgroundColor: t.surface,
              borderWidth: 0.7,
              borderColor: line,
              borderRadius: 16,
              paddingHorizontal: 13,
            }}
          >
            <Ionicons name="search-outline" color={muted} size={20} />
            <TextInput
              accessibilityLabel={chats ? "Find a group chat" : "Find a community"}
              value={query}
              onChangeText={search}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={
                chats
                  ? "Search groups"
                  : narrow
                    ? "Search"
                    : tab
                      ? "Search public communities"
                      : "Search your communities"
              }
              placeholderTextColor={muted}
              style={{ ...copy, flex: 1, minWidth: 0, minHeight: 46, fontSize: 15 }}
            />
            {narrow && !query && inviteButton}
            {!!query && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                hitSlop={9}
                onPress={() => search("")}
              >
                <Ionicons name="close-circle" color={muted} size={19} />
              </Pressable>
            )}
          </View>
        </LinearGradient>
        {!chats && (
          <View style={{ ...row, gap: 7, flexWrap: "wrap" }}>
            {["All", "Info", "Study"].map((name, index) => (
              <Pressable
                key={name}
                accessibilityRole="radio"
                accessibilityState={{ checked: index === filter }}
                onPress={() => category(index)}
                style={{
                  ...row,
                  gap: 5,
                  minHeight: 39,
                  paddingHorizontal: 15,
                  justifyContent: "center",
                  backgroundColor: filter === index ? ink : t.surface,
                  borderColor: filter === index ? ink : line,
                  borderWidth: 0.7,
                  borderRadius: 22,
                }}
              >
                <Ionicons
                  name={index === 0 ? "apps-outline" : index === 1 ? "megaphone-outline" : "book-outline"}
                  size={15}
                  color={filter === index ? t.canvas : muted}
                />
                <Text style={{ ...label, fontSize: 13, color: filter === index ? t.canvas : ink }}>{name}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {error && <Hint retry={() => void load()}>{error}</Hint>}
        {loading && !groups.length ? (
          <ScreenSkeleton />
        ) : (
          <>
            <Entrance key={tab + "-" + filter}>{(tab ? discover : mine).map(item)}</Entrance>
            {!tab && !!pending.length && (
              <View>
                <Text style={label}>Pending requests</Text>
                {pending.map(item)}
              </View>
            )}
            {!(tab ? discover : mine).length && (tab > 0 || !pending.length) && !error && (
              <View style={{ ...card, padding: 20, alignItems: "center" }}>
                <Ionicons name={tab ? "compass-outline" : "people-outline"} color={clay} size={30} />
                <Text style={label}>
                  {query
                    ? "No matches"
                    : tab
                      ? "No other public groups"
                      : chats
                        ? "Start a group chat"
                        : "No communities joined yet"}
                </Text>
                <Action
                  text={
                    query
                      ? "Clear search"
                      : chats
                        ? "Invite friends"
                        : tab
                          ? "Create community"
                          : "Explore communities"
                  }
                  variant="soft"
                  onPress={() => (query ? search("") : chats || tab ? setCreate(true) : choose(1))}
                />
                {!query && (
                  <Action
                    text="Join with invite link"
                    icon="link-outline"
                    variant="link"
                    onPress={() => openInvite(true)}
                  />
                )}
              </View>
            )}
          </>
        )}
      </View>
      {inviteOpen && (
        <CirclePanel title="Join by link" close={() => openInvite(false)}>
          <Text style={copy}>Paste a KampusOne group link to see the details before joining.</Text>
          <Field
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            title="Invite link"
            keyboardType="url"
            maxLength={250}
            value={link}
            onChangeText={setLink}
            placeholder="https://kampusone.app/s/circle/…"
          />
          {!!link.trim() && !inviteId && <Text style={sub}>Check that you pasted the full group link.</Text>}
          <Action
            text="View group"
            disabled={!inviteId}
            onPress={() => {
              if (!inviteId) return;
              openInvite(false);
              setLink("");
              router.push({ pathname: "/circle", params: { invite: inviteId } });
            }}
          />
        </CirclePanel>
      )}
    </ToolPage>
  );
}
