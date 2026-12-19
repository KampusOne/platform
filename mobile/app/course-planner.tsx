import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { useAuth } from "@/src/auth/auth-context";
import { useBulkSelection } from "@/src/components/bulk-selection";
import {
  Action,
  CourseEditor,
  CourseList,
  GradePage,
  GradeSkeleton,
  PlanChoice,
  SemesterSheet,
  Sheet,
  Summary,
  useGradeStyles,
} from "@/src/components/grade-book";
import { getDeviceCacheRevision, isDeviceCacheOwner, readCache, writeCache } from "@/src/lib/device-cache";
import { useToast } from "@/src/components/toast";
import { api } from "@/src/lib/api";
import { loadPlanner, savePlan } from "@/src/lib/grade-plans";
import {
  appendCourses,
  courseOrder,
  defaultSemester,
  gradeRows,
  gradeTotal,
  termCourses,
  termDetails,
  termKey,
  termLabel,
  timetableCourses,
  validateCourses,
  type Course,
  type CourseSort,
  type GradingScale,
  type PlanBook,
  type Plan,
  type RecordResponse,
  type Term,
} from "@/src/lib/grade-record";
import { cacheScopeForUser } from "@/src/lib/request-policy";

export default function CoursePlanner() {
  const { user, profile } = useAuth();
  return user ? (
    <Planner key={cacheScopeForUser(user)} owner={user.id} level={profile?.level_code || "100"} />
  ) : null;
}

