import { Ionicons } from "@expo/vector-icons";
import { getDocumentAsync } from "expo-document-picker";
import { readLocalDocument, localPdfLimit } from "@/src/lib/document-read-session";
import { randomUUID } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as Picker from "expo-image-picker";
import { useEffect, useRef, useState } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import { Alert, Animated, Image, Platform, Pressable, Text, View } from "react-native";
import { api } from "@/src/lib/api";
import { getDeviceCacheRevision, onDeviceCacheReset } from "@/src/lib/device-cache";
import { type Course, type GradingScale, termLabel, type Semester } from "@/src/lib/grade-record";
import { withRequestDeadline } from "@/src/lib/request-deadline";
import { Action, IconButton, Sheet, useGradeStyles } from "./grade-book";
import { deviceOcrAvailable, readDeviceText } from "@/src/lib/device-ocr";
import { reviewResultText } from "@/src/lib/study-scan";
import { SkeletonBlock } from "./skeleton";
import { useReducedMotionPreference } from "./product-ui";

import { mergeResults } from "@/src/lib/result-merge";
type Read = { code: string; title: string; units: number | null; grade: string | null };
type Term = { session: string | null; semester: number | null; level: number | null; courses: Read[]; /** Courses that stand twice in the same table, because they were taken again. */ repeated?: boolean };
type Average = { units: number; points: number; average: number | null };
export type ScanReply = {
  row: number | null; courses: Course[]; terms?: Term[];
  averages?: { terms: Average[]; total: Average; missing: { code: string; needs: string }[] };
  /** What the result means, and what to compare with the page. Both are worked out on the server. */
  insight?: string[]; checks?: string[];
};
const names = ["", "First semester", "Second semester", "Third semester"];
const termTitle = (term: Term, index: number) =>
  ([term.session, names[term.semester ?? 0], term.level ? term.level + " level" : ""].filter(Boolean).join(", ") || "Part " + (index + 1)) + (term.repeated ? ", taken again" : "");
const editable = (term: Term): Course[] => term.courses.filter((course) => course.units !== 0).slice(0, 40).map((course) => ({
  course_code: course.code, title: course.title.length > 1 ? course.title : course.code, units: course.units, grade: course.grade,
}) as Course);

// A multi-term result may be reopened to pick another term without a second image charge.
let savedTerms: { session: number; reply: ScanReply } | undefined;
const MAX_FILES = 5;
const classList = /class list|printed serial|enter your (?:printed )?serial number/i;
const imageLimit = 15 * 1024 * 1024;
type Source = {
  id: string;
  uri: string;
  paste?: string;
  reply?: ScanReply | undefined;
  needsSerial?: boolean | undefined;
  width?: number;
  height?: number;
  office?: string;
  pdf: boolean;
  page: string;
  serial: string;
  // A successful page is retained while retrying other pages in the batch.
  courses?: Course[] | undefined;
  error?: string | undefined;
};
// Only release copies the Android picker generated inside this app's cache.
// A content URI or an original gallery path must never be deleted.
function releaseCopies(copies: Set<string>) {
  for (const uri of copies) {
    try {
      if (Platform.OS !== "android" || !uri.startsWith("file://")) continue;
      const root = Paths.cache.uri.replace(/\/$/, "") + "/";
      if (
        uri.startsWith(root) &&
        /^(DocumentPicker|ImagePicker)\/[a-f0-9-]{32,36}\.[a-z0-9]{1,8}$/i.test(uri.slice(root.length))
      )
        new File(uri).delete();
    } catch {
      /* The OS may already have reclaimed this cache file. */
    }
  }
  copies.clear();
}
async function jpeg(asset: Source, forGrid=false) {
  const { width, height } = asset.width && asset.height ? asset : await Image.getSize(asset.uri);
  if (!width || !height) throw Error("Try a different picture.");
  if(forGrid && width*height<=4_200_000 && Platform.OS!=="web" && asset.uri.startsWith("file:")){
    const original=new File(asset.uri);
    if(original.size>0 && original.size<=2_700_000){
      const data=await original.base64();
      if(data.startsWith("/9j/"))return data;
    }
  }
  const crop = ImageManipulator.manipulate(asset.uri);
  try {
    if (!(forGrid && width*height<4200000) && Math.max(width, height) > 2200) crop.resize(width >= height ? { width: 2200 } : { height: 2200 });
    const rendered = await crop.renderAsync();
    try {
      const photo = await rendered.saveAsync({ compress: forGrid?0.99:0.86, format: SaveFormat.JPEG, base64: true });
      if (Platform.OS !== "web" && photo.uri !== asset.uri) {
        try {
          new File(photo.uri).delete();
        } catch {
          /* OS cache can reclaim the temporary copy. */
        }
      }
      if (!photo.base64 || photo.base64.length > 2800000)
        throw Error("Crop closer to the table and try again.");
      return photo.base64;
    } finally {
      rendered.release();
    }
  } finally {
    crop.release();
  }
}

