import { GroupMessageActions } from "@/src/components/group-message-actions";
import { ChatEditor, ChatBackdrop } from "@/src/components/chat-surface";
import { LinkPreview } from "@/src/components/link-preview";
import { StudyAnswer } from "@/src/components/study-answer";
import { richMessage } from "@/src/lib/chat-layout";
import { shareItem } from "@/src/lib/share-content";
import { StudentGroup } from "@/src/components/student-group";
import { BlurTargetView } from "expo-blur";
import { ReactionPeople } from "@/src/components/reaction-people";
import { useCallback, useRef, useState } from "react";
import { AppState, BackHandler, FlatList, Linking, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Action, useCampus, row } from "@/src/components/campus-ui";
import { CircleAvatar, dayLabel } from "@/src/components/circle-content";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import * as Crypto from "expo-crypto";
import { useAuth } from "@/src/auth/auth-context";
import { ToolButton, ToolField, ToolPage, ToolRow } from "@/src/components/toolkit";
import { EmptyResult } from "@/src/components/product-ui";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { useToast } from "@/src/components/toast";
import { useAppearance } from "@/src/lib/appearance";
import { api } from "@/src/lib/api";
type Detail = {
  community: {
    id: string;
    name: string;
    rep_name: string | null;
    joined_at: string | null;
    verified_at: string | null;
    archived_at: string | null;
  };
  election: {
    id: string;
    is_open: boolean;
    status: string;
    starts_at: string;
    ends_at: string;
    my_vote: string | null;
  } | null;
  candidates: {
    user_id: string;
    display_name: string;
    username: string;
    votes: number;
  }[];
  announcements: {
    id: string;
    title: string;
    body: string;
    mine: boolean;
    reactions: Record<string, number>;
    my_reaction: string | null;
    edited_at: string | null;
    created_at: string;
  }[];
  transfers: {
    id: string;
    to_user_id: string;
    status: string;
    username: string;
  }[];
  isRep: boolean;
};
function normalizeCommunityDetail(value: unknown, fallbackId: string): Detail {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const c =
    raw.community && typeof raw.community === "object" ? (raw.community as Record<string, unknown>) : {};
  const electionRaw =
    raw.election && typeof raw.election === "object" ? (raw.election as Record<string, unknown>) : null;
  const text = (input: unknown, fallback = "") => (typeof input === "string" ? input : fallback);
  return {
    community: {
      id: text(c.id, fallbackId),
      name: text(c.name, "Class community"),
      rep_name: typeof c.rep_name === "string" ? c.rep_name : null,
      joined_at: typeof c.joined_at === "string" ? c.joined_at : null,
      verified_at: typeof c.verified_at === "string" ? c.verified_at : null,
      archived_at: typeof c.archived_at === "string" ? c.archived_at : null,
    },
    election:
      electionRaw && typeof electionRaw.id === "string"
        ? {
            id: electionRaw.id,
            is_open: electionRaw.is_open === true,
            status: text(electionRaw.status, "CLOSED"),
            starts_at: text(electionRaw.starts_at),
            ends_at: text(electionRaw.ends_at),
            my_vote: typeof electionRaw.my_vote === "string" ? electionRaw.my_vote : null,
          }
        : null,
    candidates: Array.isArray(raw.candidates)
      ? raw.candidates.flatMap((entry) => {
          if (!entry || typeof entry !== "object") return [];
          const item = entry as Record<string, unknown>;
          if (typeof item.user_id !== "string") return [];
          return [
            {
              user_id: item.user_id,
              display_name: text(item.display_name, "Student"),
              username: text(item.username),
              votes: Number.isFinite(Number(item.votes)) ? Math.max(0, Number(item.votes)) : 0,
            },
          ];
        })
      : [],
    announcements: Array.isArray(raw.announcements)
      ? raw.announcements.flatMap((entry) => {
          if (!entry || typeof entry !== "object") return [];
          const item = entry as Record<string, unknown>;
          if (typeof item.id !== "string") return [];
          return [
            {
              id: item.id,
              title: text(item.title, "Announcement"),
              body: text(item.body),
              mine: item.mine === true,
              reactions:
                item.reactions && typeof item.reactions === "object"
                  ? Object.fromEntries(
                      Object.entries(item.reactions).filter(([, n]) => Number.isInteger(n) && n > 0),
                    )
                  : {},
              my_reaction: typeof item.my_reaction === "string" ? item.my_reaction : null,
              edited_at: typeof item.edited_at === "string" ? item.edited_at : null,
              created_at: text(item.created_at),
            },
          ];
        })
      : [],
    transfers: Array.isArray(raw.transfers)
      ? raw.transfers.flatMap((entry) => {
          if (!entry || typeof entry !== "object") return [];
          const item = entry as Record<string, unknown>;
          if (typeof item.id !== "string") return [];
          return [
            {
              id: item.id,
              to_user_id: text(item.to_user_id),
              status: text(item.status, "PENDING"),
              username: text(item.username),
            },
          ];
        })
      : [],
    isRep: raw.isRep === true,
  };
}
function ClassCommunity() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth(),
    { theme } = useAppearance(),
    toast = useToast();
  const [profile, showProfile] = useState(false);
  const [data, setData] = useState<Detail | null>(null),
    [busy, setBusy] = useState(false),
    [title, setTitle] = useState(""),
    [body, setBody] = useState(""),
    [username, setUsername] = useState(""),
    [requestKey, setRequestKey] = useState(Crypto.randomUUID());
  const load = useCallback(async () => {
    try {
      const latest = normalizeCommunityDetail(
        await api<Detail>("/v1/communities/" + id, { cache: "no-store" }),
        typeof id === "string" ? id : "",
      );
      setData((current) => (current && JSON.stringify(current) === JSON.stringify(latest) ? current : latest));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not open community");
    }
  }, [id, toast]);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      async function refresh() {
        if (AppState.currentState === "active" || AppState.currentState === null) await load();
        if (active) timer = setTimeout(() => void refresh(), 6500);
      }
      void refresh();
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }, [load]),
  );
  async function act(path: string, payload: unknown) {
    setBusy(true);
    try {
      const r = await api<{ status: string }>("/v1/communities/" + id + path, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      toast(
        r.status === "already_voted"
          ? "Your vote is already recorded"
          : path.includes("announcements")
            ? "Announcement published"
            : "Saved",
      );
      if (path === "/announcements") {
        showProfile(false);
        setTitle("");
        setBody("");
        setRequestKey(Crypto.randomUUID());
      }
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  const text = {
    fontFamily: theme.font.body,
    color: theme.text,
    fontSize: 14,
    lineHeight: 23,
  };
  const heading = {
    fontFamily: theme.font.displayStrong,
    color: theme.text,
    fontSize: 21,
  };
  useFocusEffect(
    useCallback(() => {
      if (!profile) return;
      const back = BackHandler.addEventListener("hardwareBackPress", () => {
        showProfile(false);
        return true;
      });
      return () => back.remove();
    }, [profile]),
  );
  if (data?.community.joined_at && !profile)
    return <ClassAnnouncements data={data} details={() => showProfile(true)} refresh={() => void load()} />;
  const e = data?.election;
  return (
    <ToolPage
      {...(profile ? { onBack: () => showProfile(false) } : {})}
      title={data?.community.name ?? "Class community"}
      action={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share community"
          onPress={() =>
            void shareItem("class-community", id, data?.community.name ?? "Class community").catch(() =>
              toast("Could not share"),
            )
          }
        >
          <Text style={{ ...text, color: theme.brand }}>Share</Text>
        </Pressable>
      }
    >
      {!data ? (
        <ScreenSkeleton />
      ) : (
        <>
          <Text style={{ ...text, color: theme.textMuted }}>
            {data.community.rep_name ? "Course rep · " + data.community.rep_name : "No course rep yet"}
          </Text>
          {!data.community.joined_at && !data.community.archived_at ? (
            <ToolButton disabled={busy} label="Join this class" onPress={() => void act("/join", {})} />
          ) : null}
          {data.community.joined_at && !data.community.verified_at ? (
            <ToolRow title="Membership awaiting verification" icon="shield-checkmark-outline" />
          ) : null}
          {e ? (
            <View style={{ marginVertical: 22, gap: 12 }}>
              <Text style={heading}>Course rep election</Text>
              <Text style={{ ...text, color: theme.textMuted }}>
                {e.is_open
                  ? "Closes "
                  : e.status === "SCHEDULED"
                    ? "Opens "
                    : e.status === "TIED"
                      ? "Tied · new voting dates will be announced."
                      : "Election closed"}
                {e.is_open
                  ? new Date(e.ends_at).toLocaleString()
                  : e.status === "SCHEDULED"
                    ? new Date(e.starts_at).toLocaleString()
                    : ""}
              </Text>
              {data.candidates.map((candidate) => (
                <ToolRow
                  key={candidate.user_id}
                  title={candidate.display_name}
                  detail={"@" + candidate.username + " · " + candidate.votes + " votes"}
                  trailing={
                    <ToolButton
                      label={e.my_vote === candidate.user_id ? "Voted" : "Vote"}
                      disabled={busy || !e.is_open || !!e.my_vote || !data.community.verified_at}
                      onPress={() =>
                        void act("/elections/" + e.id, {
                          candidateId: candidate.user_id,
                        })
                      }
                    />
                  }
                />
              ))}
              {e.is_open && !data.candidates.some((candidate) => candidate.user_id === user?.id) ? (
                <ToolButton
                  secondary
                  disabled={busy || !data.community.verified_at}
                  label="Apply as course rep"
                  onPress={() => void act("/elections/" + e.id, {})}
                />
              ) : null}
            </View>
          ) : null}
          {data.transfers.map((t) => (
            <ToolRow
              key={t.id}
              title={"Transfer to @" + t.username}
              detail={t.status === "ACCEPTED" ? "Awaiting admin review" : "Awaiting acceptance"}
              trailing={
                t.to_user_id === user?.id && t.status === "PENDING" ? (
                  <ToolButton
                    label="Accept"
                    disabled={busy}
                    onPress={() => void act("/transfers/" + t.id + "/accept", {})}
                  />
                ) : undefined
              }
            />
          ))}
          {data.isRep && !data.community.archived_at ? (
            <View style={{ marginTop: 24 }}>
              <Text style={heading}>Class announcement</Text>
              <ToolField label="Title" value={title} onChangeText={setTitle} maxLength={140} />
              <ToolField label="Message" value={body} onChangeText={setBody} multiline maxLength={4000} />
              <ToolButton
                label="Publish"
                disabled={busy || title.trim().length < 3 || body.trim().length < 3}
                onPress={() =>
                  void act("/announcements", {
                    title,
                    body,
                    idempotencyKey: requestKey,
                  })
                }
              />
              <ToolField
                label="Transfer course rep role"
                placeholder="Recipient’s username"
                autoCapitalize="none"
                value={username}
                onChangeText={setUsername}
              />
              <ToolButton
                secondary
                label="Request transfer"
                disabled={busy || username.trim().length < 3}
                onPress={() => void act("/transfers", { username })}
              />
            </View>
          ) : null}
        </>
      )}
    </ToolPage>
  );
}
/** Class elections, verification and transfers stay behind the class title. */
function ClassAnnouncements({
  data,
  details,
  refresh,
}: {
  data: Detail;
  details: () => void;
  refresh: () => void;
}) {
  const { t, label, sub, d, line, clay } = useCampus(),
    g = data.community;
  const blur=useRef<View>(null);
  const [reactors, people]=useState<string>();
  const [target, hold] = useState<{ id: string; pageY: number }>();
  const [editing, edit] = useState<Detail["announcements"][number]>();
  const [busy, wait] = useState(false);
  const toast = useToast();
  const selected = data.announcements.find((item) => item.id === target?.id);
  const base = "/v1/communities/" + g.id + "/announcements/";
  async function react(id: string, emoji: string | null) {
    if (busy) return;
    wait(true);
    try {
      await api(base + id + "/reaction", { method: "PUT", body: JSON.stringify({ emoji }) });
      refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Unable to save reaction.", "error");
    } finally {
      wait(false);
    }
  }
  const status = g.archived_at
    ? "Archived"
    : !g.verified_at
      ? "Awaiting verification"
      : data.election?.is_open
        ? "Vote for course rep"
        : g.rep_name
          ? "Course rep · " + g.rep_name
          : "Class community";
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.surface }}>
      <View style={{ flex: 1, width: "100%", alignSelf: "center", maxWidth: 650 }}>
        <BlurTargetView ref={blur} style={{flex:1}}>
        <View
          style={{
            ...row,
            paddingHorizontal: 6,
            paddingVertical: 3,
            borderBottomWidth: 1,
            borderColor: line,
          }}
        >
          <Action
            variant="link"
            icon="arrow-back"
            hint="Go back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/communities"))}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Class details"
            onPress={details}
            style={{ ...row, flex: 1 }}
          >
            <CircleAvatar group={g} size={39} />
            <View style={{ flex: 1 }}>
              <Text style={{ ...label, fontSize: 16 }} numberOfLines={1}>
                {g.name}
              </Text>
              <Text style={sub} numberOfLines={1}>
                {status}
              </Text>
            </View>
          </Pressable>
          <Action variant="link" icon="refresh-outline" hint="Refresh announcements" onPress={refresh} />
        </View>
        <View style={{ flex: 1 }}>
          <ChatBackdrop group />
          <FlatList
            inverted
            style={{ flex: 1 }}
            data={data.announcements}
            keyExtractor={(a) => a.id}
            contentContainerStyle={{ padding: 17, gap: 9 }}
            ListEmptyComponent={<EmptyResult title="No announcements yet" />}
            renderItem={({ item: a, index }) => {
              const before = data.announcements[index + 1],
                day = dayLabel(a.created_at);
              return (
                <View style={{ gap: 6 }}>
                  {(!before || dayLabel(before.created_at) !== day) && (
                    <Text style={{ ...sub, alignSelf: "center", padding: 5 }}>{day}</Text>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityHint="Hold to react to this announcement"
                    delayLongPress={320}
                    disabled={busy || !!g.archived_at}
                    onLongPress={(e) => hold({ id: a.id, pageY: e.nativeEvent.pageY })}
                    style={{
                      backgroundColor: d ? "#242424" : t.surface,
                      borderRadius: 18,
                      paddingHorizontal: 14,
                      paddingVertical: 11,
                      gap: 6,
                    }}
                  >
                    <View style={row}>
                      <CircleAvatar group={g} size={33} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ ...label, color: clay, fontSize: 13, lineHeight: 17 }} numberOfLines={1}>
                          {g.name}
                        </Text>
                        <Text style={sub}>Class announcement</Text>
                      </View>
                    </View>
                    <Text style={label}>{a.title}</Text>
                    {richMessage(a.body) ? (
                      <StudyAnswer value={a.body} compact />
                    ) : (
                      <LinkedMessage body={a.body} />
                    )}
                    <LinkPreview text={a.body} mine={false} />
                    <View style={{ ...row, flexWrap: "wrap", gap: 5 }}>
                      {Object.entries(a.reactions).map(([emoji, count]) => (
                        <Pressable
                          key={emoji}
                          accessibilityRole="button"
                          disabled={busy || !!g.archived_at}
                          onPress={()=>people(a.id)} onLongPress={event=>hold({id:a.id,pageY:event.nativeEvent.pageY})}
                          hitSlop={4}
                          style={{
                            paddingHorizontal: 8,
                            paddingVertical: 5,
                            borderRadius: 14,
                            borderWidth: 1,
                            backgroundColor: t.canvas,
                            borderColor: a.my_reaction === emoji ? clay : line,
                          }}
                        >
                          <Text style={sub}>
                            {emoji} {count}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    <Text style={{ ...sub, fontSize: 11, alignSelf: "flex-end" }}>
                      {a.edited_at ? "Edited · " : ""}
                      {new Date(a.created_at).toLocaleTimeString("en-NG", {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </Text>
                  </Pressable>
                </View>
              );
            }}
          />
        </View>
        {data.isRep && !g.archived_at ? (
          <Action variant="link" text="New announcement" icon="create-outline" onPress={details} />
        ) : (
          <Pressable accessibilityRole="button" onPress={details} style={{ padding: 15 }}>
            <Text style={{ ...sub, textAlign: "center" }}>
              {g.archived_at
                ? "Class archived"
                : data.election?.is_open
                  ? "View the course rep election"
                  : "Only the course rep can send announcements."}
            </Text>
          </Pressable>
        )}
        </BlurTargetView>
        {reactors && <ReactionPeople key={reactors} path={base+reactors+"/reactions"} close={()=>people(undefined)}/>}
        {target && selected && !g.archived_at && (
          <GroupMessageActions
            post={{ ...selected, display_name: g.name }}
            blurTarget={blur}
            busy={busy}
            key={selected.id}
            pageY={target.pageY}
            mine={selected.mine && data.isRep}
            close={() => hold(undefined)}
            react={(emoji) => void react(selected.id, emoji)}
            edit={() => edit(selected)}
            actions={[{ key: "details", icon: "people-outline", label: "Class details", action: details }]}
          />
        )}
        {editing && data.isRep && !g.archived_at && (
          <ChatEditor
            key={editing.id}
            limit={4000}
            body={editing.body}
            createdAt={editing.created_at}
            cancel={() => edit(undefined)}
            save={async (body) => {
              if (body.length < 3) throw Error("Write at least 3 characters.");
              await api(base + editing.id, { method: "PATCH", body: JSON.stringify({ body }) });
              refresh();
            }}
          />
        )}
      </View>
    </SafeAreaView>
  );
}
function LinkedMessage({ body }: { body: string }) {
  const { theme } = useAppearance();
  const toast = useToast();
  return (
    <Text
      selectable
      style={{
        fontFamily: theme.font.body,
        color: theme.text,
        fontSize: 14,
        lineHeight: 24,
      }}
    >
      {body.split(/(https?:\/\/[^\s<>]+)/g).map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <Text
            key={i}
            accessibilityRole="link"
            style={{ color: theme.brand, textDecorationLine: "underline" }}
            onPress={() => void Linking.openURL(part).catch(() => toast("Could not open link"))}
          >
            {part}
          </Text>
        ) : (
          part
        ),
      )}
    </Text>
  );
}

export default function Community() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind?: string }>();
  return kind === "COMMUNITY" || kind === "STUDY_GROUP" ? <StudentGroup id={id} /> : <ClassCommunity />;
}
