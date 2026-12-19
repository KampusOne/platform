import { Ionicons } from "@expo/vector-icons";
import Constants from "expo-constants";
import { useEffect, useState } from "react";
import { AppState, Linking, NativeModules, Platform, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { SettingsPage, Disclosure } from "@/src/components/settings-layout";
import { ToolButton } from "@/src/components/toolkit";
import { BrandSwitch } from "@/src/components/brand-switch";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { api } from "@/src/lib/api";
import { useAppearance } from "@/src/lib/appearance";
import { useToast } from "@/src/components/toast";
import { useAuth } from "@/src/auth/auth-context";
import {
  getRegisteredPushDevice,
  PUSH_CHANNEL,
  pushSetupAvailability,
  registerPushDevice,
} from "@/src/lib/push-registration";
const choices = [
  ["likes", "Post likes"],
  ["commentLikes", "Comment likes"],
  ["comments", "Comments on your posts"],
  ["replies", "Replies to your comments"],
  ["reposts", "Reposts"],
  ["quotes", "Quote posts"],
  ["mentions", "Tags and mentions"],
  ["follows", "New followers"],
  ["messages", "Messages"],
  ["profilePosts", "Profile subscriptions"],
  ["classReminders", "Classes and reminders"],
  ["announcements", "Community announcements"],
  ["newsletter", "KampusOne Newsletter"],
  ["campusUpdates", "Important campus updates"],
  ["orders", "Orders, courses and payments"],
] as const;
const alertSections = [
  {title:"Conversations",icon:"chatbubbles-outline",keys:["messages","mentions","replies"]},
  {title:"Social",icon:"heart-outline",keys:["likes","comments","commentLikes","reposts","quotes","follows","profilePosts"]},
  {title:"Campus",icon:"school-outline",keys:["classReminders","announcements","newsletter","campusUpdates"]},
  {title:"Purchases",icon:"bag-handle-outline",keys:["orders"]},
] as const;
type DeliveryStatus = {
  devices: { active: number; registered: number } | null;
  queue: { state: string; last_error_code: string | null; count: number }[];
  policy: { push_enabled: boolean };
};
type Category = (typeof choices)[number][0] | "security";
type Channels = Record<Category, { in_app_enabled: boolean; push_enabled: boolean }>;
function normalizeChannels(value: unknown): Channels {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const output = {} as Channels;
  for (const key of [...choices.map(([name]) => name), "security"] as Category[]) {
    const row = raw[key] && typeof raw[key] === "object" ? (raw[key] as Record<string, unknown>) : {};
    output[key] = { in_app_enabled: row.in_app_enabled === true, push_enabled: row.push_enabled === true };
  }
  return output;
}
export default function NotificationPreferences() {
  const { section } = useLocalSearchParams<{ section?: string }>();
  const { theme } = useAppearance(),
    toast = useToast();
  const { user } = useAuth();
  const [channels, setChannels] = useState<Channels | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [pushState, setPushState] = useState<
    "checking" | "registered" | "available" | "unavailable" | "error"
  >(Platform.OS === "web" ? "unavailable" : "checking");
  const [pushMessage, setPushMessage] = useState("");
  const [quiet,setQuiet] = useState<string[]>([]);
  const [limitedCalls, setLimitedCalls] = useState(false);
  useEffect(() => {
    if (Platform.OS !== "android" || !user?.id || !NativeModules.KampusVoice?.fullScreenAlerts) return;
    let current = true;
    const inspect = async () => {
      const allowed = await NativeModules.KampusVoice.fullScreenAlerts(user.id).catch(() => null);
      if (current) setLimitedCalls(allowed === false);
    };
    void inspect();
    const listener = AppState.addEventListener("change", state => {
      if (state === "active") void inspect();
    });
    return () => { current = false; listener.remove(); };
  }, [user?.id]);
  const [pushBusy, setPushBusy] = useState(false);
  const [delivery, setDelivery] = useState<DeliveryStatus | null>(null);
  const load = () =>
    api<{ channels: Channels }>("/v1/notifications/preferences")
      .then((r) => {
        setChannels(normalizeChannels(r?.channels));
        setError("");
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Notification settings could not load."));
  async function checkPush() {
    void api<DeliveryStatus>("/v1/notifications/delivery-status")
      .then(setDelivery)
      .catch(() => setDelivery(null));
    if (Platform.OS === "web" || !user?.id) {
      setPushState("unavailable");
      setPushMessage("Phone push is available in the installed KampusOne app.");
      return;
    }
    const availability = pushSetupAvailability();
    if (!availability.available) {
      setPushState("unavailable");
      setPushMessage(availability.message);
      return;
    }
    try {
      if(Platform.OS==="android"){
        const Notifications=await import("expo-notifications");
        const permission=await Notifications.getPermissionsAsync();
        if(!permission.granted){
          setPushState("available");
          setPushMessage("Notifications are off for this phone.");
          return;
        }
        const ids=new Set<string>([...Object.values(PUSH_CHANNEL), "kampus-voice-ring-v1"]);
        const registeredChannels=await Notifications.getNotificationChannelsAsync();
        setQuiet(registeredChannels.filter(channel=>ids.has(channel.id) &&
          (channel.importance < Notifications.AndroidImportance.HIGH || !channel.enableVibrate || !channel.sound)
        ).map(channel=>channel.name || channel.id));
      }
      const registered = await getRegisteredPushDevice(user.id);
      setPushState(registered ? "registered" : "available");
      setPushMessage(
        registered
          ? "This phone is registered for KampusOne push notifications."
          : "Push is available in this build, but this phone is not registered yet.",
      );
    } catch (e) {
      setPushState("error");
      setPushMessage(e instanceof Error ? e.message : "Could not check this phone.");
    }
  }
  async function enablePush() {
    if (!user?.id || pushBusy) return;
    setPushBusy(true);
    try {
      await registerPushDevice(user.id, true);
      await checkPush();
      toast("Phone notifications enabled", "success");
    } catch (e) {
      setPushState("error");
      setPushMessage(e instanceof Error ? e.message : "Could not enable phone notifications.");
      toast(e instanceof Error ? e.message : "Could not enable phone notifications", "error");
    } finally {
      setPushBusy(false);
    }
  }
  useEffect(() => {
    void load();
    void checkPush();
  }, [user?.id]);
  async function save(key: Category, channel: "in_app_enabled" | "push_enabled", value: boolean) {
    if (!channels || busy) return;
    const previous = channels,
      next = { ...channels, [key]: { ...channels[key], [channel]: value } };
    setChannels(next);
    setBusy(true);
    try {
      await api("/v1/notifications/preferences", { method: "PUT", body: JSON.stringify({ channels: next }) });
    } catch (e) {
      setChannels(previous);
      toast(e instanceof Error ? e.message : "Could not save preferences", "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingsPage title={section === "messages" ? "Message notifications" : "Notification filters"}>
      <Text style={{ fontFamily: theme.font.body, color: theme.textMuted, lineHeight: 22, marginBottom: 14 }}>
        Choose where you get updates.
      </Text>
      {Platform.OS !== "web" ? (
        <Disclosure title="Push status on this device" icon="phone-portrait-outline">
          <Text style={{ fontFamily: theme.font.body, color: theme.textMuted, lineHeight: 20, marginTop: 5 }}>
            {pushState === "checking" ? "Checking this phone…" : pushMessage}
          </Text>
          {!!quiet.length && <Text style={{fontFamily:theme.font.medium,color:theme.accentText,lineHeight:20}}>
            Android has limited sound, vibration or banners for {quiet.join(", ")}.
          </Text>}
          {Platform.OS==="android" && <ToolButton secondary label="Android notification settings"
            onPress={()=>void Linking.sendIntent("android.settings.APP_NOTIFICATION_SETTINGS",[
              {key:"android.provider.extra.APP_PACKAGE",value:Constants.expoConfig?.android?.package ?? "app.kampusone.mobile"}
            ]).catch(()=>Linking.openSettings()).catch(()=>toast("Open notifications in Android settings.","error"))}/>}
          {limitedCalls && (
            <View style={{ gap: 8, paddingVertical: 8 }}>
              <Text style={{ fontFamily: theme.font.medium, color: theme.text, lineHeight: 20 }}>
                Android limits full-screen calls while your phone is locked.
              </Text>
              <ToolButton secondary label="Review full-screen call alerts"
                onPress={() => void NativeModules.KampusVoice.openCallAlertSettings()
                  .catch(() => toast("Review full-screen alerts in Android settings.", "error"))} />
            </View>
          )}
          {delivery && !delivery.policy.push_enabled ? (
            <Text
              style={{ fontFamily: theme.font.body, color: theme.textMuted, lineHeight: 20, marginTop: 6 }}
            >
              Phone alerts are currently paused by KampusOne.
            </Text>
          ) : null}
          {delivery && delivery.queue.some((row) => row.state === "PENDING" || row.state === "PROCESSING") ? (
            <Text
              style={{ fontFamily: theme.font.body, color: theme.textMuted, lineHeight: 20, marginTop: 6 }}
            >
              Some updates are waiting for delivery. Keep phone notifications enabled.
            </Text>
          ) : null}
          {pushState === "available" || pushState === "error" ? (
            <ToolButton
              secondary
              disabled={pushBusy}
              label={pushBusy ? "Enabling…" : "Enable phone notifications"}
              onPress={() => void enablePush()}
            />
          ) : null}
          {pushState !== "checking" ? (
            <ToolButton
              secondary
              disabled={pushBusy}
              label="Check notification status"
              onPress={() => void checkPush()}
            />
          ) : null}
        </Disclosure>
      ) : null}
      {error ? (
        <>
          <Text accessibilityRole="alert" style={{ color: theme.error }}>
            {error}
          </Text>
          <ToolButton label="Retry" onPress={() => void load()} />
        </>
      ) : !channels ? (
        <ScreenSkeleton variant="list" compact />
      ) : (
        <>
          {alertSections.map(group=>{
            const rows=choices.filter(([key])=>(group.keys as readonly string[]).includes(key) && (section!=="messages" || key==="messages"));
            if(!rows.length) return null;
            return <View key={group.title} style={{marginTop:18,gap:8}}>
              <View style={{flexDirection:"row",alignItems:"center",gap:7,paddingHorizontal:12}}>
                <Ionicons name={group.icon} size={17} color={theme.accentText}/>
                <Text accessibilityRole="header" style={{flex:1,fontFamily:theme.font.bold,fontSize:14,color:theme.text}}>{group.title}</Text>
                {["In app","Phone"].map(label=><Text key={label} style={{width:52,fontFamily:theme.font.medium,fontSize:12,textAlign:"center",color:theme.textMuted}}>{label}</Text>)}
              </View>
              <View style={{borderColor:theme.border,borderWidth:1,borderRadius:20,paddingHorizontal:12,backgroundColor:theme.surface}}>
                {rows.map(([key,title],index)=>(
                  <View key={key} style={{flexDirection:"row",alignItems:"center",gap:7,minHeight:56,paddingVertical:5,
                    borderTopWidth:index===0?0:1,borderTopColor:theme.border}}>
                    <Text style={{flex:1,fontFamily:theme.font.medium,fontSize:14,lineHeight:19,color:theme.text}}>{title}</Text>
                    <BrandSwitch label={title+", in app"} value={channels[key].in_app_enabled} disabled={busy}
                      onValueChange={value=>void save(key,"in_app_enabled",value)}/>
                    <BrandSwitch label={title+", phone push"} value={channels[key].push_enabled} disabled={busy}
                      onValueChange={value=>void save(key,"push_enabled",value)}/>
                  </View>
                ))}
              </View>
            </View>;
          })}
        </>
      )}
      <View style={{marginTop:18,flexDirection:"row",alignItems:"center",gap:12,padding:14,backgroundColor:theme.surfaceMuted,borderRadius:17}}>
        <Ionicons name="shield-checkmark-outline" color={theme.textMuted} size={20}/>
        <Text style={{flex:1,color:theme.textMuted,fontFamily:theme.font.body,fontSize:13,lineHeight:19}}>
          Security notices stay on. Phone alerts need device permission.
        </Text>
      </View>
    </SettingsPage>
  );
}
