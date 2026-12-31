import {isOffline} from "./network-state";
import {readingConversation} from "./open-conversation";
import {alarmsForPhone} from "./offline-alarms";
import {currentDeviceCacheOwner,isDeviceCacheOwner,readCache} from "./device-cache";
import {breakKey,withBreaks,calendarBreaks,type ClassBreak} from "./class-breaks";
import type {CalendarDate} from "./calendar-recovery";
import {api} from "./api";
import { syncWebAlarms, stopWebAlarms } from "./web-alarms";
import { Platform } from "react-native";
import { isAlarmCategory, notificationData, notificationBehavior } from "./notification-routing";
import { router } from "expo-router";
import { nativeAlarms } from "./native-alarms";
import {classHoliday,alarmFollowupKind,campusDateKey,prepareClassAlarms,classSoundAt} from "./alarm-followup";

import * as Notifications from "expo-notifications";
export type Alarm = {
  id: string;
  label: string;
  time: string;
  days: number[];
  enabled: boolean;
  sound: "default" | "silent" | `media:${string}`;
  classSounds?: Record<string, boolean>;
  sound_name?: string | null;
  sound_url?: string | null;
  vibration: boolean;
  snooze_minutes: number;
  timetable_entry_id?: string | null;
  fires_at?: string | null;
  course_code?: string | null;
  course_title?: string | null;
  class_starts_at?: string | null;
  class_ends_at?: string | null;
  venue?: string | null;
  lecturer?: string | null;
  reminder_minutes?: number | null;
  calendar_event_id?: string | null;
  assessment_kind?: "TEST" | "EXAM" | null;
  exam_id?: string | null;
  exam_lead_minutes?: number | null;
  holiday_ranges?: { start:string; finish:string }[];
  pause_from?: string | null;
  pause_until?: string | null;
  muted_on?: string | null;
};
export function normalizeAlarm(value: unknown): Alarm | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id) return null;
  const alarmDays = Array.isArray(raw.days)
    ? raw.days
        .map(Number)
        .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
    : [];
  const rawSound = typeof raw.sound === "string" ? raw.sound : "default";
  const sound: Alarm["sound"] =
    rawSound === "silent" || rawSound === "default" || rawSound.startsWith("media:")
      ? (rawSound as Alarm["sound"])
      : "default";
  const time =
    typeof raw.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.time)
      ? raw.time
      : "08:00";
  const snooze = Number(raw.snooze_minutes);
  return {
    id: raw.id,
    calendar_event_id:typeof raw.calendar_event_id==="string"?raw.calendar_event_id:null,
    assessment_kind:raw.assessment_kind==="TEST"?"TEST":raw.assessment_kind==="EXAM"?"EXAM":null,
    exam_id:typeof raw.exam_id==="string"?raw.exam_id:null,
    exam_lead_minutes:Number.isFinite(Number(raw.exam_lead_minutes))?Number(raw.exam_lead_minutes):null,
    holiday_ranges: Array.isArray(raw.holiday_ranges) && raw.timetable_entry_id
      ? raw.holiday_ranges.filter(r => typeof r?.start === "string" && typeof r?.finish === "string" &&
          /^\d{4}-\d{2}-\d{2}$/.test(r.start) && /^\d{4}-\d{2}-\d{2}$/.test(r.finish) && r.start<=r.finish) : [],
    pause_from:typeof raw.pause_from==="string"?raw.pause_from:null,
    pause_until:typeof raw.pause_until==="string"?raw.pause_until:null,
    muted_on:typeof raw.muted_on==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(raw.muted_on)?raw.muted_on:null,
    label:
      typeof raw.label === "string" && raw.label.trim() ? raw.label : "Alarm",
    time,
    days: Array.from(new Set(alarmDays)),
    enabled: raw.enabled !== false,
    sound,
    sound_name: typeof raw.sound_name === "string" ? raw.sound_name : null,
    sound_url: typeof raw.sound_url === "string" ? raw.sound_url : null,
    vibration: raw.vibration !== false,
    snooze_minutes: Number.isFinite(snooze)
      ? Math.max(1, Math.min(30, Math.trunc(snooze)))
      : 5,
    timetable_entry_id:
      typeof raw.timetable_entry_id === "string" ? raw.timetable_entry_id : null,
    fires_at: typeof raw.fires_at === "string" ? raw.fires_at : null,
    course_code: typeof raw.course_code === "string" ? raw.course_code : null,
    course_title: typeof raw.course_title === "string" ? raw.course_title : null,
    class_starts_at:
      typeof raw.class_starts_at === "string" ? raw.class_starts_at : null,
    class_ends_at:
      typeof raw.class_ends_at === "string" ? raw.class_ends_at : null,
    venue: typeof raw.venue === "string" ? raw.venue : null,
    lecturer: typeof raw.lecturer === "string" ? raw.lecturer : null,
    reminder_minutes: Number.isFinite(Number(raw.reminder_minutes))
      ? Number(raw.reminder_minutes)
      : null,
  };
}
export function normalizeAlarms(value: unknown): Alarm[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(normalizeAlarm)
    .filter((alarm): alarm is Alarm => Boolean(alarm));
}
let queue: Promise<unknown> = Promise.resolve();
let toneJobs:Promise<void>=Promise.resolve();
let toneGeneration=0;
let alarmRevision=0;
export function alarmWriteRevision(){return alarmRevision;}
// No download belongs on the critical path to setting an alarm. The native
// service uses the phone's alarm tone until a custom recording is ready.
function warmAlarmTones(rows:Alarm[],current:()=>boolean) {
  const generation=++toneGeneration;
  toneJobs=toneJobs.catch(()=>undefined).then(async()=>{
    for(const item of rows) {
      if(!current() || generation!==toneGeneration || !nativeAlarms) return;
      if(item.enabled && item.sound.startsWith("media:") && item.sound_url) {
        await nativeAlarms.cacheAlarmSound(item.id,item.sound_url).catch(()=>undefined);
      }
    }
  });
}

