import { useCallback, useRef, useState } from "react";
import { AppState, Linking, NativeModules, Platform, Pressable, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import Constants from "expo-constants";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/src/auth/auth-context";
import { nativeAlarms, type AccessPanel, type AndroidAccess } from "@/src/lib/native-alarms";
import { backgroundAdvice, channelIssues, legacyTiming } from "@/src/lib/device-access";
import { useAppearance } from "@/src/lib/appearance";
import { configureNativeNotifications, PUSH_CHANNEL, pushSetupAvailability,
  getRegisteredPushDevice, registerPushDevice } from "@/src/lib/push-registration";
import { SettingRow, SettingDivider, SettingNote } from "./settings-layout";
import { useToast } from "./toast";

const appId=Constants.expoConfig?.android?.package ?? "app.kampusone.mobile";
const channelIds = new Set<string>([...Object.values(PUSH_CHANNEL),"kampus-voice-ring-v1"]);
type Permission = { granted:boolean; canAskAgain:boolean };
type Runtime = "notifications"|"microphone"|"camera"|"location";
type Snapshot = Partial<Record<Runtime,Permission>> & Partial<AndroidAccess> & {
  services?:boolean|undefined;
  registered?:boolean|undefined;
  channels?:{name:string;id:string;issues:string[]}[]|undefined;
};
const check = async <T,>(read:()=>Promise<T>) => {
  try {return await read();}catch{return undefined;}
};

async function androidDetails(owner:string):Promise<Partial<AndroidAccess>> {
  if (Platform.OS!=="android") return {};
  const details=await check(async()=>nativeAlarms?.deviceAccess?.());
  if (details) return details;
  const api=Number(Platform.Version);
  const both=await check(async()=>nativeAlarms?.status());
  const full=api<34 || both===true ? true : await check(async()=>NativeModules.KampusVoice?.fullScreenAlerts?.(owner));
  const exact=legacyTiming(api,both,full);
  return {
    manufacturer:Platform.constants.Manufacturer || Platform.constants.Brand || "",
    ...(typeof full==="boolean" ? {fullscreen:full} : {}),
    ...(typeof exact==="boolean" ? {exact} : {}),
  };
}

async function openChannel(id?:string) {
  if(Platform.OS!=="android" || Number(Platform.Version)<26) return Linking.openSettings();
  const extras=[{key:"android.provider.extra.APP_PACKAGE",value:appId}];
  if(id) extras.push({key:"android.provider.extra.CHANNEL_ID",value:id});
  return Linking.sendIntent(id?"android.settings.CHANNEL_NOTIFICATION_SETTINGS":"android.settings.APP_NOTIFICATION_SETTINGS",extras)
    .catch(()=>Linking.openSettings());
}

async function openPanel(key:AccessPanel) {
  try {
    if (nativeAlarms?.openAccess) { await nativeAlarms.openAccess(key); return; }
    if (key==="battery") return await Linking.sendIntent("android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS");
    if (key==="sound") return await Linking.sendIntent("android.settings.SOUND_SETTINGS");
    if (key==="alarmChannel") return await openChannel("kampusone-ringing-v1");
    if (key==="exact" || key==="fullscreen") {
      const {startActivityAsync}=await import("expo-intent-launcher");
      await startActivityAsync(key==="exact" ? "android.settings.REQUEST_SCHEDULE_EXACT_ALARM" : "android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT",
        {data:"package:"+appId});
      return;
    }
  } catch { /* Some device makers omit individual special-access pages. */ }
  await Linking.openSettings();
}

async function getRuntime(key:Runtime,request=false):Promise<Permission> {
  if(key==="notifications"){
    const api=await import("expo-notifications");
    if(request) await configureNativeNotifications();
    return request?api.requestPermissionsAsync():api.getPermissionsAsync();
  }
  if(key==="microphone"){
    const audio=await import("expo-audio");
    return request?audio.requestRecordingPermissionsAsync():audio.getRecordingPermissionsAsync();
  }
  if(key==="location"){
    const location=await import("expo-location");
    return request?location.requestForegroundPermissionsAsync():location.getForegroundPermissionsAsync();
  }
  const picker=await import("expo-image-picker");
  return request?picker.requestCameraPermissionsAsync():picker.getCameraPermissionsAsync();
}

async function channels(){
  if (Platform.OS!=="android" || Number(Platform.Version)<26) return [];
  const notifications=await import("expo-notifications");
  const rows=await notifications.getNotificationChannelsAsync();
  return rows.filter(row=>channelIds.has(row.id)).map(row=>({
    id:row.id,name:row.name || row.id,issues:channelIssues(row,notifications.AndroidImportance.HIGH),
  }));
}

export function DevicePermissions() {
  const {user}=useAuth();
  const owner=user?.id;
  const {theme:t}=useAppearance();
  const toast=useToast();
  const [status,setStatus]=useState<Snapshot>({});
  const [busy,progress]=useState("");
  const [loaded,ready]=useState(false);
  const generation=useRef(0);
  const active=useRef(false);
  const isAndroid=Platform.OS==="android";
  const available=pushSetupAvailability().available;
  const refresh=useCallback(async()=>{
    if(!owner || !active.current || Platform.OS==="web")return;
    const seq=++generation.current;
    const [device,notes,mic,camera,location,services,rows]=await Promise.all([
      androidDetails(owner),check(()=>getRuntime("notifications")),check(()=>getRuntime("microphone")),
      check(()=>getRuntime("camera")),check(()=>getRuntime("location")),
      check(async()=>(await import("expo-location")).hasServicesEnabledAsync()),check(channels),
    ]);
    if(seq!==generation.current)return;
    setStatus(prev=>({...device,...(notes && {notifications:notes}),...(mic && {microphone:mic}),
      ...(camera && {camera}),...(location && {location}),services,channels:rows,registered:prev.registered}));
    ready(true);
    if (available) {
      const registered=await check(async()=>!!await getRegisteredPushDevice(owner));
      if(seq===generation.current)setStatus(prev=>({...prev,registered}));
    }
  },[owner,available]);
  useFocusEffect(useCallback(()=>{
    active.current=true;
    void refresh();
    const listener=AppState.addEventListener("change",state=>{if(state==="active")void refresh();});
    return ()=>{active.current=false;generation.current++;listener.remove();};
  },[refresh]));
  if (Platform.OS==="web") return <SettingNote>Use the site permissions in your browser to manage microphone, camera and location access.</SettingNote>;

  async function run(key:string,task:()=>Promise<unknown>){
    if(busy)return;
    progress(key);
    try {await task();}
    catch(e){if(active.current)toast(e instanceof Error?e.message:"Open this app in system settings.","error");}
    finally {progress("");void refresh();}
  }
  function runtime(key:Runtime) {
    return async()=>{
      const permission=await getRuntime(key);
      if (permission.granted || !permission.canAskAgain) return key==="notifications" ? openChannel() : Linking.openSettings();
      const result=await getRuntime(key,true);
      if (key==="notifications" && result.granted && owner && available && active.current && status.registered!==false)
        await registerPushDevice(owner,true);
    };
  }
  const row=(title:string,icon:keyof typeof Ionicons.glyphMap,detail:string,enabled:boolean|undefined,
    task:()=>Promise<unknown>,positive="On",negative="Off")=>(
      <SettingRow title={title} icon={icon} detail={detail} disabled={!!busy}
        value={busy===title?"Opening…":enabled===undefined?(loaded?"Check":"Checking…"):enabled?positive:negative}
        onPress={()=>void run(title,task)}/>
  );
  const section=(text:string)=><Text style={{marginTop:20,marginBottom:6,color:t.deepBrand,fontFamily:t.font.semibold,fontSize:15}}>{text}</Text>;
  const disabledChannels=status.channels?.filter(channel=>channel.issues.length) ?? [];
  return <>
    <View style={{padding:16,borderRadius:20,gap:8,backgroundColor:t.surfaceMuted}}>
      <Text style={{fontFamily:t.font.displayStrong,fontSize:19,color:t.text}}>Access on this device</Text>
      <Text style={{fontFamily:t.font.body,color:t.textMuted,lineHeight:20}}>Tap a permission to review it. This page refreshes when you return from device settings.</Text>
    </View>
    {section("Alerts and reminders")}
    {row("Notifications","notifications-outline","Show alerts on this device.",status.notifications?.granted,runtime("notifications"))}
    {available && row("Push delivery","cloud-outline","Register this phone for messages, orders and campus news.",status.registered,
      async()=>{
        if(status.registered || !owner) return router.push("/notification-preferences");
        if(status.notifications && !status.notifications.granted && !status.notifications.canAskAgain) return openChannel();
        await registerPushDevice(owner,true);
      },"Linked","Set up")}
    {isAndroid && Number(Platform.Version)>=31 && row("Alarms and reminders","alarm-outline","Ring at the exact time you choose.",status.exact,()=>openPanel("exact"))}
    {isAndroid && Number(Platform.Version)>=34 && row("Full-screen alerts","phone-portrait-outline","Show incoming calls and ringing alarms over the lock screen.",status.fullscreen,()=>openPanel("fullscreen"))}
    {isAndroid && status.alarmChannel===false && row("Alarm controls","time-outline","Allow the ringing notification for snooze and dismiss.",false,()=>openPanel("alarmChannel"))}
    {isAndroid && row("Sound and vibration","volume-high-outline",
      status.audible===false ? "Alarm volume is muted." : status.ringer===false ? "Your phone is quiet or notification volume is down." : "Check ringtone, notification and alarm volume.",
      status.audible!==undefined && status.ringer!==undefined ? status.audible && status.ringer : undefined,
      ()=>openPanel("sound"),"Audible","Quiet")}
    {disabledChannels.map(channel=><SettingRow key={channel.id} title={channel.name} icon="volume-mute-outline"
      detail={"Review "+channel.issues.join(", ")+" for these alerts."} onPress={()=>void run(channel.id,()=>openChannel(channel.id))}/>)}
    <SettingRow title="Notification channels" icon="options-outline" detail="Review sound and vibration for each type of alert."
      onPress={()=>void run("channels",()=>openChannel())}/>
    <SettingRow title="Test an alert" icon="musical-notes-outline" disabled={!!busy} detail="Check sound and vibration on this phone."
      onPress={()=>void run("test",async()=>{
        if(!status.notifications?.granted)return runtime("notifications")();
        const notify=await import("expo-notifications");
        await configureNativeNotifications();
        await notify.scheduleNotificationAsync({
          content:{title:"KampusOne",body:"This is your test notification.",sound:"default",vibrate:[0,250,110,250],
            priority:notify.AndroidNotificationPriority.HIGH},
          trigger:isAndroid ? {channelId:PUSH_CHANNEL.MESSAGES} : null,
        });
      })}/>
    <SettingDivider/>
    {section("Calls and media")}
    {row("Microphone","mic-outline","Voice notes, calls and Kira dictation.",status.microphone?.granted,runtime("microphone"))}
    {row("Camera","camera-outline","Capture photos, stories and documents.",status.camera?.granted,runtime("camera"))}
    {row("Location","location-outline","Campus directions and active deliveries.",status.location?.granted,runtime("location"))}
    {isAndroid && status.services===false && row("Device location","navigate-outline","Location services are off for all apps.",false,()=>Linking.sendIntent("android.settings.LOCATION_SOURCE_SETTINGS"))}
    {isAndroid && <>
      <SettingDivider/>
      {section("Background activity")}
      {row("Battery settings","battery-half-outline",status.restricted?"Your phone limits KampusOne in the background.":status.batterySaver?"Battery saver is on.":"Review restrictions if reminders arrive late.",
        status.restricted ? false : status.unrestricted,()=>openPanel("battery"),"Unrestricted",status.restricted?"Restricted":"Optimised")}
      <SettingNote>{backgroundAdvice(status.manufacturer??"")}</SettingNote>
    </>}
    <SettingRow title="Open app settings" icon="settings-outline" onPress={()=>void run("app",()=>Linking.openSettings())}/>
    <Pressable accessibilityRole="button" onPress={()=>void refresh()} style={{alignSelf:"center",padding:16}}>
      <Text style={{fontFamily:t.font.semibold,color:t.deepBrand}}>Check again</Text>
    </Pressable>
  </>;
}
