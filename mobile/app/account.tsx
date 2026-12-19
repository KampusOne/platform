import { SettingsPage, SettingRow, SettingNote, SettingDivider } from "@/src/components/settings-layout";
import { useCallback, useEffect, useState } from "react";
import { Alert, Platform, Pressable, Text } from "react-native";
import { router, useLocalSearchParams } from "expo-router";

import { ScreenSkeleton } from "@/src/components/skeleton";
import { useAuth } from "@/src/auth/auth-context";
import { useAppearance } from "@/src/lib/appearance";
import { useToast } from "@/src/components/toast";
import { api } from "@/src/lib/api";
import { useCapabilities } from "@/src/components/agent-shortcuts";
type Device = {
  id: string;
  device_label: string;
  last_used_at: string;
  created_at?: string;
};
export default function Account() {
  const { signOut } = useAuth();
  const { section } = useLocalSearchParams<{ section?: string }>();
  const { theme } = useAppearance();
  const toast = useToast();
  const capabilities = useCapabilities();
  const [devices, setDevices] = useState<Device[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setError("");
    try {
      const response = await api<{ sessions: Device[] }>("/v1/account/sessions");
      setDevices(
        Array.isArray(response?.sessions)
          ? response.sessions
              .filter((device): device is Device => Boolean(device && typeof device.id === "string"))
              .map((device) => ({
                id: device.id,
                device_label:
                  typeof device.device_label === "string" ? device.device_label : "Signed-in device",
                last_used_at: typeof device.last_used_at === "string" ? device.last_used_at : "",
                ...(typeof device.created_at === "string" ? { created_at: device.created_at } : {}),
              }))
          : [],
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load device sessions.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (section === "sessions") void load();
  }, [load, section]);
  async function revoke(id: string) {
    setBusy(true);
    try {
      await api("/v1/account/sessions/" + id, { method: "DELETE" });
      await load();
      toast("Device session revoked", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not revoke session", "error");
    } finally {
      setBusy(false);
    }
  }

  const access = () => router.push({ pathname: "/account", params: { section: "security" } });
  const password = () => router.push("/forgot-password");
  const data = () => router.push({ pathname: "/support", params: { category: "PRIVACY" } });
  const when = (value: string) =>
    Number.isFinite(Date.parse(value))
      ? new Date(value).toLocaleString("en-NG", {
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
      : "Time unavailable";
  function confirmRevoke(device: Device) {
    const message = "Signing out this session will require a new login on that device.";
    if (Platform.OS === "web") {
      if (window.confirm(message)) void revoke(device.id);
      return;
    }
    Alert.alert("Sign out of " + device.device_label + "?", message, [
      { text: "Cancel", style: "cancel" },
      { text: "Sign out", style: "destructive", onPress: () => void revoke(device.id) },
    ]);
  }
  if (section === "sessions")
    return (
      <SettingsPage title="Apps and sessions">
        {loading ? (
          <ScreenSkeleton variant="list" compact />
        ) : error ? (
          <>
            <SettingNote error>{error}</SettingNote>
            <SettingRow
              title="Try again"
              icon="refresh-outline"
              onPress={() => {
                setLoading(true);
                void load();
              }}
            />
          </>
        ) : (
          <>
            <SettingNote>
              {devices.length
                ? "You can sign out of any device you don’t recognise, including this phone."
                : "No active sessions found."}
            </SettingNote>
            {devices.map((device) => (
              <SettingRow
                key={device.id}
                icon="phone-portrait-outline"
                title={device.device_label}
                detail={"Last active " + when(device.last_used_at)}
                trailing={
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    accessibilityLabel={"Sign out of " + device.device_label}
                    onPress={() => confirmRevoke(device)}
                    style={{ minHeight: 44, justifyContent: "center" }}
                  >
                    <Text style={{ fontFamily: theme.font.semibold, color: theme.error }}>Sign out</Text>
                  </Pressable>
                }
              />
            ))}
          </>
        )}
      </SettingsPage>
    );
  if (section === "security")
    return (
      <SettingsPage title="Security and access">
        <SettingRow title="Change your password" icon="lock-closed-outline" onPress={password} />
        <SettingRow
          title="Apps and sessions"
          icon="copy-outline"
          onPress={() => router.push({ pathname: "/account", params: { section: "sessions" } })}
        />
        <SettingRow
          title="Account ownership"
          icon="key-outline"
          onPress={() => router.push("/account-ownership")}
        />
        <SettingRow
          title="Privacy and safety"
          icon="shield-checkmark-outline"
          onPress={() => router.push({ pathname: "/settings", params: { page: "privacy" } })}
        />
      </SettingsPage>
    );
  return (
    <SettingsPage title="Your account">
      <SettingRow
        title="Account information"
        icon="person-outline"
        onPress={() => router.push("/profile-settings")}
      />
      <SettingRow title="Change your password" icon="key-outline" onPress={password} />
      <SettingRow title="Request your data" icon="download-outline" onPress={data} />
      <SettingRow title="Security and access" icon="lock-closed-outline" onPress={access} />
      <SettingRow
        title="Account ownership"
        icon="person-remove-outline"
        onPress={() => router.push("/account-ownership")}
      />
      {capabilities.profiles.map((profile) => (
        <SettingRow
          key={profile.id}
          title={`Edit ${profile.agent_type.toLowerCase()} profile`}
          detail={profile.display_name}
          icon={
            profile.agent_type === "VENDOR"
              ? "storefront-outline"
              : profile.agent_type === "TUTOR"
                ? "school-outline"
                : "bicycle-outline"
          }
          onPress={() => router.push({ pathname: "/business-profile-edit", params: { id: profile.id } })}
        />
      ))}
      <SettingDivider />
      <SettingRow
        icon="log-out-outline"
        title={busy ? "Signing out…" : "Log out"}
        danger
        disabled={busy}
        trailing={false}
        onPress={() => {
          setBusy(true);
          void signOut()
            .then((signedOut) => {
              if (signedOut) router.replace("/(auth)/welcome");
            })
            .catch(() => toast("Could not sign out", "error"))
            .finally(() => setBusy(false));
        }}
      />
    </SettingsPage>
  );
}