export function ResultScan({
  close,
  semester,
  scale,
  onRead,
}: {
  close: () => void;
  semester: Semester;
  scale: GradingScale;
  onRead: (courses: Course[], row: number | null, note?: string) => void;
}) {
  const { theme, styles } = useGradeStyles();
  const [sources, setSources] = useState<Source[]>([]);
  const firstPaste = useRef<string | null>(null);
  const requests = useRef(new Map<string,string>());
  const [stage, setStage] = useState(""),
    [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const picked = useRef(new Set<string>());
  const session = useRef(getDeviceCacheRevision()).current;
  const [combined,setCombined]=useState<ScanReply|undefined>(()=>savedTerms?.session===session?savedTerms.reply:undefined);
  const motion = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotionPreference();
  const busy = !!stage;
  const local = deviceOcrAvailable();
  const ready = sources.length > 0 && sources.every((s) => s.courses?.length);
  const valid =
    sources.length > 0 &&
    sources.every((s) => (!s.pdf || Number(s.page) > 0) && (s.paste===undefined || !!s.paste.trim()) &&
      ((!s.needsSerial && !s.serial) || Number(s.serial) > 0));
  let joined: ReturnType<typeof mergeResults> | undefined;
  let mergeError = "";
  if (ready) {
    try {
      joined = mergeResults(sources.map(s => ({courses:s.courses!, ...(s.reply?.terms ? {terms:s.reply.terms} : {})})));
    } catch (e) { mergeError = e instanceof Error ? e.message : "Check your course codes."; }
  }
  const reviewed = joined?.courses ?? [];
  const needsCheck = reviewed.filter(
    (c) => !c.grade || !c.units || (scale && !Number.isFinite(scale[c.grade])),
  );
  const pending = sources.filter((s) => !s.courses);
  useEffect(() => {
    const stop = () => {
      active.current?.abort();
      releaseCopies(picked.current);
      setSources([]);savedTerms=undefined;setCombined(undefined);
      setStage("");
      setError("Your account changed. Reopen results.");
    };
    const off = onDeviceCacheReset(stop);
    return () => {
      active.current?.abort();
      releaseCopies(picked.current);
      off();
    };
  }, []);
  useEffect(() => {
    if (!busy || reduced) return;
    const a = Animated.loop(
      Animated.sequence(
        [1, 0].map((toValue) =>
          Animated.timing(motion, { toValue, duration: 1100, useNativeDriver: true, isInteraction: false }),
        ),
      ),
    );
    a.start();
    return () => a.stop();
  }, [busy, reduced, motion]);
  function dismiss() {
    active.current?.abort();
    close();
  }
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const operation = new AbortController();
    active.current = operation;
    setError("");
    try {
      await work(operation.signal);
    } catch (e) {
      if (!operation.signal.aborted) setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      if (!operation.signal.aborted) setStage("");
      active.current = null;
    }
  }
  function check(signal: AbortSignal) {
    if (signal.aborted || getDeviceCacheRevision() !== session)
      throw Error("Your session changed. Choose the photo again.");
  }
  function update(id: string, change: Partial<Source>) {
    setSources((current) => current.map((s) => (s.id === id ? { ...s, ...change } : s)));
  }
  function pick(method: "camera" | "gallery" | "files" | "pdf") {
    void run(async (signal) => {
      check(signal);
      const added: Source[] = [];
      const empty = { page: "1", serial: "" };
      if (method === "files" || method === "pdf") {
        const result = await getDocumentAsync({
          type: method==="pdf" ? ["application/pdf"] : ["image/jpeg","image/png","image/webp", ...(local?["application/pdf","text/csv","text/tab-separated-values",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]:[])],
          multiple: true,
          copyToCacheDirectory: true,
        });
        if (result.canceled) return;
        for (const a of result.assets) picked.current.add(a.uri);
        if (signal.aborted || getDeviceCacheRevision() !== session) releaseCopies(picked.current);
        check(signal);
        for (const a of result.assets) {
          const pdf = a.mimeType === "application/pdf" || /\.pdf$/i.test(a.name);
          if (method==="pdf" && !pdf) throw Error("Choose a PDF here. Use Gallery for a photo.");
          if (pdf && !local) throw Error("Choose the result page as a photo on this device.");
          if ((a.size ?? 0) > (pdf ? localPdfLimit : imageLimit))
            throw Error("Use PDFs up to 24 MB and images up to 15 MB.");
          const office=/\.(xlsx|docx|csv|tsv)$/i.exec(a.name)?.[1]?.toLowerCase();
          added.push({ ...empty, id: randomUUID(), uri: a.uri, pdf, ...(office?{office}:{}) });
        }
      } else {
        const camera = method === "camera";
        if (camera && Platform.OS !== "web" && !(await Picker.requestCameraPermissionsAsync()).granted)
          throw Error("Allow camera access or choose a saved image.");
        check(signal);
        const result = await (camera ? Picker.launchCameraAsync : Picker.launchImageLibraryAsync)({
          mediaTypes: ["images"],
          quality: 1,
          allowsEditing: false,
          ...(!camera ? { allowsMultipleSelection: true, selectionLimit: MAX_FILES - sources.length } : {}),
        });
        if (result.canceled) return;
        for (const a of result.assets) picked.current.add(a.uri);
        if (signal.aborted || getDeviceCacheRevision() !== session) releaseCopies(picked.current);
        check(signal);
        for (const a of result.assets) {
          if ((a.fileSize ?? 0) > imageLimit) throw Error("Select an image up to 15 MB.");
          added.push({
            ...empty,
            id: randomUUID(),
            uri: a.uri,
            width: a.width,
            height: a.height,
            pdf: false,
          });
        }
      }
      if (sources.length + added.length > MAX_FILES) throw Error("Choose up to five files at a time.");
      setSources([...sources, ...added]);
    });
  }

  async function readOne(s: Source, signal: AbortSignal, online: boolean) {
    const serial = s.serial ? Number(s.serial) : null;
    const fromReply = (reply:ScanReply) => {
      check(signal);
      if (reply.row !== serial || (!reply.courses?.length && !reply.terms?.length)) throw Error("Check your printed serial number and page.");
      if((reply.terms?.length??0)>1 && sources.length===1) {
        savedTerms={session,reply};setCombined(reply);
      }
      update(s.id, {reply});
      return (reply.terms?.length??0)>1 ? [] : reply.courses;
    };
    if(s.paste!==undefined){
      const text=s.paste.trim();
      const parsed=reviewResultText(text,scale,serial);
      if (!serial && parsed.issue && classList.test(parsed.issue)) throw Error(parsed.issue);
      try {
        return fromReply(await api<ScanReply>("/v1/learning/grade-plans/read", {
          method:"POST",timeoutMs:25000,signal,body:JSON.stringify({text,row:serial})
        }));
      } catch (error) {
        check(signal);
        if (!parsed.courses.length || parsed.check.length || !(error instanceof Error) ||
          !/offline|network|connect|timed out|fetch failed/i.test(error.message)) throw error;
        return parsed.courses;
      }
    }
    if(s.office){
      const f=new File(s.uri);
      if(f.size>12*1024*1024)throw Error("Use a document under 12 MB.");
      const {officeTables}=await import("@/src/lib/result-office");
      const tables=officeTables(await f.bytes(),s.office);check(signal);
      const parsed=tables.map(t=>reviewResultText(t,scale,serial));
      if(!serial && parsed.some(r=>classList.test(r.issue??""))) throw Error("This is a class list. Enter your printed serial number.");
      const found=parsed.filter(r=>r.courses.length && r.courses.some(c=>c.grade || c.units));
      if(found.length!==1) throw Error(found.length?"More than one table matches. Export one sheet at a time.":"Check the course headings and your printed serial number.");
      const result=found[0]!;
      if(result.check.length)throw Error("Check the table near row "+result.check[0]+". Keep empty cells in their original columns.");
      return result.courses;
    }
    const page = s.pdf
      ? await readLocalDocument(s.uri, "standard", signal, undefined, false, Number(s.page))
      : null;
    check(signal);
    if(s.pdf && page?.text?.trim() && !page.resultImage && page.text.length<=40000 && online){
      return fromReply(await api<ScanReply>("/v1/learning/grade-plans/read", {
        method:"POST",timeoutMs:25000,signal,body:JSON.stringify({text:page.text.trim(),row:serial})
      }));
    }
    if (s.pdf && !page?.resultImage) throw Error("Choose a readable PDF page.");
    if (!online) {
      const direct = page?.text ? reviewResultText(page.text, scale, serial) : null;
      if (direct?.issue && !serial && classList.test(direct.issue)) throw Error(direct.issue);
      if (direct?.courses.length && !direct.check.length && direct.courses.some((c) => !!c.grade || !!c.units))
        return direct.courses;
      if(serial && local){
        try{
          const {ruledSheet, pairedResults}=await import("@/src/lib/result-grid");
          const image=page?.resultImage?.split(",")[1]??await jpeg(s,true);
          const grid=ruledSheet(image);check(signal);
          if(grid){
            const ids=await readDeviceText(grid.serials,signal,true);
            const strip=ids && grid.select(ids,serial);
            if(strip){
              const rows=await readDeviceText(strip,signal,true);
              let paired=rows && pairedResults(rows,serial,grid.count,"",grid.wide);
              let result=paired && reviewResultText(paired,scale,serial);
              if(rows && ids && result && result.courses.some(c=>!c.grade)){
                const alt=grid.select(ids,serial,true);
                const extra=alt && await readDeviceText(alt,signal,true);
                if(extra){
                  paired=pairedResults(rows,serial,grid.count,extra,grid.wide);
                  result=paired && reviewResultText(paired,scale,serial);
                }
              }
              if(result && result.courses.length && !result.check.length){
                if(result.courses.length<grid.count)update(s.id,{error:"Some headings were unreadable. Check the subject count and add missing courses in Review."});
                return result.courses;
              }
            }
          }
        }catch{check(signal);} // A non-grid page still has the original recognition pass.
      }
      let text = await readDeviceText(page?.resultImage ?? s.uri, signal, true, serial);
      if (!text && !page && s.uri.startsWith("file://") && new File(s.uri).size > 8 * 1024 * 1024) {
        const smaller = await withRequestDeadline(() => jpeg(s), 30000, signal);
        check(signal);
        text = await readDeviceText(smaller, signal, true, serial);
      }
      check(signal);
      const result = text ? reviewResultText(text, scale, serial) : null;
      if (result?.courses.length && !result.check.length && result.courses.some((c) => !!c.grade || !!c.units))
        return result.courses;
      throw Error(
        direct?.issue ??
          result?.issue ??
          "Some columns are unclear. Try a closer crop or send this page to Kira.",
      );
    }
    const image =
      page?.resultImage?.split(",")[1] ?? (await withRequestDeadline(() => jpeg(s), 30000, signal));
    check(signal);
    const request = [s.id, s.page, serial].join(".");
    if (!requests.current.has(request)) requests.current.set(request,randomUUID());
    const answer = await api<ScanReply>("/v1/learning/grade-plans/scan", {
      method: "POST",
      timeoutMs: 75000,
      signal,
      body: JSON.stringify({ requestId: requests.current.get(request), image, consent: true, row: serial }),
    });
    check(signal);
    return fromReply(answer);
  }
  function read() {
    if (!valid || busy || ready) return;
    void run(async (signal) => {
      // Process one page at a time, avoiding multiple large JPEGs in JS memory.
      for (const [i, s] of pending.entries()) {
        check(signal);
        setStage(
          "Reading results" + " · " + (i + 1) + " of " + pending.length,
        );
        update(s.id, { error: undefined });
        try {
          // The on-device pass preserves Office grids and works offline. A page
          // without a clear result may need the server reader. Never upload Office files.
          let courses: Course[];
          if (s.paste===undefined && (local || s.office)) {
            try {
              courses = await readOne(s, signal, false);
            } catch (e) {
              check(signal);
              if (s.office || (e instanceof Error && classList.test(e.message))) throw e;
              courses = await readOne(s, signal, true);
            }
          } else {
            courses = await readOne(s, signal, true);
          }
          check(signal);
          const withPoints=courses.map(c=>c.grade==="ABS"?{...c,gradePoint:0}:c);
          update(s.id, { courses:withPoints });
          if(sources.length===1 && withPoints.length) {
            // Open the editable draft. Saving still requires the student's review.
            mergeResults([{courses:withPoints}]);
            onRead(withPoints, s.serial ? Number(s.serial) : null);
          }
        } catch (e) {
          check(signal);
          const reason=e instanceof Error ? e.message : "Try a clearer crop.";
          const needsSerial=classList.test(reason);
          update(s.id,{error:reason,needsSerial});
          if (needsSerial && !s.serial) {
            Alert.alert("What number are you on the class list?", "Enter the printed serial number for source "+(sources.indexOf(s)+1)+" to read your row.");
            return;
          }
        }
      }
    });
  }
  function review() {
    if (!ready || busy || reviewed.length > 40) return;
    if (getDeviceCacheRevision() !== session) {
      setError("Your session changed. Choose your files again.");
      return;
    }
    if (!joined) return;
    const serials = [...new Set(sources.map(s=>s.serial).filter(Boolean))];
    const courses = joined.courses.map(c=>c.grade==="ABS"?{...c,gradePoint:0}:c);
    onRead(courses, serials.length===1?Number(serials[0]):null,
      [joined.note,...sources.flatMap(s=>s.reply?.checks??[])].join(" "));
  }
  if (combined?.terms) {
    const summary=combined.averages?.total;
    return <Sheet title="Choose semester" close={dismiss}>
      {summary && summary.average!==null && <>
        <Text style={[styles.label,{fontSize:26}]}>CGPA {summary.average.toFixed(2)}</Text>
        <Text style={styles.meta}>{summary.units} units across {combined.terms.length} semesters</Text>
      </>}
      <Text style={styles.body}>Choose the term for {termLabel(semester)}.</Text>
      {combined.terms.map((term,index)=><Action key={index} label={"Use "+termTitle(term,index)}
        disabled={!editable(term).length || term.courses.filter(c=>c.units!==0).length>40}
        onPress={()=>{
          if (session!==getDeviceCacheRevision()) return;
          onRead(editable(term),combined.row,combined.checks?.join(" "));
        }}/>)}
      {[...(combined.insight??[]),...(combined.checks??[])].map((text,index)=><Text key={index} style={styles.meta}>{text}</Text>)}
      <Action label="Scan another page" onPress={()=>{setCombined(undefined);savedTerms=undefined;setSources([]);}}/>
    </Sheet>;
  }
  return (
    <Sheet title="Calculate CGPA" close={dismiss}>
      <View style={styles.row}>
        <Text style={[styles.meta, styles.flex]}>{termLabel(semester)}</Text>
        <Text style={[styles.label, { color: theme.accentText }]}>
          {sources.length} / {MAX_FILES}
        </Text>
      </View>
      {sources.map((s, i) => (
        <View key={s.id} style={[styles.table, { padding: 10, gap: 8 }]}>
          <View style={styles.row}>
            {s.pdf || s.office || s.paste!==undefined ? (
              <Ionicons name="document-text-outline" size={34} color={theme.accentText} />
            ) : (
              <Image
                source={{ uri: s.uri }}
                resizeMode="cover"
                style={{ width: 46, height: 46, borderRadius: 9 }}
              />
            )}
            <View style={styles.flex}>
              <Text style={styles.label}>
                {s.paste!==undefined?"Pasted text":s.office?.toUpperCase() ?? (s.pdf ? "PDF" : "Image")} {i + 1}
              </Text>
              <Text style={styles.meta}>
                {s.courses
                  ? s.courses.length + " courses found"
                  : s.pdf
                    ? "Choose the page with your results"
                    : "Keep course headings visible"}
              </Text>
            </View>
            {s.courses && (
              <IconButton
                icon="refresh"
                label={"Reset reading " + (i + 1)}
                disabled={busy}
                onPress={() => {
                  update(s.id, { courses: undefined, reply: undefined, error: undefined });
                  setError("");
                }}
              />
            )}
            <IconButton
              icon="close"
              label={"Remove file " + (i + 1)}
              disabled={busy}
              onPress={() => {
                setSources(sources.filter((item) => item.id !== s.id));
                setError("");
              }}
            />
          </View>
          {s.paste!==undefined && (s.id!==firstPaste.current || sources.length>1) && <TextInput
            editable={!busy} multiline maxLength={20000} accessibilityLabel="Paste results or course units"
            value={s.paste} placeholder="Paste grades, course codes or units here" placeholderTextColor={theme.textMuted}
            onChangeText={paste=>update(s.id,{paste,courses:undefined,reply:undefined,error:undefined})}
            style={[styles.body,{backgroundColor:theme.surfaceMuted,minHeight:96,maxHeight:180,padding:12,borderRadius:10,textAlignVertical:"top"}]}
          />}
          {!!s.reply?.terms && s.reply.terms.length>1 && <>
            <Text style={styles.label}>Choose a semester for {termLabel(semester)}</Text>
            {s.reply.terms.map((term,index)=><Action key={index} label={termTitle(term,index)}
              disabled={busy || !!term.repeated || !editable(term).length}
              onPress={()=>update(s.id,{courses:editable(term),reply:{row:s.reply!.row,courses:editable(term),terms:[term]}})}/>)}
            {s.reply.insight?.map(line=><Text key={line} style={styles.meta}>{line}</Text>)}
          </>}
          {!s.needsSerial && !s.serial && !s.courses && <Action label="Class list" disabled={busy}
            onPress={()=>update(s.id,{needsSerial:true})}/>}
          <View style={styles.row}>
            {(["page", "serial"] as const).map((key) => {
              const isPage = key === "page";
              if (isPage ? !s.pdf : !s.needsSerial && !s.serial) return null;
              return (
                <View key={key} style={[styles.flex, { flex: isPage ? 1 : 2, gap: 4 }]}>
                  {!isPage && <Action label="Personal results" disabled={busy}
                    onPress={()=>update(s.id,{serial:"",needsSerial:false,courses:undefined,reply:undefined,error:undefined})}/>}
                  <Text style={styles.meta}>{isPage ? "PDF page" : s.needsSerial ? "Your number on the class list" : "Class list number (optional)"}</Text>
                  <TextInput
                    accessibilityLabel={isPage ? "PDF page" : "Result serial number"}
                    editable={!busy}
                    keyboardType="number-pad"
                    value={s[key]}
                    maxLength={6}
                    placeholder={isPage ? "1" : "Printed S/N, e.g. 42"}
                    placeholderTextColor={theme.textMuted}
                    onChangeText={(value) => {
                      setError("");
                      update(s.id, { [key]: value.replace(/\D/g, ""), courses: undefined, reply: undefined, error: undefined });
                    }}
                    style={[
                      styles.body,
                      { padding: 11, borderRadius: 10, backgroundColor: theme.surfaceMuted },
                    ]}
                  />
                </View>
              );
            })}
          </View>
          {!!s.error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {s.error}
            </Text>
          )}
          {(!ready||mergeError) && s.courses?.map((c) => (
            <View key={c.course_code} style={styles.row}>
              <Text style={[styles.label, styles.flex]}>{c.course_code}</Text>
              <Text style={styles.body}>{c.units ? c.units + " units" : "Check units"}</Text>
              <Text style={[styles.label, { minWidth: 35, textAlign: "right" }]}>
                {c.grade ?? "Check grade"}
              </Text>
            </View>
          ))}
        </View>
      ))}
      {!busy && sources.length < MAX_FILES && <>
        <View style={styles.row}>
          <Action icon="camera-outline" label="Camera" onPress={() => pick("camera")} />
          <Action icon="images-outline" label="Gallery" onPress={() => pick("gallery")} />
          <Action icon="folder-open-outline" label="Files" onPress={() => pick("files")} />
        </View>
        {local && <View style={styles.row}><Action label="PDF" icon="document-text-outline" onPress={()=>pick("pdf")}/>
        <Text style={[styles.meta,styles.flex]}>Use Files for Word (.docx), Excel (.xlsx) and CSV.</Text></View>}
        {!sources.length || (sources.length===1 && firstPaste.current===sources[0]?.id) ? <TextInput multiline maxLength={20000} accessibilityLabel="Paste your results"
          value={sources[0]?.paste??""} placeholder="Paste grades, course codes or units here" placeholderTextColor={theme.textMuted}
          onChangeText={paste=>{
            if(!paste) {setSources([]);firstPaste.current=null;return;}
            firstPaste.current??=randomUUID();
            setSources([{id:firstPaste.current,uri:"",paste,pdf:false,page:"1",serial:sources[0]?.serial??"",
              needsSerial:sources[0]?.needsSerial}]);
          }}
          style={[styles.body,{backgroundColor:theme.surfaceMuted,minHeight:96,padding:12,borderRadius:10,textAlignVertical:"top"}]}/>
        : null}
        {!!sources.length && <Action icon="clipboard-outline" label="Paste results" onPress={()=>{
          setError("");
          setSources([...sources,{id:randomUUID(),uri:"",paste:"",pdf:false,page:"1",serial:""}]);
        }}/>}
      </>}
      {busy ? (
        <View style={{ gap: 10, paddingVertical: 8 }}>
          <Text accessibilityLiveRegion="polite" style={styles.label}>
            {stage}
          </Text>
          <Animated.View
            accessibilityState={{ busy: true }}
            style={{
              gap: 10,
              opacity: reduced ? 1 : motion.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }),
            }}
          >
            {[1, 2, 3].map((i) => (
              <View style={styles.row} key={i}>
                <SkeletonBlock width="46%" />
                <SkeletonBlock width="24%" />
                <SkeletonBlock width="14%" />
              </View>
            ))}
          </Animated.View>
        </View>
      ) : ready ? (
        <>
          <Text style={styles.meta}>
            ABS counts as zero points. Check the units beside each course. Some values may be suggested from the table layout. Correct them before saving.
          </Text>
          {!!mergeError && <Text style={styles.error}>{mergeError}</Text>}
          {reviewed.map(c=><View key={c.course_code} style={styles.row}>
            <Text style={[styles.label,styles.flex]}>{c.course_code}</Text>
            <Text style={styles.body}>{c.units ? c.units+" units" : "Check units"}</Text>
            <Text style={styles.label}>{c.grade ?? "Check grade"}</Text>
          </View>)}
          {!!needsCheck.length && (
            <Text style={styles.error}>
              Review missing or unsupported values in {needsCheck.length} courses.
            </Text>
          )}
          {reviewed.length > 40 && <Text style={styles.error}>Review up to 40 courses per semester.</Text>}
          <Action
            primary
            icon="checkmark-outline"
            label="Review courses"
            disabled={!!mergeError || reviewed.length > 40}
            onPress={review}
          />
        </>
      ) : (
        <>
          <Text style={styles.meta}>
            Add up to five sources for one semester. Grades and units can be on separate pages. Keep course codes visible and cover other students’ details.
          </Text>
          {!!sources.length && (
            <>
              {!valid && <Text style={styles.error}>Use a positive page or serial number.</Text>}
              <Text style={styles.meta}>
                Calculating allows Kira to read pasted results, unclear images or PDF pages online. Office files stay on this device.
              </Text>
              <Action
                primary
                icon="calculator-outline"
                label="Calculate CGPA"
                disabled={!valid || sources.some(s=>(s.reply?.terms?.length??0)>1)}
                onPress={read}
              />
            </>
          )}
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </Sheet>
  );
}
