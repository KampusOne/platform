import {useReducedMotionPreference} from "@/src/components/visual-system";
import {markTimetableChanged} from "@/src/lib/alarm-refresh";
import {TypingBubble,KiraSwitch,Bloom,Welcome,Reveal,useInk,WorkStatus,HistoryCover} from '@/src/components/kira-design';
import { useActiveScreen } from "@/src/lib/use-active-screen";
import { KeyboardScrollView as ScrollView } from '@/src/components/keyboard-viewport';
import { KeyboardModal as Modal } from '@/src/components/keyboard-viewport';
import { reachedLimit, resetLabel, usageSummary, type KiraUsage } from "@/src/lib/kira-allowances";
import { currentPlan, planCards, type SubscriptionAccess } from "@/src/lib/plan-cards";
import {sharedLink} from '@/src/lib/shared-links';
import {shareContent} from '@/src/lib/share-content';
import * as Clipboard from "expo-clipboard";
import { Narration } from "@/src/components/kira-narration";
import { browserSpeaks } from "@/src/lib/browser-speech";
import { KiraVoiceInput } from "@/src/components/kira-voice-input";
import { KiraLiveAnswer } from "@/src/components/kira-live-answer";
import { KiraMemory } from "@/src/components/kira-memory";
import { createLiveFeed } from "@/src/lib/live-answer";
import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import { Image, KeyboardAvoidingView, Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons, Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { randomUUID } from "expo-crypto";
import { router, useLocalSearchParams,useFocusEffect } from "expo-router";
import { useAuth } from "@/src/auth/auth-context";
import { useAppearance } from "@/src/lib/appearance";
import { api, ApiError, clearApiCache } from "@/src/lib/api";
import { readCache, writeCache } from "@/src/lib/device-cache";
import { cacheScopeForUser } from "@/src/lib/request-policy";
import { useOwnedDraftRestore } from '@/src/lib/use-owned-draft-restore';
import { useOwnedDraftSave } from '@/src/lib/use-owned-draft-save';
import { restoreKiraDraft, retainedKiraAttachment } from '@/src/lib/form-drafts';
import { DraftRecovery } from '@/src/components/draft-recovery';
import { pickAttachment, uploadAttachment, type StagedAttachment } from "@/src/lib/uploads";
import { useImportProgress } from "@/src/components/import-progress";
import { AttachmentPreview } from "@/src/components/attachment-preview";
import { StudyAnswer } from "@/src/components/study-answer";
import { AIEdgeGlow } from "@/src/components/ai-edge-glow";
import { SkeletonBlock } from "@/src/components/skeleton";
import { useToast } from "@/src/components/toast";
import { syncAlarms, type Alarm } from "@/src/lib/alarms";
import { isConnectionProblem, keepAlarm } from "@/src/lib/offline-alarms";
import { quickReminder, isAlarmConfirmation, saveReminder, type QuickReminder } from "@/src/lib/kira-reminder";
import { issueKiraPlayback, kiraPlayIntent } from "@/src/lib/kira-play-intent";
import { hasClassContext, quietAlarm, alarmReceipt, explicitAlarm, currentClass, isCurrentClassRequest, noteFromAnswer, noteRequest, noteSource } from "@/src/lib/kira-personal-actions";
import { notebookStore } from "@/src/lib/notebook-store";
import { requestKiraResult } from "@/src/lib/kira-request";

type Mode="study"|"summary"|"explanation"|"notes"|"quiz";
type Tier="standard"|"pro";
type Card={id:string;kind:"product"|"vendor"|"tutor"|"material"|"video"|"event"|"community"|"room";title:string;subtitle:string;path:string;thumbnail?:string;description?:string;source?:string};
type ActionState={id:string;confirmed?:boolean;undone?:boolean};
type Action=
  | (ActionState&{type:"timetable";entry:{title:string;courseCode?:string;venue?:string;dayOfWeek:number;date?:string;startsAt:string;endsAt:string};operation?:"update";entryId?:string})
  | (ActionState&{type:"alarm";alarm:{label:string;time:string;days:number[];firesAt?:string|null;sound:"default"|"silent";vibration:boolean;snoozeMinutes:number}})
  | (ActionState&{type:"calendar";event:{title:string;startsOn:string;endsOn:string;semester?:string}});
type Turn={live?:boolean;threadId?:string;personal?:"alarm"|"note"|"class"|"balance"; notebookId?:string; quick?:QuickReminder;existingAlarm?:boolean;feedback?:{rating:"like"|"dislike"}|null;requestId:string;text:string;prompt?:string;fileName?:string;fileType?:string;mediaId?:string;file?:StagedAttachment;mode?:Mode;cards?:Card[];actions?:Action[]};
type Draft={prompt:string;mode:Mode;tier:Tier;attachment?:StagedAttachment;replyTo?:string;pending?:boolean;key:string};
type Status=KiraUsage & {
  plans?:unknown;studyNotice?:string;
  credits?:undefined|{weeklyLimit:number;dailyLimit:number;weeklyRemaining:number;dailyRemaining:number};
  memoryControls?:boolean;contextVersion?:number;narrationEnabled?:boolean;voiceEnabled?:boolean;voicePreview?:boolean;enabled:boolean;
  capabilities:{text:boolean;images:boolean;documents:boolean};
  voice?:{maxSeconds:number;standardMaxSeconds?:number;proMaxSeconds?:number;longFormReady?:boolean};
  subscription:SubscriptionAccess;
};
type SavedWork={id:string;title:string;summary:string;count:number;mode:Mode;created_at:string};
const days=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];


function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}
function finite(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
function nullableFinite(value: unknown, fallback: number | null = null) {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
function normalizeStatus(value: unknown): Status | undefined {
  const raw = recordOf(value);
  if (!raw || typeof raw.enabled !== "boolean" || (raw.tier !== "standard" && raw.tier !== "pro")) return undefined;
  const capabilities = recordOf(raw.capabilities);
  const voice = recordOf(raw.voice);
  const ask = recordOf(raw.askSession);
  const study = recordOf(raw.study);
  const imports=recordOf(raw.imports);
  const subscription = recordOf(raw.subscription);
  return {
    enabled: raw.enabled === true,
    credits:recordOf(raw.credits) && ["weeklyLimit","dailyLimit","weeklyRemaining","dailyRemaining"].every(k=>Number.isSafeInteger(recordOf(raw.credits)?.[k])) ? raw.credits as Status["credits"] : undefined,
    voiceEnabled: raw.voiceEnabled === true,
    voicePreview: raw.voicePreview === true,
    memoryControls:raw.memoryControls===true,
    contextVersion: typeof raw.contextVersion==="number"?raw.contextVersion:1,
    narrationEnabled:raw.narrationEnabled===true,
    ...(raw.plans?{plans:raw.plans}:{}),
    ...(typeof raw.studyNotice==="string"&&raw.studyNotice.trim()?{studyNotice:raw.studyNotice.trim()}:{}),
    capabilities: {
      text: capabilities?.text === true,
      images: capabilities?.images === true,
      documents: capabilities?.documents === true,
    },
    tier: raw.tier === "pro" ? "pro" : "standard",
    ...(voice
      ? {
          voice: {
            maxSeconds: Math.max(1, finite(voice.maxSeconds, 60)),
            standardMaxSeconds: Math.max(1, finite(voice.standardMaxSeconds, 60)),
            proMaxSeconds: Math.max(1, finite(voice.proMaxSeconds, 300)),
            longFormReady: voice.longFormReady !== false,
          },
        }
      : {}),
    ...(ask
      ? {
          askSession: {
            windowMinutes: Math.max(1, finite(ask.windowMinutes, 15)),
            limit: nullableFinite(ask.limit),
            remaining: nullableFinite(ask.remaining),
            resetsAt: typeof ask.resetsAt === "string" ? ask.resetsAt : null,
          },
        }
      : {}),
    study: {
      limit: study?.remaining===null && recordOf(raw.benefits)?.studyLimit===null ? null : Math.max(0, finite(study?.limit, 0)),
      remaining: nullableFinite(study?.remaining),
      resetsAt: typeof study?.resetsAt==="string" ? study.resetsAt : null,
    },
    ...(imports&&imports.available!==false?{imports:{
      limit:nullableFinite(imports.limit),
      remaining:nullableFinite(imports.remaining),
      resetsAt:typeof imports.resetsAt==="string"?imports.resetsAt:null,
    }}:{}),
    subscription: {
      currentTier:raw.tier==="pro"?"pro":"standard",
      complimentary:subscription?.complimentary===true||raw.complimentary===true,
      currentPeriodEnd:typeof subscription?.currentPeriodEnd==="string"?subscription.currentPeriodEnd:null,
      ...(subscription?.paidTier===null||subscription?.paidTier==="standard"||subscription?.paidTier==="pro"?{paidTier:subscription.paidTier}:{}),
    },
  };
}
function normalizeCards(value: unknown): Card[] {
  if (!Array.isArray(value)) return [];
  const output: Card[] = [];
  for (const item of value) {
    const raw = recordOf(item);
    if (!raw || typeof raw.id !== "string") continue;
    if (!["product", "vendor", "tutor", "material", "video", "event", "community", "room"].includes(String(raw.kind))) continue;
    output.push({
      id: raw.id,
      kind: raw.kind as Card["kind"],
      title: typeof raw.title === "string" ? raw.title : "KampusOne",
      subtitle: typeof raw.subtitle === "string" ? raw.subtitle : "",
      path: typeof raw.path === "string" ? raw.path : "",
      ...(typeof raw.thumbnail === "string" ? { thumbnail: raw.thumbnail } : {}),
      ...(typeof raw.description === "string" ? { description: raw.description } : {}),
      ...(typeof raw.source === "string" ? { source: raw.source } : {}),
    });
  }
  return output;
}
function normalizeActions(value: unknown): Action[] {
  if (!Array.isArray(value)) return [];
  const output: Action[] = [];
  for (const item of value) {
    const raw = recordOf(item);
    if (!raw || typeof raw.id !== "string") continue;
    const state = {
      id: raw.id,
      ...(raw.confirmed === true ? { confirmed: true } : {}),
      ...(raw.undone === true ? { undone: true } : {}),
    };
    if (raw.type === "alarm") {
      const alarm = recordOf(raw.alarm);
      if (!alarm) continue;
      const alarmDays = Array.isArray(alarm.days)
        ? alarm.days
            .map(Number)
            .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
        : [];
      output.push({
        ...state,
        type: "alarm",
        alarm: {
          label: typeof alarm.label === "string" ? alarm.label : "Alarm",
          time: typeof alarm.time === "string" ? alarm.time : "08:00",
          days: Array.from(new Set(alarmDays)),
          ...(typeof alarm.firesAt === "string" || alarm.firesAt === null
            ? { firesAt: alarm.firesAt as string | null }
            : {}),
          sound: alarm.sound === "silent" ? "silent" : "default",
          vibration: alarm.vibration !== false,
          snoozeMinutes: Math.max(1, Math.min(30, finite(alarm.snoozeMinutes, 5))),
        },
      });
      continue;
    }
    if (raw.type === "timetable") {
      const entry = recordOf(raw.entry);
      if (!entry || typeof entry.title !== "string") continue;
      output.push({
        ...state,
        type: "timetable",
        entry: {
          title: entry.title,
          ...(typeof entry.courseCode === "string" ? { courseCode: entry.courseCode } : {}),
          ...(typeof entry.venue === "string" ? { venue: entry.venue } : {}),
          dayOfWeek: Math.max(0, Math.min(6, Math.trunc(finite(entry.dayOfWeek, 1)))),
          ...(typeof entry.date === "string" ? { date: entry.date } : {}),
          startsAt: typeof entry.startsAt === "string" ? entry.startsAt : "09:00",
          endsAt: typeof entry.endsAt === "string" ? entry.endsAt : "10:00",
        },
        ...(raw.operation === "update" ? { operation: "update" as const } : {}),
        ...(typeof raw.entryId === "string" ? { entryId: raw.entryId } : {}),
      });
      continue;
    }
    if (raw.type === "calendar") {
      const event = recordOf(raw.event);
      if (!event || typeof event.title !== "string") continue;
      output.push({
        ...state,
        type: "calendar",
        event: {
          title: event.title,
          startsOn: typeof event.startsOn === "string" ? event.startsOn : "",
          endsOn: typeof event.endsOn === "string" ? event.endsOn : "",
          ...(typeof event.semester === "string" ? { semester: event.semester } : {}),
        },
      });
    }
  }
  return output;
}
function normalizeTurn(value: unknown, fallbackId?: string): Turn | null {
  const raw = recordOf(value);
  if (!raw) return null;
  const requestId =
    typeof raw.requestId === "string" && raw.requestId
      ? raw.requestId
      : fallbackId;
  if (!requestId) return null;
  const feedback = recordOf(raw.feedback);
  const rating =
    feedback?.rating === "like" || feedback?.rating === "dislike"
      ? feedback.rating
      : null;
  return {
    requestId,
    ...(typeof raw.threadId==="string"?{threadId:raw.threadId}:{}),
    text: typeof raw.text === "string" ? raw.text : "",
    ...(typeof raw.prompt === "string" ? { prompt: raw.prompt } : {}),
    ...(typeof raw.fileName === "string" ? { fileName: raw.fileName } : {}),
    ...(typeof raw.fileType === "string" ? { fileType: raw.fileType } : {}),
    ...(typeof raw.mediaId === "string" ? { mediaId: raw.mediaId } : {}),
    ...(raw.mode === "study" || raw.mode === "summary" || raw.mode === "explanation" || raw.mode === "notes" || raw.mode === "quiz"
      ? { mode: raw.mode }
      : {}),
    cards: normalizeCards(raw.cards),
    actions: normalizeActions(raw.actions),
    feedback: rating ? { rating } : null,
  };
}
function normalizeSavedWork(value: unknown): SavedWork[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const raw = recordOf(item);
    if (!raw || typeof raw.id !== "string") return [];
    return [{
      id: raw.id,
      summary: typeof raw.summary==="string"?raw.summary:"",count:Math.max(1,finite(raw.turn_count,1)),
      title: typeof raw.title === "string" && raw.title.trim() ? raw.title : "Saved conversation",
      mode: raw.mode === "summary" || raw.mode === "explanation" || raw.mode === "notes" || raw.mode === "quiz" ? raw.mode : "study",
      created_at: typeof raw.created_at === "string" ? raw.created_at : "",
    } satisfies SavedWork];
  });
}