export async function syncAlarms(
  alarms: Alarm[],
  requestPermission = false,
  requiredExactAlarmId?: string,
  current: () => boolean = () => true,
): Promise<boolean> {
  if (requestPermission || requiredExactAlarmId) alarmRevision++;
  const revision=alarmRevision;
  const valid=current;
  current=()=>valid() && revision===alarmRevision;
  alarms = prepareClassAlarms(await alarmsForPhone(normalizeAlarms(alarms)));
  const owner=currentDeviceCacheOwner();
  if(owner&&alarms.some(a=>a.timetable_entry_id)){
    const [mine,dates]=await Promise.all([readCache<ClassBreak[]>(breakKey(owner)),readCache<{events:CalendarDate[]}>("snapshot./v1/calendar")]);
    if(!current()||!isDeviceCacheOwner(owner))return false;
    const ranges=[...mine??[],...calendarBreaks(dates?.events??[])];
    alarms=alarms.map(alarm=>withBreaks(alarm,ranges));
  }
  try{if(!isOffline()){const runtime=await api<{policy:{alarms_enabled:boolean}}>("/v1/notifications/runtime",{timeoutMs:3000});if(runtime?.policy?.alarms_enabled===false)alarms=alarms.map(alarm=>({...alarm,enabled:false}));}}catch{/* Keep the last known local schedule available offline. */}
  if (!current()) return false;
  const exactTarget = requiredExactAlarmId ? alarms.find(alarm=>alarm.id===requiredExactAlarmId &&
    alarm.enabled && !alarm.days.length && alarm.fires_at && Date.parse(alarm.fires_at)>Date.now()) : undefined;
  if (requiredExactAlarmId && !exactTarget) return false;
  if (Platform.OS === "web") {
    const active = await syncWebAlarms(alarms, requestPermission);
    return !requiredExactAlarmId && active;
  }
  const operation = queue
    .catch(() => undefined)
    .then(async () => {
      if (!current()) return false;
      if (Platform.OS === "android" && !nativeAlarms)
        for (const sound of ["default", "silent"])
          for (const vibration of [true, false])
            await Notifications.setNotificationChannelAsync(
              `k1-${sound}-${vibration}`,
              {
                name: "Campus reminders",
                importance: Notifications.AndroidImportance.HIGH,
                sound: sound === "silent" ? null : "default",
                enableVibrate: vibration,
                vibrationPattern: vibration ? [0, 200, 100, 200] : [0],
              },
            );
      let permissions = await Notifications.getPermissionsAsync();
      if (!permissions.granted && requestPermission)
        permissions = await Notifications.requestPermissionsAsync();
      if (!current()) return false;
      if (nativeAlarms) {
        // A legacy bridge opens the full-screen settings panel if exact
        // access is already granted. Only an explicit Settings action may do that.
        if (requestPermission && permissions.granted && nativeAlarms.deviceAccess) {
          const access=await nativeAlarms.deviceAccess().catch(()=>undefined);
          if (access?.exact===false && current()) await nativeAlarms.requestExactPermission().catch(()=>false);
        }
        if (!current()) return false;
        const targeted = !!requiredExactAlarmId && !!nativeAlarms.syncWithReceipt;
        const nativeScheduled = targeted
          ? await nativeAlarms.syncWithReceipt!(JSON.stringify(alarms),requiredExactAlarmId!)
          : await nativeAlarms.sync(JSON.stringify(alarms));
        if (!current()) return false;
        warmAlarmTones(alarms,current);
        const nativeReady = targeted || await nativeAlarms.status().catch(()=>false);
        // A denied full-screen prompt is not a failed alarm registration.
        // The native bridge already sets an inexact wake-up if exact access
        // is missing. Installing a second Expo schedule can ring twice.
        if (nativeScheduled) {
          const old=await Notifications.getAllScheduledNotificationsAsync().catch(()=>[]);
          for (const item of old)
            if (item.identifier.startsWith("k1-alarm-") || item.identifier.startsWith("k1-snooze-"))
              await Notifications.cancelScheduledNotificationAsync(item.identifier).catch(()=>undefined);
        }
        return !!(nativeScheduled && nativeReady && permissions.granted && current() &&
          (!requiredExactAlarmId || (targeted && Date.parse(exactTarget?.fires_at ?? "")>Date.now())));
      }
      if (!permissions.granted || !current()) return false;
      await Notifications.setNotificationCategoryAsync("k1-alarm", [
        {
          identifier: "snooze",
          buttonTitle: "Snooze",
          options: { opensAppToForeground: true },
        },
        {
          identifier: "dismiss",
          buttonTitle: "Dismiss",
          options: { opensAppToForeground: true },
        },
      ]);
      await Notifications.setNotificationCategoryAsync("k1-class", [
        {identifier:"dismiss",buttonTitle:"Got it",options:{opensAppToForeground:false}},
      ]);
      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      const expected = new Map<string, { alarm: Alarm; day: number; date?:Date }>();
      for (const alarm of alarms.filter((a) => a.enabled)) {
        if(nativeAlarms && alarm.sound==="silent" && alarm.vibration)continue;
        if(alarm.days.length&&(alarm.holiday_ranges?.length||alarm.classSounds&&(alarm.muted_on||(alarm.pause_from&&alarm.pause_until)||Object.keys(alarm.classSounds).some(key=>key.length===10)))){
          const campusNow=new Date(Date.now()+3600000),[hour,minute]=alarm.time.split(':').map(Number);
          for(let offset=0;offset<56;offset++){
            const date=new Date(Date.UTC(campusNow.getUTCFullYear(),campusNow.getUTCMonth(),campusNow.getUTCDate()+offset,hour!-1,minute!));
            const localDay=new Date(date.getTime()+3600000),key=localDay.toISOString().slice(0,10);
            const inExamPeriod=Boolean(alarm.pause_from&&alarm.pause_until&&key>=alarm.pause_from&&key<=alarm.pause_until);
            if(date.getTime()<=Date.now()||!alarm.days.includes(localDay.getUTCDay())||inExamPeriod||classHoliday(alarm,key)||key===alarm.muted_on)continue;
            expected.set(`k1-alarm-${alarm.id}-${key}`,{alarm,day:-1,date});
          }
          continue;
        }
        if(!alarm.days.length && alarm.fires_at && Number.isFinite(Date.parse(alarm.fires_at))){
          const day=campusDateKey(Date.parse(alarm.fires_at));
          if(day===alarm.muted_on || classHoliday(alarm,day)) continue;
        }
        for (const day of alarm.days.length
          ? alarm.days
          : alarm.fires_at && Date.parse(alarm.fires_at) > Date.now()
            ? [-1]
            : [])
          expected.set(`k1-alarm-${alarm.id}-${day}`, { alarm, day });
      }
      if (Platform.OS === "ios" && expected.size > 60) {
        const entries=[...expected.entries()].sort((a,b)=>(a[1].date?.getTime()??(a[1].alarm.fires_at?Date.parse(a[1].alarm.fires_at):0))-(b[1].date?.getTime()??(b[1].alarm.fires_at?Date.parse(b[1].alarm.fires_at):0)));
        expected.clear();for(const [key,value]of entries.slice(0,60))expected.set(key,value);
      }
      const signatures = new Map(scheduled.map(entry=>[entry.identifier,entry.content.data?.alarmSignature]));
      // Preserve unchanged reminders so a refresh cannot cancel an imminent alarm.
      const mutedIds=new Set(alarms.filter(alarm=>alarm.muted_on===campusDateKey()||classHoliday(alarm,campusDateKey())).map(alarm=>alarm.id));
      for (const entry of scheduled)
        if(entry.identifier.startsWith("k1-snooze-") && mutedIds.has(String(entry.content.data?.alarmId??"")))
          await Notifications.cancelScheduledNotificationAsync(entry.identifier);
      for (const entry of scheduled)
        if (entry.identifier.startsWith("k1-alarm-") && !expected.has(entry.identifier))
          await Notifications.cancelScheduledNotificationAsync(
            entry.identifier,
          );
      for (const [identifier, { alarm: original, day,date:occurrence }] of expected) {
        if (!current()) return false;
        const key = day === -1 ? campusDateKey(occurrence?.getTime() ?? Date.parse(original.fires_at!)) : undefined;
        const alarm = { ...original, sound: classSoundAt(original, day, key) };
        const category=alarmFollowupKind({timetableEntryId:alarm.timetable_entry_id,examId:alarm.exam_id,
          classStartsAt:alarm.class_starts_at,courseCode:alarm.course_code}) === "CLASS" ? "k1-class" : "k1-alarm";
        const signature=JSON.stringify([category,alarm.time,alarm.days,alarm.fires_at,alarm.pause_from,alarm.pause_until,alarm.muted_on,occurrence?.toISOString(),alarm.label,alarm.sound,alarm.vibration,alarm.snooze_minutes,new Date().getTimezoneOffset()]);
        if(signatures.get(identifier)===signature)continue;
        const notificationSound = alarm.sound === "silent" ? "silent" : "default";
        const [hour, minute] = alarm.time.split(":").map(Number);
        // Campus timetable hours are Africa/Lagos (UTC+1), even on a device set to another zone.
        const campusNow=new Date(Date.now()+3600000);
        const date=new Date(Date.UTC(campusNow.getUTCFullYear(),campusNow.getUTCMonth(),campusNow.getUTCDate()+((day-campusNow.getUTCDay()+7)%7),hour!-1,minute!));
        await Notifications.scheduleNotificationAsync({
          identifier,
          content: {
            title: alarm.timetable_entry_id ? alarm.course_code || alarm.label : alarm.label,
            body: alarm.exam_id ? `First exam in ${alarm.exam_lead_minutes??15} minutes${alarm.venue?' · '+alarm.venue:''}` : alarm.timetable_entry_id
              ? [
                  `Class in ${alarm.reminder_minutes ?? 15} minutes`,
                  alarm.class_starts_at ? `starts ${alarm.class_starts_at}` : null,
                  alarm.venue || null,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : "Time for your reminder",
            sound: notificationSound === "default" ? "default" : false,
            categoryIdentifier: category,
            data: {
              alarmId: alarm.id,
              examId:alarm.exam_id??undefined,
              timetableEntryId:alarm.timetable_entry_id??undefined,
              alarmTime: alarm.time,
              snoozeMinutes: alarm.snooze_minutes,
              alarmSignature: signature,
              label: alarm.label,
              path: `/alarm-ring?alarmId=${alarm.id}`,
              sound: alarm.sound,
              vibration: alarm.vibration,
              courseCode: alarm.course_code ?? undefined,
              classTitle: alarm.course_title ?? undefined,
              classStartsAt: alarm.class_starts_at ?? undefined,
              classEndsAt: alarm.class_ends_at ?? undefined,
              venue: alarm.venue ?? undefined,
              lecturer: alarm.lecturer ?? undefined,
              leadMinutes: alarm.reminder_minutes ?? undefined,
            },
          },
          trigger:
            day === -1
              ? {
                  type: Notifications.SchedulableTriggerInputTypes.DATE,
                  date: occurrence??new Date(alarm.fires_at!),
                  channelId: `k1-${notificationSound}-${alarm.vibration}`,
                }
              : {
                  type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
                  weekday: date.getDay() + 1,
                  hour: date.getHours(),
                  minute: date.getMinutes(),
                  channelId: `k1-${notificationSound}-${alarm.vibration}`,
                },
        });
      }
      if (requiredExactAlarmId) {
        if (Platform.OS === "android") return false; // Expo fallback is not an exact Android alarm.
        const verified = await Notifications.getAllScheduledNotificationsAsync();
        return verified.some(item=>item.identifier===`k1-alarm-${requiredExactAlarmId}--1`);
      }
      return true;
    });
  queue = operation;
  return operation;
}
export async function clearScheduledAlarms() {
  toneGeneration++; alarmRevision++;
  const operation=queue.catch(()=>undefined).then(async()=>{
    if (Platform.OS === "web") { stopWebAlarms(); return; }
    if (nativeAlarms) { const active=await nativeAlarms.active(); if(active)await nativeAlarms.dismiss(JSON.parse(active).id); await nativeAlarms.sync("[]"); }
    for (const n of await Notifications.getAllScheduledNotificationsAsync())
      if (
        n.identifier.startsWith("k1-alarm-") ||
        n.identifier.startsWith("k1-snooze-")
      )
        await Notifications.cancelScheduledNotificationAsync(n.identifier);
  });
  queue=operation;
  await operation;
}
export async function snoozeNotification(original: Pick<Notifications.NotificationContent,"title"|"body"|"data"|"sound">) {
  const raw = Number(original.data?.snoozeMinutes);
  await Notifications.scheduleNotificationAsync({
    identifier: `k1-snooze-${String(original.data?.alarmId ?? Date.now())}`,
    content: {title: original.title ?? "Reminder",body: original.body ?? "",data: original.data ?? {},sound: original.sound ? "default" : false,categoryIdentifier: "k1-alarm"},
    trigger: {type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,seconds: Math.max(1, Math.min(30, raw || 5)) * 60,repeats: false,channelId: original.sound ? "k1-default-true" : "k1-silent-true"},
  });
}
export function listenForSnooze() {
  if (Platform.OS === "web") return () => {};
  // Expo only supports one global presentation handler. Keep it mounted even
  // before the session restores and preserve silent reminders.
  Notifications.setNotificationHandler({handleNotification: async n => ({
    ...(readingConversation(String(notificationData(n.request.content.data??{}).path??"").match(/^\/conversation\?id=([^&]+)/)?.[1])
      ? {shouldPlaySound:false,shouldSetBadge:false,shouldShowList:false,shouldShowBanner:false,shouldShowAlert:false}
      : notificationBehavior(n.request.content)),
    priority: Notifications.AndroidNotificationPriority.HIGH,
  })});
  let disposed=false;
  const handled=new Set<string>();
  const respond=async(r:Notifications.NotificationResponse)=>{
    if (!isAlarmCategory(r.notification.request.content.categoryIdentifier)) return;
    const key=r.notification.request.identifier+":"+r.notification.date+":"+r.actionIdentifier;
    if(handled.has(key)||disposed)return;handled.add(key);
    const original=r.notification.request.content;
    function clearCurrentTap() {
      const current = Notifications.getLastNotificationResponse();
      if (current?.notification.request.identifier === r.notification.request.identifier &&
          current.actionIdentifier === r.actionIdentifier && current.notification.date === r.notification.date) {
        Notifications.clearLastNotificationResponse();
      }
    }
    await Notifications.dismissNotificationAsync(r.notification.request.identifier);
    if(r.actionIdentifier==='snooze'){await snoozeNotification(original);clearCurrentTap();return;}
    if(r.actionIdentifier==='dismiss'){
      clearCurrentTap();
      return;
    }
    router.push({pathname:'/alarm-ring',params:{
      alarmId:String(original.data?.alarmId??''),
      examId:typeof original.data?.examId==='string'?original.data.examId:undefined,
      timetableEntryId:typeof original.data?.timetableEntryId==='string'?original.data.timetableEntryId:undefined,
      alarmTime:typeof original.data?.alarmTime==='string'?original.data.alarmTime:undefined,
      label:String(original.data?.label??original.title??'Alarm'),
      snooze:String(original.data?.snoozeMinutes??5),
      notificationId:r.notification.request.identifier,
      courseCode:typeof original.data?.courseCode==='string'?original.data.courseCode:undefined,
      classTitle:typeof original.data?.classTitle==='string'?original.data.classTitle:undefined,
      classStartsAt:typeof original.data?.classStartsAt==='string'?original.data.classStartsAt:undefined,
      classEndsAt:typeof original.data?.classEndsAt==='string'?original.data.classEndsAt:undefined,
      venue:typeof original.data?.venue==='string'?original.data.venue:undefined,
      lecturer:typeof original.data?.lecturer==='string'?original.data.lecturer:undefined,
      leadMinutes:String(original.data?.leadMinutes??15),
    }});
    clearCurrentTap();
  };
  const response=Notifications.addNotificationResponseReceivedListener(r=>{void respond(r).catch(()=>undefined);});
  const initial = Notifications.getLastNotificationResponse();
  if (initial) void respond(initial).catch(() => undefined);
  return()=>{disposed=true;response.remove();};
}
