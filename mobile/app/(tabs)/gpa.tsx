import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { useAuth } from "@/src/auth/auth-context";
import { SelectionMark, useBulkSelection } from "@/src/components/bulk-selection";
import {
  Action,
  CourseEditor,
  CourseList,
  formatGpa,
  GradePage,
  GradeSkeleton,
  IconButton,
  PlanChoice,
  Reveal,
  SemesterSheet,
  Sheet,
  Summary,
  useGradeStyles,
} from "@/src/components/grade-book";
import { whatMoves } from "@/src/lib/degree-class";
import { ResultScan } from "@/src/components/result-scan";
import { useToast } from "@/src/components/toast";
import { useOwnedDraftRestore } from "@/src/lib/use-owned-draft-restore";
import { getDeviceCacheRevision, saveOwnedDraft } from "@/src/lib/device-cache";
import { api, ApiError, peekApiCache } from "@/src/lib/api";
import { loadPlanner } from "@/src/lib/grade-plans";
import {
  appendCourses,
  courseOrder,
  cumulative,
  defaultSemester,
  gradeRows,
  overlappingTerm,
  gradeTotal,
  keepResultDraft,
  resultDrafts,
  termCourses,
  termDetails,
  termKey,
  termLabel,
  termTotal,
  validateCourses,
  type Course,
  type CourseSort,
  type GradingScale,
  type Plan,
  type RecordResponse,
  type Semester,
  type Term,
} from "@/src/lib/grade-record";
import { cacheScopeForUser } from "@/src/lib/request-policy";
import { refreshScreenRead } from "@/src/lib/screen-read";

export default function GpaScreen() {
  const { user, profile } = useAuth();
  return user ? (
    <GpaRecord key={cacheScopeForUser(user)} owner={user.id} level={profile?.level_code || "100"} />
  ) : null;
}