export default function StudentAI() {
  const {user}=useAuth();
  return <AccountAI key={(user?cacheScopeForUser(user):'signed-out')} />;
}
function AccountAI() {
  const {paper,clay,ink}=useInk()
  const editor=useRef<TextInput>(null)
  const activeScreen=useActiveScreen();
  const {mode:initial,history:openHistoryParam,question:initialQuestion}=useLocalSearchParams<{mode?:string;history?:string;question?:string}>();
  const {user,profile}=useAuth();const {theme}=useAppearance();const toast=useToast();
  const [workspace,setWorkspace]=useState<"ask"|"study">(initial && initial!=="chat"?"study":"ask");
  const [mode,setMode]=useState<Mode>(initial==="quiz"?"quiz":initial==="explanation"?"explanation":initial==="notes"?"notes":initial==="summary"?"summary":"study");
  const [tier,setTier]=useState<Tier>("standard");
  const [cachedTier,setCachedTier]=useState("");
  useEffect(()=>{
    let alive=true;
    if(user?.id)void readCache<string>("kira-plans."+user.id+".badge").then(badge=>{
      if(alive && (badge==="Pro"||badge==="Standard"))setCachedTier(badge);
    }).catch(()=>undefined);
    return ()=>{alive=false;};
  },[user?.id]);
  const [composerHeight,resizeComposer]=useState(43);
  const [prompt,setPrompt]=useState("");const [attachment,setAttachment]=useState<StagedAttachment>();
  const [reading,setReading]=useState("");
  const [turns,setTurns]=useState<Turn[]>([]);const [replyTo,setReplyTo]=useState<string>();
  const [pending,setPending]=useState<{prompt:string;file?:StagedAttachment}>();
  const [screenFocused,setScreenFocused]=useState(true);
  const [waitingStarted,setWaitingStarted]=useState(0);
  const [waitingSeconds,setWaitingSeconds]=useState(0);
  const {stage:documentStage,setStage:setDocumentStage}=useImportProgress();
  const [uploadFraction,setUploadFraction]=useState(0);
  const [documentName,setDocumentName]=useState<string>();
  useEffect(()=>{if(documentStage!=="completed")return; const timer=setTimeout(()=>setDocumentStage(null),1900);return ()=>clearTimeout(timer)},[documentStage]);
  const [requestStage,setRequestStage]=useState<"uploading"|"waiting"|"recovering">("waiting");
  const [busy,setBusy]=useState(false);const [uploading,setUploading]=useState(false);const [voiceActive,setVoiceActive]=useState(false);const [voiceRecording,setVoiceRecording]=useState(false);
  const [error,setError]=useState("");const [status,setStatus]=useState<Status>();
  const [limit,setLimit]=useState<{message:string;resetsAt?:string;upgrade?:boolean;reason?:string}>();
  const [now,setNow]=useState(Date.now());
  const statusRequest=useRef(0);
  const [statusMisses,setStatusMisses]=useState(0);
  const [sheet,setSheet]=useState<"history"|"plans"|"info"|"memory"|null>(null);
  // The panel keeps its page while it closes, so it does not turn into another one on the way out.
  const lastSheet=useRef(sheet);if(sheet)lastSheet.current=sheet;const page=sheet??lastSheet.current;
  const [history,setHistory]=useState<SavedWork[]>([]);
  const [historyBusy,setHistoryBusy]=useState(false);const [historyError,setHistoryError]=useState("");const [search,setSearch]=useState("");
  const [older,setOlder]=useState<string>();
  const [nextOffset,setNextOffset]=useState<number|null>(null);const [historyQuery,setHistoryQuery]=useState("");
  const [deleteId,setDeleteId]=useState<string>();const [confirming,setConfirming]=useState<string>();
  const [preview,setPreview]=useState<{uri:string;name:string}>();
  const [personalWait,setPersonalWait]=useState(false);
  const tierChosen=useRef(false);
  const confirmationLock = useRef(false);
  const alarmAttempts = useRef(new Set<string>());
  const followChat=useRef(true), reducedMotion=useReducedMotionPreference();
  // Where the newest question starts. A long answer is read from there, not from its last line.
  const questionTop=useRef<number|undefined>(undefined);
  const [feed]=useState(()=>createLiveFeed());
  const key=useRef(randomUUID()),lock=useRef(false),scroll=useRef<ScrollView>(null);
  const alarmClarification=useRef<{prompt:string;expires:number}|undefined>(undefined);
  const owner=useRef(user?.id);owner.current=user?.id;
  const generation=useRef(0),alive=useRef(true),draftOwner=useRef<string | undefined>(undefined),explicitThread=useRef<{id:string;mode:Mode;turns:Turn[];nextBefore?:string|undefined}|undefined>(undefined);
  const requestedHistory=useRef(false),transfer=useRef<AbortController|null>(null);
  const pendingIntent=useRef<{key:string;replyTo?:string}|null>(null);
  const text={color:theme.text,fontFamily:theme.font.body,fontSize:15,lineHeight:24};
  const muted={color:theme.textMuted,fontFamily:theme.font.body,fontSize:12,lineHeight:18};
  // Keep the AI composer border clean on Expo web; focus remains available to assistive technology.
  // Release marker: AI polish verified 2026-09-24.
  // Vercel production redeploy trigger: 2026-09-25.
  const webInputStyle=Platform.OS==='web'?({outlineStyle:'none',outlineWidth:0,outlineColor:'transparent',boxShadow:'none',WebkitTapHighlightColor:'transparent',fieldSizing:'content'} as any):undefined;
  const storageKey=`ai-workspace-v3.${user?.id}.${workspace}`;
  const valid=()=>alive.current;
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++;transfer.current?.abort();};},[]);
  const loadStatus=useCallback(async()=>{
    const account=owner.current,request=++statusRequest.current;
    if(!account)return;
    const isLatest=()=>valid()&&owner.current===account&&request===statusRequest.current;
    try{
      const result=normalizeStatus(await api<Status>("/v1/ai/status",{cache:"no-store",timeoutMs:10000}));
      if(!isLatest())return;
      if(!result)throw Error("Missing plan details");
      setNow(Date.now());
      setStatusMisses(0);
      setStatus(result);
      if(user?.id){
        const paid=currentPlan(result.subscription,Date.now());
        void writeCache("kira-plans."+user.id+".badge",paid==="pro"?"Pro":paid==="standard"?"Standard":"",300000).catch(()=>undefined);
      }
      if(!tierChosen.current||result.tier!=="pro")setTier(result.tier);
      setLimit(previous=>{
        if(!previous)return;
        if(previous.reason==="AI_STUDY_LIMIT"||previous.reason==="AI_STUDY_MONTH_LIMIT"){
          if(result.study.remaining!==0)return;
        }
        if(previous.reason==="IMPORT_WEEK_LIMIT"&&result.imports&&result.imports.remaining!==0)return;
        return previous;
      });
    }catch{
      if(isLatest())setStatusMisses(n=>n+1);
    }
  },[]);
  useFocusEffect(useCallback(()=>{setScreenFocused(true);return()=>setScreenFocused(false);},[]));
  useEffect(()=>{
    if(!activeScreen)return;
    void loadStatus();
    return ()=>{statusRequest.current++;};
  },[activeScreen,user?.id,workspace,loadStatus]);
  useEffect(()=>{
    if(!activeScreen||!statusMisses)return;
    const timer=setTimeout(()=>void loadStatus(),Math.min(60000,5000*2**Math.min(statusMisses-1,4)));
    return ()=>clearTimeout(timer);
  },[activeScreen,statusMisses,loadStatus]);
  useEffect(()=>{if(!busy){setWaitingSeconds(0);return;}if(!activeScreen)return;setWaitingSeconds(Math.floor((Date.now()-waitingStarted)/1000));const timer=setInterval(()=>setWaitingSeconds(Math.floor((Date.now()-waitingStarted)/1000)),1000);return()=>clearInterval(timer);},[busy,waitingStarted,activeScreen]);
  const restoreThread=useCallback(async(id:string,version:number,before?:string)=>{
    const result=await api<{turns:Turn[];nextBefore?:string}>(`/v1/ai/thread/${id}${before?"?before="+encodeURIComponent(before):""}`,{cache:"no-store"});
    const safeTurns=(Array.isArray(result?.turns)?result.turns:[])
      .map(turn=>normalizeTurn(turn))
      .filter((turn):turn is Turn=>Boolean(turn));
    if(valid() && version===generation.current){
      questionTop.current=undefined;followChat.current=!before;
      setOlder(typeof result?.nextBefore==="string"?result.nextBefore:undefined);
      setTurns(existing=>before?[...safeTurns.filter(t=>!existing.some(e=>e.requestId===t.requestId)),...existing]:safeTurns);
    }
    return {turns:safeTurns,nextBefore:typeof result?.nextBefore==="string"?result.nextBefore:undefined};
  },[]);
  useEffect(()=>{
    generation.current++;const account=user?.id;draftOwner.current=account;
    transfer.current?.abort();
    alarmAttempts.current.clear();
    alarmClarification.current=undefined;
    confirmationLock.current=false;
    setConfirming(undefined);
    pendingIntent.current=null;
    setHistory([]);setSheet(null);setPreview(undefined);setDeleteId(undefined);setHistoryError("");setSearch("");setNextOffset(null);setDocumentName(undefined);setDocumentStage(null);setHistoryBusy(false);setOlder(undefined);questionTop.current=undefined;feed.clear();setTurns([]);setPrompt("");setAttachment(undefined);setReplyTo(undefined);setPending(undefined);setError("");setLimit(undefined);setBusy(false);setVoiceActive(false);setVoiceRecording(false);lock.current=false;key.current=randomUUID();tierChosen.current=false;setTier("standard");
    setMode(workspace==='ask'?'study':initial==='quiz'?'quiz':initial==='explanation'?'explanation':initial==='notes'?'notes':'summary');
    // The history picker already checked and loaded this session. Switching
    // workspaces must not fetch the same private conversation a second time.
    const requestedThread=explicitThread.current;
    explicitThread.current=undefined;
    requestedHistory.current=Boolean(requestedThread);
    if(account && requestedThread){
      setMode(requestedThread.mode);
      setTurns(requestedThread.turns);
      setOlder(requestedThread.nextBefore);
      setReplyTo(requestedThread.id);
    }
  },[user?.id,workspace,storageKey]);
  const restored=useOwnedDraftRestore<unknown>(storageKey,value=>{
    const draft=value===null?null:restoreKiraDraft(value);
    setPrompt(draft?.prompt??(typeof initialQuestion==="string"?initialQuestion.slice(0,20000):""));
    setAttachment(draft?.attachment);
    if(!requestedHistory.current){
      if(draft)setMode(draft.pending?draft.mode:workspace==='ask'?'study':draft.mode==='quiz'?'quiz':draft.mode==='explanation'?'explanation':draft.mode==='notes'?'notes':'summary');
      // Only a prepared manual retry retains its original thread context; cached plans grant no access.
      setReplyTo(draft?.pending?draft.replyTo:undefined);key.current=draft?.key??randomUUID();
      pendingIntent.current=draft?.pending?{key:key.current,...(draft.replyTo?{replyTo:draft.replyTo}:{})}:null;
    }
  },Boolean(user?.id));
  const loaded=restored.ready&&draftOwner.current===user?.id;
  const currentDraft=(value=prompt,file=attachment,requestId=key.current):Draft=>({prompt:value,mode,tier,...(file?{attachment:retainedKiraAttachment(file)!}:{}),key:requestId,...(pendingIntent.current?.key===requestId?{pending:true,...(pendingIntent.current.replyTo?{replyTo:pendingIntent.current.replyTo}:{})}:{})});
  const draftSave=useOwnedDraftSave(storageKey,currentDraft(),loaded&&!busy);
  // An existing request may have consumed the last allowance. Its replay
  // must stay available so the user can recover a lost acknowledgement.
  const retrying=pendingIntent.current?.key===key.current;
  const quota=retrying?undefined:reachedLimit(status,mode==="study",!!attachment,now);
  const relevantLimit=limit?.reason==="IMPORT_WEEK_LIMIT"&&!attachment?undefined:limit;
  const reached=quota??relevantLimit;
  // Pilot builds can reach the existing student alarm service even while
  // the cloud assistant still lacks regional clock support.
  const asksBalance=(raw:string)=>/^(?:(?:kira[, ]+)?(?:how (?:many|much) (?:kira )?(?:tokens?|credits?) (?:do i (?:still )?have(?: left)?|(?:are |is )?(?:left|remaining))|(?:check|show(?: me)?|what is|what['’]s) my (?:remaining )?(?:kira )?(?:tokens?|credits?)(?: balance)?))[?.! ]*$/i.test(raw.trim().replace(/\s+/g," "));
  const directAlarm = workspace==="ask" && !attachment && !retrying && ((status?.contextVersion??1)<2 || !!reached);
  const timetableContext = hasClassContext(turns.at(-1));
  const personalBypass = !attachment && !retrying &&
    (asksBalance(prompt) || isCurrentClassRequest(prompt,timetableContext) || noteRequest(prompt) || !!explicitAlarm(prompt, Date.now(), deviceTimeZone(), alarmFollowUp()));
  const bypassModel = !!reached && !attachment && (
    personalBypass || (!retrying && !!kiraPlayIntent(prompt, turns.at(-1)?.cards ?? [])) ||
    (directAlarm && !!quickReminder(prompt)) ||
    (!!turns.at(-1)?.actions?.some(a => a.type==="alarm" && !a.undone && !a.confirmed) && isAlarmConfirmation(prompt))
  );
  const reset=reached?.resetsAt??relevantLimit?.resetsAt;
  const studyNotice=status?.studyNotice??"Study answers can take 1 to 5 minutes while Kira reads and checks your material.";
  const planName=status?planCards(status.plans).find(p=>p.id===currentPlan(status.subscription,now))?.name:undefined;
  useEffect(()=>{
    if(!activeScreen)return;
    const deadline=Date.parse(reset||"");
    const due=Number.isFinite(deadline)?deadline-Date.now()+300:reached?60000:undefined;
    if(due===undefined)return;
    const timer=setTimeout(()=>{
      setNow(Date.now());
      if(Number.isFinite(deadline)&&Date.now()>=deadline)setLimit(undefined);
      void loadStatus();
    },Math.max(1000,Math.min(due,2147483647)));
    return ()=>clearTimeout(timer);
  },[activeScreen,reset,!!reached,loadStatus,now]);
  function changePrompt(value:string){if(!loaded||lock.current)return;draftSave.begin();setPrompt(value);key.current=randomUUID();setError("");}
  function newConversation(){if(lock.current||!loaded)return;alarmClarification.current=undefined;draftSave.begin();setDocumentStage(null);setDocumentName(undefined);followChat.current=true;setOlder(undefined);setTurns([]);setReplyTo(undefined);setPrompt("");setAttachment(undefined);setError("");key.current=randomUUID();}
  async function attach(){if(lock.current||!loaded)return;const version=generation.current;try{const file=await pickAttachment();if(file && valid()&&version===generation.current){draftSave.begin();setDocumentStage(null);setDocumentName(undefined);setAttachment(file);setError("");key.current=randomUUID();}}catch(e){if(valid()&&version===generation.current)setError(e instanceof Error?e.message:"This file could not be attached.");}}
  async function switchWorkspace(target:"ask"|"study"){if(lock.current||!loaded||target===workspace)return;lock.current=true;setBusy(true);const version=generation.current;try{await draftSave.persist(currentDraft());if(valid()&&version===generation.current)setWorkspace(target);}catch(e){if(valid()&&version===generation.current)setError(e instanceof Error?e.message:"Your draft could not be saved. Keep this workspace open.");}finally{if(valid()&&version===generation.current){lock.current=false;setBusy(false);}}}
  async function openFile(file:StagedAttachment){const version=generation.current;try{let uri=file.uri;if(!uri&&file.mediaId)uri=(await api<{url:string}>(`/v1/media/${file.mediaId}/access`,{method:"POST"})).url;if(!uri)throw new Error("Reattach this file to preview it.");if(!valid()||version!==generation.current)return;if((typeof file.type==="string"?file.type:"").startsWith('image/'))setPreview({uri,name:typeof file.name==="string"?file.name:"Attachment"});else if(uri.startsWith('file://')) { const sharing=await import('expo-sharing'); if(!await sharing.isAvailableAsync())throw new Error('No document viewer is available on this device.'); await sharing.shareAsync(uri,{mimeType:file.type,dialogTitle:'Open document'}); } else await Linking.openURL(uri);}catch(e){if(valid()&&version===generation.current)toast(e instanceof Error?e.message:"Could not open this file.","error");}}
  function alarmFollowUp(){const pending=alarmClarification.current;return pending && pending.expires>Date.now() ? pending.prompt : undefined;}
  function deviceTimeZone(){return Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos";}
  async function personalAction(outgoing:string) {
    if(attachment||retrying||!user)return false;
    const alarm=explicitAlarm(outgoing,Date.now(),deviceTimeZone(),alarmFollowUp());
    const isClass=isCurrentClassRequest(outgoing,timetableContext);
    const isNote=noteRequest(outgoing);
    if((alarm?.kind==="save" && alarm.alertMode==="vibrationOnly" && Platform.OS!=="android") || (!alarm && quietAlarm(outgoing) && /\b(?:set|send|add|remind|create)\b/i.test(outgoing))){
      setError(Platform.OS==="android" ? "No alarm was set. Try “Set a vibration alarm in ten minutes”." : "Vibration-only alarms need the Android app. No alarm was set.");
      return true;
    }
    if(!alarm && !isClass && !isNote && !asksBalance(outgoing)){alarmClarification.current=undefined;return false;}
    const version=generation.current, account=user.id, campus=user.universityId;
    const current=()=>valid()&&version===generation.current&&owner.current===account;
    const requestId=key.current;
    const finish=(personal:NonNullable<Turn["personal"]>,text:string,notebookId?:string)=>{
      if(!current())return;
      setTurns(rows=>[...rows,{requestId,prompt:outgoing,personal,text,...(notebookId?{notebookId}:{})}]);
      setPrompt("");setError("");key.current=randomUUID();draftSave.discard();
      void writeCache(storageKey,null).catch(()=>undefined);
      setDocumentStage(null);setDocumentName(undefined);
    };
    lock.current=true;setBusy(true);setWaitingStarted(Date.now());setRequestStage("waiting");setPersonalWait(true);setPrompt("");
    setPending({prompt:outgoing});
    try {
      if(asksBalance(outgoing)){
        alarmClarification.current=undefined;
        const data=normalizeStatus(await api<Status>("/v1/ai/status",{cache:"no-store",timeoutMs:10000}));
        if(!current())return true;
        if(!data)throw Error("I couldn’t verify your Kira balance. Please try again.");
        setStatus(data);
        const balance=data.credits;
        const summary=balance
          ? `You have ${balance.weeklyRemaining.toLocaleString()} of ${balance.weeklyLimit.toLocaleString()} tokens left this week. Your daily chat allowance has ${balance.dailyRemaining.toLocaleString()} of ${balance.dailyLimit.toLocaleString()} tokens left.`
          : usageSummary(data).join("\n");
        finish("balance",summary||"Your plan did not return a balance. Please try again.");
      } else if(alarm?.kind==="clarify"){
        alarmClarification.current={prompt:alarm.original,expires:Date.now()+5*60_000};
        finish("alarm",alarm.question);
      } else if(alarm?.kind==="save"){
        await draftSave.persist(currentDraft(outgoing,undefined,requestId));
        if(!current())return true;
        const sound=alarm.alertMode==="vibrationOnly"?"silent":"default";
        const fields={...alarm.alarm,days:[],enabled:true,sound:sound as Alarm["sound"],vibration:true,snoozeMinutes:5};
        let saved:{id:string};
        try{
          saved=await api<{id:string}>("/v1/learning/alarms",{
            method:"POST",timeoutMs:15000,
            body:JSON.stringify({...alarm.alarm,enabled:true,sound,vibration:true,snoozeMinutes:5,clientRequestId:requestId})
          });
        }catch(e){
          if(!isConnectionProblem(e)||!current())throw e;
          // The phone keeps the alarm and rings by itself. The account hears about it later, under the same request id.
          const kept=await keepAlarm(fields,requestId);
          const exact=await syncAlarms(kept.alarms,true,kept.id,current).catch(()=>false);
          if(!current())return true;
          alarmClarification.current=undefined;
          finish("alarm",alarmReceipt(exact,kept.alarms.find(a=>a.id===kept.id),Platform.OS,alarm.timeZone,true));
          return true;
        }
        if(!current())return true;
        alarmClarification.current=undefined;
        if(typeof saved?.id!=="string" || !saved.id)throw Error("I couldn't verify whether your alarm was saved. Check Alarms before trying again.");
        clearApiCache();
        const readings=await api<{alarms:Alarm[]}>("/v1/learning/alarms",{cache:"no-store",timeoutMs:12000}).catch(()=>null);
        if(!current())return true;
        const alarms=Array.isArray(readings?.alarms)?readings.alarms:[];
        const record=alarms.find(a=>a.id===saved.id && a.sound===(alarm.alertMode==="vibrationOnly"?"silent":"default") && a.vibration && a.enabled && !a.days.length && !!a.fires_at && Date.parse(a.fires_at)>Date.now());
        const exact=record ? await syncAlarms(alarms,true,record.id,current).catch(()=>false) : false;
        if(!current())return true;
        finish("alarm",alarmReceipt(exact && Date.parse(record?.fires_at??"")>Date.now(),record,Platform.OS,alarm.timeZone));
      } else if(isNote){
        alarmClarification.current=undefined;
        const answer=noteSource(outgoing,turns);
        const book=answer && noteFromAnswer(answer.requestId,answer.text,Date.now(),answer.prompt?.slice(0,72));
        if(!book){finish("note",answer ? "I couldn't turn that answer into one note. Try asking for a shorter answer first." : "Which reply should I save? Ask me for the content here first.");return true;}
        const store=notebookStore(account,campus);
        const previous=(await store.list()).find(item=>item.id===book.id);
        if(!current())return true;
        if(!previous)await store.save(book);
        if(!current())return true;
        const verified=(await store.list()).find(item=>item.id===book.id && item.sources.some(source=>source.kind==="note"));
        if(!verified)throw Error("I couldn't verify the note was saved. Try again.");
        finish("note",(previous?"That note is already saved: ":"Saved ")+verified.title+" in your Notebooks"+(Platform.OS==="web"?" for this browser session.":" on this device."),verified.id);
      } else if(isClass){
        alarmClarification.current=undefined;
        const data=await api<{entries:Parameters<typeof currentClass>[0]}>("/v1/student/timetable",{cache:"no-store",timeoutMs:12000});
        if(!Array.isArray(data?.entries))throw Error("I couldn't read your timetable right now.");
        finish("class",currentClass(data.entries,Date.now(),/\bnext\b/i.test(outgoing)));
      }
    } catch(e){
      if(current())setPrompt(outgoing);
      if(current())setError(e instanceof ApiError && e.status>=400 && e.status<500 ? e.message :
        alarm ? "I couldn't confirm your alarm. Check Alarms, or retry the same message to recover it." :
        e instanceof Error ? e.message : "I couldn't complete that action.");
    } finally{
      if(current()){lock.current=false;setBusy(false);setPending(undefined);setPersonalWait(false);}
    }
    return true;
  }
  async function send(promptOverride?:string){
    const outgoing=(promptOverride??prompt).trim();
    if(lock.current||!loaded||confirming||(!outgoing&&!attachment))return;
    followChat.current=true;questionTop.current=undefined;feed.clear();
    if (!attachment && !retrying) {
      const play = kiraPlayIntent(outgoing, turns.at(-1)?.cards ?? []);
      if (play?.kind === "choose") {
        setError("Which tutorial should I play? Ask me to find one first or give me its title.");
        return;
      }
      if (play?.kind === "open" && user) {
        const ticket=issueKiraPlayback(user.id,play.id,randomUUID());
        if (!ticket) return;
        setError("");
        setPrompt("");
        key.current=randomUUID();
        draftSave.discard();
        void writeCache(storageKey,null).catch(()=>undefined);
        router.push({ pathname:"/learning-viewer", params:{id:play.id,play:ticket} });
        return;
      }
    }
    // The last visible alarm card is the only target of typed or dictated confirmation.
    const recent=turns.at(-1);
    const prepared=recent?.actions?.filter(a=>a.type==="alarm" && !a.undone && !a.confirmed);
    if (!attachment && recent && (recent.quick || recent.requestId===replyTo) &&
        prepared?.length===1 && isAlarmConfirmation(outgoing)) {
      if (await confirm(recent,prepared[0]!)) {
        setPrompt(""); key.current=randomUUID(); draftSave.discard(); await writeCache(storageKey,null);
      }
      return;
    }
    if(await personalAction(outgoing)||lock.current||!loaded)return;
    const quick = directAlarm ? quickReminder(outgoing) : undefined;
    if (quick && user) {
      const requestId = randomUUID();
      setTurns(rows => [...rows, {
        requestId, quick, prompt:outgoing, text:"Check the time, then tap **Add alarm** or say “Set it”.",
        actions:[{type:"alarm",id:randomUUID(),alarm:quick}]
      }]);
      key.current=randomUUID();
      pendingIntent.current=null;
      setError("");
      setPrompt("");
      draftSave.discard();
      await writeCache(storageKey,null);
      return;
    }
    if(reached)return;
    const version=generation.current;const question=outgoing;let file=attachment;if(promptOverride!==undefined&&outgoing!==prompt.trim())key.current=randomUUID();const requestId=key.current;
    pendingIntent.current={key:requestId,...(replyTo?{replyTo}:{})};
    const controller=new AbortController();transfer.current?.abort();transfer.current=controller;
    if(!file){setDocumentStage(null);setDocumentName(undefined);}
    lock.current=true;setWaitingStarted(Date.now());setWaitingSeconds(0);setRequestStage(attachment&&!attachment.mediaId?"uploading":"waiting");setBusy(true);setError("");setLimit(undefined);
    try{
      setPending({prompt:question,...(file?{file}:{})});setPrompt("");setAttachment(undefined);
      await draftSave.persist(currentDraft(question,file,requestId));
      if(!valid()||version!==generation.current)return;
      if(file){setDocumentName(file.name);setUploadFraction(0);setDocumentStage(file.mediaId?"analysing":"validating");setUploading(true);file=await uploadAttachment(file,user!.id,question,tier,fraction=>{if(valid()&&version===generation.current)setUploadFraction(fraction);},{signal:controller.signal,onStage:stage=>{if(valid()&&version===generation.current)setDocumentStage(stage);},onReadProgress:label=>{if(valid()&&version===generation.current)setDocumentName(label);},onUploaded:uploaded=>{file=uploaded;if(valid()&&version===generation.current){setPending({prompt:question,file:uploaded});void draftSave.persist(currentDraft(question,uploaded,requestId)).catch(()=>undefined);}}});if(!valid()||version!==generation.current)return;setPending({prompt:question,file});setUploading(false);setDocumentName(file.name);setDocumentStage("analysing");setRequestStage("waiting");}
      if(!valid()||version!==generation.current)return;
      await draftSave.persist(currentDraft(question,file,requestId));
      if(!valid()||version!==generation.current)return;
      const result=normalizeTurn(await requestKiraResult<Turn>({
        submit:()=>api<Turn>("/v1/ai",{method:"POST",signal:controller.signal,timeoutMs:310000,onLive:event=>{
          if(!valid()||version!==generation.current||transfer.current!==controller)return;
          if(file&&event.t!=="wait")setDocumentStage(event.t==="note"&&/^Reading/.test(event.v)?"reading":event.t==="text"?"finishing":"analysing");
          feed.push(event);
        },body:JSON.stringify({...((status?.contextVersion??1)>=2?{timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone}:{}),mode,prompt:question,mediaId:file?.mediaId,extractedText:file?.sourceText,replyTo,tier,idempotencyKey:requestId,consent:true})}),
        check:()=>api<Turn&{status?:string}>(`/v1/ai/requests/${requestId}`,{cache:"no-store",signal:controller.signal,timeoutMs:12000}),
        isCurrent:()=>!controller.signal.aborted&&valid()&&version===generation.current,
        onRecovering:()=>{if(valid()&&version===generation.current)setRequestStage("recovering");},
      }),requestId);
      if(controller.signal.aborted)throw new Error("Stopped waiting.");
      if(!result)throw new Error("Kira returned an incomplete response. Your draft is kept.");
      if(!valid()||version!==generation.current)return;
      if(file)setDocumentStage("completed");
      const live=Boolean(feed.get().text);
      setTurns(current=>[...current.filter(t=>t.requestId!==result.requestId),{...result,prompt:question,...(live?{live}:{}),...(file?{file}:{})}]);setReplyTo(result.requestId);key.current=randomUUID();
      pendingIntent.current=null;draftSave.discard();await writeCache(storageKey,null);
      if(!valid()||version!==generation.current)return;
      void loadStatus();
    }catch(e){
      if(!valid()||version!==generation.current)return;
      if(controller.signal.aborted){setPrompt(question);setAttachment(file);setDocumentStage(null);setError("Stopped waiting. Your draft is here if you want to retry.");return;}
      if(file)setDocumentStage("failed");setPrompt(question);setAttachment(file);setError(e instanceof Error?e.message:"The answer could not load. Your draft is kept.");
      if(e instanceof ApiError){
        if(e.details?.retryWithNewKey===true)key.current=randomUUID();
        if(e.status===429||e.details?.upgrade){
          const reason=String(e.details?.reason||"");
          const reset=typeof e.details?.resetsAt==="string"?e.details.resetsAt:"";
          if((Number.isFinite(Date.parse(reset))&&Date.parse(reset)>Date.now())||reason==="AI_STUDY_LIMIT"){
            pendingIntent.current=null;
            setDocumentStage(null);
            setLimit({message:e.message,...(reset?{resetsAt:reset}:{}),upgrade:e.details?.upgrade===true,reason});
            setError("");
          }
        }
      }
      void loadStatus();
    }finally{if(transfer.current===controller)transfer.current=null;if(valid()&&version===generation.current){lock.current=false;setBusy(false);setUploading(false);setPending(undefined);feed.clear();}}
  }
  async function loadHistory(query=search,offset=0){const version=generation.current;setHistoryBusy(true);setHistoryError("");try{const data=await api<{sessions:SavedWork[];nextOffset:number|null}>(`/v1/ai/history?q=${encodeURIComponent(query)}&offset=${offset}`,{cache:"no-store"});if(!valid()||version!==generation.current)return;const sessions=normalizeSavedWork(data?.sessions);setHistory(current=>offset?[...current,...sessions.filter(s=>!current.some(c=>c.id===s.id))]:sessions);setNextOffset(Number.isInteger(data?.nextOffset)&&Number(data.nextOffset)>offset?Number(data.nextOffset):null);setHistoryQuery(query);}catch(e){if(valid()&&version===generation.current)setHistoryError(e instanceof Error?e.message:"History could not load.");}finally{if(valid()&&version===generation.current)setHistoryBusy(false);}}
  async function openHistory(item:SavedWork){if(lock.current||!loaded)return;alarmClarification.current=undefined;lock.current=true;const version=generation.current;setHistoryBusy(true);try{await draftSave.persist(currentDraft());if(!valid()||version!==generation.current)return;const data=await restoreThread(item.id,version);if(!valid()||version!==generation.current)return;const last=data.turns.at(-1);if(!last)throw new Error("This conversation is no longer available.");
    setDocumentStage(null);setDocumentName(undefined);
    setReading("");
    const target=item.mode==='study'?'ask':'study';
    if(target!==workspace){explicitThread.current={id:last.requestId,mode:item.mode,...data};setWorkspace(target);}else{draftSave.begin();setReplyTo(last.requestId);setMode(item.mode);key.current=randomUUID();}
    setSheet(null);setError("");
  }catch(e){if(valid()&&version===generation.current)setHistoryError(e instanceof Error?e.message:"Could not open this conversation.");}finally{lock.current=false;if(valid()&&version===generation.current)setHistoryBusy(false);}}
  const openedHistoryLink=useRef(false);
  useEffect(()=>{
    if(openHistoryParam!=="1"){openedHistoryLink.current=false;return;}
    if(!loaded||openedHistoryLink.current)return;
    openedHistoryLink.current=true;
    setSheet("history");
    void loadHistory("",0);
  },[openHistoryParam,loaded]);
  async function loadOlder(){
    if(lock.current||!replyTo||!older)return;
    const version=generation.current;
    lock.current=true;setHistoryBusy(true);
    try{await restoreThread(replyTo,version,older);}
    catch{if(valid()&&version===generation.current)toast("Couldn’t open earlier messages. Try again.","error");}
    finally{if(valid()&&version===generation.current){lock.current=false;setHistoryBusy(false);}}
  }
  async function removeHistory(id:string){
    const version=generation.current;
    setHistoryBusy(true);
    try{
      const result=await api<{deleted:boolean;scope?:string}>(`/v1/ai/history/${id}?scope=conversation`,{method:"DELETE"});
      if(!valid()||version!==generation.current)return;
      if(!result.deleted||result.scope!=="conversation")throw Error("Only one answer may have been removed. Refresh History before trying again.");
      setHistory(rows=>rows.filter(row=>row.id!==id));
      setNextOffset(value=>value===null?null:Math.max(0,value-1));
      if(replyTo===id||turns.some(t=>t.requestId===id)){
        setOlder(undefined);setTurns([]);setReplyTo(undefined);setReading("");key.current=randomUUID();
        pendingIntent.current=null;alarmClarification.current=undefined;
      }
      setDeleteId(undefined);
      toast("Conversation deleted.","success");
    }catch(e){if(valid()&&version===generation.current)setHistoryError(e instanceof Error?e.message:"Could not delete this conversation.");}
    finally{if(valid()&&version===generation.current)setHistoryBusy(false);}
  }
  async function confirm(turn:Turn,action:Action,undo=false){
    if (confirming || confirmationLock.current || !user || action.undone ||
        (!!action.confirmed !== undo)) return;
    const version = generation.current, account = user.id;
    const current = () => valid() && version === generation.current && owner.current === account;
    confirmationLock.current = true;
    setConfirming(action.id);
    const clocks = async () => {
      const result = await api<{alarms: Alarm[]}>("/v1/learning/alarms",{cache:"no-store",timeoutMs:12000});
      if (!Array.isArray(result?.alarms)) throw Error("Couldn’t read Alarms. Try again.");
      return result.alarms;
    };
    try {
      let savedId = action.id, existingAlarm = false;
      if (turn.quick && action.type === "alarm") {
        if (undo) {
          if (turn.existingAlarm) return;
          await api("/v1/learning/alarms/"+encodeURIComponent(action.id),{method:"DELETE"});
        } else {
          const result = await saveReminder(turn.quick, clocks, alarm =>
            api<{id:string}>("/v1/learning/alarms",{method:"POST",body:JSON.stringify(alarm),timeoutMs:15000}),
            current, alarmAttempts.current, action.id);
          savedId = result.id;
          existingAlarm = result.preexisting;
        }
      } else {
        await api(`/v1/ai/actions/${undo?'undo':'confirm'}`,{method:'POST',body:JSON.stringify({requestId:turn.requestId,actionId:action.id})});
      }
      if (!current()) return;
      if (action.type==="timetable") await markTimetableChanged(cacheScopeForUser(user));
      if (!current()) return;
      clearApiCache();
      setTurns(rows => rows.map(row => row.requestId===turn.requestId ? {
        ...row, existingAlarm,
        ...(turn.quick ? {text: undo ? "I removed the alarm." : existingAlarm ? "This alarm is already saved." : "I saved your alarm."} : {}),
        actions:row.actions?.map(a=>a.id===action.id?{...a,id:savedId,confirmed:!undo,undone:undo}:a)??[]
      } : row));
      const target=action.type==='alarm'?'Alarm':action.type==='calendar'?'Calendar event':'Schedule';
      const success=undo?`${target} undone`:action.type==='alarm'?(existingAlarm?'Alarm already saved':'Alarm added'):action.type==='calendar'?'Added to your calendar':action.operation==='update'?'Schedule updated':'Added to your timetable';
      if (action.type!=='calendar') {
        try {
          const all = await clocks();
          if (!current()) return;
          const scheduled = await syncAlarms(all,true);
          if (!current()) return;
          if (action.type==='alarm' && !undo && (!scheduled || !all.some(a => a.id===savedId && a.enabled))) {
            toast("Saved. Open Alarms to check notification and alarm permissions.");
            return true;
          }
        } catch {
          if (current()) toast(undo ? "Removed. Open Alarms to sync this phone." : "Saved. Open Alarms to check device reminders.");
          return current();
        }
      }
      if (current()) toast(success,"success");
      return current();
    } catch(e) {
      const draft=action.type==='alarm'&&!undo&&isConnectionProblem(e)?action.alarm:undefined;
      if(draft&&current()&&(draft.days.length||draft.firesAt)){
        try{
          const kept=await keepAlarm({label:draft.label,time:draft.time,days:draft.days,firesAt:draft.firesAt??null,enabled:true,sound:draft.sound,vibration:draft.vibration,snoozeMinutes:draft.snoozeMinutes},action.id);
          const set=await syncAlarms(kept.alarms,true).catch(()=>false);
          if(!current())return;
          setTurns(rows=>rows.map(row=>row.requestId===turn.requestId?{...row,actions:row.actions?.map(a=>a.id===action.id?{...a,confirmed:true}:a)??[]}:row));
          toast(Platform.OS==='web'?'Saved. Keep KampusOne open for it to ring.':set?'Saved on this phone. It rings without a network.':'Saved on this phone. Open Alarms to check notification permissions.','success');
          return true;
        }catch{/* The message below explains the network problem. */}
      }
      if(current())toast(e instanceof Error?e.message:'The change was not saved.','error');
    } finally {
      if (current()) { confirmationLock.current=false; setConfirming(undefined); }
    }
  }
  async function copy(answer:string){try{await Clipboard.setStringAsync(answer);toast('Copied','success');}catch{toast('Could not copy. Select the answer text and copy it.','error');}}
  async function share(answer:string){try{await shareContent({title:'Kira answer',message:`This is a response I got from Kira in KampusOne.\n\n${answer.slice(0,4000)}${answer.length>4000?'\n… (excerpt)':''}`,url:sharedLink('ai','kira')});}catch{toast('Could not share this answer.','error');}}
  const ratingRequests=useRef(new Set<string>());
  async function rate(turn:Turn,rating:'like'|'dislike'){
    if(ratingRequests.current.has(turn.requestId))return;
    ratingRequests.current.add(turn.requestId);
    const version=generation.current;const next=turn.feedback?.rating===rating?null:rating;
    try{const result=await api<{feedback:Turn['feedback']}>('/v1/ai/feedback',{method:'POST',body:JSON.stringify({requestId:turn.requestId,rating:next})});if(valid()&&version===generation.current){
        setTurns(rows=>rows.map(row=>row.requestId===turn.requestId?{...row,feedback:result.feedback??null}:row));
        toast(result.feedback?"Thanks for your feedback.":"Feedback removed.","success");
      }}
    catch(e){if(valid()&&version===generation.current)toast(e instanceof Error?e.message:"Feedback could not be saved.","error");}
    finally{ratingRequests.current.delete(turn.requestId);}
  }
  const [memory,setMemory]=useState<boolean>();
  const [memoryError,setMemoryError]=useState(false);
  const [savingMemory,setSavingMemory]=useState(false);
  useEffect(()=>{
    if(sheet!=="info"||!status?.memoryControls)return;
    const ctrl=new AbortController();
    setMemory(undefined);setMemoryError(false);
    api<{enabled:boolean}>("/v1/ai/memory",{cache:"no-store",signal:ctrl.signal,timeoutMs:8000})
      .then(value=>{if(!ctrl.signal.aborted)setMemory(value.enabled);}).catch(()=>{if(!ctrl.signal.aborted)setMemoryError(true);});
    return ()=>ctrl.abort();
  },[sheet,status?.memoryControls,user?.id]);
  async function updateMemory(enabled:boolean,clear=false){
    if(savingMemory)return;
    const account=owner.current;
    setSavingMemory(true);
    try{
      const result=await api<{enabled:boolean}>("/v1/ai/memory",{method:"POST",timeoutMs:10000,body:JSON.stringify({enabled,clear})});
      if(!valid()||owner.current!==account)return;
      setMemory(result.enabled);
      toast(clear?"Earlier chats won’t be used in new conversations.":"Memory preference saved.","success");
    }catch{if(valid())toast("Couldn’t save your memory preference. Please retry.","error");}
    finally{if(valid())setSavingMemory(false);}
  }
  const smallButton=(label:string,onPress:()=>void,disabled=false)=><Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={onPress} style={{minHeight:44,paddingVertical:12,paddingHorizontal:12,opacity:disabled?0.5:1}}><Text style={{...muted,color:theme.brand,fontFamily:theme.font.semibold}}>{label}</Text></Pressable>;
  const renderAction=(turn:Turn,action:Action)=>{
    const cardStyle={marginTop:14,padding:17,borderWidth:1,borderColor:theme.border,borderRadius:14,backgroundColor:theme.surface};
    if(action.type==='timetable')return <View key={action.id} style={cardStyle}><Text style={{...text,fontFamily:theme.font.semibold}}>{action.entry.courseCode || action.entry.title}</Text><Text style={muted}>{action.entry.date || `Every ${days[action.entry.dayOfWeek]}`} · {action.entry.startsAt}–{action.entry.endsAt}{action.entry.venue?`\n${action.entry.venue}`:''}</Text>{action.undone?<Text style={muted}>Change undone</Text>:action.confirmed?<View style={{flexDirection:'row',flexWrap:'wrap'}}>{smallButton('Edit',()=>router.push({pathname:'/timetable-edit',params:{id:action.entryId??action.id}}),Boolean(confirming))}{smallButton(confirming===action.id?'Undoing…':'Undo',()=>void confirm(turn,action,true),Boolean(confirming))}</View>:smallButton(confirming===action.id?'Saving…':action.operation==='update'?'Save changes':'Add to timetable',()=>void confirm(turn,action),Boolean(confirming))}</View>;
    if(action.type==='alarm'){
      const repeat=action.alarm.days.length?action.alarm.days.map(day=>days[day]).join(', '):action.alarm.firesAt?new Date(action.alarm.firesAt).toLocaleDateString('en-NG', {year:'numeric',month:'short',day:'numeric',timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone})+' · '+Intl.DateTimeFormat().resolvedOptions().timeZone :'One time';
      return <View key={action.id} style={cardStyle}><Text style={{...text,fontFamily:theme.font.semibold}}>{action.alarm.label}</Text><Text style={muted}>{action.alarm.firesAt && !action.alarm.days.length ? new Date(action.alarm.firesAt).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}) : action.alarm.time} · {repeat}</Text>{action.undone?<Text style={muted}>Alarm removed</Text>:action.confirmed?<View style={{flexDirection:'row',flexWrap:'wrap'}}>{smallButton('View alarms',()=>router.push('/alarms' as never),Boolean(confirming))}{!turn.existingAlarm && smallButton(confirming===action.id?'Undoing…':'Undo',()=>void confirm(turn,action,true),Boolean(confirming))}</View>:smallButton(confirming===action.id?'Saving…':'Add alarm',()=>void confirm(turn,action),Boolean(confirming))}</View>;
    }
    return <Pressable key={action.id} accessibilityRole="button" style={cardStyle} onPress={()=>router.push("/academic-calendar")}><Text style={text}>View academic calendar</Text></Pressable>;
  };
  const iconButton=(name:ComponentProps<typeof Ionicons>['name'],label:string,onPress:()=>void,disabled=false)=><Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled}} disabled={disabled} onPress={onPress} style={{minHeight:44,minWidth:44,alignItems:'center',justifyContent:'center',opacity:disabled?0.4:1}}><Ionicons name={name} size={22} color={theme.text}/></Pressable>;
  const recommendation = (card: Card) => {
    const video = card.kind === "video";
    const search = card.id === "youtube-search";
    const action = search ? "Search YouTube" : "Watch on YouTube";
    const open = () => {
      if (video && /^https:\/\/www\.youtube\.com\/(?:watch\?v=[A-Za-z0-9_-]{11}|results\?search_query=[A-Za-z0-9%+_.~-]+)$/.test(card.path)) {
        void Linking.openURL(card.path).catch(() => toast("Could not open this video.", "error"));
      } else if (
        (card.kind === "material" && /^\/learning-preview\?id=[0-9a-f-]{36}$/i.test(card.path)) ||
        (card.kind === "event" && /^\/events\?id=[0-9a-f-]{36}$/i.test(card.path)) ||
        (card.kind === "community" && /^\/circle\?id=[0-9a-f-]{36}$/i.test(card.path)) ||
        (card.kind === "room" && /^\/padi\?id=[0-9a-f-]{36}$/i.test(card.path)) ||
        ((card.kind === "product" || card.kind === "vendor" || card.kind === "tutor") && /^\/student-service\?(id|product)=[0-9a-f-]{36}$/i.test(card.path))
      ) router.push(card.path as never);
      else toast("This link is unavailable.", "error");
    };
    const portrait = card.kind === "material";
    const thumbnail = card.thumbnail && /^https:\/\//i.test(card.thumbnail) ? card.thumbnail : undefined;
    return (
      <Pressable key={card.id} accessibilityRole="button"
        accessibilityLabel={video ? (search ? "Search YouTube" : "Open YouTube video") + ": " + card.title : card.title}
        onPress={open}
        style={({ pressed }) => ({
          marginTop: 10, padding: 12, borderWidth: 1, borderColor: theme.border, borderRadius: 18,
          backgroundColor: pressed ? theme.surfaceTint : theme.surface, gap: 12,
          flexDirection: video ? "column" : "row", alignItems: video ? "stretch" : "center",
        })}
      >
        {video && thumbnail ? (
          <Image accessibilityLabel={card.title} source={{uri: thumbnail}} resizeMode="cover"
            style={{ width: "100%", aspectRatio: 16 / 9, borderRadius: 10, backgroundColor: theme.surfaceMuted }} />
        ) : !video ? (
          <View style={{ width: 65, height: portrait ? 82 : 65, borderRadius: portrait ? 8 : 14,
            overflow: "hidden", backgroundColor: theme.surfaceTint, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name={portrait ? "book-outline" : card.kind === "tutor" ? "school-outline" : card.kind === "vendor" ? "storefront-outline" : card.kind === "event" ? "calendar-outline" : card.kind === "community" ? "people-outline" : card.kind === "room" ? "home-outline" : "bag-outline"}
              size={21} color={theme.accentText} />
            {thumbnail && <Image accessible={false} source={{uri:thumbnail}} resizeMode="cover" style={StyleSheet.absoluteFill}/>}
          </View>
        ) : null}
        <View style={video ? undefined : { flex: 1 }}>
          {!video && <Text numberOfLines={1} style={{fontFamily:theme.font.semibold,fontSize:10,letterSpacing:1,color:theme.accentText,marginBottom:4}}>
            {portrait?"COURSE MATERIAL":card.kind==="tutor"?"TUTORIAL":card.kind==="vendor"?"CAMPUS STORE":card.kind==="event"?"CAMPUS EVENT":card.kind==="community"?"PUBLIC COMMUNITY":card.kind==="room"?"PADI ROOM":"IN STOCK"}</Text>}
          <Text numberOfLines={3} style={{ ...text, fontFamily: theme.font.semibold, fontSize: 15 }}>{card.title}</Text>
          <Text numberOfLines={2} style={{ ...muted, marginTop: 3 }}>{card.subtitle}</Text>
          {video && card.description ? <Text numberOfLines={3} style={{...muted, marginTop: 7}}>{card.description}</Text> : null}
        </View>
        <View style={{flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 5}}>
          {video && <Text style={{...muted, color: theme.accentText, fontFamily: theme.font.semibold}}>{action}</Text>}
          <Ionicons name={video ? "open-outline" : "chevron-forward"} size={16} color={theme.textMuted} />
        </View>
      </Pressable>
    );
  };
  const feedbackButton=(name:ComponentProps<typeof Ionicons>['name'],label:string,onPress:()=>void)=>(
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({pressed})=>({height:44,width:44,alignItems:'center',justifyContent:'center',opacity:pressed?0.45:1})}>
      <Ionicons name={name} size={/happy|sad/.test(name)?19:15} color={name.endsWith('-outline') ? theme.textMuted : clay}/>
    </Pressable>
  );
  const renderUser=(question:string,file?:StagedAttachment,isPending=false)=><View style={{alignSelf:'flex-end',...(file?{width:'90%' as const}:{}),maxWidth:'90%',marginTop:22,marginBottom:18}}>{file?<AttachmentPreview file={file} variant="message" uploading={isPending&&requestStage==='uploading'} onOpen={()=>void openFile(file)}/>:null}{question?<View style={{backgroundColor:theme.sand,borderRadius:19,borderBottomRightRadius:5,paddingHorizontal:16,paddingVertical:12}}><Text selectable style={text}>{question}</Text></View>:null}</View>;
  return <SafeAreaView edges={['top','bottom']} style={{flex:1,backgroundColor:paper}}>
    <Bloom height={turns.length||pending?170:325}/>
    <KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={{flex:1,width:'100%',maxWidth:760,alignSelf:'center'}}>
      <View style={{flexDirection:'row',alignItems:'center',paddingHorizontal:12,paddingVertical:4}}>
        {iconButton('arrow-back','Go back',()=>router.canGoBack()?router.back():router.replace('/(tabs)'))}
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} style={{color:theme.text,fontFamily:theme.font.displayStrong,fontSize:23,flex:1}}>Kira</Text>
        {loaded&&(turns.length>0||pending)?iconButton(workspace==='ask'?'book-outline':'chatbubble-outline',workspace==='ask'?'Switch to Study':'Switch to Chat',()=>void switchWorkspace(workspace==='ask'?'study':'ask'),busy):null}
        <Pressable accessibilityRole="button" accessibilityLabel={`Kira mode: ${tier==='pro'?'Pro':status?'Standard':cachedTier || 'Kira'}`} onPress={()=>setSheet('plans')} disabled={busy} style={{flexDirection:'row',alignItems:'center',minHeight:44,paddingHorizontal:7,gap:4}}>
          {status?.credits&&<UsageRing color={clay} empty={theme.border} data={status.credits}/>}
          <Text numberOfLines={1} style={{...muted,fontFamily:theme.font.semibold,color:clay}}>{tier==='pro'?'Pro':status?'Standard':cachedTier || 'Kira'}</Text><Ionicons name="chevron-down" size={14} color={theme.textMuted}/></Pressable>
        {iconButton('time-outline','Conversation history',()=>{setSearch("");setSheet('history');void loadHistory('',0);},busy)}
        {iconButton('create-outline','New conversation',newConversation,busy||!loaded)}
      </View>
      {loaded&&!turns.length&&!pending?<KiraSwitch study={workspace==='study'} disabled={busy} choose={value=>void switchWorkspace(value)}/>:null}
      <ScrollView ref={scroll} style={{flex:1}} contentContainerStyle={{flexGrow:1,paddingHorizontal:20,paddingBottom:13}} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" onScrollBeginDrag={()=>{questionTop.current=undefined;}} onScrollEndDrag={({nativeEvent:e})=>{followChat.current=e.contentSize.height-e.contentOffset.y-e.layoutMeasurement.height<85;}}
        onMomentumScrollEnd={({nativeEvent:e})=>{if(questionTop.current===undefined)followChat.current=e.contentSize.height-e.contentOffset.y-e.layoutMeasurement.height<85;}}
        onContentSizeChange={()=>{if(!followChat.current||!(pending||turns.length))return;const animated=!reducedMotion&&Boolean(pending||busy);if(questionTop.current!==undefined)scroll.current?.scrollTo({y:Math.max(0,questionTop.current-6),animated});else scroll.current?.scrollToEnd({animated});}}
        onLayout={()=>{if(followChat.current && turns.length && questionTop.current===undefined)scroll.current?.scrollToEnd({animated:false});}}>
        {(!loaded||draftOwner.current!==user?.id)&&!restored.error?<View accessibilityLabel="Opening Kira" accessibilityState={{busy:true}}
          style={{flex:1,justifyContent:"center",alignItems:"center",gap:14}}>
          <SkeletonBlock width="45%" height={22}/>
          <SkeletonBlock width="67%" height={22}/>
          <View style={{flexDirection:"row",flexWrap:"wrap",gap:12,justifyContent:"center",width:"100%",maxWidth:368}}>
            {[0,1,2,3].map(n=><SkeletonBlock key={n} width="45%" height={46} radius={14}/>)}
          </View>
        </View>:null}
        {loaded&&draftOwner.current===user?.id&&!turns.length&&!pending?<Welcome name={profile?.first_name || 'there'} study={workspace==='study'} open={()=>router.push('/notebooks')} suggest={value=>{if(workspace==='study')setMode(value.startsWith('Teach')?'explanation':'summary');changePrompt(value);editor.current?.focus()}}/>:null}
        {loaded&&older?<View style={{alignSelf:"center",marginVertical:10}}>{smallButton(historyBusy?"Opening…":"Earlier messages",()=>void loadOlder(),busy||historyBusy)}</View>:null}
        {loaded&&draftOwner.current===user?.id?turns.map(turn=>{
          const file=turn.file ?? (turn.fileName?{name:turn.fileName,type:turn.fileType??(/\.(png|jpe?g|webp)$/i.test(turn.fileName)?'image/jpeg':/\.txt$/i.test(turn.fileName)?'text/plain':'application/pdf'),...(turn.mediaId?{mediaId:turn.mediaId}:{})}:undefined);
          return <Reveal key={turn.requestId} still={turn.live===true}>{renderUser(turn.prompt??'',file)}<View style={{width:7,height:7,borderRadius:4,marginVertical:9,backgroundColor:clay}}/><StudyAnswer value={turn.text}/>
            {turn.cards?.map(recommendation)}
             {turn.actions?.map(action=>renderAction(turn,action))}
            {turn.personal==="alarm" && smallButton("View alarms",()=>router.push("/alarms"))}
            {turn.personal==="class" && smallButton("View timetable",()=>router.push("/(tabs)/timetable"))}
            {turn.notebookId && smallButton("Open note",()=>router.push({pathname:"/notebooks",params:{book:turn.notebookId}}))}
            {!!turn.text && <View style={{alignSelf:'flex-start',marginTop:0,marginLeft:-4,flexDirection:'row',alignItems:'center'}}>{feedbackButton('copy-outline','Copy answer',()=>void copy(turn.text))}{(status?.narrationEnabled||Platform.OS==="android"||browserSpeaks())&&feedbackButton(reading===turn.requestId?'stop-circle-outline':'volume-medium-outline',reading===turn.requestId?'Stop reading':'Read aloud',()=>setReading(current=>current===turn.requestId?"":turn.requestId))}{feedbackButton('share-outline','Share answer',()=>void share(turn.text))}{!turn.quick&&!turn.personal&&<View style={{backgroundColor:theme.surfaceMuted,borderRadius:24,flexDirection:'row',marginLeft:6}}>{feedbackButton(turn.feedback?.rating==='like'?'happy':'happy-outline','Helpful answer',()=>void rate(turn,'like'))}{feedbackButton(turn.feedback?.rating==='dislike'?'sad':'sad-outline','Unhelpful answer',()=>void rate(turn,'dislike'))}</View>}</View>}
            {reading===turn.requestId&&<Narration compact text={turn.text} available={!!status?.narrationEnabled}/>}
          </Reveal>;
        }):null}
        {pending?<View onLayout={({nativeEvent})=>{questionTop.current??=nativeEvent.layout.y;}}>{renderUser(pending.prompt,pending.file,true)}
          <KiraLiveAnswer feed={feed} notice={!personalWait&&(workspace==='study'||pending.file)?studyNotice:undefined}
            status={requestStage==='recovering'?'Checking your saved answer':waitingSeconds>25&&!pending.file?'Still working on your answer':undefined}/>
        </View>:null}
      </ScrollView>
      {documentStage&&documentName&&pending?.file&&documentStage!=="completed"&&documentStage!=="failed"?
        <View style={{paddingHorizontal:18,flexDirection:"row",alignItems:"center",gap:8}}>
          <TypingBubble/>
          <Text accessibilityLiveRegion="polite" numberOfLines={1} style={{...muted,flex:1}}>{
            documentStage==="uploading"?"Uploading · "+Math.min(100,Math.round(uploadFraction*100))+"%":
            documentStage==="validating"?"Checking file…":documentStage==="finishing"?"Finishing answer…":
            documentStage==="analysing"?"Working on your answer…":
            pending.file.type?.startsWith("image/")?"Reading image…":"Reading document…"
          }</Text>
          {iconButton("close","Stop waiting",()=>transfer.current?.abort())}
        </View>:null}
      <View style={{paddingHorizontal:16,paddingTop:8,paddingBottom:6}}>
        <DraftRecovery loading={restored.loading} error={restored.error} onRetry={restored.retry} />
        {/* A browser keeps drafts only while the tab is open. That matters for a long text, not for a short question. */}
        {draftSave.warning&&draftSave.warning!==error&&(Platform.OS!=='web'||prompt.trim().length>160||attachment)?<Text accessibilityRole="alert" style={{...muted,...(Platform.OS==='web'?{}:{color:theme.error}),marginBottom:8}}>{draftSave.warning}</Text>:null}
        {error||reached?<View accessibilityRole="alert" style={{padding:12,marginBottom:10,backgroundColor:theme.surfaceMuted,borderRadius:10}}>
          <Text style={{...muted,color:theme.text}}>{error||reached?.message}{!error&&resetLabel(reset,now)}</Text>
          {!error&&reached&&(limit?.upgrade||status?.tier==="standard")?smallButton("View my limits",()=>setSheet("plans")):null}
        </View>:null}
        {status&&!status.enabled?<Text style={{...muted,marginBottom:8}}>Kira is temporarily unavailable. Your draft and saved conversations are kept.</Text>:null}
        {attachment?<AttachmentPreview file={attachment} uploading={uploading} onRemove={()=>{if(lock.current||!loaded)return;draftSave.begin();setDocumentStage(null);setDocumentName(undefined);setError("");setAttachment(undefined);key.current=randomUUID();}} onOpen={()=>void openFile(attachment)}/>:null}
        <View style={{backgroundColor:theme.surface,borderColor:theme.border,borderWidth:1,borderRadius:25,paddingHorizontal:7,paddingVertical:6}}>
          {!voiceActive?<TextInput ref={editor} accessibilityLabel="Message Kira" value={prompt} onChangeText={changePrompt} editable={loaded&&!busy&&!confirming} placeholder={workspace==='ask'?'Ask Kira…':'Add instructions or paste your material…'} placeholderTextColor={theme.textMuted} multiline maxLength={20000} textAlignVertical="top"
            onContentSizeChange={({nativeEvent})=>resizeComposer(Math.max(43,Math.min(150,Math.ceil(nativeEvent.contentSize.height))))}
            scrollEnabled={Platform.OS==="web" || composerHeight>=150}
            style={[{color:theme.text,fontFamily:theme.font.body,fontSize:16,lineHeight:23,minHeight:43,maxHeight:150,backgroundColor:"transparent",paddingHorizontal:10,paddingVertical:9,textAlignVertical:"top"},Platform.OS==="web"?webInputStyle:{height:prompt?composerHeight:43}]}/>:null}
          <KiraVoiceInput key={`${user?.id}.${workspace}`} disabled={busy||!loaded} enabled={status?.voiceEnabled===true} maxRecordingMs={(status?.voice?.maxSeconds??(status?.tier==='pro'?300:60))*1000} sendBusy={busy} sendDisabled={busy||!!confirming||!loaded||(Boolean(reached)&&!bypassModel)||(!prompt.trim()&&!attachment)} onAttach={()=>void attach()} onInfo={()=>setSheet('info')} onSend={()=>void send()} onActiveChange={setVoiceActive} onRecordingChange={setVoiceRecording} onTranscript={value=>changePrompt((prompt?prompt+"\n":"")+value)} onSendTranscript={async value=>{const voicePrompt=(prompt.trim()?prompt.trim()+"\n":"")+value;await send(voicePrompt);}}/>
        </View>
        <Text style={{...muted,fontSize:10,textAlign:'center',marginTop:7}}>Kira can make mistakes. Check important details.</Text>
      </View>
    </KeyboardAvoidingView>
    <AIEdgeGlow active={screenFocused && ((busy && !pending?.file) || voiceRecording)}/>
    <Modal visible={sheet!==null} transparent animationType={reducedMotion?"none":"fade"} onRequestClose={()=>setSheet(null)}>
      <View style={{flex:1,justifyContent:'flex-end',backgroundColor:'rgba(0,0,0,0.35)'}}><Pressable accessibilityLabel="Close panel" accessibilityRole="button" onPress={()=>setSheet(null)} style={{flex:1}}/>
        <SafeAreaView edges={['bottom']} style={{backgroundColor:theme.canvas,borderTopLeftRadius:24,borderTopRightRadius:24,width:'100%',maxWidth:760,alignSelf:'center',maxHeight:'82%',padding:22}}>
          <View style={{flexDirection:'row',alignItems:'center',marginBottom:12}}><Text style={{color:theme.text,fontFamily:theme.font.display,fontSize:25,flex:1}}>{page==='history'?'History':page==='plans'?'Kira mode':page==='memory'?'Memory':'About Kira'}</Text>{iconButton('close','Close panel',()=>setSheet(null))}</View>
          <ScrollView keyboardShouldPersistTaps="handled">
            {page==="plans"?<View style={{gap:13}}>
              {status&&planName?<LinearGradient colors={["#82331F","#552317"]} start={{x:0,y:0}} end={{x:1,y:1}}
                style={{padding:18,gap:7,borderRadius:20}}>
                <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:12}}>
                  <Text style={{color:"white",fontSize:23,fontFamily:theme.font.displayStrong,flex:1}}>{planName}</Text>
                  <Text style={{...muted,color:"#ffddc5"}}>{status.subscription.complimentary?"Complimentary":"Current plan"}</Text>
                </View>
                {status.subscription.currentPeriodEnd&&Date.parse(status.subscription.currentPeriodEnd)>now&&
                  <Text style={{...muted,color:"#ffe3ce"}}>Active through {new Date(status.subscription.currentPeriodEnd).toLocaleDateString("en-NG",{day:"numeric",month:"long",year:"numeric"})}</Text>}
                <View style={{borderTopWidth:StyleSheet.hairlineWidth,borderColor:"#ffffff55",paddingTop:10,marginTop:4,gap:7}}>
                  {status.credits&&<>
                    <Text style={{color:"white",fontFamily:theme.font.displayStrong,fontSize:19}}>{status.credits.weeklyRemaining.toLocaleString()} / {status.credits.weeklyLimit.toLocaleString()} tokens left</Text>
                    <Text style={{...muted,color:"#ffddc5"}}>Today’s chat · {status.credits.dailyRemaining} of {status.credits.dailyLimit} tokens left</Text>
                    <Text style={{...muted,color:"#fff7f2",fontSize:12}}>Each reply uses 25 tokens from both limits. Chat renews at midnight. Weekly tokens renew on Monday, Lagos time.</Text>
                    <Text style={{...muted,color:"#fff7f2",fontSize:12}}>Flashcards 200 · Summary 200 · Report 150 · Audio 250 per requested minute</Text>
                  </>}
                  {usageSummary(status).filter(line=>!status.credits||!line.startsWith("Study")).map(line=><Text key={line} style={{...muted,color:"#fff7f2",fontSize:13}}>{line}</Text>)}
                </View>
              </LinearGradient>:statusMisses===0?<SkeletonBlock width="100%" height={118} radius={20}/>:null}
              <Text style={{...text,fontFamily:theme.font.semibold}}>Mode for this chat</Text>
              {(["standard","pro"] as const).map(option=>{
                const active=option===tier,available=option==="standard"||status?.tier==="pro";
                return <Pressable key={option} accessibilityRole="radio" accessibilityState={{checked:active,disabled:!available}}
                  disabled={busy||!loaded||!available} onPress={()=>{if(lock.current)return;draftSave.begin();tierChosen.current=true;setTier(option);key.current=randomUUID();setSheet(null);}}
                  style={{flexDirection:"row",alignItems:"center",gap:12,padding:14,borderRadius:17,borderWidth:1,borderColor:active?clay:theme.border,backgroundColor:active?theme.surfaceMuted:theme.surface}}>
                  <Ionicons name={option==="standard"?"chatbubble-ellipses-outline":"school-outline"} size={22} color={active?clay:theme.textMuted}/>
                  <View style={{flex:1,gap:2}}>
                    <Text style={{...text,fontFamily:theme.font.semibold}}>{option==="standard"?"Standard":"Pro"}</Text>
                    <Text style={muted}>{option==="standard"?"Everyday questions and quick revision":"Longer context for follow-ups and worked examples"}</Text>
                  </View>
                  <Ionicons name={active?"checkmark-circle":available?"ellipse-outline":"lock-closed-outline"} color={active?clay:theme.textMuted} size={20}/>
                </Pressable>;
              })}
              <Pressable accessibilityRole="button" onPress={()=>{setSheet(null);router.push("/ai-subscription");}}
                style={({pressed})=>({flexDirection:"row",alignItems:"center",justifyContent:"center",minHeight:50,paddingHorizontal:14,gap:9,borderRadius:15,backgroundColor:theme.deepBrand,opacity:pressed?0.8:1})}>
                <Text style={{...text,color:"white",fontFamily:theme.font.semibold}}>{planName==="Free"?"See plans and upgrade":"Manage subscription"}</Text>
                <Ionicons name="arrow-forward" size={18} color="white"/>
              </Pressable>
              {statusMisses>0?<Text style={muted}>Couldn’t refresh your limits. Kira will retry automatically.</Text>:null}
            </View>:null}
            {page==='memory'?<KiraMemory/>:null}
            {page==='info'?<View style={{gap:15}}>
              {smallButton("Manage Kira memory",()=>setSheet("memory"))}
              {status?.memoryControls&&<View style={{gap:10,padding:16,borderRadius:20,backgroundColor:theme.surfaceMuted}}>
                <Text style={{...text,fontFamily:theme.font.semibold}}>Use earlier chats</Text>
                <Text style={muted}>Kira can refer to future text questions across chats. Attachments and notebooks stay separate. Clearing memory keeps your saved conversations.</Text>
                {memory===undefined?<Text style={muted}>{memoryError?"Couldn’t load your preference. Reopen this panel to retry.":"Checking your preference…"}</Text>:<View style={{flexDirection:"row",flexWrap:"wrap",gap:12}}>
                  {smallButton(memory?"Turn memory off":"Turn memory on",()=>void updateMemory(!memory),savingMemory)}
                  {memory&&smallButton("Clear memory",()=>void updateMemory(true,true),savingMemory)}
                </View>}
              </View>}
              <Text style={text}>Your chats are scoped to your account and saved for 90 days. When you rate an answer, authorised support staff can review that question and answer to improve Kira. You can delete whole conversations from History.</Text><Text style={text}>Questions, voice recordings and attachments are processed by external AI services. While you record, Kira can send short audio segments for live previews. Stop to review the full transcript or tap Send to submit it. Do not include passwords, payment details or other people's confidential information.</Text><Text style={text}>Kira can read your timetable and find published campus services. Timetable changes require you to review a schedule card and confirm it. You can edit the saved entry or undo a change within 24 hours if the entry has not changed again. It cannot manage accounts or perform admin actions.</Text><Text style={text}>Attach one PDF or text file up to 100 MB, or one image up to 8 MB. Larger documents are read on your device and relevant excerpts are selected for the answer. Kira identifies excerpted sources. Short scanned PDFs can be read too. For a larger scan, attach the relevant pages as photos. Compress files larger than 100 MB.</Text></View>:null}
            {page==='history'?<View>
              <View style={{flexDirection:'row',alignItems:'center',marginBottom:10,borderWidth:1,borderColor:theme.border,borderRadius:12,paddingLeft:12}}><TextInput accessibilityLabel="Search conversations" value={search} onChangeText={setSearch} placeholder="Search conversations" placeholderTextColor={theme.textMuted} style={{...text,flex:1,paddingVertical:11}} onSubmitEditing={()=>void loadHistory(search,0)}/>{smallButton('Search',()=>void loadHistory(search,0),historyBusy)}</View>
              {historyError?<Text accessibilityRole="alert" style={muted}>{historyError}</Text>:null}{historyBusy?<WorkStatus label="Opening saved work…"/>:null}
              {!historyError&&!historyBusy&&!history.length?<Text style={{...muted,paddingVertical:24}}>{historyQuery.trim()?'No matching conversations. Try another search.':'No saved conversations yet.'}</Text>:null}
              {history.map(item=><View key={item.id} style={{padding:10,marginBottom:9,borderRadius:18,backgroundColor:theme.surfaceMuted}}><View style={{flexDirection:'row',alignItems:'center',gap:10}}><HistoryCover mode={item.mode}/><Pressable accessibilityRole="button" disabled={historyBusy} onPress={()=>void openHistory(item)} style={{flex:1,paddingVertical:5}}><Text numberOfLines={2} style={{...text,fontFamily:theme.font.semibold,lineHeight:20}}>{item.title}</Text>{!!item.summary&&<Text numberOfLines={2} style={{...muted,marginVertical:3}}>{item.summary}</Text>}<Text style={{...muted,fontSize:11}}>{item.count>1?item.count+" exchanges":item.mode==='study'?'Chat':item.mode==='quiz'?'Quiz':item.mode==='summary'?'Summary':item.mode==='explanation'?'Explanation':'Notes'} · {new Date(item.created_at).toLocaleDateString()}</Text></Pressable>{iconButton('trash-outline','Delete conversation',()=>setDeleteId(item.id),historyBusy)}</View>{deleteId===item.id?<View><Text style={muted}>Delete every message in this conversation? This is permanent. Your usage stays the same.</Text><View style={{flexDirection:'row'}}>{smallButton('Delete',()=>void removeHistory(item.id),historyBusy)}{smallButton('Cancel',()=>setDeleteId(undefined),historyBusy)}</View></View>:null}</View>)}
              {nextOffset!==null?smallButton('Load older work',()=>void loadHistory(historyQuery,nextOffset),historyBusy):null}
            </View>:null}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
    <Modal visible={Boolean(preview)} animationType="fade" onRequestClose={()=>setPreview(undefined)}><SafeAreaView style={{flex:1,backgroundColor:theme.canvas}}><View style={{flexDirection:'row',alignItems:'center',padding:14}}><Text numberOfLines={1} style={{...text,flex:1}}>{preview?.name}</Text>{iconButton('close','Close image',()=>setPreview(undefined))}</View>{preview?<Image source={{uri:preview.uri}} resizeMode="contain" style={{flex:1,width:'100%'}}/>:null}</SafeAreaView></Modal>
  </SafeAreaView>;
}

function UsageRing({data,color,empty}:{data:NonNullable<Status["credits"]>;color:string;empty:string}){
  const ratio=Math.max(0,Math.min(data.dailyRemaining,data.weeklyRemaining)/Math.max(data.dailyLimit,1));
  return <View style={{height:24,width:24}} accessible accessibilityLabel={Math.round(ratio*100)+"% of chat available today"}>
    {Array.from({length:36},(_,index)=><View key={index} style={{position:"absolute",left:11,top:1,width:2,height:22,transform:[{rotate:index*10+"deg"}]}}>
      <View style={{width:2,height:3,borderRadius:1,backgroundColor:index<Math.round(ratio*36)?color:empty}}/>
    </View>)}
  </View>;
}
