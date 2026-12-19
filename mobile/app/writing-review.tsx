import { useCallback, useMemo, useRef, useState } from "react";
import { Keyboard, Pressable, ScrollView, type DimensionValue, Text, TextInput, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { compareSource } from "@/src/lib/source-comparison";
import { Reveal } from "@/src/components/kira-design";
import { useFocusEffect } from "expo-router";
import { randomUUID } from "expo-crypto";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/src/auth/auth-context";
import { WritingDownload } from "@/src/components/writing-download";
import { ToolButton, ToolPage } from "@/src/components/toolkit";
import { Action, Hint, row, useAction, useCampus } from "@/src/components/campus-ui";
import { api } from "@/src/lib/api";
import { deviceOcrAvailable } from "@/src/lib/device-ocr";
import { chooseReviewDocument, saveWritingReport } from "@/src/lib/writing-documents";
import { writingPdf } from "@/src/lib/writing-pdf";
import {
  applyWritingFix, mergeStyle, locatePages, type SourcePage, maxReviewLength, reviewWriting, reviewAreas,
  type Finding, type ReviewArea, type VerifiedEstimate, type WritingReview,
} from "@/src/lib/writing-review";

type Access = { kind?: "style"; provider: string | null };
const highlight: Record<ReviewArea,string> = {
  Patterns: "#ffdaa0", Tone: "#f2daca", Evidence: "#ffedaa", Clarity: "#ffdfc8", Repetition: "#e9e5df",
};
const areas: ("All" | ReviewArea)[] = ["All", ...reviewAreas];

export default function WritingReviewScreen() {
  const { user } = useAuth();
  return <WritingWorkspace key={user?.id + "." + user?.universityId} />;
}

function WritingWorkspace() {
  const { t, d, copy, sub, title, label, clay, pale, line, card, ink, muted } = useCampus();
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [skipped, setSkipped] = useState(0);
  const [scanned, setScanned] = useState(0);
  const [checkedText, setCheckedText] = useState(false);
  const [preview, setPreview] = useState(false);
  const reader = useRef<AbortController | null>(null);
  const localPdf = deviceOcrAvailable();
  const source = useRef<{ text: string; pages: SourcePage[] }>({ text: "", pages: [] });
  const [query, setQuery] = useState("");
  const [report, setReport] = useState<WritingReview | null>(null);
  const [undo, setUndo] = useState("");
  const [focus, setFocus] = useState(false);
  const [pdfPrompt, setPdfPrompt] = useState(false);
  const [reference, setReference] = useState<{name: string; text: string; skipped: number; scanned: number} | null>(null);
  const [compare, setCompare] = useState(false);
  const [strict, setStrict] = useState(true);
  const [comparePage, setComparePage] = useState(0);
  const [showMatches, setShowMatches] = useState(false);
  const overlap = useMemo(() => reference && compare && report
    ? compareSource(text, reference.text, strict) : null, [text, reference, compare, report, strict]);
  const needsCheck = skipped > 0 || scanned > 0 || Boolean(compare && reference && (reference.skipped || reference.scanned));
  useFocusEffect(useCallback(() => () => reader.current?.abort(), []));
  const [area, setArea] = useState<(typeof areas)[number]>("All");
  const [page, setPage] = useState(0);
  const [access, setAccess] = useState<Access | null>(null);
  const [offline, setOffline] = useState(false);
  const [estimate, setEstimate] = useState<VerifiedEstimate | null>(null);
  const [notice, setNotice] = useState("");
  const [consent, setConsent] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const requestId = useRef("");
  const { busy, run, status, fail } = useAction();
  const [busyLabel, setBusyLabel] = useState("");
  useFocusEffect(useCallback(() => {
    let active = true;
    setOffline(false);
    setAccess(null);
    setConsent(false);
    void api<Access>("/v1/writing-review/status?style=1", { cache: "no-store", timeoutMs: 9000 }).then(value => {
      if (active) setAccess(value);
    }).catch(() => { if (active) setOffline(true); });
    return () => { active = false; };
  }, [refresh]));

  function edit(value: string) {
    setText(value);
    requestId.current = "";
    setEstimate(null);
    setConsent(false);
    setNotice("");
    fail("");
  }
  function analyse(value: string, keepFilter = false) {
    Keyboard.dismiss();
    const draft = locatePages(reviewWriting(value), value === source.current.text ? source.current.pages : []);
    setReport(draft);
    setComparePage(0);
    setShowMatches(false);
    if (!keepFilter) { setArea("All"); setQuery(""); }
    setPage(0);
    setPdfPrompt(false);
    return draft;
  }
  function fix(item: Finding) {
    const next = applyWritingFix(text, item);
    if (next === text) return;
    setUndo(text);
    edit(next);
    analyse(next, true);
    setNotice("Change applied. Check the new wording before submitting.");
  }
  function importFile(pdf: boolean, comparison = false, upload = false) {
    void run(async () => {
      const ctrl = new AbortController();
      reader.current = ctrl;
      setBusyLabel(comparison ? "Reading comparison source…" : pdf ? "Extracting pages…" : "Reading your draft…");
      try {
        const file = await chooseReviewDocument(pdf, { upload, signal: ctrl.signal, progress: setBusyLabel });
        if (!file || ctrl.signal.aborted) return;
        setCheckedText(false);
        if (comparison) {
          setReference(file);
          setComparePage(0);
          setPreview(Boolean(file.skipped || file.scanned));
          return;
        }
        source.current = { text: file.text, pages: file.pages };
        edit(file.text);
        setUndo("");
        setSkipped(file.skipped);
        setScanned(file.scanned);
        setPdfPrompt(false);
        setName(file.name);
      } finally {
        if (reader.current === ctrl) reader.current = null;
      }
    });
  }
  async function save() {
    if (!report) return;
    const source = name || "Pasted text";
    const title = skipped ? source + " (" + skipped + " unreadable pages omitted)" : source;
    const pdf = writingPdf(report, title, estimate, new Date().toISOString().slice(0, 10),
      overlap && reference ? { overlap, draft: text, name: reference.name, skipped: reference.skipped } : null);
    setNotice(await saveWritingReport(pdf));
  }
  function check(draft: WritingReview) {
    if (!consent || !access?.provider || estimate) return;
    setBusyLabel("Checking each section of your draft…");
    void run(async () => {
      if (!requestId.current) requestId.current = randomUUID();
      const { estimate } = await api<{ estimate: VerifiedEstimate }>("/v1/writing-review?style=1", {
        method: "POST", timeoutMs: 69_000,
        body: JSON.stringify({ text, requestId: requestId.current, provider: access.provider, consent: true }),
      });

      if (estimate?.provider !== access.provider || !estimate.reference || estimate.kind !== access.kind)
        throw new Error("Could not verify the provider’s result.");
      if (estimate.kind === "style") {
        if (estimate.reference !== requestId.current) throw new Error("This result belongs to another draft.");
        const enhanced = locatePages(mergeStyle(text, draft, estimate), text === source.current.text ? source.current.pages : []);
        setQuery("");
        setReport(enhanced);
        setArea(estimate.flags.length ? "Patterns" : "All");
        setPage(0);
      } else if (!Number.isFinite(estimate.aiPercentage) || estimate.aiPercentage < 0 || estimate.aiPercentage > 100) {
        throw new Error("Could not verify the provider’s result.");
      }
      setEstimate(estimate);
      setConsent(false);
    });
  }

  const term = query.trim().toLowerCase();
  const matches = report?.allFindings.filter(item => (area === "All" || item.area === area) &&
    (!term || item.excerpt.toLowerCase().includes(term) || String(item.paragraph) === term || (item.sourcePage !== undefined && String(item.sourcePage) === term))) ?? [];
  const perPage = 6;
  const pages = Math.ceil(matches.length / perPage);
  const progress = busy ? <Hint>{busyLabel}</Hint> : status;
  const style = estimate?.kind === "style" ? estimate : null;
  const local = report && report.eligibleWords >= 100
    ? Math.round(report.patternedWords * 1000 / report.eligibleWords) / 10 : null;
  const percentage = estimate ? estimate.kind === "style" ? estimate.stylePercentage : estimate.aiPercentage : local;
  const flagged = style?.flags.length ?? report?.counts.Patterns ?? 0;
  const reviewAction = !report && (busy && reader.current ?
    <View style={[row, { justifyContent: "space-between", minHeight: 48 }]}>
      <Text accessibilityLiveRegion="polite" style={[label, { flex: 1 }]}>{busyLabel}</Text>
      <Action text="Stop" variant="soft" onPress={() => reader.current?.abort()} />
    </View> :
    <ToolButton
      label={busy ? busyLabel : consent ? access?.kind === "style" ? "Review with Kira" : "Review with estimate" : "Review on device"}
      disabled={busy || !text.trim() || (needsCheck && !checkedText)}
      onPress={() => {
        const draft = analyse(text);
        setNotice("");
        fail("");
        if (consent) check(draft);
      }}
    />
  );
  const optIn = !estimate && access?.provider ? <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent }}
    disabled={busy} onPress={() => setConsent(!consent)}
    style={({ pressed }) => ({ ...row, alignItems: "flex-start", opacity: pressed ? 0.6 : 1, paddingVertical: 6 })}>
    <Ionicons name={consent ? "checkbox" : "square-outline"} color={clay} size={22} />
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={label}>{access.kind === "style" ? "Include Kira’s style review" : "Include an AI writing estimate"} · Free</Text>
      <Text style={sub}>Send my draft to {access.provider}. {access.kind === "style" ?
        "Requires at least 100 words of prose." : "Estimates cannot determine authorship."}</Text>
    </View>
  </Pressable> : !estimate && offline ? <Action text="Reconnect for AI review" variant="link" onPress={() => setRefresh(n => n + 1)} />
    : !estimate && access && !access.provider ? <Text style={sub}>Kira’s style review is unavailable. The local review checks wording, repetition and citations.</Text> : null;
  return <ToolPage key={report ? "results" : "editor"} title="Plagiarism test" footer={reviewAction} action={report ?
    <Action icon="create-outline" text="Edit" variant="link" disabled={busy} onPress={() => {
      setReport(null); setEstimate(null); setConsent(false); setNotice(""); fail("");
    }} /> : null}>
    <View style={{ gap: 16 }}>
      {!report ? <>
        <Reveal>
          <LinearGradient colors={d ? ["#351E19","#201816","#171616"] : ["#FBDAC6","#FFF0DF","#FFF9F3"]}
            start={{x:0,y:0}} end={{x:1,y:1}} style={{borderRadius:24, padding:16,gap:14}}>
            <View style={{gap:5}}>
              <Text style={{ ...title, fontSize: 27, lineHeight: 33, letterSpacing: -0.8 }}>Check your draft</Text>
              <Text style={copy}>Compare text, check for repetition and spot missing citations.</Text>
            </View>
            <View style={[row,{alignItems:"stretch"}]}>
              {([false,true] as const).map(pdf => <Pressable key={String(pdf)} accessibilityRole="button" disabled={busy}
                onPress={() => pdf ? setPdfPrompt(!pdfPrompt) : importFile(false)}
                style={({pressed})=>({flex:1,borderRadius:16,padding:12,gap:5,opacity:busy||pressed?0.65:1,
                  backgroundColor:t.surface,transform:[{scale:pressed?0.98:1}]})}>
                <Ionicons name={pdf?"document-outline":"document-text-outline"} color={clay} size={24}/>
                <Text style={label}>{pdf?"Choose PDF":"Word or text"}</Text>
                <Text style={sub}>{pdf ? localPdf ? "Up to 24 MB" : "Up to 5 MB" : "DOCX, TXT, MD"}</Text>
              </Pressable>)}
            </View>
            {pdfPrompt && <View style={{gap:8}}>
              {localPdf && <>
                <Text style={sub}>Read up to 120 pages here, including scans. Check numbers, formulas and page breaks before review.</Text>
                <ToolButton label="Read on this device" disabled={busy} onPress={() => importFile(true)} />
              </>}
              <Text style={sub}>Private upload sends up to 120 pages for extraction and optional scan reading. The server discards the PDF after extraction.</Text>
              <ToolButton secondary label="Choose and send PDF · 5 MB" disabled={busy} onPress={() => importFile(true, false, true)} />
            </View>}
          </LinearGradient>
        </Reveal>
        <View style={[card, { borderColor: focus ? clay : line }]}>
          {name ? <Text numberOfLines={1} style={[label, { color: clay }]}>{name}</Text> : null}
          <TextInput multiline editable={!busy} value={text} onChangeText={edit} maxLength={maxReviewLength}
            onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} textAlignVertical="top"
            accessibilityLabel="Project text" placeholder="Paste your draft here…"
            placeholderTextColor={muted} style={[copy, { minHeight: 104, maxHeight: 224 }]} />
          <View style={[row, { justifyContent: "space-between", borderTopWidth: 1, borderTopColor: line, paddingTop: 9 }]}>
            <Text style={[sub, { flex: 1 }]}>{text.length.toLocaleString()} / {maxReviewLength.toLocaleString()} characters</Text>
            {text ? <Action text="Clear" variant="link" disabled={busy} onPress={() => {
              setUndo(text); edit(""); source.current = { text: "", pages: [] }; setName(""); setSkipped(0); setScanned(0);
            }} /> : null}
          </View>
        </View>
        {skipped > 0 && <Hint>Partial draft · {skipped} {skipped === 1 ? "page was" : "pages were"} unreadable and excluded.</Hint>}
        {scanned > 0 && <Hint>Check {scanned} short or scanned {scanned === 1 ? "page" : "pages"}. Correct any recognition mistakes above.</Hint>}
        <View style={[card, {gap:12, padding:16}]}>
          <Pressable accessibilityRole="button" accessibilityState={{expanded:compare}} disabled={busy} style={[row,{minHeight:44}]} onPress={() => setCompare(value => !value)}>
            <Ionicons name="git-compare-outline" color={clay} size={21}/>
            <View style={{flex:1,gap:2}}><Text style={label}>Compare with a source</Text>
              <Text numberOfLines={2} style={sub}>{compare && reference ? reference.name : "Optional · checks exact wording"}</Text>
            </View>
            <Ionicons name={compare?"chevron-up":"add"} color={clay} size={21}/>
          </Pressable>
          {compare && <>
            <Text style={sub}>Compare only the two texts you provide. “Send PDF” uploads a PDF up to 5 MB for extraction and optional scan reading. Other choices stay on this device.</Text>
            <View style={[row,{flexWrap:"wrap"}]}>
              <Action icon="document-text-outline" variant="soft" text="Word or text" disabled={busy} onPress={() => importFile(false, true)}/>
              {localPdf && <Action icon="document-outline" variant="soft" text="Local PDF" disabled={busy} onPress={() => importFile(true, true)}/>}
              <Action icon="cloud-upload-outline" variant="soft" text="Send PDF" disabled={busy} onPress={() => importFile(true, true, true)}/>
              {reference && <Action text="Remove" variant="link" disabled={busy} onPress={()=>setReference(null)}/>}
            </View>
            {reference && <>
              {!!reference.skipped && <Text style={sub}>Partial source · {reference.skipped} unreadable {reference.skipped === 1 ? "page" : "pages"} omitted.</Text>}
              {!!reference.scanned && <Text style={sub}>Check the scan against your source before comparing.</Text>}
              <Action variant="link" text={preview ? "Hide source text" : "Show source text"} onPress={() => setPreview(value => !value)} />
              {preview && <ScrollView nestedScrollEnabled style={{ maxHeight: 200 }}>
                <Text selectable style={copy}>{reference.text}</Text>
              </ScrollView>}
            </>}
            <Pressable accessibilityRole="switch" accessibilityState={{checked:strict}} disabled={busy} style={[row,{minHeight:44}]} onPress={()=>setStrict(value=>!value)}>
              <Ionicons name={strict?"toggle":"toggle-outline"} color={clay} size={28}/>
              <Text style={[sub,{flex:1}]}>{strict?"Strict · match 8 or more consecutive words":"Standard · match 12 or more consecutive words"}</Text>
            </Pressable>
          </>}
        </View>
        {needsCheck && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: checkedText }}
          disabled={busy} onPress={() => setCheckedText(value => !value)} style={[row, { minHeight: 48 }]}>
          <Ionicons name={checkedText ? "checkbox" : "square-outline"} size={22} color={clay} />
          <Text style={[label, { flex: 1 }]}>I checked the extracted text{skipped || (compare && reference?.skipped) ? " and any missing pages" : ""}</Text>
        </Pressable>}
        {optIn}
        {!busy && progress}
        {!text && undo ? <Action text="Undo clear" variant="link" onPress={() => { edit(undo); setUndo(""); }} /> : null}
      </> : <>
        {overlap && reference && <Reveal>
          <LinearGradient colors={d?["#17332F", "#18211E"]:["#D7EDE7", "#F7FBF9"]} style={{padding:20,borderRadius:24,gap:10}}>
            <View style={[row, { flexWrap: "wrap", justifyContent: "space-between" }]}>
              <Text style={label}>Matching text</Text>
              {overlap.percent !== null && (
                <View style={{ borderRadius: 14, backgroundColor: t.surface, paddingHorizontal: 12, paddingVertical: 5 }}>
                  <Text style={label}>{overlap.matches.length.toLocaleString()} {overlap.matches.length === 1 ? "match" : "matches"}</Text>
                </View>
              )}
            </View>
            <Text numberOfLines={2} style={sub}>{reference.name}</Text>
            {overlap.percent === null ? <Text style={copy}>Both texts need at least {overlap.minimum} words for this check.</Text> : <>
              <Text style={[title,{fontSize:44,lineHeight:50}]}>{overlap.percent}%</Text>
              <Text style={copy}>{overlap.covered.toLocaleString()} of {overlap.total.toLocaleString()} draft words match this source in sequences of {overlap.minimum} or more.</Text>
              <Text style={sub}>Only this source was checked. Matches may include quotations, citations and shared headings.</Text>
              {!!(reference.skipped || skipped) && <Text style={sub}>Unreadable pages were excluded.</Text>}
              {overlap.matches.length > 0 && (
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: showMatches }}
                  onPress={() => setShowMatches(value => !value)}
                  style={({pressed}) => [row, { minHeight: 46, borderTopWidth: 1, borderTopColor: line, opacity: pressed ? .65 : 1 }]}>
                  <Text style={[label,{flex:1}]}>{showMatches ? "Hide passages" : "View matching passages"}</Text>
                  <Ionicons name={showMatches ? "chevron-up" : "chevron-down"} size={18} color={ink} />
                </Pressable>
              )}
              {showMatches && overlap.matches.slice(comparePage*3,comparePage*3+3).map((m, index) => (
                <View key={m.start} style={{gap:5,paddingTop:10,borderTopColor:line,borderTopWidth:1}}>
                  <Text style={label}>Match {comparePage * 3 + index + 1} · {m.count} words</Text>
                  <Text style={sub}>Draft character {m.start + 1} · Source character {m.sourceStart + 1}</Text>
                  <Text selectable style={copy}>{text.slice(m.start,Math.min(m.end,m.start+200))}{m.end-m.start>200?"…":""}</Text>
                </View>
              ))}
              {showMatches && overlap.matches.length > 3 && <View style={[row,{justifyContent:"space-between",flexWrap:"wrap"}]}>
                <Action variant="link" text="Previous" disabled={!comparePage} onPress={()=>setComparePage(n=>n-1)}/>
                <Text style={sub}>{comparePage+1} / {Math.ceil(overlap.matches.length/3)}</Text>
                <Action variant="link" text="Next" disabled={(comparePage+1)*3>=overlap.matches.length} onPress={()=>setComparePage(n=>n+1)}/>
              </View>}
            </>}
          </LinearGradient>
        </Reveal>}
        <Reveal key={estimate?.reference || "local"}>
          <LinearGradient colors={[pale, t.surface]} start={{x:0,y:0}} end={{x:0.75,y:1}} style={[card, { padding: 18, gap: 12 }]}>
            <View style={row}>
              <Ionicons name="document-text-outline" size={18} color={clay} />
              <Text numberOfLines={1} style={[sub, { flex: 1 }]}>{name || "Pasted draft"}</Text>
            </View>
            <View style={[row, { gap: 7 }]}>

              <Text style={[label, { flex: 1, color: clay }]}>{style ? "Writing style · Kira" : estimate ? "AI writing estimate · " + estimate.provider : "Formulaic wording · On device"}</Text>
            </View>
            {percentage !== null ? <>
              <Text style={[title, { fontSize: 32, lineHeight: 38, letterSpacing: -1 }]}>{estimate && !style ? percentage + "%" : flagged + (flagged === 1 ? " passage flagged" : " passages flagged")}</Text>
              <View style={{ height: 7, borderRadius: 4, backgroundColor: line, overflow: "hidden" }}>
                <View style={{ height: 7, borderRadius: 4, width: (percentage + "%") as DimensionValue, backgroundColor: clay }} />
              </View>
              <Text style={copy}>{style ? style.marked.toLocaleString() + " of " + style.words.toLocaleString() + " prose words in passages Kira flagged. Includes passages of 8+ words." :
                estimate ? "Result supplied by " + estimate.provider + "." : report.patternedWords.toLocaleString() + " of " + report.eligibleWords.toLocaleString() + " words in sentences with stock phrases or repeated openings. Includes sentences of 9+ words."}</Text>
            </> : <Text style={copy}>Add 100 words of connected prose to measure writing patterns.</Text>}
            <Text style={sub}>Writing patterns cannot tell how much of a draft was written by AI. Reference lists are excluded.{skipped ? " " + skipped + " unreadable pages omitted." : ""}</Text>
            <View style={[row, { paddingTop: 12, borderTopWidth: 1, borderColor: line, flexWrap: "wrap" }]}>
              {[[report.words,"Words"], [report.paragraphs,"Paragraphs"], [report.total,"Highlights"]].map(([count, caption]) =>
                <View key={caption} style={{ flexGrow: 1 }}>
                  <Text style={title}>{count?.toLocaleString()}</Text>
                  <Text style={sub}>{caption}</Text>
                </View>)}
            </View>
          </LinearGradient>
        </Reveal>
        {progress}
        {notice ? <Hint>{notice}</Hint> : null}
        {undo ? <Action variant="link" text="Undo last change" disabled={busy} onPress={() => {
          edit(undo); analyse(undo, true); setUndo("");
        }} /> : null}
        {!estimate && !busy && optIn}
        {!estimate && !busy && consent && access?.provider ?
          <ToolButton secondary label={access.kind === "style" ? "Check with Kira" : "Request estimate"} onPress={() => check(report)} /> : null}
        <WritingDownload text={text} save={save} busy={busy} run={(label, fn) => {
          setBusyLabel(label); setNotice(""); void run(fn);
        }} />
        <Text style={title}>Passages to review · {matches.length.toLocaleString()}</Text>
        {report.allFindings.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          {areas.map(item => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: area === item }}
            onPress={() => { setArea(item); setPage(0); }}
            style={{ minHeight: 42, justifyContent: "center", backgroundColor: item === area ? pale : "transparent", borderRadius: 12, paddingHorizontal: 10 }}>
            <Text style={[sub, { color: item === area ? clay : muted, fontFamily: t.font.semibold }]}>{item} · {item === "All" ? report.total : report.counts[item]}</Text>
          </Pressable>)}
        </ScrollView> : null}
        {report.total > perPage ? <View style={[row, { borderRadius: 15, backgroundColor: t.surface, borderColor: line, borderWidth: 1, paddingHorizontal: 12 }]}>
          <Ionicons name="search-outline" color={muted} size={17} />
          <TextInput accessibilityLabel="Search highlights" placeholder={source.current.text === text && source.current.pages.length ? "Phrase, page or paragraph" : "Phrase or paragraph"}
            placeholderTextColor={muted} value={query} onChangeText={value => { setQuery(value); setPage(0); }}
            style={[copy, { flex: 1, minHeight: 46 }]} />
          {query ? <Action variant="link" icon="close" hint="Clear search" onPress={() => { setQuery(""); setPage(0); }} /> : null}
        </View> : null}
        {!matches.length ? <Hint>{term ? "No matching passages. Try another phrase or clear the filter." : "No issues flagged here. Check the argument, evidence and citations against your department’s guidelines."}</Hint> : null}
        {matches.slice(page * perPage, (page + 1) * perPage).map((item, index) => {
          const end = item.start + item.excerpt.length;
          return <View key={item.start + item.area + index} style={{ gap: 9, paddingBottom: 18, borderBottomWidth: 1, borderBottomColor: line }}>
            <Text style={[sub, { color: clay, fontFamily: t.font.semibold }]}>{item.area}{item.sourcePage ? "  ·  Page " + item.sourcePage : ""}  ·  Paragraph {item.paragraph}</Text>
            <Text selectable style={[copy, { lineHeight: 24 }]}>
              {item.start > 54 ? "…" : ""}{text.slice(Math.max(0, item.start - 54), item.start)}
              <Text style={{ color: "#3B2611", backgroundColor: highlight[item.area], fontFamily: t.font.semibold }}>{item.excerpt}</Text>
              {text.slice(end, end + 54)}{text.length > end + 54 ? "…" : ""}
            </Text>
            <Text style={sub}>{item.advice}</Text>
            {item.replacement !== undefined ? <View style={row}>
              <Text style={[label, { flex: 1, color: ink }]}>Try “{item.replacement}”</Text>
              <Action variant="soft" icon="checkmark" text="Apply" disabled={busy} onPress={() => fix(item)} />
            </View> : null}
          </View>;
        })}
        {pages > 1 ? <View style={{ ...row, justifyContent: "space-between" }}>
          <Action text="Previous" variant="soft" disabled={!page} onPress={() => setPage(n => n - 1)} />
          <Text style={sub}>{page + 1} of {pages}</Text>
          <Action text="Next" variant="soft" disabled={page + 1 >= pages} onPress={() => setPage(n => n+1)} />
        </View> : null}
      </>}
      <Text style={sub}>Matches cover the source you choose. No external publication database is searched.{overlap ? " The PDF includes the source comparison." : ""}</Text>
    </View>
  </ToolPage>;
}
