import { useEffect, useState } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import { Linking, Platform, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import {
  getRegisteredPushDevice,
  pushSetupAvailability,
  registerPushDevice,
  unregisterPushDevice,
} from "@/src/lib/push-registration";
import { BrandSwitch } from "@/src/components/brand-switch";
import { DevicePermissions } from "@/src/components/device-permissions";
import { SettingsPage, SettingRow, SettingDivider, SettingNote } from "@/src/components/settings-layout";

import { useToast } from "@/src/components/toast";
import { api } from "@/src/lib/api";
import { approvedSharedUrl, sharedDestination } from "@/src/lib/shared-links";
import { readCache, writeCache } from "@/src/lib/device-cache";
import { setAppearance, useAppearance } from "@/src/lib/appearance";
import { useAuth } from "@/src/auth/auth-context";
import { applyPreferences, defaultPreferences } from "@/src/lib/preferences";
import { changeReadingPreferences, useReadingPreferences } from "@/src/lib/reading-preferences";

const defaults = { ...defaultPreferences, hideReposts: false, voiceCalls: true };
type Settings = typeof defaults;
const pages = {
  permissions:"Device permissions",
  privacy: "Privacy and safety",
  notifications: "Notifications",
  filters: "Filters",
  preferences: "Preferences",
  accessibility: "Accessibility",
  appearance: "Appearance",
  chat: "Chat settings",
  links: "Shared links",
  timeline: "Timeline",
  campus: "Campus",
  audience: "Profile visibility",
};
type Page = keyof typeof pages;
const open = (page: Page) => router.push({ pathname: "/settings", params: { page } });
const policy = () => router.push({ pathname: "/legal", params: { document: "privacy" } });
const contact = () => router.push({ pathname: "/support", params: { category: "PRIVACY" } });
const security = () => router.push({ pathname: "/account", params: { section: "security" } });
const account = () => router.push("/account");
const channels = () => router.push("/notification-preferences");
const blocked = () => router.push("/blocked");
const home = [
  ["Account", "person-outline", account],
  ["Security and access", "lock-closed-outline", security],
  ["Privacy and safety", "shield-checkmark-outline", () => open("privacy")],
  ["Notifications", "notifications-outline", () => open("notifications")],
  ["Device permissions", "key-outline", () => open("permissions")],
  ["Subscription", "ribbon-outline", () => router.push("/ai-subscription")],
  ["Timeline", "newspaper-outline", () => open("timeline")],
  ["Chat", "chatbubble-outline", () => open("chat")],
  ["Campus", "search-outline", () => open("campus")],
  ["Accessibility", "accessibility-outline", () => open("accessibility")],
  ["Appearance", "options-outline", () => open("appearance")],
  ["Shared links", "link-outline", () => open("links")],
  ["Help & support", "help-circle-outline", () => router.push("/support")],
] as const;
const shortcuts = [
  ["Account information", "at-outline", () => router.push("/profile-settings")],
  ["Change password", "key-outline", () => router.push("/forgot-password")],
  ["Device sessions", "phone-portrait-outline", security],
  ["Blocked accounts", "ban-outline", blocked],
  ["Hide CGPA on my profile", "school-outline", () => open("audience")],
  ["Hide my reposts on my profile", "repeat-outline", () => open("audience")],
  ["Notification filters", "options-outline", () => open("filters")],
  ["Push notifications", "notifications-outline", () => open("preferences")],
  ["Product updates", "megaphone-outline", () => open("preferences")],
  ["Font size and reduced motion", "text-outline", () => open("accessibility")],
  ["Light mode and dark mode", "contrast-outline", () => open("appearance")],
  ["Privacy policy", "document-text-outline", policy],
  ["Data and privacy requests", "download-outline", contact],
  [
    "Terms of service",
    "reader-outline",
    () => router.push({ pathname: "/legal", params: { document: "terms" } }),
  ],
  ["Delete account", "trash-outline", () => router.push("/account-ownership")],
  ["Campus guidelines", "book-outline", () => router.push("/guidelines")],
] as const;

function SharedLinkSettings() {
  const { theme } = useAppearance();
  const [url, setUrl] = useState("");
  const [notice, setNotice] = useState("");
  const follow = () => {
    const value = url.trim();
    if (approvedSharedUrl(value)) {
      const [, , kind, id] = new URL(value).pathname.split("/");
      const target = sharedDestination(kind, id);
      if (target) {
        setUrl("");
        setNotice("");
        router.push(target);
        return;
      }
    }
    setNotice("Paste the full link you received from KampusOne.");
  };
  return <>
    {Platform.OS === "android" && <>
      <SettingRow title="Open supported links" icon="phone-portrait-outline"
        onPress={() => void Linking.openSettings().catch(() => setNotice("Open App info from your phone’s settings."))} />
      <SettingNote>In App info, choose Open by default, then enable Open supported links. If you see Add link, select the KampusOne addresses.</SettingNote>
      <SettingDivider />
    </>}
    <SettingNote>If a browser keeps you on the web, paste your KampusOne link here.</SettingNote>
    <TextInput accessibilityLabel="Shared link" value={url} onChangeText={value=>{setUrl(value);setNotice("");}}
      autoCorrect={false} autoCapitalize="none" keyboardType="url" returnKeyType="go" onSubmitEditing={follow}
      maxLength={256} placeholder="Paste link" placeholderTextColor={theme.textMuted}
      style={{backgroundColor:theme.surface,borderColor:theme.border,borderWidth:1,borderRadius:16,padding:14,minHeight:50,fontFamily:theme.font.body,color:theme.text}}/>
    <SettingRow title="Open in KampusOne" icon="arrow-forward" disabled={!url.trim()} onPress={follow}/>
    {!!notice&&<SettingNote error>{notice}</SettingNote>}
  </>;
}

export default function SettingsScreen() {
  const { page: raw } = useLocalSearchParams<{ page?: string }>();
  const page = raw && Object.prototype.hasOwnProperty.call(pages, raw) ? (raw as Page) : null;
  const { profile, user } = useAuth();
  const { preference, theme } = useAppearance();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [settings, setSettings] = useState(defaults);
  const [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [push, setPush] = useState<boolean | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const available = Platform.OS !== "web" && pushSetupAvailability().available;
  const reading = useReadingPreferences();
  const serverPage =
    page === "accessibility" || page === "audience" || page === "preferences" || page === "appearance";
  useEffect(() => {
    if (!user?.id || !serverPage) return;
    let live = true;
    setError(false);
    setReady(false);
    void (async () => {
      const cached = await readCache<Settings>("settings." + user.id).catch(() => null);
      if (live && cached) setSettings({ ...defaults, ...cached });
      try {
        const { settings: saved } = await api<{ settings: Partial<Settings> }>("/v1/account/settings");
        if (live) {
          setSettings({ ...defaults, ...saved });
          setReady(true);
        }
      } catch {
        if (live) setError(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [serverPage, retry, user?.id]);
  useEffect(() => {
    let live = true;
    if (user?.id && available && page === "preferences")
      void getRegisteredPushDevice(user.id)
        .then((device) => {
          if (live) setPush(!!device);
        })
        .catch(() => {
          if (live) setPush(false);
        });
    return () => {
      live = false;
    };
  }, [page, user?.id, available]);

  async function changePush() {
    if (!user || pushBusy || push === null) return;
    setPushBusy(true);
    try {
      if (push) await unregisterPushDevice(user.id);
      else await registerPushDevice(user.id, true);
      setPush(!push);
      toast(push ? "Push notifications turned off" : "Push notifications turned on", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not update push notifications", "error");
    } finally {
      setPushBusy(false);
    }
  }
  async function save(next: Settings, mode = preference) {
    if (!user || busy || !ready) return;
    const previous = settings;
    setSettings(next);
    setBusy(true);
    const { notifications, marketing, hideReposts, voiceCalls, hideCgpa, haptics } = next;
    try {
      await api("/v1/account/settings", {
        method: "PUT",
        body: JSON.stringify({ appearance: mode, notifications, marketing, haptics, hideCgpa, hideReposts, voiceCalls }),
      });
      applyPreferences(next);
      await writeCache("settings." + user.id, next).catch(() => {});
    } catch (e) {
      setSettings(previous);
      toast(
        mode !== preference
          ? "Appearance changed on this device only."
          : e instanceof Error
            ? e.message
            : "Could not save preferences",
        "error",
      );
    } finally {
      setBusy(false);
    }
  }
  function toggle(key: keyof Settings, label: string, detail?: string) {
    return (
      <SettingRow
        title={label}
        detail={detail}
        trailing={
          <BrandSwitch
            label={label}
            value={settings[key]}
            disabled={busy || !ready}
            onValueChange={(value) => void save({ ...settings, [key]: value })}
          />
        }
      />
    );
  }
  const readChange = (changes: Partial<typeof reading>) =>
    void changeReadingPreferences(changes).catch(() => toast("Could not save this preference", "error"));
  const search = query.trim().toLowerCase();
  if (!page) {
    const matches = search
      ? [...home, ...shortcuts].filter(([name]) => name.toLowerCase().includes(search))
      : home;
    return (
      <SettingsPage title="Settings" query={query} onSearch={setQuery}>
        {matches.map(([name, icon, action]) => (
          <SettingRow
            key={name}
            icon={icon}
            title={name}
            value={name === "Account" && profile?.username ? "@" + profile.username : undefined}
            onPress={action}
          />
        ))}
        {!matches.length && (
          <SettingNote>No matching settings. Try “password” or “notifications”.</SettingNote>
        )}
      </SettingsPage>
    );
  }
  return (
    <SettingsPage title={pages[page]}>
      {error && (
        <>
          <SettingNote error>
            Couldn’t refresh your account preferences. Check your connection and try again.
          </SettingNote>
          <SettingRow title="Try again" icon="refresh-outline" onPress={() => setRetry((v) => v + 1)} />
        </>
      )}
      {serverPage && !ready && !error && <SettingNote>Loading preferences…</SettingNote>}
      {page === "permissions" && <DevicePermissions key={user?.id} />}
      {page === "links" && <SharedLinkSettings />}
      {page === "privacy" && (
        <>
          <SettingRow title="Profile visibility" icon="people-outline" onPress={() => open("audience")} />
          <SettingRow title="Your posts" icon="create-outline" onPress={() => open("timeline")} />
          <SettingRow title="Content you see" icon="newspaper-outline" onPress={() => open("campus")} />
          <SettingRow title="Blocked accounts" icon="ban-outline" onPress={blocked} />
          <SettingRow
            title="About your account"
            icon="information-circle-outline"
            onPress={() => router.push("/profile-settings")}
          />
          <SettingRow title="Data and privacy requests" icon="download-outline" onPress={contact} />
          <SettingDivider />

          <SettingDivider />
          <SettingRow title="Privacy policy" onPress={policy} />
          <SettingRow
            title="Terms of service"
            onPress={() => router.push({ pathname: "/legal", params: { document: "terms" } })}
          />
          <SettingRow title="Contact us" onPress={contact} />
        </>
      )}
      {page === "audience" && (
        <>
          {toggle("hideCgpa", "Hide CGPA on my profile")}
          {toggle("hideReposts", "Hide my reposts on my profile")}
          {toggle("voiceCalls", "Voice calls from people I chat with")}
          <SettingDivider />
          <SettingRow
            icon="person-outline"
            title="View public profile"
            onPress={() => user && router.push({ pathname: "/student-profile", params: { id: user.id } })}
          />
        </>
      )}
      {page === "notifications" && (
        <>
          <SettingRow title="Device permissions" icon="key-outline" onPress={() => open("permissions")} />
          <SettingRow title="Filters" icon="options-outline" onPress={() => open("filters")} />
          <SettingRow title="Preferences" icon="notifications-outline" onPress={() => open("preferences")} />
        </>
      )}
      {page === "filters" && (
        <>
          <SettingRow
            title="Filter by activity"
            detail="Choose which posts, replies, classes and orders can notify you."
            onPress={channels}
          />
          <SettingRow title="Blocked accounts" onPress={blocked} />
        </>
      )}
      {page === "preferences" && (
        <>
          {available && (
            <SettingRow
              title="Push notifications"
              detail="On this device"
              trailing={
                <BrandSwitch
                  label="Push notifications"
                  value={!!push}
                  disabled={pushBusy || push === null}
                  onValueChange={() => void changePush()}
                />
              }
            />
          )}
          {toggle("notifications", "Account notifications")}
          {toggle("marketing", "Product updates")}
          <SettingRow title="Notification channels" onPress={channels} />
        </>
      )}
      {page === "timeline" && (
        <>
          <SettingRow title="Repost visibility" icon="repeat-outline" onPress={() => open("audience")} />
          <SettingRow title="Post notifications" icon="notifications-outline" onPress={channels} />
          <SettingRow title="Blocked accounts" icon="ban-outline" onPress={blocked} />
          <SettingRow title="Open Feed" icon="newspaper-outline" onPress={() => router.dismissTo("/feed")} />
        </>
      )}
      {page === "chat" && (
        <>
          <SettingRow
            title="Notifications"
            icon="notifications-outline"
            onPress={() =>
              router.push({ pathname: "/notification-preferences", params: { section: "messages" } })
            }
          />
          <SettingRow
            title="Message history"
            icon="chatbubbles-outline"
            onPress={() => router.push("/messages")}
          />
          <SettingRow title="Blocked accounts" icon="ban-outline" onPress={blocked} />
          <SettingRow title="Privacy and safety" icon="lock-closed-outline" onPress={() => open("privacy")} />
          <SettingRow
            title="Troubleshooting"
            icon="construct-outline"
            onPress={() => router.push("/support")}
          />
        </>
      )}
      {page === "campus" && (
        <>
          <SettingRow
            title="Campus updates"
            detail="Manage alerts from your school and class."
            onPress={channels}
          />
          <SettingRow title="Campus guidelines" onPress={() => router.push("/guidelines")} />
          <SettingRow title="Campus map" onPress={() => router.dismissTo("/map")} />
          <SettingRow title="Academic calendar" onPress={() => router.push("/academic-calendar")} />
        </>
      )}
      {page === "accessibility" && (
        <>
          <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16, marginVertical: 14 }}>
            Font size
          </Text>
          <View style={{ flexDirection: "row", gap: 12, marginVertical: 8 }}>
            <View
              style={{
                backgroundColor: theme.deepBrand,
                borderRadius: 12,
                width: 40,
                height: 40,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Ionicons name="school-outline" color="white" size={23} />
            </View>
            <View style={{ flex: 1, gap: 5 }}>
              <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>KampusOne</Text>
              <Text
                style={{
                  color: theme.text,
                  fontFamily: theme.font.body,
                  fontSize: reading.textSize,
                  lineHeight: reading.textSize * 1.45,
                }}
              >
                This is how posts will look in your Feed.
              </Text>
            </View>
          </View>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center", marginVertical: 8 }}>
            <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12 }}>Aa</Text>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center" }}>
              {[12, 14, 16, 18, 20].map((n) => (
                <Pressable
                  key={n}
                  accessibilityRole="radio"
                  accessibilityLabel={`Feed text size ${n}`}
                  accessibilityState={{ checked: reading.textSize === n }}
                  onPress={() => readChange({ textSize: n })}
                  style={{ flex: 1, height: 52, alignItems: "center", justifyContent: "center" }}
                >
                  <View
                    style={{
                      height: 5,
                      width: "100%",
                      backgroundColor: n <= reading.textSize ? theme.brand : theme.border,
                    }}
                  />
                  <View
                    style={{
                      position: "absolute",
                      height: reading.textSize === n ? 26 : 9,
                      width: 9,
                      borderRadius: 5,
                      backgroundColor: theme.brand,
                    }}
                  />
                </Pressable>
              ))}
            </View>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 20 }}>Aa</Text>
          </View>
          <SettingDivider />
          <SettingRow
            title="Reduce motion"
            detail="Limit transitions in the app. Your phone’s motion settings still apply."
            trailing={
              <BrandSwitch
                label="Reduce motion"
                value={reading.reduceMotion}
                onValueChange={(reduceMotion) => readChange({ reduceMotion })}
              />
            }
          />
          {toggle("haptics", "Haptic feedback", "Feel a tap when you select an item.")}
        </>
      )}
      {page === "appearance" &&
        (["light", "dark", "system"] as const).map((mode) => (
          <SettingRow
            key={mode}
            title={mode === "system" ? "Use device appearance" : mode === "dark" ? "Dark mode" : "Light mode"}
            icon={
              mode === "system"
                ? "phone-portrait-outline"
                : mode === "dark"
                  ? "moon-outline"
                  : "sunny-outline"
            }
            disabled={busy}
            onPress={() => {
              if (preference === mode) return;
              void setAppearance(mode).catch(() => toast("Could not save appearance", "error"));
              if (ready) void save(settings, mode);
            }}
            trailing={
              <Ionicons
                accessibilityLabel={preference === mode ? "Selected" : "Not selected"}
                name={preference === mode ? "radio-button-on" : "radio-button-off"}
                color={theme.accentText}
                size={24}
              />
            }
          />
        ))}
    </SettingsPage>
  );
}
