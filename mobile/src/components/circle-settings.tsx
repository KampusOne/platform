import { groupBase } from "@/src/lib/group-study";
import { groupAction } from "@/src/lib/group-thread";
import { Entrance } from "./chat-surface";
import { GroupAbout } from "./group-profile-tools";
import { StudyInsights } from "./study-insights";
import { useState, type ReactNode } from "react";
import { View, Text, Pressable, KeyboardAvoidingView, Platform, StyleSheet, Switch } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { KeyboardModal, KeyboardScrollView } from "./keyboard-viewport";
import { useAuth } from "@/src/auth/auth-context";
import { pickPhoto, uploadPreparedPhoto } from "@/src/lib/uploads";
import { uploadMessageFile } from "@/src/lib/message-upload";
import { Action, Field, row, useCampus, useAction } from "./campus-ui";
import {
  CircleAvatar,
  CircleCover,
  groupKind,
  countLabel,
  type CircleData,
  type CircleGroup,
} from "./circle-content";
import { ProfileAvatar } from "./profile-avatar";
import { useToast } from "./toast";

export function CirclePanel({
  title,
  close,
  children,
  busy = false,
  embedsPicker = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  busy?: boolean;
  embedsPicker?: boolean;
}) {
  const { t, line, title: heading } = useCampus();
  const body = (
    <>
      <View
        style={{
          ...row,
          borderBottomWidth: 1,
          borderColor: line,
          paddingHorizontal: 17,
          paddingVertical: 9,
        }}
      >
        <Text accessibilityRole="header" style={{ ...heading, flex: 1, fontSize: 21 }}>
          {title}
        </Text>
        <Action icon="close" variant="link" disabled={busy} onPress={close} hint="Close" />
      </View>
      <KeyboardScrollView contentContainerStyle={{ padding: 18, paddingBottom: 38, gap: 17 }}>
        {children}
      </KeyboardScrollView>
    </>
  );
  // iOS must be free to present the app-wide crop editor over this form.
  if (embedsPicker && Platform.OS === "ios") {
    return (
      <View
        accessibilityViewIsModal
        style={[StyleSheet.absoluteFill, { backgroundColor: t.canvas }]}
        onAccessibilityEscape={() => {
          if (!busy) close();
        }}
      >
        {body}
      </View>
    );
  }
  return (
    <KeyboardModal
      visible
      onRequestClose={() => {
        if (!busy) close();
      }}
      presentationStyle="pageSheet"
    >
      <SafeAreaView style={{ flex: 1, backgroundColor: t.canvas }}>
        <KeyboardAvoidingView
          style={{ flex: 1, width: "100%", maxWidth: 570, alignSelf: "center" }}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          {body}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </KeyboardModal>
  );
}
export function Policy({ g }: { g: CircleGroup }) {
  const { sub, clay } = useCampus();
  return (
    <View style={row}>
      <Ionicons
        size={19}
        name={
          g.kind === "info" ? "megaphone-outline" : g.kind === "study" ? "alarm-outline" : "chatbubbles-outline"
        }
        color={clay}
      />
      <Text style={{ ...sub, flex: 1 }}>
        {g.kind === "info"
          ? "Only admins publish announcements. Members can comment, react and vote."
          : g.kind === "study"
            ? "Everyone can talk. Only reminders you set will alert you."
            : "Everyone in the group can send messages."}
      </Text>
    </View>
  );
}
export function CircleDetails({
  data,
  busy,
  join,
  review,
  leave,
  invite,
  edit,
  renew,
  study,
  files,
  members,
  inbox,
  notifications,
  owner,
}: {
  data: CircleData;
  busy: boolean;
  join: () => void;
  review: (id: string, yes: boolean) => void;
  leave: () => void;
  invite: () => void;
  edit: () => void;
  renew: () => void;
  study: () => void;
  files: () => void;
  members: () => void;
  inbox: () => void;
  notifications: (enabled: boolean) => void;
  owner: boolean;
}) {
  const { group: g, requests } = data,
    joined = g.state === "joined";
  const { t, copy, label, sub, title, clay, line } = useCampus(),
    [ask, confirm] = useState<"leave" | "renew">();
  return (
    <>
      <Entrance>
        <View style={{ backgroundColor: t.surface, borderRadius: 25, overflow: "hidden", paddingBottom: 18 }}>
          <CircleCover group={g} height={126} />
          <View
            style={{
              marginTop: -46,
              borderRadius: 26,
              padding: 5,
              backgroundColor: t.surface,
              alignSelf: "center",
            }}
          >
            <CircleAvatar group={g} size={78} />
          </View>
          <View style={{ paddingHorizontal: 15, gap: 7, paddingTop: 7 }}>
            <Text
              accessibilityRole="header"
              style={{ ...title, textAlign: "center", fontSize: 25, lineHeight: 30 }}
            >
              {g.name}
            </Text>
            <Text style={{ ...copy, textAlign: "center" }}>
              {groupKind(g)} · {countLabel(g.members, "member")}
            </Text>
            <View style={{ ...row, justifyContent: "center", gap: 5 }}>
              <Ionicons name={g.private ? "lock-closed-outline" : "globe-outline"} size={14} color={clay} />
              <Text style={sub}>
                {g.private ? (g.manual ? "Invite and approval" : "Invite only") : "Public"}
              </Text>
            </View>
            {joined && (
              <View style={{ ...row, flexWrap: "wrap", justifyContent: "center", marginTop: 7 }}>
                <Action icon="share-social-outline" text="Invite by link" disabled={busy} onPress={invite} />
                {owner && (
                  <Action icon="create-outline" text="Edit" variant="soft" disabled={busy} onPress={edit} />
                )}
              </View>
            )}
          </View>
        </View>
      </Entrance>
      <View style={{ gap: 13, padding: 15, borderRadius: 18, backgroundColor: t.surface }}>
        {!!g.description && <GroupAbout title="About" text={g.description} />}
        {!!g.guidelines && <GroupAbout title="Group rules" text={g.guidelines} />}
        <Policy g={g} />
      </View>
      {!joined ? (
        <View style={{ gap: 9 }}>
          {g.state === "pending" ? (
            <>
              <Text style={label}>Your request is waiting for the owner.</Text>
              {!g.legacy && <Action text="Cancel request" variant="soft" disabled={busy} onPress={leave} />}
            </>
          ) : g.state === "declined" ? (
            <Text style={label}>The owner declined your request.</Text>
          ) : (
            <>
              {!!g.guidelines && <Text style={sub}>By joining, you agree to the group guidelines.</Text>}
              <Action
                icon="person-add-outline"
                text={g.manual ? "Request to join" : "Join group"}
                disabled={busy}
                onPress={join}
              />
            </>
          )}
        </View>
      ) : (
        <>
          <View
            style={{ borderRadius: 18, backgroundColor: t.surface, paddingHorizontal: 14, paddingVertical: 4 }}
          >
            {(
              [
                { name: "Members", icon: "people-outline", open: members },
                { name: "Media and documents", icon: "images-outline", open: files },
              ] as const
            ).map((item) => (
              <Pressable
                key={item.name}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  ...row,
                  minHeight: 57,
                  opacity: pressed ? 0.6 : 1,
                  borderBottomColor: line,
                  borderBottomWidth: item.name === "Members" ? 0.6 : 0,
                })}
                onPress={item.open}
              >
                <View style={{ backgroundColor: t.surfaceTint, padding: 7, borderRadius: 12 }}>
                  <Ionicons name={item.icon} size={20} color={clay} />
                </View>
                <Text style={{ ...label, flex: 1 }}>{item.name}</Text>
                {item.name === "Members" && <Text style={sub}>{g.members}</Text>}
                <Ionicons name="chevron-forward" size={16} color={clay} />
              </Pressable>
            ))}
            {g.kind === "info" && (
              <View style={{ ...row, minHeight: 50 }}>
                <Ionicons name="notifications-outline" size={21} color={clay} />
                <Text style={{ ...label, flex: 1 }}>Admin post alerts</Text>
                <Switch
                  accessibilityLabel="Admin post alerts"
                  disabled={busy}
                  value={!!g.notifications_enabled}
                  onValueChange={notifications}
                  trackColor={{ true: clay, false: line }}
                />
              </View>
            )}
            {g.legacy && g.kind === "info" && owner && (
              <Action
                variant="soft"
                text={"Join requests · " + (g.pending_requests || 0)}
                onPress={inbox}
                icon="person-add-outline"
              />
            )}
          </View>
          {g.kind === "study" && <StudyInsights base={groupBase(g.id, g.legacy)} open={study} />}
          {!!requests.length && (
            <View style={{ gap: 8 }}>
              <Text style={{ ...label, fontSize: 17 }}>Join requests · {requests.length}</Text>
              {requests.map((r) => (
                <View key={r.user_id} style={{ ...row, borderTopWidth: 1, borderColor: line, paddingTop: 7 }}>
                  <ProfileAvatar name={r.display_name} imageUrl={r.avatar} size={36} />
                  <Text style={{ ...copy, flex: 1 }}>{r.display_name}</Text>
                  <Action
                    variant="soft"
                    icon="close"
                    hint={"Decline " + r.display_name}
                    disabled={busy}
                    onPress={() => review(r.user_id, false)}
                  />
                  <Action
                    icon="checkmark"
                    hint={"Approve " + r.display_name}
                    disabled={busy}
                    onPress={() => review(r.user_id, true)}
                  />
                </View>
              ))}
            </View>
          )}
          {ask ? (
            <View style={{ gap: 9 }}>
              <Text style={copy}>
                {ask === "renew"
                  ? "The old invite link will stop working. Current requests and members stay in place."
                  : "You won’t see this group’s messages after leaving."}
              </Text>
              <View style={row}>
                <Action text="Cancel" variant="soft" disabled={busy} onPress={() => confirm(undefined)} />
                <Action
                  text={ask === "renew" ? "Reset link" : "Leave group"}
                  disabled={busy}
                  onPress={() => {
                    if (ask === "renew") renew();
                    else leave();
                    confirm(undefined);
                  }}
                />
              </View>
            </View>
          ) : (
            (!owner || g.private) && (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                style={{ ...row, minHeight: 44 }}
                onPress={() => confirm(owner ? "renew" : "leave")}
              >
                <Ionicons name={owner ? "refresh-outline" : "exit-outline"} color={clay} size={20} />
                <Text style={{ ...label, color: clay }}>{owner ? "Reset invite link" : "Leave group"}</Text>
              </Pressable>
            )
          )}
        </>
      )}
    </>
  );
}
export function EditCircle({
  group: g,
  close,
  saved,
}: {
  group: CircleGroup;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const [name, rename] = useState(g.name),
    [description, describe] = useState(g.description),
    [guidelines, rules] = useState(g.guidelines || "");
  const [manual, approve] = useState(g.manual),
    [cover, setCover] = useState(g.cover_media_id ?? null),
    [avatar, setAvatar] = useState(g.avatar_media_id ?? null);
  const { run, busy, status } = useAction(),
    { user } = useAuth(),
    toast = useToast(),
    { sub, line, clay, label, t } = useCampus();
  async function picture(forCover: boolean) {
    if (!user) return;
    const photo = await pickPhoto(forCover ? "cover" : "avatar");
    if (!photo) return;
    const mediaId = g.private
      ? await uploadMessageFile(user.id, { uri: photo.uri, name: photo.name, mimeType: photo.type }, () => {})
      : (await uploadPreparedPhoto("post", photo)).id;
    if (forCover) setCover(mediaId);
    else setAvatar(mediaId);
  }
  const preview = { ...g, avatar_media_id: avatar, cover_media_id: cover };
  return (
    <CirclePanel
      embedsPicker
      title={g.kind === "chat" ? "Edit group" : "Edit community"}
      close={close}
      busy={busy}
    >
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change cover photo"
          disabled={busy}
          onPress={() => void run(() => picture(true))}
          style={{ borderRadius: 16, overflow: "hidden" }}
        >
          <CircleCover group={preview} />
          <View
            style={{
              ...row,
              position: "absolute",
              bottom: 10,
              right: 8,
              backgroundColor: t.surface,
              borderRadius: 12,
              padding: 10,
              gap: 6,
            }}
          >
            <Ionicons name="camera-outline" color={clay} size={18} />
            <Text style={label}>Edit cover</Text>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change group picture"
          disabled={busy}
          onPress={() => void run(() => picture(false))}
          style={{
            marginTop: -40,
            marginLeft: 12,
            alignSelf: "flex-start",
            backgroundColor: t.canvas,
            padding: 4,
            borderRadius: 20,
          }}
        >
          <CircleAvatar group={preview} size={78} />
          <View
            style={{
              position: "absolute",
              right: -3,
              bottom: -3,
              borderRadius: 14,
              backgroundColor: t.surface,
              padding: 6,
            }}
          >
            <Ionicons name="camera" size={19} color={clay} />
          </View>
        </Pressable>
        <View style={{ ...row, flexWrap: "wrap" }}>
          {!!avatar && (
            <Action text="Remove picture" variant="link" disabled={busy} onPress={() => setAvatar(null)} />
          )}
          {!!cover && (
            <Action text="Remove cover" variant="link" disabled={busy} onPress={() => setCover(null)} />
          )}
        </View>
      </View>
      <Field title="Name" value={name} onChangeText={rename} maxLength={g.legacy ? 100 : 90} editable={!busy} />
      <Field
        title="Description"
        value={description}
        onChangeText={describe}
        maxLength={g.legacy ? 1000 : 500}
        multiline
        editable={!busy}
      />
      <Field
        title="Guidelines"
        value={guidelines}
        onChangeText={rules}
        maxLength={g.legacy ? 5000 : 1500}
        multiline
        placeholder="What should new members know?"
        editable={!busy}
      />
      {g.private && (
        <View style={row}>
          <View style={{ flex: 1 }}>
            <Text style={label}>Approve new requests</Text>
            <Text style={sub}>
              Review new members before they can join by link. Existing requests still need a decision.
            </Text>
          </View>
          <Switch
            accessibilityLabel="Approve new requests"
            value={manual}
            onValueChange={approve}
            disabled={busy}
            trackColor={{ true: clay, false: line }}
          />
        </View>
      )}
      <Policy g={g} />
      {status}
      <Action
        text="Save changes"
        disabled={busy || name.trim().length < 3}
        onPress={() =>
          void run(async () => {
            await groupAction(
              groupBase(g.id, g.legacy),
              g.legacy ? "" : "/settings",
              {
                name,
                description,
                guidelines,
                ...(g.legacy ? { membersCanPost: g.kind === "study" } : { manual }),
                avatarMediaId: avatar,
                coverMediaId: cover,
              },
              g.legacy ? "PATCH" : "POST",
            );
            await saved();
            close();
            toast("Group updated", "success");
          })
        }
      />
    </CirclePanel>
  );
}