function Planner({ owner, level }: { owner: string; level: string }) {
  const { styles, theme } = useGradeStyles(),
    toast = useToast();
  const [book, setBook] = useState<PlanBook | null>(null),
    [scale, setScale] = useState<GradingScale>(null);
  const [plan, setPlan] = useState<Plan>({ ...defaultSemester(level), courses: [] });
  const [originalKey, setOriginalKey] = useState("");
  const [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  const [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [menu, setMenu] = useState<
    "plans" | "new" | "details" | "import" | "earlier" | "terms" | "discard" | null
  >(null);
  const [terms, setTerms] = useState<Term[]>([]);
  const [sort, setSort] = useState<CourseSort>("codeAsc");
  const [index, setIndex] = useState<number | null>(null);
  const revision = useRef(0),
    lock = useRef(false);
  const { courses } = plan;
  const cacheKey = "plan-preview." + owner;
  const load = useCallback(async () => {
    const version = ++revision.current,
      session = getDeviceCacheRevision();
    const current = () =>
      version === revision.current && isDeviceCacheOwner(owner) && session === getDeviceCacheRevision();
    setError("");
    let published = false;
    function publish(result: { book: PlanBook; scale: GradingScale }) {
      if (!current() || !result.book?.plans?.length) return;
      setBook({ ...result.book, sessionRevision: session });
      setOriginalKey(result.book.current);
      setScale(result.scale);
      setPlan(result.book.plans[0]!);
      setLoading(false);
    }
    // Only show revision-checked semester books as an editable preview.
    // Legacy course lists need a fresh server read to avoid stale overwrites.
    void readCache<{ book: PlanBook; scale: GradingScale }>(cacheKey)
      .then((saved) => {
        if (!published && saved?.book.history) publish(saved);
      })
      .catch(() => {});
    try {
      const result = await loadPlanner(owner, level);
      published = true;
      if (!current()) return;
      publish(result);
      if (result.book.history) void writeCache(cacheKey, result, 86400000).catch(() => {});
    } catch (e) {
      if (current())
        setError(e instanceof Error ? e.message : "Could not load Grade planner. Check your connection.");
    } finally {
      if (version === revision.current) setLoading(false);
    }
  }, [owner, level, cacheKey]);
  useFocusEffect(
    useCallback(() => {
      if (!dirty && !lock.current) void load();
      return () => {
        revision.current++;
      };
    }, [load, dirty]),
  );
  function update(next: Course[], message = "") {
    revision.current++;
    setPlan({ ...plan, courses: next });
    setDirty(true);
    setMessage(message);
    setError("");
  }
  const selection = useBulkSelection(
    courses.map((_, i) => String(i)),
    async (ids) => update(courses.filter((_, i) => !ids.includes(String(i)))),
    "courses",
  );
  const { rows } = gradeRows(courses, scale);
  const blocked = busy || loading || selection.active;
  const readyToSync = !!book?.history && !plan.revision && courses.length > 0;
  const showSave = dirty || readyToSync;
  function choose(next: Plan, created = false) {
    setMenu(null);
    revision.current++;
    setPlan(next);
    setOriginalKey(termKey(next));
    setDirty(created);
    setMessage("");
    setError("");
  }
  async function save() {
    if (lock.current || !book) return;
    const issue = validateCourses(courses, scale, false);
    if (issue) {
      setError(issue);
      return;
    }
    setBusy(true);
    lock.current = true;
    setError("");
    try {
      const next = await savePlan(owner, book, plan, originalKey);
      if (!isDeviceCacheOwner(owner) || book.sessionRevision !== getDeviceCacheRevision()) return;
      if (next.history) void writeCache(cacheKey, { book: next, scale }, 86400000).catch(() => {});
      setBook(next);
      setPlan(next.plans[0]!);
      setOriginalKey(next.current);
      setDirty(false);
      setMessage("");
      toast("Semester plan saved", "success");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed. Check your connection and try again.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function merge(incoming: Course[]) {
    const result = appendCourses(courses, incoming, 100);
    if (result.added) update(result.courses, result.notice);
    else setMessage(result.notice || "No courses to import.");
    setMenu(null);
  }
  async function source(fromTimetable: boolean) {
    if (lock.current) return;
    setBusy(true);
    lock.current = true;
    setMenu(null);
    setError("");
    setMessage("");
    try {
      if (fromTimetable) {
        const { entries } = await api<{ entries: { course_code: string | null; title: string }[] }>(
          "/v1/student/timetable",
        );
        if (!entries.length) {
          setMessage("Add classes to your timetable first.");
          return;
        }
        merge(timetableCourses(entries));
      } else {
        const { terms } = await api<RecordResponse>("/v1/student/gpa");
        const usable = terms.filter((term) => term.results?.length);
        if (!usable.length) {
          setMessage("No semesters saved in CGPA yet.");
          return;
        }
        setTerms(usable);
        setMenu("terms");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check your connection and try again.");
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  const ordered = courseOrder(courses, sort);
  const next =
    index === null ? undefined : ordered[ordered.findIndex((row) => row.index === index) + 1]?.index;
  const saveAction = (
    <Action
      primary
      label={busy ? "Please wait…" : "Save plan"}
      icon="checkmark"
      onPress={() => void save()}
      disabled={blocked}
    />
  );
  return (
    <GradePage
      title="Grade planner"
      count={courses.length}
      selection={selection}
      busy={busy}
      resetKey={termKey(plan)}
      {...(dirty ? { onBack: () => setMenu("discard") } : {})}
    >
      {loading && !book ? (
        <GradeSkeleton planner />
      ) : !book ? (
        <>
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
          <Action label="Retry" icon="refresh" onPress={() => void load()} />
        </>
      ) : (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={"Change semester, " + termLabel(plan)}
            disabled={blocked}
            onPress={() => setMenu("plans")}
            style={[styles.row, { paddingHorizontal: 4, paddingVertical: 6 }]}
          >
            <View style={[styles.grade, { backgroundColor: theme.surfaceTint }]}>
              <Ionicons name="calendar-outline" color={theme.accentText} size={20} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.label}>{termLabel(plan)}</Text>
              <Text style={styles.meta}>
                {plan.levelCode} level{dirty ? " · Unsaved changes" : ""}
              </Text>
            </View>
            <Ionicons name="chevron-down" size={19} color={theme.accentText} />
          </Pressable>
          <Summary
            title="Projected GPA"
            progress={courses.length ? rows.length / courses.length : 0}
            scale={scale}
            total={gradeTotal(rows)}
            detail={
              courses.length
                ? rows.length + " of " + courses.length + " courses graded"
                : "Add units and grades to see your projection."
            }
          />
          {!selection.active && (
            <View style={styles.row}>
              <Action
                icon="download-outline"
                label="Import"
                disabled={blocked}
                onPress={() => setMenu("import")}
              />
              <Action
                icon="add"
                label="Add course"
                primary={!showSave}
                disabled={blocked || courses.length >= 100}
                onPress={() => {
                  revision.current++;
                  setIndex(courses.length);
                }}
              />
            </View>
          )}
          {showSave && !selection.active && saveAction}
          {readyToSync && !dirty && (
            <Text style={styles.meta}>
              Check the semester before saving this earlier course list to your account.
            </Text>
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
          {courses.length > 0 && (
            <CourseList
              courses={courses}
              scale={scale}
              onEdit={(index) => {
                revision.current++;
                setIndex(index);
              }}
              onGrade={(index, grade) =>
                update(
                  courses.map((c, i) =>
                    i === index ? { ...c, grade, gradePoint: grade ? (scale?.[grade] ?? null) : null } : c,
                  ),
                )
              }
              selection={selection}
              sort={sort}
              setSort={setSort}
              disabled={loading || busy}
            />
          )}
          {!selection.active && (
            <>
              {courses.length > 0 && (
                <Text style={styles.meta}>
                  {scale
                    ? "Tap a grade to try another. Hold a course to select several."
                    : "Tap a course to edit. Hold to select several."}
                </Text>
              )}
              {showSave && courses.length > 5 && saveAction}
              <Action
                icon="calculator-outline"
                label="Open CGPA calculator"
                disabled={blocked || dirty}
                onPress={() => router.push("/gpa")}
              />
              {dirty && <Text style={styles.meta}>Save this semester before opening CGPA.</Text>}
            </>
          )}
        </>
      )}
      {menu === "plans" && book && (
        <Sheet title="Semester plans" close={() => setMenu(null)}>
          <Text style={styles.meta}>
            {dirty
              ? "Save your changes before switching semesters."
              : book.history
                ? "Save each semester to access it on your devices."
                : "Your latest plan syncs to your account. Other plans stay " +
                  (Platform.OS === "web" ? "in this browser tab." : "on this device.")}
          </Text>
          {!dirty &&
            book.plans.map((item) => (
              <PlanChoice key={termKey(item)} plan={item} scale={scale} onPress={() => choose(item)} />
            ))}
          <Action label="Edit semester details" icon="pencil-outline" onPress={() => setMenu("details")} />
          <Action label="New semester" disabled={dirty} icon="add" primary onPress={() => setMenu("new")} />
        </Sheet>
      )}
      {menu === "details" && book && (
        <SemesterSheet
          initial={plan}
          submit="Apply"
          close={() => setMenu(null)}
          onApply={(term) => {
            setMenu(null);
            if (termKey(term) !== originalKey && book.plans.some((item) => termKey(item) === termKey(term))) {
              setError("That semester already has a plan. Choose another or switch to the existing plan.");
              return;
            }
            setPlan({ ...plan, ...term });
            setDirty(true);
            setError("");
          }}
        />
      )}
      {menu === "new" && book && (
        <SemesterSheet
          initial={{ ...defaultSemester(level), semester: plan.semester === 1 ? 2 : 1 }}
          submit="Open semester"
          close={() => setMenu(null)}
          onApply={(term) => {
            const existing = book.plans.find((item) => termKey(item) === termKey(term));
            choose(existing ?? { ...term, courses: [] }, !existing);
          }}
        />
      )}
      {menu === "import" && (
        <Sheet title="Import courses" close={() => setMenu(null)}>
          <Text style={styles.meta}>
            Add to {termLabel(plan)}. Existing grades and units stay as entered.
          </Text>
          <Action icon="calendar-outline" label="From timetable" onPress={() => void source(true)} />
          <Action icon="school-outline" label="From CGPA record" onPress={() => void source(false)} />
          {!!book?.previous?.length && (
            <Action icon="archive-outline" label="Earlier course lists" onPress={() => setMenu("earlier")} />
          )}
        </Sheet>
      )}
      {menu === "earlier" && book?.previous && (
        <Sheet title="Earlier course lists" close={() => setMenu(null)}>
          <Text style={styles.meta}>
            Add earlier courses to {termLabel(plan)}. Check the grades and units before saving.
          </Text>
          {book.previous.map((item) => (
            <PlanChoice key={termKey(item)} plan={item} scale={scale} onPress={() => merge(item.courses)} />
          ))}
        </Sheet>
      )}
      {menu === "terms" && (
        <Sheet title="Import a semester" close={() => setMenu(null)}>
          {terms.map((term) => (
            <PlanChoice
              key={term.id}
              plan={{ ...termDetails(term), courses: termCourses(term) }}
              scale={scale}
              onPress={() => merge(termCourses(term))}
            />
          ))}
        </Sheet>
      )}
      {menu === "discard" && (
        <Sheet title="Discard unsaved changes?" close={() => setMenu(null)}>
          <Action label="Keep editing" primary onPress={() => setMenu(null)} />
          <Action
            label="Discard and leave"
            danger
            onPress={() => {
              setMenu(null);
              router.canGoBack() ? router.back() : router.replace("/(tabs)");
            }}
          />
        </Sheet>
      )}
      {index !== null && (
        <CourseEditor
          key={index}
          courses={courses}
          index={index}
          scale={scale}
          close={() => setIndex(null)}
          hasNext={index === courses.length ? courses.length < 99 : next !== undefined}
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
