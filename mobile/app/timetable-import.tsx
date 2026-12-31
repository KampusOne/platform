import {updateSetupNotices} from "@/src/lib/setup-notices";
import { canReadPhoto, extractTimetable } from "@/src/lib/timetable-photo";
import { reviewSchedule } from "@/src/lib/study-scan";
import { markTimetableChanged } from "@/src/lib/alarm-refresh";
import { LinearGradient } from "expo-linear-gradient";
import { ImportProgress, useImportProgress } from "@/src/components/import-progress";
import { useEffect, useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import { Image, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ToolPage, ToolButton, ToolField } from "@/src/components/toolkit";
import { useToast } from "@/src/components/toast";
import { useAuth } from "@/src/auth/auth-context";
import { useAppearance } from "@/src/lib/appearance";
import { api, ApiError } from "@/src/lib/api";
import { pickAttachment, uploadAttachment, type StagedAttachment } from "@/src/lib/uploads";
import { writeCache } from "@/src/lib/device-cache";
import { useOwnedDraftSave } from "@/src/lib/use-owned-draft-save";
import { useOwnedDraftRestore } from "@/src/lib/use-owned-draft-restore";
import { restoreTimetableDraft } from "@/src/lib/form-drafts";
import { DraftRecovery } from "@/src/components/draft-recovery";
import { cacheScopeForUser } from "@/src/lib/request-policy";
import { syncAlarms, type Alarm } from "@/src/lib/alarms";
type Entry = {
  title: string;
  courseCode: string;
  venue: string;
  lecturer: string;
  dayOfWeek: number;
  startsAt: string;
  endsAt: string;
  reminderMinutes: number;
  reminderEnabled: boolean;
};
type Event = { title: string; startsOn: string; endsOn: string; semester: string };
function scanError(error: unknown) {
  if (error instanceof ApiError && (error.status === 429 || error.details?.reason === "IMPORT_WEEK_LIMIT")) {
    return "Automatic import is unavailable right now. Try again later or add classes manually.";
  }
  const detail =
    error instanceof Error ? error.message.replace(/[.;]?\s*no import credit was used\.?$/i, "").trim() : "";
  return detail || "Could not read the file. Your draft is kept.";
}
const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export default function ImportTimetable() {
  const { user } = useAuth();
  return <ImportTimetableForm key={user ? cacheScopeForUser(user) : "signed-out"} />;
}
function ImportTimetableForm() {
  const { kind } = useLocalSearchParams<{ kind?: string }>();
  useEffect(() => {
    if (kind === "calendar") router.replace("/academic-calendar");
  }, [kind]);
  const [notes, setNotes] = useState("");
  const { user, profile } = useAuth(),
    { theme, isDark } = useAppearance(),
    toast = useToast();
  const [scheduleLevel, setScheduleLevel] = useState(""),
    [courseCodes, setCourseCodes] = useState("");
  const [excluded, setExcluded] = useState("");
  const levelEdited = useRef(false);
  const [entries, setEntries] = useState<Entry[]>([]),
    [events, setEvents] = useState<Event[]>([]),
    [documentType, setDocumentType] = useState("");
  const [text, setText] = useState(""),
    [attachment, setAttachment] = useState<StagedAttachment>(),
    [paste, setPaste] = useState(false);
  const [filters, setFilters] = useState(false),
    [sourceOpen, setSourceOpen] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [completed, setCompleted] = useState(false),
    [error, setError] = useState(""),
    [expanded, setExpanded] = useState<number | null>(null);
  const { stage, setStage, failureStage } = useImportProgress();
  const [uploadFraction, setUploadFraction] = useState<number>(0);
  const requestController = useRef<AbortController | null>(null);
  const key = useRef(randomUUID()),
    saveKey = useRef(randomUUID()),
    locked = useRef(false),
    generation = useRef(0),
    account = useRef(user?.id);
  account.current = user?.id;
  const body = { fontFamily: theme.font.body, color: theme.text, fontSize: 14, lineHeight: 21 };
  const muted = { ...body, color: theme.textMuted, fontSize: 12, lineHeight: 18 };
  useEffect(() => {
    generation.current++;
    locked.current = false;
    setBusy(false);
    setStage(null);
    setCompleted(false);
    setEntries([]);
    setEvents([]);
    setAttachment(undefined);
    setText("");
    setNotes("");
    setExcluded("");
    setCourseCodes("");
    setScheduleLevel("");
    levelEdited.current = false;
    setDocumentType("");
    setWarnings([]);
    setError("");
    key.current = randomUUID();
    saveKey.current = randomUUID();
    return () => {
      generation.current++;
      requestController.current?.abort();
    };
  }, [user?.id]);
  const restored = useOwnedDraftRestore<unknown>(
    "timetable-draft." + user?.id,
    (value) => {
      if (value === null) return;
      const d = restoreTimetableDraft(value);
      if (d.documentType === "academic_calendar") return;
      setEntries(d.entries);
      setEvents(d.events);
      setDocumentType(d.documentType);
      setText(d.text);
      setNotes(d.notes);
      setPaste(Boolean(d.text));
      setFilters(Boolean(d.notes || d.courseCodes || d.excluded));
      setAttachment(d.attachment);
      setWarnings(d.warnings);
      setScheduleLevel(d.scheduleLevel);
      setCourseCodes(d.courseCodes);
      setExcluded(d.excluded || "");
      levelEdited.current = Boolean(d.scheduleLevel);
      key.current = d.key ?? randomUUID();
      saveKey.current = d.saveKey ?? randomUUID();
    },
    Boolean(user?.id),
  );
  const loaded = restored.ready && !completed;
  const draft = () => ({
    notes,
    scheduleLevel,
    courseCodes,
    excluded,
    entries,
    events,
    documentType,
    text,
    attachment,
    warnings,
    key: key.current,
    saveKey: saveKey.current,
  });
  const draftSave = useOwnedDraftSave(
    "timetable-draft." + user?.id,
    draft(),
    loaded && kind !== "calendar",
    250,
  );
  function changed() {
    setExpanded(null);
    setStage(null);
    key.current = randomUUID();
    saveKey.current = randomUUID();
    setError("");
    setEntries([]);
    setEvents([]);
    setDocumentType("");
    setWarnings([]);
  }
  async function attach() {
    if (locked.current || !loaded) return;
    const version = generation.current;
    locked.current = true;
    setBusy(true);
    setStage("selecting");
    try {
      const f = await pickAttachment();
      if (f && version === generation.current) {
        setAttachment(f);
        changed();
        setStage("selected");
      }
    } catch (e) {
      if (version === generation.current) {
        setStage("failed");
        setError(e instanceof Error ? e.message : "Choose your file again.");
      }
    } finally {
      if (version === generation.current) {
        locked.current = false;
        setBusy(false);
      }
    }
  }
  async function readPhoto() {
    if (!user || !loaded || locked.current || !attachment || !canReadPhoto(attachment)) return;
    const version = generation.current;
    const operation = new AbortController();
    requestController.current = operation;
    locked.current = true;
    setBusy(true);
    setStage("reading");
    setError("");
    try {
      const next = await extractTimetable(attachment, text, operation.signal);
      if (version !== generation.current || operation.signal.aborted) return;
      changed();
      setText(next);
      setPaste(true);
      setAttachment(undefined);
      await draftSave.persist({ ...draft(), text: next, attachment: undefined, entries: [], events: [],
        warnings: [], documentType: "", key: key.current, saveKey: saveKey.current });
    } catch (e) {
      if (version === generation.current && !operation.signal.aborted) setError(scanError(e));
    } finally {
      if (version === generation.current) {
        locked.current = false;
        setStage(null);
        setBusy(false);
      }
    }
  }
  function reviewHere() {
    if (!loaded || locked.current || attachment || !text.trim()) return;
    const result = reviewSchedule(text, "class");
    if (result.error) { setError(result.error); return; }
    const list = (value: string) => value.toUpperCase().split(/[,;\n]+/).map(c => c.replace(/\s/g, "")).filter(Boolean);
    const include = list(courseCodes), skip = list(excluded);
    if ([...include, ...skip].some(c => !/^[A-Z]{2,8}\d{3,4}[A-Z]?$/.test(c))) {
      setError("Separate course codes with commas, for example GET201, MEE211.");
      return;
    }
    const selected = result.entries.filter(e =>
      (!include.length || include.includes(e.courseCode)) && !skip.includes(e.courseCode));
    if (!selected.length) { setError("No classes match the selected courses. Check your filters."); return; }
    const removed = result.entries.length - selected.length;
    const missing = include.filter(code => !skip.includes(code) && !selected.some(e => e.courseCode === code));
    changed();
    setEntries(selected);
    setDocumentType("class_timetable");
    setWarnings(["Check every time and venue. On-device review uses the rows and course filters only.",
      ...(removed ? [removed + " classes excluded by your filters."] : []),
      ...(missing.length ? ["Missing courses · " + missing.join(", ")] : [])]);
    setSourceOpen(false);
    setStage("review");
  }
  async function scan() {
    if (locked.current || !loaded || !user?.id) return;
    const selectedCourses = courseCodes
      .split(/[,;\n]+/)
      .map((code) => code.trim())
      .filter(Boolean);
    const skip = excluded
      .toUpperCase()
      .split(/[,;\n]+/)
      .map((code) => code.replace(/\s/g, ""))
      .filter(Boolean);
    if (skip.some((c) => !/^[A-Z]{2,8}\d{3,4}[A-Z]?$/.test(c))) {
      setError("Separate excluded course codes with commas, for example GET201, MEE211.");
      return;
    }
    const directions = [skip.length ? "Exclude these courses: " + skip.join(", ") : "", notes]
      .filter(Boolean)
      .join("\n");
    if (directions.length > 2000) {
      setError("Shorten the notes or excluded list to fit 2,000 characters.");
      return;
    }
    if (
      kind !== "calendar" &&
      ((scheduleLevel && !/^\d{3}$/.test(scheduleLevel)) ||
        selectedCourses.some((code) => !/^[A-Za-z]{2,8}\s*\d{3,4}[A-Za-z]?$/.test(code)))
    ) {
      setError("Use a level such as 200 and separate course codes with commas.");
      return;
    }
    const controller = new AbortController();
    requestController.current = controller;
    const version = generation.current;
    locked.current = true;
    setBusy(true);
    setError("");
    setEntries([]);
    setEvents([]);
    setWarnings([]);
    setDocumentType("");
    setStage(attachment && !attachment.mediaId ? "uploading" : "reading");
    setUploadFraction(0);
    let prepared = attachment;
    try {
      await draftSave.persist({ ...draft(), entries: [], events: [], warnings: [], documentType: "" });
      if (version !== generation.current) return;
      const file = attachment
        ? await uploadAttachment(
            attachment,
            user!.id,
            text,
            "standard",
            (fraction) => {
              if (version === generation.current) setUploadFraction(fraction);
            },
            {
              signal: controller.signal,
              onStage: (next) => {
                if (version === generation.current) setStage(next);
              },
              onUploaded: (uploaded) => {
                prepared = uploaded;
                if (version === generation.current) setAttachment(uploaded);
              },
            },
          )
        : undefined;
      if (version !== generation.current) return;
      prepared = file;
      setAttachment(file);
      setStage("analysing");
      await draftSave.persist({
        ...draft(),
        attachment: file,
        entries: [],
        events: [],
        warnings: [],
        documentType: "",
      });
      type ScanResult = { entries: Entry[]; events?: Event[]; documentType?: string; warnings?: string[] };
      const r = await api<ScanResult>("/v1/ai", {
        method: "POST",
        signal: controller.signal,
        timeoutMs: 180000,
        onAIProgress: (next) => {
          if (version === generation.current) setStage(next);
        },
        body: JSON.stringify({
          mode: "timetable",
          documentKind: "class",
          prompt: text,
          notes: directions,
          ...(scheduleLevel ? { scheduleLevel } : {}),
          ...(selectedCourses.length ? { courseCodes: selectedCourses } : {}),
          mediaId: file?.mediaId,
          extractedText: file?.sourceText,
          idempotencyKey: key.current,
          consent: true,
        }),
      });
      if (version !== generation.current) return;
      if (!r || !Array.isArray(r.entries))
        throw new Error("The AI returned an incomplete timetable. Your file is still here. Please retry.");
      if (r.documentType === "academic_calendar")
        throw new Error("Your school calendar is read-only. Open Academic calendar to view dates.");
      const retained = r.entries.filter(
        (e) => !skip.includes((e.courseCode ?? "").toUpperCase().replace(/\s/g, "")),
      );
      if (retained.length < r.entries.length)
        r.warnings = [
          ...(r.warnings || []),
          String(r.entries.length - retained.length) + " excluded classes removed.",
        ];
      const parsedEntries = retained.map((e) => ({
          ...e,
          courseCode: e.courseCode ?? "",
          venue: e.venue ?? "",
          lecturer: e.lecturer ?? "",
        })),
        parsedEvents = Array.isArray(r.events) ? r.events : [];
      setEntries(parsedEntries);
      setEvents(parsedEvents);
      setDocumentType(r.documentType ?? "class_timetable");
      setWarnings(r.warnings ?? []);
      setExpanded(null);
      saveKey.current = randomUUID();
      await draftSave.persist({
        ...draft(),
        attachment: file,
        entries: parsedEntries,
        events: parsedEvents,
        documentType: r.documentType ?? "class_timetable",
        warnings: r.warnings ?? [],
        saveKey: saveKey.current,
      });
      if (version === generation.current) {
        setSourceOpen(false);
        setStage("review");
      }
    } catch (e) {
      if (version !== generation.current) return;
      if (e instanceof ApiError && e.details?.retryWithNewKey === true) key.current = randomUUID();
      setStage("failed");
      setError(controller.signal.aborted ? "Stopped reading. Your file and draft are kept." : scanError(e));
      await draftSave
        .persist({
          ...draft(),
          attachment: prepared,
          key: key.current,
          entries: [],
          events: [],
          warnings: [],
          documentType: "",
        })
        .catch(() => undefined);
    } finally {
      if (version === generation.current) {
        locked.current = false;
        setBusy(false);
      }
    }
  }
  const calendar = documentType === "academic_calendar";
  async function save() {
    if (calendar || kind === "calendar") {
      router.replace("/academic-calendar");
      return;
    }
    if (locked.current || !loaded) return;
    const version = generation.current,
      owner = account.current;
    const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
    const invalid = entries.findIndex(
      (e) =>
        !e.title.trim() ||
        e.dayOfWeek < 0 ||
        e.dayOfWeek > 6 ||
        !clock.test(e.startsAt) ||
        !clock.test(e.endsAt) ||
        e.endsAt <= e.startsAt,
    );
    if (invalid >= 0) {
      setExpanded(invalid);
      setError("Check the title, day and 24-hour times for class " + (invalid + 1) + ".");
      return;
    }
    locked.current = true;
    setBusy(true);
    setStage("saving");
    setError("");
    try {
      const receipt = await api<{ imported?: number; count?: number }>("/v1/learning/timetable/import", {
        method: "POST",
        body: JSON.stringify({ requestId: saveKey.current, entries }),
      });
      if (!calendar && user) {updateSetupNotices(user.id);await markTimetableChanged(cacheScopeForUser(user));}
      if (version !== generation.current) return;
      draftSave.discard();
      setStage("completed");
      setCompleted(true);
      setEntries([]);
      setEvents([]);
      setText("");
      setAttachment(undefined);
      setWarnings([]);
      await writeCache("timetable-draft." + owner, {
        entries: [],
        text: "",
        key: randomUUID(),
        saveKey: randomUUID(),
      }).catch(() => undefined);
      if (!calendar) {
        try {
          const r = await api<{ alarms: Alarm[] }>("/v1/learning/alarms");
          const enabled = await syncAlarms(r.alarms, true);
          if (!enabled) toast("Classes saved. Enable device reminders in Alarms.");
        } catch {
          toast("Classes saved. Check device reminders in Alarms.");
        }
      }
      if (version === generation.current) {
        toast(
          Number.isSafeInteger(receipt.imported) ? `${receipt.imported} classes saved` : "Timetable saved",
          "success",
        );
        router.replace("/timetable");
      }
    } catch (e) {
      if (version === generation.current) {
        setStage("failed");
        setError(e instanceof Error ? e.message : "Could not save. Your reviewed draft is kept.");
      }
    } finally {
      if (version === generation.current) {
        locked.current = false;
        setBusy(false);
      }
    }
  }
  function edit(i: number, field: keyof Entry, value: string | number | boolean) {
    setError("");
    setEntries((rows) => rows.map((e, n) => (n === i ? { ...e, [field]: value } : e)));
    saveKey.current = randomUUID();
  }
  if (kind === "calendar") return null;
  const reviewing = entries.length > 0 && !sourceOpen;
  const disabled = busy || !loaded;
  const heading = { ...body, fontFamily: theme.font.semibold };
  const line = { flexDirection: "row" as const, alignItems: "center" as const, gap: 10 };
  const choice = { ...line, minHeight: 48, paddingVertical: 6 };
  const cancelRead = () => requestController.current?.abort();
  function addClass() {
    const row: Entry = {
      title: "",
      courseCode: "",
      venue: "",
      lecturer: "",
      dayOfWeek: 1,
      startsAt: "",
      endsAt: "",
      reminderMinutes: 15,
      reminderEnabled: true,
    };
    setEntries((current) => [...current, row]);
    setSourceOpen(false);
    setExpanded(entries.length);
    setError("");
    saveKey.current = randomUUID();
  }
  const add = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Add class manually"
      disabled={disabled || entries.length >= 40}
      onPress={addClass}
      style={[choice, { justifyContent: "center", opacity: disabled || entries.length >= 40 ? 0.45 : 1 }]}
    >
      <Ionicons name="add" color={theme.accentText} size={20} />
      <Text style={{ ...heading, color: theme.accentText }}>Add class manually</Text>
    </Pressable>
  );
  const status =
    busy && stage ? (
      <ImportProgress
        failureStage={failureStage}
        stage={stage}
        uploadFraction={uploadFraction}
        fileReceived={Boolean(attachment?.mediaId)}
        filename={attachment?.name}
        fileType={attachment?.type}
        subject="timetable"
        {...(stage === "selecting" || stage === "saving" ? {} : { onCancel: cancelRead })}
      />
    ) : null;
  return (
    <ToolPage
      key={reviewing ? "review" : "source"}
      title={reviewing ? "Review classes" : "Upload timetable"}
      status={status}
      footer={
        <View>
          {error ? (
            <Text accessibilityRole="alert" style={{ ...body, color: theme.error, marginBottom: 6 }}>{error}</Text>
          ) : null}
          {reviewing ? (
            <ToolButton
              label={busy ? "Saving classes…" : "Save reviewed classes"}
              disabled={disabled}
              onPress={() => void save()}
            />
          ) : (
            <ToolButton
              label={busy ? "Please wait…" : "Read timetable"}
              disabled={disabled || (!attachment && !text.trim())}
              onPress={() => void scan()}
            />
          )}
        </View>
      }
    >
      <DraftRecovery error={restored.error} loading={restored.loading} onRetry={restored.retry} />
      {draftSave.warning ? (
        <Text accessibilityRole="alert" style={{ ...body, color: theme.error, marginBottom: 12 }}>
          {draftSave.warning}
        </Text>
      ) : null}
      {!reviewing ? (
        <View style={{ gap: 8 }}>
          {entries.length > 0 && (
            <>
              <ToolButton
                label="Return to review"
                secondary
                disabled={disabled}
                onPress={() => setSourceOpen(false)}
              />
              <Text style={muted}>
                Changing the source or reading it again replaces the classes under review.
              </Text>
            </>
          )}
          <LinearGradient
            colors={isDark ? ["#2E211C", "#1C1A18"] : ["#FFF1E7", "#FFFAF5"]}
            start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
            style={{ borderRadius: 24, padding: 8, marginBottom: 4, gap: 8 }}>
            <View style={{borderWidth:1.5, borderStyle:"dashed",borderRadius:18,borderColor:isDark?"#B98365":"#CE8663"}}>
              <Pressable accessibilityRole="button" accessibilityLabel={attachment ? "Replace file" : "Choose timetable"}
                disabled={disabled} onPress={() => void attach()}
                style={({pressed})=>({alignItems:"center", justifyContent:"center", paddingHorizontal:24,paddingVertical:22,gap:8,
                  opacity:disabled||pressed?0.62:1,transform:[{scale:pressed?0.985:1}]})}>
                {attachment?.uri && attachment.type.startsWith("image/") ?
                  <Image accessibilityLabel="Selected timetable preview" source={{uri:attachment.uri}} resizeMode="contain"
                    style={{width:"100%",height:108,borderRadius:10}}/> :
                  <View style={{backgroundColor:theme.surface,width:54,height:54,borderRadius:18,alignItems:"center",justifyContent:"center"}}>
                    <Ionicons name={attachment?"document-text-outline":"cloud-upload-outline"} size={27} color={theme.accentText}/>
                  </View>}
                <Text numberOfLines={2} style={[heading,{fontSize:18,lineHeight:24,textAlign:"center"}]}>{attachment?.name || "Choose timetable"}</Text>
                <Text style={[muted,{textAlign:"center"}]}>{attachment?"Tap to replace the file":"PDF or text up to 100 MB · Photos up to 8 MB"}</Text>
              </Pressable>
              {attachment && <Pressable accessibilityRole="button" accessibilityLabel="Remove attachment" disabled={disabled}
                onPress={()=>{setAttachment(undefined);changed();}}
                style={{position:"absolute",right:0,top:0,padding:12,backgroundColor:theme.surface,borderRadius:20}}>
                  <Ionicons name="close" size={20} color={theme.text}/>
              </Pressable>}
            </View>
            <Text style={{ ...muted, textAlign: "center", paddingBottom: 4 }}>
              Review the classes Kira finds before saving.
            </Text>
          </LinearGradient>
          {canReadPhoto(attachment) && (
            <View style={{gap:6, marginBottom:8}}>
              <ToolButton secondary label="Read photo on this phone" disabled={disabled} onPress={() => void readPhoto()} />
              <Text style={muted}>Add the text to your draft and detach the photo. Check the rows before you continue.</Text>
            </View>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Paste timetable text"
            accessibilityState={{ expanded: paste }}
            disabled={disabled}
            style={choice}
            onPress={() => setPaste((v) => !v)}
          >
            <Ionicons name="clipboard-outline" size={19} color={theme.accentText} />
            <Text style={{ ...heading, flex: 1 }}>
              {text.trim() ? "Timetable text added" : "Paste timetable text"}
            </Text>
            <Ionicons name={paste ? "chevron-up" : "chevron-down"} size={18} color={theme.textMuted} />
          </Pressable>
          {paste && (
            <ToolField
              label="Timetable text"
              multiline
              value={text}
              maxLength={20000}
              editable={!disabled}
              onChangeText={(v) => {
                setText(v);
                changed();
              }}
              placeholder="Mon · MTH 201 · 08:00–10:00 · LT 1"
            />
          )}
          {paste && !!text.trim() && !attachment && (
            <View style={{ gap: 6, paddingVertical: 8 }}>
              <ToolButton secondary label="Review on this phone" disabled={disabled} onPress={reviewHere} />
              <Text style={muted}>Use one class per line, like Mon MTH201 08:00–10:00 LT 1. Check the level yourself. To interpret notes or complex tables, use Read timetable with Kira.</Text>
            </View>
          )}
          <ToolField
            label="Level to import"
            choices={["100", "200", "300", "400", "500", "600", "700"]}
            value={levelEdited.current ? scheduleLevel : scheduleLevel || profile?.level_code || ""}
            maxLength={3}
            editable={!disabled}
            onChangeText={(value) => {
              levelEdited.current = true;
              setScheduleLevel(value);
              changed();
            }}
            placeholder="200"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Course filters and notes"
            accessibilityState={{ expanded: filters }}
            disabled={disabled}
            style={[choice, { marginTop: -8 }]}
            onPress={() => setFilters((v) => !v)}
          >
            <Ionicons name="options-outline" size={19} color={theme.accentText} />
            <View style={{ flex: 1 }}>
              <Text style={heading}>Course filters and notes</Text>
              <Text style={muted}>
                {courseCodes || excluded || notes
                  ? "Custom instructions added"
                  : "Optional · Include all courses by default"}
              </Text>
            </View>
            <Ionicons name={filters ? "chevron-up" : "chevron-down"} size={18} color={theme.textMuted} />
          </Pressable>
          {filters && (
            <View>
              <ToolField
                label="Only these courses"
                value={courseCodes}
                maxLength={2000}
                editable={!disabled}
                onChangeText={(value) => {
                  setCourseCodes(value);
                  changed();
                }}
                placeholder="GET 201, ECP 281, MEE 211"
              />
              <ToolField
                label="Courses I don’t offer"
                editable={!disabled}
                maxLength={450}
                value={excluded}
                onChangeText={(value) => {
                  setExcluded(value);
                  changed();
                }}
                placeholder="GST 212, ECP 281"
              />
              <ToolField
                label="Notes (optional)"
                multiline
                style={{ minHeight: 74 }}
                value={notes}
                maxLength={2000}
                editable={!disabled}
                onChangeText={(value) => {
                  setNotes(value);
                  changed();
                }}
                placeholder="Department, option or lab group"
              />
            </View>
          )}
          {stage === "review" && !entries.length && (
            <Text accessibilityLiveRegion="polite" style={body}>
              {warnings.join("\n") ||
                "No classes found. Check the file and filters, or add classes manually."}
            </Text>
          )}
          {!entries.length && add}
        </View>
      ) : (
        <>
          <View style={[line, { marginBottom: 12 }]}>
            <View style={{ flex: 1 }}>
              <Text style={heading}>
                {entries.length} {entries.length === 1 ? "class" : "classes"}
              </Text>
              <Text style={muted}>Tap a class to edit it.</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit source"
              disabled={disabled}
              style={choice}
              onPress={() => setSourceOpen(true)}
            >
              <Text style={{ ...heading, color: theme.accentText }}>Edit source</Text>
              <Ionicons name="create-outline" color={theme.accentText} size={19} />
            </Pressable>
          </View>
          {!!warnings.length && <Text style={{ ...muted, marginBottom: 10 }}>{warnings.join("\n")}</Text>}
          <View
            style={{
              backgroundColor: theme.surface,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: theme.border,
              paddingHorizontal: 12,
            }}
          >
            {entries.map((e, i) => (
              <View key={i} style={{ borderTopWidth: i ? 1 : 0, borderColor: theme.border }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: expanded === i }}
                  disabled={disabled}
                  onPress={() => setExpanded(expanded === i ? null : i)}
                  style={[choice, { minHeight: 62 }]}
                >
                  <Text style={{ ...heading, color: theme.accentText, width: 36 }}>{days[e.dayOfWeek]}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={heading} numberOfLines={2}>
                      {e.title || "Class " + (i + 1)}
                    </Text>
                    <Text style={muted}>
                      {e.courseCode && e.title !== e.courseCode ? e.courseCode + " · " : ""}{e.startsAt || "Start"}–{e.endsAt || "End"}
                      {e.venue ? " · " + e.venue : ""}
                    </Text>
                  </View>
                  <Ionicons
                    name={expanded === i ? "chevron-up" : "chevron-down"}
                    size={18}
                    color={theme.textMuted}
                  />
                </Pressable>
                {expanded === i && (
                  <View style={{ paddingVertical: 8 }}>
                    <ToolField
                      label="Course title"
                      maxLength={160}
                      value={e.title}
                      editable={!disabled}
                      onChangeText={(value) => edit(i, "title", value)}
                    />
                    <View style={{ ...line, flexWrap: "wrap", gap: 4, marginBottom: 14 }}>
                      {days.map((day, n) => (
                        <Pressable
                          key={day}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: e.dayOfWeek === n }}
                          disabled={disabled}
                          onPress={() => edit(i, "dayOfWeek", n)}
                          style={{
                            minHeight: 44,
                            minWidth: 40,
                            justifyContent: "center",
                            alignItems: "center",
                            borderRadius: 8,
                            backgroundColor: e.dayOfWeek === n ? theme.deepBrand : theme.surfaceMuted,
                          }}
                        >
                          <Text style={{ ...muted, color: e.dayOfWeek === n ? "#fff" : theme.text }}>
                            {day}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    <View style={line}>
                      {(
                        [
                          ["startsAt", "Start · 24h"],
                          ["endsAt", "End · 24h"],
                        ] as const
                      ).map(([field, label]) => (
                        <View key={field} style={{ flex: 1 }}>
                          <ToolField
                            label={label}
                            placeholder="09:00"
                            value={e[field]}
                            maxLength={5}
                            editable={!disabled}
                            onChangeText={(v) => edit(i, field, v)}
                          />
                        </View>
                      ))}
                    </View>
                    {(
                      [
                        ["courseCode", "Course code", 24],
                        ["venue", "Venue", 160],
                        ["lecturer", "Lecturer", 120],
                      ] as const
                    ).map(([field, label, maxLength]) => (
                      <ToolField
                        key={field}
                        label={label}
                        value={e[field]}
                        maxLength={maxLength}
                        editable={!disabled}
                        onChangeText={(v) => edit(i, field, v)}
                      />
                    ))}
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: e.reminderEnabled }}
                      style={choice}
                      disabled={disabled}
                      onPress={() => edit(i, "reminderEnabled", !e.reminderEnabled)}
                    >
                      <Ionicons
                        name={e.reminderEnabled ? "checkbox" : "square-outline"}
                        size={21}
                        color={theme.accentText}
                      />
                      <Text style={body}>Remind me 15 minutes before</Text>
                    </Pressable>
                    <View style={{ ...line, justifyContent: "space-between" }}>
                      <Pressable
                        accessibilityRole="button"
                        style={choice}
                        disabled={disabled}
                        onPress={() => {
                          setEntries((rows) => rows.filter((_, n) => n !== i));
                          setExpanded(null);
                          setError("");
                          saveKey.current = randomUUID();
                        }}
                      >
                        <Text style={{ ...heading, color: theme.error }}>Remove class</Text>
                      </Pressable>
                      <ToolButton
                        label="Done"
                        secondary
                        disabled={disabled}
                        onPress={() => setExpanded(null)}
                      />
                    </View>
                  </View>
                )}
              </View>
            ))}
          </View>
          {add}
        </>
      )}
    </ToolPage>
  );
}