function GpaRecord({ owner, level }: { owner: string; level: string }) {
  const { styles, theme } = useGradeStyles(),
    toast = useToast();
  const [terms, setTerms] = useState<Term[]>(
      () => peekApiCache<RecordResponse>("/v1/student/gpa", { allowStale: true })?.terms ?? [],
    ),
    [scale, setScale] = useState<GradingScale>(null);
  const [loading, setLoading] = useState(!terms.length),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [scanTerm, setScanTerm] = useState<Semester | null>(null);
  const [menu, setMenu] = useState<"scanTerm" | "scan" | "semester" | "plans" | "discard" | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]),
    [draft, setDraft] = useState<Plan | null>(null);
  const [dirty, setDirty] = useState(false);
  const [sort, setSort] = useState<CourseSort>("codeAsc"),
    [index, setIndex] = useState<number | null>(null);
  const revision = useRef(0),
    lock = useRef(false);
  const localKey = "grade-plans." + owner + ".result-drafts";
  const [kept, setKept] = useState<Plan[]>([]);
  const [removeDraft, setRemoveDraft] = useState<Plan | null>(null);
  const restore = useOwnedDraftRestore<unknown>(localKey, (value) => setKept(resultDrafts(value)));
  async function writePlans(next: Plan[]) {
    const session = getDeviceCacheRevision();
    const target = await saveOwnedDraft(localKey, next, session);
    if (session !== getDeviceCacheRevision()) throw Error("Your session changed.");
    setKept(next);
    return target;
  }
  async function localChange(plan: Plan, remove: boolean) {
    if (lock.current || !restore.ready) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const next = remove ? kept.filter((p) => termKey(plan) !== termKey(p)) : keepResultDraft(kept, plan);
      const target = await writePlans(next);
      if (remove) setRemoveDraft(null);
      else close();
      toast(
        remove
          ? "Draft removed"
          : target === "device"
            ? "Draft kept on this phone"
            : "Draft kept in this tab",
        "success",
      );
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn’t update the draft.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const editing = draft !== null;
  // Opening a semester does not cancel a slower grading-scale response.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void refreshScreenRead<{ gradingScale: GradingScale }>(
        "/v1/learning/courses",
        ({ gradingScale }) => {
          if (active) setScale(gradingScale && Object.keys(gradingScale).length ? {...gradingScale,ABS:0} : null);
        },
        () => {
          if (active) setScale(null);
        },
      ).catch(() => {});
      return () => {
        active = false;
      };
    }, []),
  );
  const load = useCallback(async () => {
    const version = ++revision.current;
    setError("");
    try {
      await refreshScreenRead<RecordResponse>(
        "/v1/student/gpa",
        (result) => {
          if (version === revision.current && Array.isArray(result.terms)) {
            setLoading(false);
            setTerms(result.terms.filter((t) => t && typeof t.id === "string"));
          }
        },
        () => {
          if (version === revision.current) setTerms([]);
        },
      );
    } catch (e) {
      if (version === revision.current)
        setError(e instanceof Error ? e.message : "Check your connection to refresh results.");
    } finally {
      if (version === revision.current) setLoading(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      if (!editing && !lock.current) void load();
      return () => {
        revision.current++;
      };
    }, [load, editing]),
  );
  const courses = draft?.courses ?? [];
  const match = (term: Semester) => terms.find((t) => termKey(termDetails(t)) === termKey(term));
  const existing = draft ? match(draft) : undefined;
  function update(next: Course[]) {
    if (!draft) return;
    setDraft({ ...draft, courses: next });
    setDirty(true);
    setError("");
    setMessage("");
  }
  function close() {
    setDraft(null);
    setMenu(null);
    setError("");
    setMessage("");
    setIndex(null);
    setDirty(false);
  }
  const selection = useBulkSelection(
    draft ? courses.map((_, i) => String(i)) : terms.map((t) => t.id),
    async (ids) => {
      if (draft) {
        update(courses.filter((_, i) => !ids.includes(String(i))));
        return;
      }
      await api("/v1/student/gpa/bulk-delete", { method: "POST", body: JSON.stringify({ ids }) });
      setTerms((items) => items.filter((item) => !ids.includes(item.id)));
      toast("Academic record updated", "success");
      await load();
    },
    draft ? "courses" : "semesters",
  );
  const blocked = busy || loading || selection.active;
  const { rows } = gradeRows(courses, scale);
  const total = gradeTotal(rows);
  function overlaps(term: Semester) {
    if (!overlappingTerm(terms, term)) return false;
    setMenu(null);
    setError(
      "This session already has " +
        (term.semester === 0 ? "individual semester results." : "a combined result.") +
        " Edit the saved record to avoid counting courses twice.",
    );
    return true;
  }
  function openSemester(term: Semester) {
    if (overlaps(term)) return;
    const saved = match(term);
    setMenu(null);
    setError("");
    setMessage("");
    setDraft({ ...(saved ? termDetails(saved) : term), courses: saved ? termCourses(saved) : [] });
    setDirty(false);
  }
  async function importPlanner() {
    if (lock.current) return;
    setBusy(true);
    lock.current = true;
    setMessage("");
    setError("");
    try {
      const result = await loadPlanner(owner, level);
      setScale(result.scale);
      setPlans(result.book.plans.filter((plan) => plan.courses.length));
      setMenu("plans");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open Grade planner. Check your connection.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function importSemester(plan: Plan) {
    if (!draft && overlaps(plan)) return;
    const { rows, warnings } = gradeRows(plan.courses, scale);
    const saved = match(plan);
    const current = draft?.courses ?? (saved ? termCourses(saved) : []);
    const imported = rows.map((c) => ({
      course_code: c.courseCode,
      title: c.courseTitle,
      units: c.units,
      grade: c.grade,
      gradePoint: c.gradePoint,
    }));
    const merged = appendCourses(current, imported, 40);
    setMenu(null);
    if (merged.added) {
      setDraft({ ...(draft ?? (saved ? termDetails(saved) : plan)), courses: merged.courses });
      setDirty(true);
    }
    setMessage(
      [merged.notice, warnings.length ? warnings.join("\n") : ""].filter(Boolean).join("\n") ||
        "No completed courses to import.",
    );
  }
  async function save() {
    if (!draft || lock.current) return;
    const issue = validateCourses(courses, scale, true);
    if (issue || !courses.length || rows.length !== courses.length) {
      setError(issue || "Check every course’s units and grade before saving.");
      return;
    }
    setBusy(true);
    lock.current = true;
    setError("");
    try {
      if (overlappingTerm(terms, draft)) {
        setError("This result overlaps a saved semester. Check your results before updating them.");
        return;
      }
      const receipt = await api<{ gpa: number; earnedUnits: number }>("/v1/student/gpa", {
        method: "POST",
        body: JSON.stringify({
          sessionLabel: draft.sessionLabel,
          semester: draft.semester,
          levelCode: draft.levelCode,
          results: rows,
        }),
      });
      if (!Number.isFinite(receipt?.gpa) || !(Number(receipt?.earnedUnits) > 0))
        throw Error(
          "Save not confirmed. Your courses are still here. Refresh your results before retrying.",
        );
      if (restore.ready && kept.some((p) => termKey(p) === termKey(draft))) {
        try {
          await writePlans(kept.filter((p) => termKey(p) !== termKey(draft)));
        } catch {
          close();
          toast("Results saved. Remove the old local draft when you can.");
          return;
        }
      }
      close();
      toast(draft.semester === 0 ? "Both semesters saved" : "Semester saved", "success");
    } catch (e) {
      setError(
        draft.semester === 0 &&
          e instanceof ApiError &&
          e.status === 400 &&
          e.details?.fields &&
          typeof e.details.fields === "object" &&
          "semester" in e.details.fields
          ? "Combined results aren’t available on this server yet. Keep this draft to save it later."
          : e instanceof Error
            ? e.message
            : "Your changes are here. Check your connection and try again.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const ordered = courseOrder(courses, sort);
  const next =
    index === null ? undefined : ordered[ordered.findIndex((row) => row.index === index) + 1]?.index;
  const saveAction = (
    <Action
      primary
      disabled={blocked || !courses.length}
      label={busy ? "Please wait…" : draft?.semester === 0 ? "Save both semesters" : "Save semester"}
      icon="checkmark"
      onPress={() => void save()}
    />
  );
  const historyTotal = cumulative(terms);
  return (
    <GradePage
      tab
      title={draft ? "Semester results" : "CGPA calculator"}
      count={draft ? courses.length : terms.length}
      selection={selection}
      busy={busy}
      resetKey={draft ? termKey(draft) : "record"}
      {...(draft ? { onBack: () => (dirty ? setMenu("discard") : close()) } : {})}
    >
      {!!restore.error && (
        <View style={{ gap: 6 }}>
          <Text style={styles.error}>{restore.error}</Text>
          <Action label="Retry draft recovery" onPress={restore.retry} disabled={busy} />
        </View>
      )}
      {loading && !terms.length ? (
        <GradeSkeleton />
      ) : draft ? (
        <>
          <Pressable
            accessibilityRole="button"
            disabled={blocked}
            onPress={() => setMenu("semester")}
            style={[styles.row, { minHeight: 44 }]}
          >
            <View style={styles.flex}>
              <Text style={styles.label}>{termLabel(draft)}</Text>
              <Text style={styles.meta}>
                {draft.levelCode} level{dirty ? " · Unsaved changes" : ""}
              </Text>
            </View>
            <Ionicons name="pencil-outline" size={19} color={theme.accentText} />
          </Pressable>
          <Summary
            title={draft.semester === 0 ? "Combined GPA" : "Semester GPA"}
            total={total}
            scale={scale}
            detail={rows.length + " of " + courses.length + " courses graded"}
            {...(!overlappingTerm(terms, draft)
              ? { preview: cumulative(terms, { key: termKey(draft), total }) }
              : {})}
          />
          {overlappingTerm(terms, draft) && (
            <Text style={styles.error}>
              This draft overlaps saved results. Its GPA is shown separately.
            </Text>
          )}
          {!selection.active && (
            <View style={styles.row}>
              <IconButton
                label="Add results"
                icon="scan-outline"
                disabled={blocked || courses.length >= 40}
                onPress={() => {
                  setScanTerm(draft);
                  setMenu("scan");
                }}
              />
              <Action
                label="Planner"
                disabled={blocked || courses.length >= 40}
                icon="download-outline"
                onPress={() => void importPlanner()}
              />
              <Action
                label="Add course"
                disabled={blocked || courses.length >= 40}
                primary={!dirty}
                icon="add"
                onPress={() => setIndex(courses.length)}
              />
            </View>
          )}
          {!!message && (
            <Text style={styles.meta} accessibilityLiveRegion="polite">
              {message}
            </Text>
          )}
          {!!error && (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          )}
          {dirty && !selection.active && (
            <>
              {saveAction}
              {!!courses.length && (
                <Action
                  label={Platform.OS === "web" ? "Keep draft in this tab" : "Keep draft on this phone"}
                  icon="bookmark-outline"
                  disabled={blocked || !restore.ready}
                  onPress={() => void localChange(draft, false)}
                />
              )}
            </>
          )}
          {existing && !courses.length && (
            <Text style={styles.meta}>To delete this result, go back and hold it in Saved results.</Text>
          )}
          <CourseList
            complete
            courses={courses}
            scale={scale}
            onEdit={setIndex}
            selection={selection}
            sort={sort}
            setSort={setSort}
            disabled={loading || busy}
          />
          {dirty && !selection.active && courses.length > 5 && saveAction}
        </>
      ) : (
        <>
          <Summary
            title="Cumulative GPA"
            main
            trend={terms
              .slice(0, 10)
              .reverse()
              .map((term) => termTotal(term).gpa)}
            total={historyTotal}
            scale={scale}
            {...(terms[0] ? { lastUnits: termTotal(terms[0]).units } : {})}
            moves={whatMoves(terms, historyTotal, scale)}
            detail={
              terms.length
                ? terms.length +
                  " saved result" +
                  (terms.length === 1 ? "" : "s") +
                  " · Weighted by course units"
                : "Add one semester or both from a combined result."
            }
          />
          {restore.ready && !!kept.length && !selection.active && (
            <View style={{ gap: 8 }}>
              <Text style={styles.label}>
                {Platform.OS === "web" ? "Drafts in this tab" : "Drafts on this phone"}
              </Text>
              <Text style={styles.meta}>Drafts stay out of your CGPA until saved to your record.</Text>
              {kept.map((plan) => (
                <View style={styles.row} key={termKey(plan)}>
                  <View style={styles.flex}>
                    <PlanChoice
                      plan={plan}
                      scale={scale}
                      onPress={() => {
                        if (blocked) return;
                        setDraft(plan);
                        setDirty(true);
                        setError("");
                        setMessage(
                          match(plan) ? "Saving this draft replaces the result for this semester." : "",
                        );
                      }}
                    />
                  </View>
                  <IconButton
                    label={"Remove draft for " + termLabel(plan)}
                    icon="trash-outline"
                    disabled={blocked}
                    onPress={() => setRemoveDraft(plan)}
                  />
                </View>
              ))}
            </View>
          )}
          {!selection.active && (
            <View style={{ gap: 10 }}>
              <Action
                primary
                icon="scan-outline"
                label="Calculate CGPA"
                disabled={blocked}
                onPress={() => setMenu("scanTerm")}
              />
              <View style={styles.row}>
                <Action
                  label={busy ? "Opening…" : "From planner"}
                  icon="download-outline"
                  disabled={blocked}
                  onPress={() => void importPlanner()}
                />
                <Action
                  label="Add semester"
                  disabled={blocked}
                  icon="add"
                  onPress={() => setMenu("semester")}
                />
              </View>
            </View>
          )}
          {!!error && (
            <>
              <Text style={styles.error} accessibilityRole="alert">
                {error}
              </Text>
              <Action label="Retry" icon="refresh" disabled={blocked} onPress={() => void load()} />
            </>
          )}
          {!!message && (
            <Text style={styles.meta} accessibilityLiveRegion="polite">
              {message}
            </Text>
          )}
          {terms.length > 0 && (
            <Reveal>
              <View style={styles.table}>
                <View style={styles.tableHead}>
                  <Text style={[styles.label, styles.flex, { paddingVertical: 12 }]}>Saved results</Text>
                  <Text style={styles.label}>GPA</Text>
                </View>
                {terms.map((term) => {
                  const details = termDetails(term),
                    result = termTotal(term);
                  return (
                    <Pressable
                      key={term.id}
                      accessibilityRole={selection.active ? "checkbox" : "button"}
                      accessibilityState={
                        selection.active ? { checked: selection.checked.has(term.id) } : {}
                      }
                      disabled={loading || busy}
                      delayLongPress={360}
                      onLongPress={() => selection.start(term.id)}
                      onPress={() => (selection.active ? selection.toggle(term.id) : openSemester(details))}
                      style={({ pressed }) => [
                        styles.listRow,
                        selection.checked.has(term.id) && styles.checked,
                        pressed && styles.dim,
                      ]}
                    >
                      {selection.active && <SelectionMark selection={selection} id={term.id} />}
                      <View style={styles.flex}>
                        <Text style={styles.label}>
                          {details.sessionLabel} ·{" "}
                          {details.semester === 0
                            ? "Both semesters"
                            : details.semester === 1
                              ? "First"
                              : details.semester === 2
                                ? "Second"
                                : "Third"}
                        </Text>
                        <Text style={styles.meta}>
                          {details.levelCode} level · {result.units} units
                        </Text>
                      </View>
                      <View style={styles.gpaPill}>
                        <Text style={styles.gpaValue}>{formatGpa(result.gpa)}</Text>
                      </View>
                      {!selection.active && (
                        <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                      )}
                    </Pressable>
                  );
                })}
              </View>
            </Reveal>
          )}
          {!!terms.length && !selection.active && (
            <Text style={styles.meta}>Tap a result to edit courses. Hold to select several.</Text>
          )}
        </>
      )}
      {menu === "scan" && scanTerm && (
        <ResultScan
          scale={scale}
          semester={scanTerm}
          close={() => {
            setMenu(null);
            setScanTerm(null);
          }}
          onRead={(incoming, serial, note) => {
            const saved = match(scanTerm);
            const merged = appendCourses(draft?.courses ?? (saved ? termCourses(saved) : []), incoming, 40);
            setMenu(null);
            setScanTerm(null);
            if (merged.added) {
              setDraft({ ...(draft ?? (saved ? termDetails(saved) : scanTerm)), courses: merged.courses });
              setDirty(true);
            }
            setError("");
            setMessage(
              [
                serial ? "Row " + serial + "." : "",
                merged.notice,
                note ?? "",
                merged.added ? "Tap a course to check its grade and units before saving." : "",
              ]
                .filter(Boolean)
                .join(" "),
            );
          }}
        />
      )}
      {(menu === "semester" || menu === "scanTerm") && (
        <SemesterSheet
          allowCombined
          initial={draft ?? defaultSemester(level)}
          submit={menu === "scanTerm" ? "Add results" : draft ? "Apply" : "Open semester"}
          locked={!!existing}
          close={() => setMenu(null)}
          onApply={(term) => {
            if (overlaps(term)) return;
            if (menu === "scanTerm") {
              setScanTerm(term);
              setMenu("scan");
              return;
            }
            if (!draft) {
              openSemester(term);
              return;
            }
            setMenu(null);
            if (!existing && match(term)) {
              setError("That semester already has results. Open it from your record to add courses.");
              return;
            }
            setDraft({ ...draft, ...term });
            setDirty(true);
            setError("");
          }}
        />
      )}
      {menu === "plans" && (
        <Sheet title="From grade planner" close={() => setMenu(null)}>
          {plans.length ? (
            <>
              <Text style={styles.meta}>
                {draft
                  ? "Add graded courses to " + termLabel(draft) + ". Existing results stay as entered."
                  : "Choose a semester to review before saving."}
              </Text>
              {plans.map((plan) => (
                <PlanChoice
                  key={termKey(plan)}
                  plan={plan}
                  scale={scale}
                  onPress={() => importSemester(plan)}
                />
              ))}
            </>
          ) : (
            <Text style={styles.meta}>Add courses in Grade planner to import a semester.</Text>
          )}
          <Action
            label="Open grade planner"
            icon="arrow-forward"
            onPress={() => {
              setMenu(null);
              router.push("/course-planner");
            }}
          />
        </Sheet>
      )}
      {removeDraft && (
        <Sheet title="Remove this draft?" close={() => setRemoveDraft(null)}>
          <Text style={styles.body}>
            {termLabel(removeDraft)} · Saved results will stay in your record.
          </Text>
          <Action
            danger
            label="Remove draft"
            disabled={busy}
            onPress={() => void localChange(removeDraft, true)}
          />
          <Action label="Cancel" disabled={busy} onPress={() => setRemoveDraft(null)} />
        </Sheet>
      )}
      {menu === "discard" && (
        <Sheet title="Discard unsaved changes?" close={() => setMenu(null)}>
          <Action label="Keep editing" primary onPress={() => setMenu(null)} />
          <Action label="Discard" danger onPress={close} />
        </Sheet>
      )}
      {index !== null && (
        <CourseEditor
          complete
          key={index}
          courses={courses}
          index={index}
          scale={scale}
          close={() => setIndex(null)}
          hasNext={index === courses.length ? courses.length < 39 : next !== undefined}
          onSave={(row, advance) => {
            const list = [...courses];
            list[index] = row;
            update(list);
            setIndex(!advance ? null : index === courses.length ? list.length : (next ?? null));
          }}
        />
      )}
    </GradePage>
  );
}
