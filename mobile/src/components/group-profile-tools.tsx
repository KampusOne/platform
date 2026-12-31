import { useAuth } from "@/src/auth/auth-context";
import { useEffect, useState, useContext } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {ChatProfile} from "./chat-profile";
import {ChatName} from "@/src/lib/chat-nicknames";
import { getMembers, readThread, groupAction, type Member } from "@/src/lib/group-thread";
import { groupBase } from "@/src/lib/group-study";
import { type CircleGroup, type CirclePost, GroupFile } from "./circle-content";
import { PreviewScope, clearGroupPreviews } from "./group-previews";
import { useCampus, row, Tabs, Hint, Field, Action, useAction } from "./campus-ui";
import { ProfileAvatar } from "./profile-avatar";
import { SkeletonBlock } from "./skeleton";
import { useToast } from "./toast";

export function GroupAbout({ title, text }: { title: string; text: string }) {
  const [expanded, show] = useState(false);
  const { copy, label, clay } = useCampus();
  const long = text.length > 160 || text.split("\n").length > 3;
  return (
    <View style={{ gap: 4 }}>
      <Text style={label}>{title}</Text>
      <Text selectable style={copy} numberOfLines={!expanded && long ? 3 : undefined}>
        {text}
      </Text>
      {long && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          style={{ justifyContent: "center", minHeight: 36 }}
          onPress={() => show(!expanded)}
        >
          <Text style={{ ...label, color: clay }}>{expanded ? "Show less" : "Read more"}</Text>
        </Pressable>
      )}
    </View>
  );
}
export function Members({
  group,
  close,
  refresh,
}: {
  group: CircleGroup;
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const { user } = useAuth();
  const [person,preview]=useState<Member>();
  const [query, search] = useState(""),
    [list, set] = useState<Member[]>(),
    [error, report] = useState(""),
    [attempt, retry] = useState(0);
  const [add, enter] = useState(false),
    [name, change] = useState("");
  const { run, busy, status } = useAction(),
    { label, sub, clay } = useCampus();
  const base = groupBase(group.id, group.legacy);
  useEffect(() => {
    let live = true;
    set(undefined);
    report("");
    const timer = setTimeout(
      () =>
        void getMembers(base, query.trim().replace(/^@/, ""))
          .then(({ members }) => {
            if (live) set(members);
          })
          .catch((e) => {
            if (live) report(e.message);
          }),
      query ? 200 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, base, attempt]);
  return (
    <>
      <Field
        title="Find a member"
        placeholder="Name or @username"
        maxLength={80}
        value={query}
        onChangeText={search}
      />
      {group.admin_assignment && group.owner===user?.id && <Text style={sub}>You can appoint up to four other admins.</Text>}
      {group.legacy && group.admin && (
        <>
          <Action
            variant="soft"
            icon={add ? "close" : "person-add-outline"}
            text={add ? "Cancel" : "Add a member"}
            onPress={() => enter(!add)}
          />
          {add && (
            <>
              <Field
                title="Student username"
                placeholder="@username"
                autoCapitalize="none"
                value={name}
                onChangeText={change}
              />
              <Action
                text="Add member"
                disabled={busy || name.trim().length < 3}
                onPress={() =>
                  void run(async () => {
                    await groupAction(base, "/members", { username: name.trim() });
                    change("");
                    enter(false);
                    retry((n) => n + 1);
                    await refresh();
                  })
                }
              />
            </>
          )}
        </>
      )}
      {status}
      {error ? (
        <Hint retry={() => retry((n) => n + 1)}>{error}</Hint>
      ) : !list ? (
        <SkeletonBlock width="80%" height={50} />
      ) : !list.length ? (
        <Text style={sub}>No matching members.</Text>
      ) : null}
      {person&&<ChatProfile key={person.user_id} id={person.user_id} imageUrl={person.avatar_url} name={person.display_name}
        close={()=>preview(undefined)} depart={close}/>}
      {list?.map((m) => (
        <Pressable
          key={m.user_id}
          style={{ ...row, minHeight: 44 }}
          accessibilityRole="button"
          onPress={()=>preview(m)}
        >
          <ProfileAvatar size={40} name={m.display_name} imageUrl={m.avatar_url} />
          <View style={{ flex: 1 }}>
            <Text style={label}><ChatName peer={m.user_id} fallback={m.display_name}/></Text>
            {!!m.username && <Text style={sub}>@{m.username}</Text>}
          </View>
          {group.owner === m.user_id ? (
            <Text style={{ ...sub, color: clay }}>Owner</Text>
          ) : user?.id === group.owner && (group.admin_assignment || group.kind === "info") ? (
            <Action
              variant="soft"
              text={m.role === "ADMIN" ? "Remove admin" : "Make admin"}
              disabled={busy}
              onPress={() =>
                void run(async () => {
                  const enabled = m.role !== "ADMIN";
                  await groupAction(base, "/admin", { member: m.user_id, enabled });
                  set((prev) =>
                    prev?.map((x) =>
                      x.user_id === m.user_id ? { ...x, role: enabled ? "ADMIN" : "MEMBER" } : x,
                    ),
                  );
                  await refresh();
                })
              }
            />
          ) : m.role === "ADMIN" ? (
            <Text style={{ ...sub, color: clay }}>Admin</Text>
          ) : null}
        </Pressable>
      ))}
    </>
  );
}
export function SharedFiles({ group }: { group: CircleGroup }) {
  const [posts, set] = useState<CirclePost[]>([]),
    [tab, choose] = useState(0),
    [more, hasMore] = useState(false);
  const { run, busy, status } = useAction(),
    { sub, line, label, clay } = useCampus();
  const scope = useContext(PreviewScope),
    toast = useToast();
  function load(before?: string) {
    void run(async () => {
      const response = await readThread(group.id, !!group.legacy, { files: true, before });
      hasMore(response.posts.length === 60);
      set((prev) => [...(before ? prev : []), ...response.posts.reverse()]);
    });
  }
  useEffect(() => load(), [group.id]);
  const rows = posts.filter((p) => /^image\/|^video\/|^audio\//.test(p.content_type || "") === !tab);
  return (
    <>
      <Tabs options={["Media", "Documents"]} value={tab} choose={choose} />
      <View style={{ ...row, flexWrap: "wrap", gap: 8, alignItems: "flex-start" }}>
        {rows.map((p) => (
          <View
            key={p.id}
            style={{
              width: tab ? "100%" : "48%",
              gap: 3,
              borderBottomColor: line,
              borderBottomWidth: tab ? 1 : 0,
              paddingBottom: 6,
            }}
          >
            <GroupFile post={p} hold={() => {}} />
            <Text style={sub} numberOfLines={1}>
              {p.display_name} · {new Date(p.created_at).toLocaleDateString("en-NG")}
            </Text>
          </View>
        ))}
      </View>
      {!rows.length && !busy && (
        <Text style={sub}>
          {more
            ? "Load older files to see more."
            : tab
              ? "No shared documents yet."
              : "No shared photos, videos or audio yet."}
        </Text>
      )}
      {status}
      {(more || (!busy && !!status)) && (
        <Action
          text={more ? "Earlier files" : "Try again"}
          disabled={busy}
          variant="soft"
          onPress={() => load(posts.at(-1)?.id)}
        />
      )}
      <View style={{ borderTopWidth: 1, borderColor: line, paddingTop: 12 }}>
        <Pressable
          accessibilityRole="button"
          style={{ ...row, minHeight: 44 }}
          onPress={() => {
            clearGroupPreviews(scope);
            toast("Local group cache cleared", "info");
          }}
        >
          <Ionicons name="trash-outline" size={18} color={clay} />
          <Text style={{ ...label, color: clay }}>Clear local cache</Text>
        </Pressable>
        <Text style={sub}>
          Clears this group’s cached media on this device. Messages, shared files and your downloads stay
          available.
        </Text>
      </View>
    </>
  );
}
