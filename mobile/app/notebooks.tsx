import {audioDirection,chapterCount,chapterSources,type AudioPlan} from "@/src/lib/kira-audio";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import {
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
import { Creation, Studio } from "@/src/components/kira-studio";
import { notebookStore } from "@/src/lib/notebook-store";
import { deviceOcrAvailable } from "@/src/lib/device-ocr";
import { askNotebook, chooseFiles, exceedsLocalLimit, importSource, needsReader, pdfPreview, type Pick } from "@/src/lib/notebook-input";
import {
  holdsQuestions,
  notebookInput,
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
  const { book } = useLocalSearchParams<{book?:string}>();
  return user ? (
    <Library key={JSON.stringify([user.id, user.universityId])} owner={user.id} campus={user.universityId} {...(typeof book==="string" ? {entry:book} : {})} />
  ) : null;
}
function Library({ owner, campus, entry }: { owner: string; campus: string | null; entry?:string }) {
  const { t, paper, pale, ink, muted, line, clay, soft } = useInk(),
    toast = useToast(),
    reduced = useReducedMotionPreference();
  const store = useMemo(() => notebookStore(owner, campus), [owner, campus]);
  const [books, setBooks] = useState<Book[]>([]),
    [id, select] = useState(""),
    [panel, show] = useState<Panel>(),
    [tab, choose] = useState<Tab>("Sources");
  const [supportsContext,setContext]=useState(false);
  const [narrationEnabled,setNarrationEnabled]=useState(false);
  const [error, fail] = useState(""),
    [stage, progress] = useState(""),
    [loading, load] = useState(true),
    [loadError, setLoadError] = useState(""),
    [reload, retry] = useState(0);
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
    draft = drafts[id] ?? "";
  const opened = useRef<string|undefined>(undefined);
  useEffect(()=>{
    if(!entry||opened.current===entry||loading)return;
    opened.current=entry;
    const saved=books.find(item=>item.id===entry);
    const note=saved?.sources.find(source=>source.kind==="note");
    if(!saved||!note)return;
    select(saved.id);choose("Sources");read(note);show("read");
  },[entry,books,loading]);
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
          if (current) setBooks(items);
        },
        () => {
          if (current)
            setLoadError("Could not unlock your saved notebooks. Check your device storage and try again.");
        },
      )
      .finally(() => {
        if (current) load(false);
      });
    void api<{ tier: string; narrationEnabled?:boolean;contextVersion?:number }>("/v1/ai/status")
      .then((s) => {
        if (current) {setTier(s.tier==="pro"?"pro":"standard");setNarrationEnabled(!!s.narrationEnabled);setContext((s.contextVersion??1)>=2);}
      })
      .catch(() => {});
    return () => {
      current = false;
      alive.current = false;
      work.current?.abort();
    };
  }, [store, reload]);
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
          ? panel === "files" ? "Reading stopped. You can retry the remaining files." : "Stopped waiting. Retry to check the same request."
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
    await store.save(next);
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
        change((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !removed.has(key))));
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
      else await save({ ...book, outputs: book.outputs.filter((o) => o.id !== output?.id) });
      show(undefined);
      read(undefined);
      view(undefined);
    });
  }
  function addNote() {
    if (!book) return;
    void run("Saving note…", async () => {
      const text = note.trim();
      const plain = plainNote(note).trim();
      if (!plain) throw new Error("Type or paste your notes first.");
      const item: Source = {
        id: source?.id ?? randomUUID(),
        name: name.trim() || plain.split("\n")[0]!.slice(0, 64),
        text,
        kind: "note",
        selected: true,
      };
      const sources = source
        ? book.sources.map((s) => (s.id === source.id ? { ...item, selected: s.selected, ...(s.tutorialLesson ? {tutorialLesson:s.tutorialLesson} : {}) } : s))
        : [item, ...book.sources];
      await save({ ...book, sources });
      collapse((old) => ({ ...old, Notes: false }));
      write("");
      read(undefined);
      setTab("Sources");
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
  function create(kind: Kind | "chat", plan?: AudioPlan, prior?:Output, asked?: string) {
    if (!book) return;
    if (!count) {
      setTab("Sources");
      fail("Add or select a source to continue.");
      return;
    }
    if(work.current)return;
    const question = kind === "chat" ? (asked ?? draft).trim() : "";
    if(kind==="chat"&&!asked)change(prev=>({...prev,[id]:""}));
    Keyboard.dismiss();
    void run(
      kind === "chat" ? "Reading your sources…" : "Creating " + labels[kind].toLowerCase() + "…",
      async (signal) => {
        if (kind==="audio" && plan) {
          const refs=selected.map(s=>s.id);
          if (prior && refs.join()!==prior.refs.join()) throw Error("Select the original sources before continuing this lesson.");
          const chapters=[...(prior?.chapters??[])], total=chapterCount(plan);
          const lessonId=prior?.id??randomUUID();
          const keys=prior?.chapterKeys?[...prior.chapterKeys]:Array.from({length:total},()=>randomUUID());
          const started=prior?.created??Date.now();
          // Write the reservation IDs before submitting the first chapter. A dropped
          // connection can then recover it from the same account without a second charge.
          const checkpoint=async()=>{
            const item:Output={
              id:lessonId,kind,name:(plan.format==="podcast"?"Podcast":"Audio lesson")+" · "+book.title,
              text:chapters.join("\n\n"),refs,created:started,audioPlan:plan,chapters:[...chapters],chapterKeys:[...keys],
            };
            await save({...book,outputs:[item,...book.outputs.filter(o=>o.id!==lessonId)]});
            if (alive.current && prior) view(item);
            return item;
          };
          if (!prior) await checkpoint();
          for(let i=chapters.length;i<total;i++) {
            if(signal.aborted)return;
            const direction=audioDirection(plan,i+1,chapters);
            const sources=chapterSources(book.sources,plan,i);
            const body={...notebookInput({...book,sources},"audio","",direction),tier,...(supportsContext?{notebook:true}:{})};
            const label="Chapter "+(i+1)+" of "+total;
            progress(label+" · Writing your lesson…");
            try {
              const part=await askNotebook(body,keys[i]!,signal,stage=>progress(label+" · "+stage));
              if(signal.aborted)return;
              chapters.push(part);
            } catch (error) {
              // Rotate only on an explicit terminal failure from the Worker.
              if(error instanceof ApiError && error.details?.retryWithNewKey===true) {
                keys[i]=randomUUID();
                await checkpoint();
              }
              throw error;
            }
            const item=await checkpoint();
            if(alive.current && i+1===total) openOutput(item);
          }
          return;
        }
        const body = { ...notebookInput(book, kind, question), tier, ...(supportsContext?{notebook:true}:{}) };
        const fingerprint = JSON.stringify([book.id, kind, body]);
        const key = retryKey.current?.fingerprint === fingerprint ? retryKey.current.key : randomUUID();
        retryKey.current = { fingerprint, key };
        const result = await askNotebook(body, key, signal, progress).catch(e=>{
          if(kind==="chat"&&!asked&&alive.current)change(prev=>prev[id]?prev:{...prev,[id]:question});
          throw e;
        });
        if (signal.aborted) return;
        const refs = selected.map((s) => s.id);
        if (kind === "chat") {
          await save({ ...book, chat: [...book.chat, { id: key, question, text: result, refs }] });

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
              Tap a title to read it. Checked sources are used in Chat and Studio.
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
                    onPress={() => change((prev) => ({ ...prev, [id]: q }))}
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
                <Pressable accessibilityRole="button" accessibilityLabel="Copy response" onPress={() => copy(entry.text)}
                  style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                  <Ionicons name="copy-outline" size={15} color={muted} />
                </Pressable>
              </View>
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
            onChangeText={rename}
            autoFocus
            editable={!busy}
          />
          {panel === "note" ? <NoteEditor value={note} onChange={write} disabled={busy} /> : null}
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
            <IconKey label="Copy text" icon="copy-outline" onPress={() => copy(source.kind === "note" ? plainNote(source.text) : preview?.text ?? source.text)} />
            <IconKey label="Remove source" icon="trash-outline" onPress={() => open("removeSource")} />
          </View>
          {preview && <Text style={{ ...sub, color: preview.partial || preview.scan ? clay : muted }}>{preview.summary}</Text>}
          {source.kind === "photo" && (
            <Text style={sub}>Photo transcript · Check symbols and numbers against the original.</Text>
          )}
          {source.kind === "note" ? (
            <NotePage value={source.text} />
          ) : (
            <Text selectable style={{ ...label, fontFamily: t.font.body, fontSize: 16, lineHeight: 26 }}>
              {preview?.text ?? source.text}
            </Text>
          )}
        </View>
      );
    if (panel === "item" && output)
      return (
        <View style={section}>
          <View style={row}>
            <Text style={{ ...heading, flex: 1 }}>{labels[output.kind]}</Text>
            <IconKey label="Copy work" icon="copy-outline" onPress={() => copy(output.text)} />
            <IconKey label="Delete work" icon="trash-outline" onPress={() => open("removeOutput")} />
          </View>
          <Creation key={output.id} output={output} narrationEnabled={narrationEnabled} resume={()=>create("audio",output.audioPlan,output)} />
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
              {book && !panel ? (
                <>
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
                backgroundColor: paper + "d3",
                borderColor: line,
                borderWidth: 1,
                borderRadius: 19,
                marginHorizontal: 18,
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
                    backgroundColor: tab === item ? t.deepBrand : "transparent",
                    minHeight: 40,
                    borderRadius: 15,
                  }}
                  onPress={() => setTab(item)}
                >
                  <Text
                    style={{ fontFamily: t.font.semibold, color: tab === item ? "#fff" : ink, fontSize: 14 }}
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
          key={panel ?? (book ? tab : "shelf")}
          onLayout={() => {
            if (inChat && book?.chat.length) list.current?.scrollToEnd({ animated: false });
          }}
          keyboardShouldPersistTaps="handled"
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 21, paddingBottom: 32, paddingTop: 23 }}
        >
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
              shelf()
            ) : tab === "Sources" ? (
              sources(book)
            ) : tab === "Chat" ? (
              chat(book)
            ) : (
              <Studio
                narrationEnabled={narrationEnabled}
                outputs={book.outputs}
                disabled={busy}
                selected={count}
                create={create}
                open={openOutput}
              />
            )}
          </Reveal>
        </KeyboardScrollView>
        {stage && !action ? (
          <View style={{ padding: 12 }}>
            {!panel && tab === "Chat" ? <TypingBubble stop={() => work.current?.abort()} /> : <WorkStatus
              label={stage}
              stop={
                ((!panel && tab !== "Sources") || panel === "files") && stage !== "Choosing files…"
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
                backgroundColor: soft,
                paddingHorizontal: 11,
                paddingVertical: 9,
                borderWidth: 1,
                borderColor: line,
                borderRadius: 25,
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
                onChangeText={(q) => change((old) => ({ ...old, [id]: q }))}
                style={{
                  flex: 1,
                  minHeight: 44,
                  height: draft?inputHeight:44,
                  maxHeight: 135,
                  color: ink,
                  fontFamily: t.font.body,
                  fontSize: 16,
                  paddingTop: 10,
                  paddingHorizontal: 5,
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
