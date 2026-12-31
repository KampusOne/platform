import { currentPlan, notebookLimits, recentPlan, rememberPlan, type PlanId, type SubscriptionAccess } from "@/src/lib/plan-cards";
import {audioDirection,chapterCount,chapterSources,checkAudioPlan,remainingAudioMinutes,renderChapter,studioCapabilities,studioRequest,type AudioPlan} from "@/src/lib/kira-audio";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import {
  AppState,
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ScrollView,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { randomUUID } from "expo-crypto";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { useAuth } from "@/src/auth/auth-context";
import { api, ApiError } from "@/src/lib/api";
import { useToast } from "@/src/components/toast";
import { KeyboardModal, KeyboardScrollView } from "@/src/components/keyboard-viewport";
import { BulkHeader, BulkMenu, SelectionMark, useBulkSelection } from "@/src/components/bulk-selection";
import { HeaderMenu } from "@/src/components/header-menu";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { TypingBubble, WorkStatus } from "@/src/components/kira-design";
import { plainNote } from "@/src/lib/notebook-document";
import { NoteEditor, NotePage } from "@/src/components/kira-notes";
import { ListSkeleton } from "@/src/components/skeleton";
import { StudyAnswer } from "@/src/components/study-answer";
import { Bloom, Cover, IconKey, KButton, Reveal, useInk, type Glyph } from "@/src/components/kira-design";
import { Narration } from "@/src/components/kira-narration";
import { browserSpeaks } from "@/src/lib/browser-speech";
import { Creation, Studio } from "@/src/components/kira-studio";
import { notebookStore } from "@/src/lib/notebook-store";
import { deviceOcrAvailable } from "@/src/lib/device-ocr";
import { askNotebook, chooseFiles, exceedsLocalLimit, importSource, needsReader, pdfPreview, type Pick } from "@/src/lib/notebook-input";
import {
  courseNotebook, courseOpening, holdsQuestions, notebookInput, switchNotebookChat, noteWriter,
  labels,
  type Book,
  type Kind,
  type Output,
  type Source,
} from "@/src/lib/study-notebook";

type Tab = "Sources" | "Chat" | "Studio";
type Panel =
  | "create"
  | "note"
  | "read"
  | "files"
  | "item"
  | "removeSource"
  | "removeOutput";
const icons: Record<Source["kind"], Glyph> = {
  pdf: "document-text-outline",
  word: "document-outline",
  text: "reader-outline",
  sheet: "grid-outline",
  note: "pencil-outline",
  photo: "image-outline",
};
const kinds = { pdf: "PDF", word: "Word", sheet: "Spreadsheet", note: "Note", photo: "Photo", text: "Text" };
const quantity = (n: number) => (n === 1 ? "1 source" : n + " sources");
const message = (e: unknown) => (e instanceof Error ? e.message : "Could not finish. Try again.");
const titles: Record<Panel, string> = {
  create: "New notebook",
  note: "Write a note",
  read: "Source",
  files: "Add sources",
  item: "Saved work",
  removeSource: "Remove source?",
  removeOutput: "Delete saved work?",
};

const deletionNotice = "Sources, chats and saved work will be deleted from this device. Kira history and previous uploads stay separate.";

export default function Notebooks() {
  const { user } = useAuth();
  const { book,course,title,workId } = useLocalSearchParams<{book?:string;workId?:string;course?:string;title?:string}>();
  const code=typeof course==="string"?course.trim().replace(/\s+/g," ").slice(0,32).toUpperCase():"";
  const subject=typeof title==="string"?title.trim().replace(/\s+/g," ").slice(0,90):"";
  return user ? (
    <Library key={JSON.stringify([user.id, user.universityId,code])} code={code} subject={subject} workId={typeof workId==="string" ? workId : ""} owner={user.id} campus={user.universityId} {...(typeof book==="string" ? {entry:book} : {})} />
  ) : null;
}
function Library({ owner, campus, entry, code, subject,workId }: {workId:string;code:string; subject:string; owner: string; campus: string | null; entry?:string }) {
  const { t, paper, pale, ink, muted, line, clay, soft } = useInk(),
    toast = useToast(),
    reduced = useReducedMotionPreference();
  const [reload, retry] = useState(0);
  const [partial,setPartial]=useState(false);
  const [tokens,setTokens]=useState<number>();
  const store = useMemo(() => notebookStore(owner, campus), [owner, campus,reload]);
  const [books, setBooks] = useState<Book[]>([]),
    [id, select] = useState(""),
    [panel, show] = useState<Panel>(),
    [tab, choose] = useState<Tab>("Sources");
  const [starting,setStarting]=useState(!!code && !entry);
  const [point,setPoint]=useState("");
  const [topic,setTopic]=useState("");
  const [supportsContext,setContext]=useState(false);
  const [studio, setStudio]=useState<ReturnType<typeof studioCapabilities>>();
  const [checking,setChecking]=useState(true);
  const [statusAttempt,recheck]=useState(0);
  const [membership,setMembership]=useState<PlanId|undefined>(()=>recentPlan(owner,campus));
  const maximum=notebookLimits[membership??"free"];
  const jobs=studio?.available===true;
  const [narrationEnabled,setNarrationEnabled]=useState(false);
  const [speaking,setSpeaking]=useState("");
  useEffect(()=>setSpeaking(""),[tab,id,panel]);
  const [error, fail] = useState(""),
    [stage, progress] = useState(""),
    [loading, load] = useState(true),
    [loadError, setLoadError] = useState("");
  const [name, rename] = useState(""),
    [note, write] = useState(""),
    [query, search] = useState(""),
    [sort, sortByName] = useState(false);
  const [fold, collapse] = useState({ Notes: false, Files: false });
  const [uploadFiles, setUploadFiles] = useState(false);
  const [files, setFiles] = useState<Pick[]>([]),
    [source, read] = useState<Source>(),
    [output, view] = useState<Output>();
  const preview = useMemo(() => source && pdfPreview(source), [source]);
  const requiresUpload = !uploadFiles && files.some(exceedsLocalLimit);
  const [inputHeight,resizeInput]=useState(44);
  const [drafts, change] = useState<Record<string, string>>({}),
    [tier, setTier] = useState("standard");
  const list = useRef<ScrollView>(null),
    alive = useRef(true),
    work = useRef<AbortController | null>(null);
  const retryKey = useRef<{ fingerprint: string; key: string } | null>(null);
  const book = books.find((b) => b.id === id),
    draftKey = id+"."+(book?.chat[0]?.id??"new"),
    draft = drafts[draftKey] ?? "";
  const [chatHistory,setChatHistory]=useState(false);
  const [noteState,setNoteState]=useState<"clean"|"editing"|"saving"|"saved"|"failed">("clean");
  const writer=useRef<ReturnType<typeof noteWriter>|null>(null);
  const idle=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const flushNote=useCallback(async()=>{
    clearTimeout(idle.current);
    const editing=writer.current;
    if(!editing?.pending())return;
    if(alive.current)setNoteState("saving");
    try{
      await editing.flush();
      if(alive.current&&writer.current===editing)setNoteState(editing.pending()?"editing":"saved");
    }catch(e){
      if(alive.current&&writer.current===editing)setNoteState("failed");
      throw e;
    }
  },[]);
  const editNote=useCallback((patch:{name?:string;text?:string})=>{
    writer.current?.edit(patch);
    if(!writer.current?.pending())return;
    setNoteState("editing");
    clearTimeout(idle.current);
    idle.current=setTimeout(()=>void flushNote().catch(()=>{}),550);
  },[flushNote]);
  useFocusEffect(useCallback(()=>{
    const flush=()=>void flushNote().catch(()=>{});
    const subscription=AppState.addEventListener("change",state=>{if(state!=="active")flush();});
    return ()=>{subscription.remove();flush();};
  },[flushNote]));
  const opened = useRef<string|undefined>(undefined);
  useEffect(()=>{
    const target=entry+"."+workId;
    if(!entry||opened.current===target||loading)return;
    opened.current=target;
    const saved=books.find(item=>item.id===entry);
    if(workId){
      const item=saved?.outputs.find(o=>o.id===workId);
      if(!saved||!item){fail("This Studio item is no longer in your library.");return;}
      select(saved.id);choose("Studio");view(item);show("item");return;
    }
    const note=saved?.sources.find(source=>source.kind==="note");
    if(!saved||!note)return;
    select(saved.id);choose("Sources");read(note);show("read");
  },[entry,workId,books,loading]);
  const selected = book?.sources.filter((s) => s.selected) ?? [];
  const count = selected.length;
  const busy = Boolean(stage);
  const [action, setAction] = useState<{ id: string; kind: "rename" | "delete" }>();
  const target = action && books.find((b) => b.id === action.id);
  const matched = books.filter((b) =>
    [b.title, ...b.sources.map((s) => s.name)].join(" ").toLowerCase().includes(query.toLowerCase().trim()),
  );
  if (sort) matched.sort((a, b) => a.title.localeCompare(b.title));
  const selection = useBulkSelection(matched.map((b) => b.id), removeBooks, "notebooks");
  useEffect(() => {
    alive.current = true;
    let current = true;
    load(true);
    setLoadError("");
    store
      .list()
      .then(
        (items) => {
          if (current) {setBooks(items);setPartial(store.failures()>0);}
        },
        (err) => {
          if (current && reload===0) {retry(1);return;}
          if (current) setLoadError(err instanceof Error && /^(Your device could not|Could not read|Sign in again)/.test(err.message)
            ?err.message:"Unlock your phone and retry. Your saved files have been kept.");
        },
      )
      .finally(() => {
        if (current) load(false);
      });
    return () => {
      current = false;
      alive.current = false;
      work.current?.abort();
    };
  }, [store, reload]);
  useFocusEffect(useCallback(()=>{
    const ctrl=new AbortController();
    setChecking(true);
    type Status = Parameters<typeof studioCapabilities>[0] & {
      credits?:{weeklyRemaining:number}; tier:string; subscription?:SubscriptionAccess; narrationEnabled?:boolean; contextVersion?:number;
    };
    void api<Status>("/v1/ai/status",{cache:"no-store",signal:ctrl.signal,timeoutMs:12000})
      .then(s=>{
        if(ctrl.signal.aborted)return;
        const tier=s.tier==="pro"?"pro":"standard";
        const access=s.subscription??{currentTier:tier};
        rememberPlan(owner,campus,access);
        setMembership(currentPlan(access,Date.now()));
        setTokens(s.credits?.weeklyRemaining);
        setTier(tier);
        setNarrationEnabled(!!s.narrationEnabled);
        setStudio(studioCapabilities(s));
        setContext((s.contextVersion??1)>=2);
      }).catch(()=>{if(!ctrl.signal.aborted)setStudio(undefined);})
      .finally(()=>{if(!ctrl.signal.aborted)setChecking(false);});
    return ()=>ctrl.abort();
  },[owner,campus,statusAttempt]));
  useFocusEffect(useCallback(() => () => {
    if (panel === "files") work.current?.abort();
  }, [panel]));
  const back = useCallback(() => {
    if (selection.active) {
      selection.cancel();
      return;
    }
    if (work.current) {
      if (panel === "files") { work.current.abort(); return; }
      toast("Please wait for this step to finish.", "info");
      return;
    }
    Keyboard.dismiss();
    fail("");
    if (panel==="note") {
      // Keep the editor open on a write error so the student can retry.
      void run("Saving note…",async()=>{
        await flushNote();
        writer.current=null;
        write("");read(undefined);show(undefined);
      });
      return;
    }
    if (panel) {
      if (panel === "removeSource") show("read");
      else if (panel === "removeOutput") show("item");
      else {
        if (panel === "files") setFiles([]);
        show(undefined);
      }
      return;
    }
    if (id) {
      select("");
      search("");
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: "/ai", params: { mode: "study" } });
  }, [id, panel, toast, selection.active, selection.cancel]);
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        back();
        return true;
      });
      return () => sub.remove();
    }, [back]),
  );
  function enter(b: Book) {
    collapse({ Notes: false, Files: false });
    select(b.id);
    show(undefined);
    choose(b.sources.length ? "Chat" : "Sources");
    fail("");
    search("");
  }
  function open(page: Panel) {
    fail("");
    show(page);
  }
  function setTab(next: Tab) {
    Keyboard.dismiss();
    fail("");
    choose(next);
    show(undefined);
  }
  function noteEditor(s?: Source) {
    if(!book)return;
    writer.current=noteWriter(book,s?.id??randomUUID(),async draft=>{
      // The store verifies the owner on every write, including a final flush
      // while this screen is leaving the navigation stack.
      const next={...draft,updated:Date.now()};
      await store.save(next);
      if(alive.current)setBooks(all=>[next,...all.filter(x=>x.id!==next.id)]);
    },plainNote);
    setNoteState("clean");
    read(s);
    rename(s?.name ?? "");
    write(s?.text ?? "");
    open("note");
  }
  function openFile(s: Source) {
    read(s);
    open("read");
  }
  function openOutput(o: Output) {
    view(o);
    open("item");
  }
  async function run(label: string, task: (signal: AbortSignal) => Promise<void>) {
    if (work.current) return;
    const ctrl = new AbortController();
    work.current = ctrl;
    progress(label);
    fail("");
    try {
      await task(ctrl.signal);
    } catch (e) {
      if (alive.current) {
        if (e instanceof ApiError && e.details?.retryWithNewKey === true) retryKey.current = null;
        fail(ctrl.signal.aborted
          ? panel === "files" ? "Reading stopped. You can retry the remaining files." :
            tab==="Studio" ? "Stopped waiting. Open Saved work to continue." : "Stopped waiting. Retry to check the same request."
          : message(e));
      }
    } finally {
      if (work.current === ctrl) {
        work.current = null;
        if (alive.current) progress("");
      }
    }
  }
  async function save(b: Book) {
    if (!alive.current) return;
    const next = { ...b, updated: Date.now() };
    await store.save(next,maximum);
    if (alive.current) setBooks((all) => [next, ...all.filter((x) => x.id !== b.id)]);
  }
  function newTitle() {
    rename("");
    open("create");
  }
  function saveTitle() {
    void run("Saving notebook…", async () => {
      const title = name.trim();
      if (!title) throw new Error("Enter a notebook title.");
      const next: Book = { id: randomUUID(), title, chat: [], outputs: [], sources: [], updated: Date.now() };
      await save(next);
      enter(next);
    });
  }

  async function removeBooks(ids: string[]) {
    // The store serializes encrypted file operations. Keep only unfinished items
    // selected for retry if the device runs into trouble midway through.
    const removed = new Set<string>();
    try {
      for (const key of ids) {
        await store.remove(key);
        removed.add(key);
      }
    } catch {
      const partial = removed.size ? removed.size + " deleted. " : "";
      throw new Error(partial + "Could not finish deleting. Check your device storage and retry.");
    } finally {
      if (alive.current && removed.size) {
        setBooks((all) => all.filter((item) => !removed.has(item.id)));
        change((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !removed.has(key.split(".")[0]!))));
        if (removed.has(id)) select("");
        read(undefined);
        view(undefined);
      }
    }
    if (alive.current) toast(ids.length === 1 ? "Notebook deleted" : "Notebooks deleted", "success");
  }

  function notebookMenu(item: Book) {
    return (
      <HeaderMenu
        label={book ? "Notebook options" : "Options for " + item.title}
        dropdown
        disabled={busy}
        items={[
          {
            label: "Rename notebook", icon: "create-outline",
            onPress: () => { fail(""); rename(item.title); setAction({ id: item.id, kind: "rename" }); },
          },
          {
            label: "Delete notebook", icon: "trash-outline", destructive: true,
            onPress: () => { fail(""); setAction({ id: item.id, kind: "delete" }); },
          },
        ]}
      />
    );
  }
  function closeAction() {
    if (work.current) return;
    fail("");
    setAction(undefined);
  }
  function confirmAction() {
    if (!target || !action) return;
    void run("Saving changes…", async () => {
      if (action.kind === "delete") await removeBooks([target.id]);
      else {
        const title = name.trim();
        if (!title) throw new Error("Enter a notebook title.");
        await save({ ...target, title });
      }
      setAction(undefined);
    });
  }

  function erase() {
    if (!book) return;
    void run("Saving changes…", async () => {
      if (panel === "removeSource")
        await save({ ...book, sources: book.sources.filter((s) => s.id !== source?.id) });
      else {
        // Deleting an unfinished recording releases unused minutes, never
        // minutes already delivered or paid for by this notebook.
        const spent=output?.audioPlan ? output.readyParts===undefined ?
          Math.min(output.audioPlan.minutes,(output.chapters?.length??0)*(output.audioPlan.partMinutes??5)) : output.readyParts*2 : 0;
        await save({...book,removedAudioMinutes:(book.removedAudioMinutes??0)+spent,
          outputs:book.outputs.filter(o=>o.id!==output?.id)});
      }
      show(undefined);
      read(undefined);
      view(undefined);
    });
  }
  function addNote() {
    if(!book||!writer.current)return;
    void run("Saving note…",async()=>{
      if(!plainNote(note).trim())throw Error("Type or paste your notes first.");
      await flushNote();
      writer.current=null;
      collapse(old=>({...old,Notes:false}));
      write("");read(undefined);
      setTab("Sources");
      toast("Note saved.","success");
    });
  }
  function switchChat(chatId?:string) {
    if(!book||work.current)return;
    Keyboard.dismiss();
    void run("Opening conversation…",async()=>{
      await save(switchNotebookChat(book,chatId));
      retryKey.current=null;
      resizeInput(44);
      setChatHistory(false);
      setTab("Chat");
    });
  }
  function pick() {
    void run("Choosing files…", async (signal) => {
      const found = await chooseFiles();
      if (found.length && !signal.aborted) {
        setUploadFiles(!deviceOcrAvailable());
        setFiles(found);
        open("files");
      }
    });
  }
  function addFiles() {
    if (!book) return;
    void run("Adding sources…", async (signal) => {
      collapse((old) => ({ ...old, Files: false }));
      let next = book;
      for (const file of files) {
        if (signal.aborted) return;
        const s = await importSource(file, owner, tier, signal, progress, uploadFiles);
        if (signal.aborted) return;
        next = { ...next, sources: [s, ...next.sources] };
        progress("Saving " + s.name);
        await save(next);
        setFiles((old) => old.filter((p) => p.id !== file.id));
      }
      setTab("Sources");
    });
  }
  function toggle(item?: Source) {
    if (!book) return;
    void run("Saving selection…", () =>
      save({
        ...book,
        sources: book.sources.map((s) =>
          item
            ? item.id === s.id
              ? { ...s, selected: !s.selected }
              : s
            : { ...s, selected: book.sources.length !== count },
        ),
      }),
    );
  }
  function create(kind: Kind | "chat", plan?: AudioPlan, prior?:Output, focus="") {
    if (!book) return;
    if (!count) {
      setTab("Sources");
      fail("Add or select a source to continue.");
      return;
    }
    if (work.current) return;
    const question = kind === "chat" ? (focus || draft).trim() : focus;
    const typed = kind === "chat" && !focus;
    if (kind === "chat" && !question) return;
    if (typed) change(prev => ({...prev, [draftKey]: ""}));
    Keyboard.dismiss();
    void run(
      kind === "chat" ? "Reading your sources…" : "Creating " + labels[kind].toLowerCase() + "…",
      async (signal) => {
        if (kind==="audio" && !plan) throw Error("Choose a recording format in Studio.");
        if (kind==="audio" && plan) {
          if(!studio?.available) throw Error("Audio is unavailable. Check the recording service in Studio.");
          if(!prior)checkAudioPlan(plan,remainingAudioMinutes(book.outputs,book.removedAudioMinutes));
          const refs=selected.map(s=>s.id);
          if (prior && refs.join()!==prior.refs.join()) throw Error("Select the original sources before continuing this lesson.");
          const chapters=[...(prior?.chapters??[])], total=chapterCount(plan);
          const lessonId=prior?.id??randomUUID();
          const keys=prior?.chapterKeys?[...prior.chapterKeys]:Array.from({length:total},()=>randomUUID());
          if(keys.length!==total || !total || total>45)throw Error("This lesson is missing chapter information.");
          const started=prior?.created??Date.now();
          const requestTier=prior?.requestTier??tier;
          let readyParts=prior?.readyParts??0;
          const title=prior?.name??((plan.format==="podcast"?"Podcast":"Audio lesson")+" · "+book.title);
          // Persist every id before the first request. Each checkpoint replaces
          // just this output, so other recordings survive retries and restarts.
          const checkpoint=async()=>{
            const item:Output={
              id:lessonId,kind,name:title,text:"",refs,created:started,audioPlan:plan,
              serverAudio:true,readyParts,requestTier,chapters:[...chapters],chapterKeys:[...keys],
            };
            await save({...book,outputs:[item,...book.outputs.filter(o=>o.id!==lessonId)]});
            if(alive.current)view(item);
            return item;
          };
          if(!prior){
            const item=await checkpoint();
            if(alive.current && !signal.aborted)openOutput(item);
          }
          for(let i=readyParts;i<total;i++) {
            if(signal.aborted)return;
            const label="Part "+(i+1)+" of "+total+" · ";
            const resumeRender=i<chapters.length;
            if(!resumeRender){
              const direction=audioDirection(plan,i+1,chapters);
              const sources=chapterSources(book.sources,plan,i);
              const body={...notebookInput({...book,sources},"audio","",direction),
                tier:requestTier,...studioRequest(plan.format,studio.versioned)};
              progress(label+"Writing your lesson…");
              try {
                await askNotebook(body,keys[i]!,signal,stage=>progress(label+stage));
                if(signal.aborted)return;
                // The server owns the script. Save only a non-sensitive marker.
                chapters.push(plan.format==="podcast" ? "Study podcast" : "Audio lesson");
              } catch (error) {
                if(error instanceof ApiError && error.details?.retryWithNewKey===true) {
                  keys[i]=randomUUID();
                  await checkpoint();
                }
                throw error;
              }
              await checkpoint();
            }
            if(signal.aborted)return;
            const chapter=keys[i]!;
            progress(label+"Preparing audio…");
            const audio=await renderChapter(action=>api("/v1/ai/lesson",{
              method:"POST",signal,timeoutMs:34000,
              body:JSON.stringify({action,chapter,mode:plan.format,consent:true}),
            }),signal,stage=>progress(label+stage),resumeRender);
            if(signal.aborted)return;
            await store.recording(book.id,chapter,audio);
            readyParts=i+1;
            if(i===total-1)recheck(x=>x+1);
            await checkpoint();
          }
          return;
        }
        const studioAction=kind==="cards"?"flashcards":kind==="summary"||kind==="report"?kind:undefined;
        const body = { ...notebookInput(book, kind, question), tier, ...(studioAction&&studio?.versioned?{studioAction}:{}), ...(supportsContext||book.courseCode||studio?.versioned?{notebook:true}:{}) };
        const fingerprint = JSON.stringify([book.id, kind, body, ...(kind==="chat"?[draftKey]:[])]);
        const key = retryKey.current?.fingerprint === fingerprint ? retryKey.current.key : randomUUID();
        retryKey.current = { fingerprint, key };
        const result = await askNotebook(body, key, signal, progress).catch(e=>{
          if(typed && alive.current)change(prev=>prev[draftKey]?prev:{...prev,[draftKey]:question});
          throw e;
        });
        if (signal.aborted) return;
        recheck(x=>x+1);
        const refs = selected.map((s) => s.id);
        if (kind === "chat") {
          await save({ ...book, chat: [...book.chat, { id: key, question, text: result, refs }] });
          // A first message creates a thread id. Carry new typing into that thread.
          if (!book.chat.length) change(prev => {
            const next = {...prev, [id + "." + key]: prev[draftKey] ?? ""};
            delete next[draftKey];
            return next;
          });

          requestAnimationFrame(() => list.current?.scrollToEnd({ animated: !reduced }));
        } else {
          const item: Output = {
            id: key,
            kind,
            name: labels[kind] + " · " + (count === 1 ? selected[0]!.name : book.title),
            text: result,
            refs,
            created: Date.now(),
          };
          progress("Saving your work…");
          await save({ ...book, outputs: [item, ...book.outputs] });
          openOutput(item);
        }
        retryKey.current = null;
      },
    );
  }
  function copy(text: string) {
    void Clipboard.setStringAsync(text).then(
      () => toast("Copied", "success"),
      () => toast("Select the text to copy it.", "error"),
    );
  }
  const heading = { fontFamily: t.font.displayStrong, fontSize: 27, letterSpacing: -0.65, color: ink };
  const sub = { color: muted, fontFamily: t.font.body, fontSize: 14, lineHeight: 21 };
  const label = { fontFamily: t.font.semibold, fontSize: 15, color: ink };
  const input = {
    borderWidth: 1,
    borderColor: line,
    backgroundColor: soft,
    color: ink,
    fontFamily: t.font.body,
    fontSize: 16,
    minHeight: 52,
    borderRadius: 17,
    paddingHorizontal: 16,
    paddingVertical: 13,
  };
  const row = { flexDirection: "row" as const, alignItems: "center" as const, gap: 10 };
  const section = { gap: 15 };
  const selectedLabel = count === 1 ? "1 source selected" : count + " sources selected";
  const sourceLine = (refs: string[]) =>
    refs
      .map(
        (key, i) =>
          "[" + (i + 1) + "] " + (book?.sources.find((s) => key === s.id)?.name ?? "Removed source"),
      )
      .join("  ·  ");
  function beginCourse(){
    if(!point || !code || (point==="Continue"&&!topic.trim()))return;
    void run("Opening your notebook…",async signal=>{
      const next=courseNotebook(code,subject,point+(point!=="Start at the beginning"&&topic.trim()?". Topic: "+topic.trim():""),randomUUID(),randomUUID());
      await save(next);
      if(signal.aborted || !alive.current)return;
      setStarting(false);
      enter(next);
      // Save the draft and retry key before the network request. A failed
      // first lesson leaves an editable notebook, never a duplicate course.
      change(prev=>({...prev,[next.id+".new"]:courseOpening}));
      const body={...notebookInput(next,"chat",courseOpening),tier,notebook:true};
      const key=randomUUID();
      retryKey.current={key,fingerprint:JSON.stringify([next.id,"chat",body,next.id+".new"])};
      const answer=await askNotebook(body,key,signal,progress);
      if(signal.aborted || !alive.current)return;
      await save({...next,chat:[{id:key,question:courseOpening,text:answer,refs:next.sources.map(s=>s.id)}]});
      change(prev=>({...prev,[next.id+".new"]:""}));
      retryKey.current=null;
    });
  }
  function coursePicker(){
    const saved=books.find(b=>b.courseCode===code);
    const options=[["Start at the beginning","I’m new to this course"],["Continue","Pick up from my last topic"],["Revise","Help me practise for an exam"]] as const;
    return <View style={{gap:18}}>
      <View style={{gap:4}}><Text style={{...label,color:clay}}>{code}</Text>
        {!!subject&&subject.toUpperCase()!==code&&<Text style={sub}>{subject}</Text>}</View>
      {saved&&<KButton secondary icon="book-outline" label="Open my saved notebook" disabled={busy} onPress={()=>{setStarting(false);enter(saved);}}/>}
      <Text style={{...heading,fontSize:32}}>Where should we <Text style={{color:clay,fontFamily:t.font.calligraphy}}>start?</Text></Text>
      <View accessibilityRole="radiogroup" style={{gap:9}}>
        {options.map(([value,description])=><Pressable key={value} accessibilityRole="radio" accessibilityState={{checked:point===value}}
          onPress={()=>setPoint(value)} disabled={busy}
          style={{...row,padding:16,borderRadius:18,borderWidth:1,borderColor:point===value?clay:line,backgroundColor:point===value?pale:paper}}>
          <View style={{flex:1,gap:4}}><Text style={label}>{value}</Text><Text style={sub}>{description}</Text></View>
          <Ionicons name={point===value?"radio-button-on":"radio-button-off"} size={20} color={point===value?clay:muted}/>
        </Pressable>)}
      </View>
      {point && point!=="Start at the beginning" ? <TextInput accessibilityLabel="Starting topic" value={topic} onChangeText={setTopic} maxLength={180}
        editable={!busy} placeholderTextColor={muted} placeholder={point==="Continue"?"What topic did you reach?":"Focus topic (optional)"} style={input}/> : null}
      <Text style={sub}>We’ll save a notebook on this device. Add your course materials later for answers with page references.</Text>
      <KButton label="Start with Kira" icon="arrow-forward" disabled={!point||busy||(point==="Continue"&&!topic.trim())} onPress={beginCourse}/>
      <KButton secondary label="Browse my notebooks" disabled={busy} onPress={()=>setStarting(false)}/>
    </View>;
  }
  function shelf() {
    return (
      <View style={{ gap: 19 }}>
        <Text style={{ ...heading, fontSize: 37, letterSpacing: -1.25 }}>
          My <Text style={{ color: clay, fontFamily: t.font.calligraphy }}>notebooks</Text>
        </Text>
        <View
          style={{
            ...row,
            borderRadius: 19,
            backgroundColor: paper,
            borderWidth: 1,
            borderColor: line,
            paddingLeft: 15,
            paddingRight: 7,
          }}
        >
          <Ionicons name="search-outline" color={muted} size={19} />
          <TextInput
            accessibilityLabel="Search notebooks"
            editable={!selection.active}
            value={query}
            onChangeText={search}
            placeholder="Search titles or files"
            placeholderTextColor={muted}
            style={{ ...label, fontFamily: t.font.body, flex: 1, minWidth: 0, height: 48 }}
          />
          {query ? (
            <IconKey disabled={selection.active} label="Clear search" icon="close" onPress={() => search("")} />
          ) : (
            <IconKey
              disabled={selection.active}
              label={sort ? "Sort by recent" : "Sort by title"}
              icon={sort ? "text-outline" : "swap-vertical-outline"}
              onPress={() => sortByName(!sort)}
            />
          )}
        </View>
        {membership && <Text style={{...sub,fontSize:13}}>
          {books.length}{Number.isFinite(maximum)?" of "+maximum:""} notebooks · {membership[0]!.toUpperCase()+membership.slice(1)}
        </Text>}
        <KButton disabled={selection.active} label="New notebook" icon="add" onPress={newTitle} />
        {books.length ? (
          <View style={{ marginTop: 8 }}>
            <Text style={{ ...heading, fontSize: 21, marginBottom: 5 }}>
              {query ? "Results" : sort ? "By title" : "Recent notebooks"}
            </Text>
            {matched.map((b, i) => (
              <Reveal key={b.id} delay={Math.min(i, 5) * 40}>
                <View style={{ ...row, borderBottomWidth: 1, borderColor: line }}>
                  <Pressable
                    accessibilityRole={selection.active ? "checkbox" : "button"}
                    accessibilityLabel={(selection.active ? "Select " : "Open ") + b.title}
                    accessibilityState={selection.active ? { checked: selection.checked.has(b.id) } : {}}
                    accessibilityHint={selection.active ? "Tap to toggle selection" : "Hold to select notebooks"}
                    disabled={busy || selection.busy}
                    onLongPress={() => { Keyboard.dismiss(); selection.start(b.id); }}
                    onPress={() => selection.active ? selection.toggle(b.id) : enter(b)}
                    style={({ pressed }) => ({
                      ...row,
                      flex: 1,
                      backgroundColor: pressed ? soft : selection.checked.has(b.id) ? pale : "transparent",
                      gap: 14,
                      paddingVertical: 15,
                      paddingRight: 8,
                      borderRadius: 12,
                    })}
                  >
                    <Cover index={b.id.charCodeAt(0) % 4} />
                    <View style={{ flex: 1, gap: 4 }}>
                      <Text style={{ ...label, fontSize: 16 }} numberOfLines={2}>
                        {b.title}
                      </Text>
                      <Text style={{ ...sub, fontSize: 12 }}>
                        {quantity(b.sources.length)} · {b.outputs.length} saved ·{" "}
                        {new Date(b.updated).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}
                      </Text>
                    </View>
                    {selection.active && <SelectionMark selection={selection} id={b.id} />}
                  </Pressable>
                  {!selection.active && notebookMenu(b)}
                </View>
              </Reveal>
            ))}
            {!matched.length && <Text style={sub}>No titles or sources match your search.</Text>}
          </View>
        ) : (
          <View style={{ alignItems: "center", paddingTop: 46, gap: 16 }}>
            <Cover big />
            <Text style={{ ...heading, fontSize: 23, textAlign: "center" }}>Start with a subject</Text>
            <Text style={{ ...sub, textAlign: "center", maxWidth: 272 }}>
              Add your lecture notes, ask questions and turn what you read into revision material.
            </Text>
          </View>
        )}
        <Text style={{ ...sub, fontSize: 12, lineHeight: 18 }}>
          {Platform.OS === "web"
            ? "Notebooks are kept in this browser session."
            : "Notebooks are encrypted on this device. Uninstalling the app removes them."}
        </Text>
      </View>
    );
  }
  function sources(b: Book) {
    return (
      <View style={section}>
        <Text style={heading}>Study material</Text>
        <View style={row}>
          <KButton style={{ flex: 1 }} onPress={pick} icon="add" label="Add files" disabled={busy} />
          <KButton
            style={{ flex: 1 }}
            onPress={() => noteEditor()}
            icon="pencil-outline"
            label="Write note"
            secondary
            disabled={busy}
          />
        </View>
        {b.sources.length ? (
          <>
            <View style={{ ...row, justifyContent: "space-between" }}>
              <Text style={{ ...sub, fontSize: 13 }}>{selectedLabel}</Text>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => toggle()}
                style={{ paddingVertical: 13 }}
              >
                <Text style={{ ...label, fontSize: 13, color: clay }}>
                  {count === b.sources.length ? "Clear all" : "Select all"}
                </Text>
              </Pressable>
            </View>
            {(["Notes", "Files"] as const).map((group) => {
              const rows = b.sources.filter((s) => (s.kind === "note") === (group === "Notes"));
              return rows.length ? (
                <View key={group} style={{ gap: 10 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: !fold[group] }}
                    onPress={() => collapse((old) => ({ ...old, [group]: !old[group] }))}
                    style={{
                      ...row,
                      backgroundColor: soft,
                      borderRadius: 14,
                      minHeight: 44,
                      paddingHorizontal: 12,
                    }}
                  >
                    <Ionicons
                      name={fold[group] ? "chevron-forward" : "chevron-down"}
                      size={16}
                      color={clay}
                    />
                    <Text style={{ ...label, flex: 1 }}>{group}</Text>
                    <Text style={{ ...sub, color: clay, fontSize: 12 }}>
                      {rows.filter((r) => r.selected).length} of {rows.length} selected
                    </Text>
                  </Pressable>
                  {!fold[group] &&
                    rows.map((s) => (
                      <View
                        key={s.id}
                        style={{ ...row, borderBottomWidth: 1, borderColor: line, paddingBottom: 14, gap: 2 }}
                      >
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={"Read " + s.name}
                          onPress={() => openFile(s)}
                          style={{ ...row, flex: 1 }}
                        >
                          <View
                            style={{
                              height: 46,
                              width: 43,
                              backgroundColor: pale,
                              alignItems: "center",
                              justifyContent: "center",
                              borderRadius: 14,
                            }}
                          >
                            <Ionicons name={icons[s.kind]} size={22} color={clay} />
                          </View>
                          <View style={{ flex: 1, gap: 3 }}>
                            <Text numberOfLines={2} style={label}>
                              {s.name}
                            </Text>
                            <Text style={{ ...sub, fontSize: 12 }}>
                              {kinds[s.kind]} · {s.text.trim().split(/\s+/).length.toLocaleString()}{" "}
                              {s.text.trim().includes(" ") || s.text.trim().includes("\n") ? "words" : "word"}
                            </Text>
                            {s.kind === "pdf" && s.text.startsWith("[Document source:") && (
                              s.text.slice(0, 200).includes("Selected source excerpts") ?
                                <Text style={{ ...sub, color: clay, fontSize: 12 }}>Partial text · review pages</Text>
                                : s.text.slice(0, 200).includes("Scanned pages") ?
                                  <Text style={{ ...sub, color: clay, fontSize: 12 }}>Check scan text</Text> : null
                            )}
                          </View>
                        </Pressable>
                        <Pressable
                          disabled={busy}
                          accessibilityRole="checkbox"
                          accessibilityLabel={"Use " + s.name}
                          accessibilityState={{ checked: s.selected }}
                          onPress={() => toggle(s)}
                          style={{ width: 44, height: 46, alignItems: "center", justifyContent: "center" }}
                        >
                          <Ionicons
                            name={s.selected ? "checkbox" : "square-outline"}
                            size={23}
                            color={s.selected ? clay : muted}
                          />
                        </Pressable>
                      </View>
                    ))}
                </View>
              ) : null;
            })}
            <Text style={{ ...sub, fontSize: 13 }}>
              Tap a title for details. Checked sources are used in Chat and Studio.
            </Text>
            <KButton
              onPress={() => setTab("Chat")}
              label="Ask Kira"
              icon="sparkles-outline"
              secondary
              disabled={!count || busy}
            />
          </>
        ) : (
          <View style={{ alignItems: "center", paddingVertical: 46, gap: 17 }}>
            <Cover big />
            <Text style={{ ...heading, fontSize: 22 }}>Bring your notes together</Text>
            <Text style={{ ...sub, textAlign: "center", maxWidth: 285 }}>
              Add PDFs, Word documents, Excel sheets, photos or text. You can also type or paste your own
              notes.
            </Text>
          </View>
        )}
      </View>
    );
  }
  function chat(b: Book) {
    // A past question can ask for itself: real questions first, and one more like it on request.
    const papers = selected.some((s) => holdsQuestions(s.text));
    return (
      <View style={{ gap: 24 }}>
        {!b.chat.length ? (
          <View style={{ gap: 22, paddingTop: 14 }}>
            <Text style={{ ...heading, fontSize: 32 }}>
              What would you like{"\n"}
              <Text style={{ fontFamily: t.font.calligraphy, color: clay }}>to understand?</Text>
            </Text>
            {count ? (
              <>
                {(papers
                  ? [
                      "Ask me the questions one at a time.",
                      "Explain question 1 step by step.",
                      "Which topics come up most often?",
                    ]
                  : [
                      "Explain the main ideas step by step.",
                      "Summarize the key points for revision.",
                      "Give me a worked example.",
                    ]
                ).map((q) => (
                  <Pressable
                    accessibilityRole="button"
                    key={q}
                    onPress={() => change((prev) => ({ ...prev, [draftKey]: q }))}
                    style={{ ...row, paddingBottom: 17, borderBottomWidth: 1, borderColor: line }}
                  >
                    <Text style={{ ...label, flex: 1, lineHeight: 22, fontFamily: t.font.medium }}>{q}</Text>
                    <Ionicons
                      name="arrow-forward"
                      color={clay}
                      size={18}
                      style={{ transform: [{ rotate: "-35deg" }] }}
                    />
                  </Pressable>
                ))}
              </>
            ) : (
              <KButton label="Choose sources" icon="documents-outline" onPress={() => setTab("Sources")} />
            )}
          </View>
        ) : (
          b.chat.map((entry) => (
            <View key={entry.id} style={{ gap: 12 }}>
              <View
                style={{
                  alignSelf: "flex-end",
                  padding: 15,
                  backgroundColor: pale,
                  borderRadius: 22,
                  borderBottomRightRadius: 5,
                  maxWidth: "90%",
                }}
              >
                <Text selectable style={{ ...label, fontFamily: t.font.body, lineHeight: 23 }}>
                  {entry.question}
                </Text>
              </View>
              <View style={{width:7,height:7,borderRadius:4,backgroundColor:clay}}/>
              <StudyAnswer value={entry.text} />
              <View style={row}>
                <Text style={{ ...sub, flex: 1, fontSize: 12 }}>{sourceLine(entry.refs)}</Text>
                {(Platform.OS==="android" || narrationEnabled || browserSpeaks()) &&
                  <Pressable accessibilityRole="button" accessibilityLabel={speaking===entry.id?"Stop reading":"Read aloud"}
                    onPress={()=>setSpeaking(active=>active===entry.id?"":entry.id)}
                    style={{width:44,height:44,alignItems:"center",justifyContent:"center"}}>
                    <Ionicons name={speaking===entry.id?"stop-circle-outline":"volume-medium-outline"} size={17} color={muted}/>
                  </Pressable>}
                <Pressable accessibilityRole="button" accessibilityLabel="Copy response" onPress={() => copy(entry.text)}
                  style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="copy-outline" size={15} color={muted} />
                </Pressable>
              </View>
              {speaking===entry.id && <Narration compact text={entry.text} available={narrationEnabled}/>}
              {papers && entry === b.chat.at(-1) ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {["Next question", "One more like it", "Show me the solution"].map((q) => (
                    <Pressable
                      key={q}
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => create("chat", undefined, undefined, q)}
                      style={{
                        minHeight: 44,
                        justifyContent: "center",
                        paddingHorizontal: 15,
                        borderWidth: 1,
                        borderColor: line,
                        borderRadius: 14,
                        opacity: busy ? 0.5 : 1,
                      }}
                    >
                      <Text style={{ ...label, fontSize: 14, fontFamily: t.font.medium }}>{q}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>
          ))
        )}
      </View>
    );
  }
  function detail() {
    if (panel === "create" || panel === "note")
      return (
        <View style={section}>
          <Text style={heading}>{panel === "note" && source ? "Edit note" : titles[panel]}</Text>
          <TextInput
            accessibilityLabel="Title"
            maxLength={100}
            style={input}
            placeholder={panel === "note" ? "Note title" : "e.g. Engineering Mathematics"}
            placeholderTextColor={muted}
            value={name}
            onChangeText={value=>{rename(value);if(panel==="note")editNote({name:value});}}
            autoFocus
            editable={!busy}
          />
          {panel === "note" ? <>
            <NoteEditor value={note} onChange={text=>{write(text);editNote({text});}} disabled={busy}/>
            <Text accessibilityLiveRegion="polite" style={{...sub,color:noteState==="failed"?t.error:muted}}>
              {noteState==="failed"?"Couldn’t save. Tap Save to retry.":noteState==="saving"?"Saving…":
                noteState==="saved"?Platform.OS==="web"?"Saved in this browser session":"Saved on this device":
                !note.trim()&&source?"Add text before saving. The last saved version is kept.":"Changes save automatically"}
            </Text>
          </> : null}
          <KButton
            label={panel === "note" ? "Save note" : "Create notebook"}
            onPress={panel === "note" ? addNote : saveTitle}
            disabled={busy || !(panel === "note" ? note : name).trim()}
          />
        </View>
      );
    if (panel === "files")
      return (
        <View style={section}>
          <Text style={heading}>Add sources</Text>
          {files.some(needsReader) && deviceOcrAvailable() && (
            <View style={{ ...row, borderRadius: 16, padding: 4, backgroundColor: soft, gap: 4 }}>
              {[false, true].map((online) => (
                <Pressable key={String(online)} accessibilityRole="radio" accessibilityState={{ checked: uploadFiles === online }}
                  disabled={busy} onPress={() => { fail(""); setUploadFiles(online); }}
                  style={({ pressed }) => ({ flex: 1, minHeight: 46, padding: 8, borderRadius: 13, alignItems: "center",
                    justifyContent: "center", opacity: pressed ? 0.6 : 1, backgroundColor: uploadFiles === online ? paper : soft })}>
                  <Text style={{ ...label, color: uploadFiles === online ? clay : muted, textAlign: "center" }}>
                    {online ? "Private upload" : "On device"}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
          <Text style={sub}>
            {requiresUpload ? "For PDFs over 24 MB, remove the file or choose private upload."
              : files.some(needsReader) && uploadFiles
                ? "Only PDFs and photos are uploaded. Reading scans and photos uses your allowance. Other files stay on this device."
                : "Your notebook saves the text on this device. Kira receives selected excerpts when you ask a question or create study material."}
          </Text>
          {files.map((p) => (
            <View key={p.id} style={{ ...row, borderBottomWidth: 1, borderColor: line }}>
              <Text style={{ ...label, flex: 1 }} numberOfLines={2}>
                {p.file.name}
              </Text>
              <IconKey
                icon="close"
                disabled={busy}
                label={"Remove " + p.file.name}
                onPress={() => setFiles(files.filter((f) => f.id !== p.id))}
              />
            </View>
          ))}
          <KButton
            onPress={addFiles}
            disabled={busy || !files.length || requiresUpload}
            label={(uploadFiles && files.some(needsReader) ? "Upload and add " : "Add ") + quantity(files.length)}
          />
          <KButton secondary onPress={pick} label="Choose different files" disabled={busy} />
        </View>
      );
    if (!book) return null;
    if (panel === "removeSource" || panel === "removeOutput")
      return (
        <View style={section}>
          <Text style={heading}>{titles[panel]}</Text>
          <Text style={sub}>
            {panel === "removeSource"
                ? "Existing answers and saved work will stay in this notebook."
                : "This creation will be removed from this notebook."}{" "}
            Kira history and previous uploads are separate.
          </Text>
          <KButton disabled={busy} label="Confirm removal" onPress={erase} />
          <KButton secondary label="Cancel" onPress={back} />
        </View>
      );
    if (panel === "read" && source)
      return (
        <View style={section}>
          <Text style={heading}>{source.name}</Text>
          <View style={row}>
            {source.kind === "note" ? (
              <KButton style={{ flex: 1 }} secondary label="Edit note" onPress={() => noteEditor(source)} />
            ) : null}
            {source.mediaId ? (
              <KButton
                style={{ flex: 1 }}
                secondary
                disabled={busy}
                label="Open original"
                onPress={() =>
                  void run("Opening file…", async () => {
                    const { url } = await api<{ url: string }>("/v1/media/" + source.mediaId + "/access", {
                      method: "POST",
                    });
                    await Linking.openURL(url);
                  })
                }
              />
            ) : null}
            {source.kind!=="pdf" && source.kind!=="photo" &&
              <IconKey label="Copy text" icon="copy-outline" onPress={() => copy(source.kind === "note" ? plainNote(source.text) : source.text)} />}
            <IconKey label="Remove source" icon="trash-outline" onPress={() => open("removeSource")} />
          </View>
          {preview && <Text style={{ ...sub, color: preview.partial || preview.scan ? clay : muted }}>{preview.summary}</Text>}
          {source.kind === "pdf" || source.kind === "photo" ? (
            <View style={{ ...row, backgroundColor:soft, borderRadius:18, padding:16 }}>
              <Ionicons name="lock-closed-outline" color={clay} size={20}/>
              <Text style={{...sub,flex:1}}>Kira uses this source privately. Check numbers and formulas against the original.</Text>
            </View>
          ) : source.kind === "note" ? (
            <NotePage value={source.text} />
          ) : (
            <Text selectable style={{ ...label, fontFamily: t.font.body, fontSize: 16, lineHeight: 26 }}>
              {source.text}
            </Text>
          )}
        </View>
      );
    if (panel === "item" && output)
      return (
        <View style={section}>
          <View style={row}>
            <Text style={{ ...heading, flex: 1 }}>{labels[output.kind]}</Text>
            {output.kind!=="audio" && <IconKey label="Copy work" icon="copy-outline" onPress={() => copy(output.text)} />}
            <IconKey label="Delete work" icon="trash-outline" disabled={busy} onPress={() => open("removeOutput")} />
          </View>
          <Creation busy={busy} jobs={jobs} bookId={id} key={output.id} output={output} narrationEnabled={narrationEnabled} resume={()=>create("audio",output.audioPlan,output)} />
          <Text style={{ ...sub, fontSize: 12 }}>{sourceLine(output.refs)}</Text>
        </View>
      );
    return null;
  }
  const inChat = book && !panel && tab === "Chat";
  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: paper }}>
      <Bloom height={panel ? 120 : book ? 185 : 285} />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1, width: "100%", maxWidth: 720, alignSelf: "center" }}
      >
        <View style={{ ...row, paddingHorizontal: 9, paddingVertical: 6, gap: 4 }}>
          {selection.active ? (
            <BulkHeader selection={selection} count={matched.length} description={deletionNotice} />
          ) : (
            <>
              <IconKey icon="arrow-back" label="Go back" onPress={back} />
              <Text
                numberOfLines={1}
                style={{ flex: 1, fontFamily: t.font.displayStrong, color: ink, fontSize: 21 }}
              >
                {book?.title ?? "Kira"}
              </Text>
              {panel==="note"&&<Pressable onPress={addNote} disabled={!note.trim()||busy} accessibilityLabel="Save note"
                accessibilityRole="button" style={{minHeight:44,paddingHorizontal:12,justifyContent:"center",opacity:!note.trim()||busy?0.45:1}}>
                <Text style={{fontFamily:t.font.bold,fontSize:16,color:clay}}>Save</Text>
              </Pressable>}
              {book && !panel ? (
                <>
                  {tab==="Chat"&&<IconKey label="Notebook conversations" icon="time-outline"
                    disabled={busy} onPress={()=>{Keyboard.dismiss();setChatHistory(true);}}/>}
                  {tab==="Chat"&&<IconKey label="New notebook chat" icon="create-outline"
                    disabled={busy||!book.chat.length} onPress={()=>switchChat()}/>}
                  <IconKey label="Add source" icon="add" onPress={pick} disabled={busy} />
                  {notebookMenu(book)}
                </>
              ) : !panel && matched.length ? <BulkMenu selection={selection} disabled={busy} /> : null}
            </>
          )}
        </View>
        {book && !panel && (
          <>
            <View
              style={{
                ...row,
                gap: 4,
                backgroundColor: paper,
                borderColor: line,
                borderWidth: 1,
                borderRadius: 18,
                marginHorizontal: 14,
                padding: 4,
              }}
            >
              {(["Sources", "Chat", "Studio"] as const).map((item) => (
                <Pressable
                  key={item}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: item === tab, disabled: busy }}
                  disabled={busy}
                  style={{
                    flex: 1,
                    alignItems: "center",
                    justifyContent: "center",
                    flexDirection:"row",gap:5,
                    backgroundColor: tab === item ? pale : "transparent",
                    minHeight: 44,
                    borderRadius: 14,
                  }}
                  onPress={() => setTab(item)}
                >
                  <Ionicons size={16} color={tab===item?clay:muted} name={item==="Chat"?"chatbubble-ellipses-outline":item==="Sources"?"documents-outline":"headset-outline"}/>
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82}
                    style={{ fontFamily: tab===item?t.font.bold:t.font.medium, color: tab === item ? clay : muted, fontSize: 13,flexShrink:1 }}
                  >
                    {item}
                  </Text>
                </Pressable>
              ))}
            </View>
            {tab !== "Sources" && (
              <Pressable
                disabled={busy}
                accessibilityRole="button"
                onPress={() => setTab("Sources")}
                style={{ ...row, paddingHorizontal: 22, paddingTop: 14, gap: 6 }}
              >
                <Ionicons name="documents-outline" size={15} color={clay} />
                <Text style={{ ...sub, fontSize: 13, color: clay }}>{selectedLabel}</Text>
                <Ionicons name="chevron-down" color={clay} size={13} />
              </Pressable>
            )}
          </>
        )}
        <KeyboardScrollView
          ref={list}
          key={panel ?? (book ? tab==="Chat"?draftKey:tab : "shelf")}
          onLayout={() => {
            if (inChat && book?.chat.length) list.current?.scrollToEnd({ animated: false });
          }}
          keyboardShouldPersistTaps="handled"
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 21, paddingBottom: 32, paddingTop: 23 }}
        >
          {!!partial&&!loading&&<Pressable onPress={()=>retry(x=>x+1)} style={{paddingVertical:12}}><Text style={sub}>Some recent changes could not be opened. Showing available copies. Tap to retry.</Text></Pressable>}
          {tokens!=null&&!loading&&!inChat&&<Pressable accessibilityRole="button" onPress={()=>router.push("/ai-subscription")} style={{alignSelf:"flex-end",marginBottom:12,paddingVertical:7,paddingHorizontal:12,borderRadius:18,backgroundColor:pale}}><Text style={{...label,color:clay}}>{tokens.toLocaleString()} tokens left this week ›</Text></Pressable>}
          <Reveal>
            {loading ? (
              <View style={{ gap: 20 }}>
                <ListSkeleton count={3} />
              </View>
            ) : loadError ? (
              <View style={section}>
                <Text style={sub}>{loadError}</Text>
                <KButton label="Retry" onPress={() => retry(reload + 1)} />
              </View>
            ) : panel ? (
              detail()
            ) : !book ? (
              starting ? coursePicker() : shelf()
            ) : tab === "Sources" ? (
              sources(book)
            ) : tab === "Chat" ? (
              chat(book)
            ) : (
              <Studio
                jobs={jobs}
                checking={checking}
                retry={()=>recheck(n=>n+1)}
                price={studio?.price??0}
                remaining={remainingAudioMinutes(book.outputs,book.removedAudioMinutes)}
                outputs={book.outputs}
                disabled={busy}
                selected={count}
                create={(k,p,focus)=>create(k,p,undefined,focus)}
                open={o=>openOutput(o)}
              />
            )}
          </Reveal>
        </KeyboardScrollView>
        {stage && !action ? (
          <View style={{ padding: 12 }}>
            {!panel && tab === "Chat" ? <TypingBubble/> : <WorkStatus
              label={stage}
              stop={
                ((!panel && tab !== "Sources") || panel === "files" || (panel==="item" && output?.kind==="audio")) && stage !== "Choosing files…"
                  ? () => work.current?.abort()
                  : undefined
              }
            />}
          </View>
        ) : null}
        {error && !action ? (
          <View
            style={{
              ...row,
              backgroundColor: pale,
              margin: 12,
              borderRadius: 17,
              paddingLeft: 15,
              paddingVertical: 7,
            }}
          >
            <Text accessibilityRole="alert" style={{ ...sub, flex: 1, color: clay }}>
              {error}
            </Text>
            <IconKey icon="close" label="Close error" onPress={() => fail("")} />
          </View>
        ) : null}
        {inChat ? (
          <View style={{ marginHorizontal: 15, paddingBottom: 10, gap: 8 }}>
            <View
              style={{
                ...row,
                backgroundColor: "transparent",
                paddingVertical: 6,
              }}
            >
              <TextInput
                editable
                multiline
                maxLength={3000}
                placeholder="Ask about your sources…"
                placeholderTextColor={muted}
                accessibilityLabel="Notebook question"
                onContentSizeChange={({nativeEvent})=>resizeInput(Math.max(44,Math.min(135,Math.ceil(nativeEvent.contentSize.height))))}
                scrollEnabled={Platform.OS==="web" || inputHeight>=135}
                value={draft}
                onChangeText={(q) => change((old) => ({ ...old, [draftKey]: q }))}
                style={{
                  flex: 1,
                  minHeight: 44,
                  height: draft?inputHeight:44,
                  maxHeight: 135,
                  color: ink,
                  fontFamily: t.font.body,
                  fontSize: 16,
                  paddingTop: 10,
                  paddingHorizontal: 14, backgroundColor:soft, borderRadius:22,
                  lineHeight: 23,
                }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send question"
                disabled={!draft.trim() || busy}
                onPress={() => create("chat")}
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: !draft.trim() || busy ? line : t.deepBrand,
                }}
              >
                <Ionicons name="arrow-up" size={23} color={!draft.trim() || busy ? muted : "#fff"} />
              </Pressable>
            </View>
            <Text style={{ ...sub, fontSize: 11, textAlign: "center" }}>
              Kira uses excerpts from checked sources. Verify important details.
            </Text>
          </View>
        ) : null}
      </KeyboardAvoidingView>
      {book&&chatHistory&&(
        <KeyboardModal visible transparent animationType={reduced?"none":"slide"} onRequestClose={()=>setChatHistory(false)}>
          <View style={{flex:1,backgroundColor:"#15090466",justifyContent:"flex-end"}}>
            <Pressable accessibilityLabel="Close conversations" accessibilityRole="button" onPress={()=>setChatHistory(false)} style={StyleSheet.absoluteFill}/>
            <SafeAreaView edges={["bottom"]} style={{backgroundColor:paper,borderTopLeftRadius:26,borderTopRightRadius:26,padding:20,maxHeight:"82%"}}>
              <View style={row}>
                <Text accessibilityRole="header" style={{...heading,flex:1,fontSize:22}}>Notebook chats</Text>
                <IconKey label="Close conversations" icon="close" onPress={()=>setChatHistory(false)}/>
              </View>
              <KeyboardScrollView keyboardShouldPersistTaps="handled">
                <Pressable disabled={busy||!book.chat.length} accessibilityRole="button" onPress={()=>switchChat()}
                  style={{...row,padding:14,borderRadius:15,backgroundColor:pale}}>
                  <Ionicons name="create-outline" size={18} color={clay}/>
                  <Text style={{...label,color:clay}}>{book.chat.length?"Start a new chat":"New chat open"}</Text>
                </Pressable>
                {book.chat.length>0&&<Text numberOfLines={2} style={{...sub,paddingVertical:14}}>Open · {book.chat[0]!.question}</Text>}
                {!book.otherChats?.length&&<Text style={{...sub,paddingVertical:14}}>Earlier chats in this notebook will appear here.</Text>}
                {book.otherChats?.map(item=><Pressable key={item.id} accessibilityRole="button" disabled={busy}
                  onPress={()=>switchChat(item.id)} style={{...row,paddingVertical:15,borderTopWidth:1,borderColor:line}}>
                  <Ionicons name="chatbubble-outline" size={18} color={muted}/>
                  <View style={{flex:1,gap:4}}>
                    <Text numberOfLines={2} style={label}>{item.entries[0]?.question}</Text>
                    <Text style={sub}>{item.entries.length} {item.entries.length===1?"exchange":"exchanges"}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={muted}/>
                </Pressable>)}
                {!!error&&<Text accessibilityRole="alert" style={{...sub,color:t.error}}>{error}</Text>}
              </KeyboardScrollView>
            </SafeAreaView>
          </View>
        </KeyboardModal>
      )}
      {action && target && (
        <KeyboardModal visible transparent animationType={reduced ? "none" : "fade"} onRequestClose={closeAction}>
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={{ flex: 1, backgroundColor: "#15090466", padding: 18, justifyContent: "center" }}
          >
            <Pressable accessibilityLabel="Cancel" accessibilityRole="button" onPress={closeAction} style={StyleSheet.absoluteFill} />
            <View
              accessibilityViewIsModal
              onAccessibilityEscape={closeAction}
              style={{ backgroundColor: paper, borderRadius: 22, padding: 20, alignSelf: "center", width: "100%", maxWidth: 420 }}
            >
              <KeyboardScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={section}>
                <Text accessibilityRole="header" style={{ ...heading, fontSize: 21 }}>
                  {action.kind === "rename" ? "Rename notebook" : "Delete “" + target.title + "”?"}
                </Text>
                {action.kind === "rename" ? (
                  <TextInput
                    autoFocus
                    selectTextOnFocus
                    accessibilityLabel="Notebook title"
                    maxLength={100}
                    editable={!busy}
                    value={name}
                    onChangeText={rename}
                    style={input}
                    onSubmitEditing={confirmAction}
                  />
                ) : <Text style={sub}>{deletionNotice}</Text>}
                {!!error && <Text accessibilityRole="alert" style={{ ...sub, color: t.error }}>{error}</Text>}
                <View style={row}>
                  <KButton secondary label="Cancel" disabled={busy} onPress={closeAction} style={{ flex: 1 }} />
                  <KButton
                    label={busy ? "Saving…" : action.kind === "rename" ? "Rename" : "Delete"}
                    disabled={busy || (action.kind === "rename" && !name.trim())}
                    onPress={confirmAction}
                    style={{ flex: 1 }}
                  />
                </View>
              </KeyboardScrollView>
            </View>
          </KeyboardAvoidingView>
        </KeyboardModal>
      )}
    </SafeAreaView>
  );
}
