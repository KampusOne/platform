import { useCallback, useEffect, useState } from "react";
import { BackHandler, Image, Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { Redirect, router, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/src/auth/auth-context";
import { AuthField, AuthShell, FormError, PrimaryButton, TextLink } from "@/src/components/auth-ui";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { api, ApiError, authApi, invalidateApiReads } from "@/src/lib/api";
import { writeCache } from "@/src/lib/device-cache";
import { useOwnedDraftSave } from "@/src/lib/use-owned-draft-save";
import { useOwnedDraftRestore } from "@/src/lib/use-owned-draft-restore";
import { restoreOnboardingDraft } from "@/src/lib/form-drafts";
import { readMigratedPrivateCache } from "@/src/lib/private-cache-migration";
import { DraftRecovery } from "@/src/components/draft-recovery";
import { cacheScopeForUser } from "@/src/lib/request-policy";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { SlideIn } from "@/src/components/slide-in";
import { ListSkeleton } from "@/src/components/skeleton";
import { Selector, useAcademicDirectory } from "@/src/components/academic-selector";
import {
  academicChoices,
  admissionChoices,
  birthDateIso,
  graduationChoices,
  levelChoices,
  parentalPermission,
  studentAge,
} from "@/src/lib/student-setup";
import { ProfileAvatar } from "@/src/components/profile-avatar";
import { AvatarPicker } from "@/src/components/avatar-picker";
import { portraits } from "@/src/lib/student-portraits";
import { studentAvatarId } from "@/src/lib/student-avatars";

const steps = [
  ["What’s your name?", "Use the name you want classmates to see."],
  ["When’s your birthday?", "Your date of birth stays private. You must be at least 16 to join."],
  ["Where do you study?", "Choose the university you attend."],
  ["Which faculty?", "Choose your faculty, college or school."],
  ["Which department?", "Find your department within your faculty."],
  ["What do you study?", "Choose your programme if it’s listed, or skip this step."],
  ["Your study years", "When did you start and when do you expect to graduate?"],
  ["What level are you in?", "Choose your current level. You can update it in Account information."],
  ["Add your matric number?", "It stays private. You can skip this and add it later in Account information."],
  [
    "Meet your classmates",
    "Choose a username and an avatar. You can upload a photo from your profile later.",
  ],
  ["One last thing", "How did you hear about KampusOne? This question is optional."],
] as const;
const sources = ["Facebook", "TikTok", "WhatsApp", "Instagram", "Friends", "Other"].map((name) => ({
  id: name.toUpperCase(),
  name,
}));
const thisYear = new Date().getFullYear();
const birthYears = Array.from({ length: thisYear - 1899 }, (_, i) => {
  const id = String(thisYear - i);
  return { id, name: id };
});
const admissions = admissionChoices(thisYear);
type Missing = "FACULTY" | "DEPARTMENT" | "PROGRAMME" | "";

export default function OnboardingScreen() {
  const { user, profile, state } = useAuth();
  const [savedFor, setSavedFor] = useState<string>();
  if (state === "anonymous") return <Redirect href="/(auth)/sign-in" />;
  // The refresh changes universityId (and therefore the form's cache key).
  // Once the PATCH has committed, never remount step 1 for that account.
  if (user && profile?.id === user.id && profile.onboarding_completed_at) return <Redirect href="/" />;
  if (user && savedFor === user.id) return <CompletingProfile key={user.id} />;
  return <OnboardingForm key={user ? cacheScopeForUser(user) : "signed-out"} saved={setSavedFor} />;
}
function CompletingProfile() {
  const { reloadProfile, signOut } = useAuth();
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setFailed(false);
    void (async () => {
      // Refresh normally starts its own profile read. Use the explicit read as
      // a fallback when the session cannot refresh or the profile is still stale.
      invalidateApiReads(["/v1/student/me"]);
      await authApi.refresh().catch(() => null);
      if (active) await reloadProfile().catch(() => undefined);
      if (active) setFailed(true);
    })();
    return () => { active = false; };
  }, [reloadProfile, retry]);
  return (
    <AuthShell gradient title="Your profile is saved"
      subtitle={failed ? "Reconnect to open your profile." : "Opening your profile…"}>
      {failed ? <>
        <PrimaryButton onPress={() => setRetry(value => value + 1)}>Try again</PrimaryButton>
        <TextLink onPress={() => void signOut().then(done => { if (done) router.replace("/(auth)/sign-in"); })}>Sign out</TextLink>
      </> : <ListSkeleton count={2} />}
    </AuthShell>
  );
}
function OnboardingForm({ saved }: { saved: (owner: string) => void }) {
  const { theme, styles } = useThemeStyles(createStyles);
  const reduced = useReducedMotionPreference();
  const { profile, user, signOut } = useAuth();
  const directory = useAcademicDirectory();
  const [step, setStep] = useState(0),
    [direction, setDirection] = useState(1);
  const [firstName, setFirstName] = useState(profile?.first_name ?? ""),
    [lastName, setLastName] = useState(profile?.last_name ?? "");
  const [date, setDate] = useState(""),
    [birthYear, setBirthYear] = useState(""),
    [consent, setConsent] = useState(false);
  const [universityId, setUniversityId] = useState(""),
    [facultyId, setFacultyId] = useState(""),
    [departmentId, setDepartmentId] = useState(""),
    [courseId, setCourseId] = useState("");
  const [missingKind, setMissingKind] = useState<Missing>(""),
    [missingFaculty, setMissingFaculty] = useState(""),
    [missingDepartment, setMissingDepartment] = useState(""),
    [missingProgramme, setMissingProgramme] = useState("");
  const [admissionYear, setAdmissionYear] = useState(""),
    [graduationYear, setGraduationYear] = useState(""),
    [currentLevel, setCurrentLevel] = useState("");
  const [matriculationNumber, setMatriculationNumber] = useState(""),
    [addMatric, setAddMatric] = useState(false);
  const [username, setUsername] = useState(""),
    [availability, setAvailability] = useState<"idle" | "checking" | "taken" | "available" | "error">("idle");
  const [avatarId, setAvatarId] = useState(""),
    [avatars, setAvatars] = useState(false);
  const [heardSource, setHeardSource] = useState(""),
    [heardOther, setHeardOther] = useState("");
  const [loading, setLoading] = useState(false),
    [signingOut, setSigningOut] = useState(false),
    [error, setError] = useState("");
  const busy = loading || signingOut;
  const draftKey = "onboarding." + user?.id;
  const birthDate = date + "/" + birthYear;
  const restored = useOwnedDraftRestore<string>(
    draftKey,
    (value) => {
      if (value === null) return;
      const saved = restoreOnboardingDraft(value);
      setFirstName(saved.firstName);
      setLastName(saved.lastName);
      setUsername(saved.username);
      const dayMonth = saved.birthDate.slice(0, 5).replace(/\/$/, ""),
        year = saved.birthDate.slice(6);
      setDate(dayMonth);
      setBirthYear(year);
      setUniversityId(saved.universityId);
      setFacultyId(saved.facultyId);
      setDepartmentId(saved.departmentId);
      setCourseId(saved.courseId);
      setAdmissionYear(saved.admissionYear);
      setGraduationYear(saved.graduationYear);
      setCurrentLevel(saved.currentLevel);
      setMatriculationNumber(saved.matriculationNumber);
      setAddMatric(Boolean(saved.matriculationNumber));
      setHeardSource(saved.heardSource);
      setHeardOther(saved.heardOther);
      setMissingFaculty(saved.missingFaculty);
      setMissingDepartment(saved.missingDepartment);
      setMissingProgramme(saved.missingProgramme);
      if (
        saved.missingKind === "FACULTY" ||
        saved.missingKind === "DEPARTMENT" ||
        saved.missingKind === "PROGRAMME"
      )
        setMissingKind(saved.missingKind);
      setAvatarId(saved.avatarId);
      // A draft never stands in for fresh parental permission.
      const age = studentAge(birthDateIso(dayMonth, year));
      setStep(saved.step > 1 && (age === null || age < 18) ? 1 : saved.step);
    },
    Boolean(user?.id),
    () => readMigratedPrivateCache("k1." + draftKey, draftKey, user?.id ?? ""),
  );
  const draftSave = useOwnedDraftSave(
    draftKey,
    JSON.stringify({
      version: 2,
      heardSource,
      heardOther,
      firstName,
      lastName,
      username,
      birthDate,
      matriculationNumber,
      currentLevel,
      admissionYear,
      graduationYear,
      universityId,
      facultyId,
      departmentId,
      courseId,
      step,
      missingFaculty,
      missingDepartment,
      missingProgramme,
      missingKind,
      avatarId,
    }),
    restored.ready && Boolean(user?.id),
  );

  useEffect(() => {
    if (username.length < 3) {
      setAvailability("idle");
      return;
    }
    let active = true;
    setAvailability("checking");
    const timer = setTimeout(() => {
      void api<{ available: boolean }>(
        "/v1/student/username-availability?username=" + encodeURIComponent(username),
      )
        .then((result) => {
          if (active) setAvailability(result.available ? "available" : "taken");
        })
        .catch(() => {
          if (active) setAvailability("error");
        });
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [username]);

  const { university, faculty, faculties, department, departments, courses } = academicChoices(
    directory.catalog,
    universityId,
    facultyId,
    departmentId,
  );
  const course = courses.find((item) => item.id === courseId);
  const duration = Number(course?.normal_duration_years);
  const suggested =
    admissionYear && duration >= 1 && duration <= 10
      ? String(Number(admissionYear) + Math.ceil(duration))
      : "";
  const graduation = graduationChoices(admissionYear);
  const iso = birthDateIso(date, birthYear),
    age = studentAge(iso);
  const name = (firstName + " " + lastName).trim();
  const avatarStyle = profile && "gender" in profile && typeof profile.gender === "string" ? profile.gender : null;
  const avatar = studentAvatarId(avatarId ? "k1:avatar:" + avatarId : null, name, avatarStyle);
  const customFaculty = missingKind === "FACULTY",
    customDepartment = customFaculty || missingKind === "DEPARTMENT";
  const valid = [
    !!firstName.trim() && !!lastName.trim(),
    parentalPermission(age, consent),
    !!university,
    customFaculty ? missingFaculty.trim().length >= 2 : !!faculty,
    customDepartment ? missingDepartment.trim().length >= 2 : !!department,
    missingKind === "PROGRAMME" ? missingProgramme.trim().length >= 2 : !courseId || !!course,
    admissions.some((y) => y.id === admissionYear) && graduation.some((y) => y.id === graduationYear),
    levelChoices.some((item) => item.id === currentLevel),
    !addMatric || matriculationNumber.trim().length >= 3,
    /^[a-z0-9_]{3,30}$/.test(username) && availability !== "taken" && availability !== "checking",
    heardSource !== "OTHER" || !!heardOther.trim(),
  ];

  function changeSchool(id: string) {
    if (id === universityId) return;
    setUniversityId(id);
    setFacultyId("");
    setDepartmentId("");
    setCourseId("");
    setMissingKind("");
    setMissingFaculty("");
    setMissingDepartment("");
    setMissingProgramme("");
    setMatriculationNumber("");
    setAddMatric(false);
  }
  function chooseFaculty(id: string) {
    if (id === facultyId && !customFaculty) return;
    setFacultyId(id);
    setDepartmentId("");
    setCourseId("");
    setMissingKind("");
    setMissingFaculty("");
    setMissingDepartment("");
    setMissingProgramme("");
  }
  function chooseDepartment(id: string) {
    if (id === departmentId && !customDepartment) return;
    setDepartmentId(id);
    setCourseId("");
    setMissingKind("");
    setMissingDepartment("");
    setMissingProgramme("");
  }
  const move = useCallback(
    (target: number) => {
      if (busy) return;
      Keyboard.dismiss();
      setError("");
      setDirection(target < step ? -1 : 1);
      setStep(target);
    },
    [busy, step],
  );
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (step === 0) return false;
        move(step - 1);
        return true;
      });
      return () => sub.remove();
    }, [move, step]),
  );

  async function submit() {
    if (!restored.ready || busy) return;
    const invalid = valid.findIndex((item) => !item);
    if (invalid >= 0) {
      move(invalid);
      setError("Check this step to finish setup.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      await api("/v1/student/me/onboarding", {
        method: "PATCH",
        body: JSON.stringify({
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          username,
          birthDate: iso,
          parentalConsent: age !== null && age < 18 && consent,
          avatarId: avatar,
          universityId,
          facultyId: customFaculty ? null : facultyId,
          departmentId: customDepartment ? null : departmentId,
          courseId: missingKind ? null : courseId || null,
          ...(missingKind
            ? {
                missingAcademic: {
                  kind: missingKind,
                  ...(customFaculty ? { facultyName: missingFaculty.trim() } : {}),
                  ...(customDepartment ? { departmentName: missingDepartment.trim() } : {}),
                  ...(missingProgramme.trim() ? { programmeName: missingProgramme.trim() } : {}),
                },
              }
            : {}),
          admissionYear: Number(admissionYear),
          graduationYear: Number(graduationYear),
          currentLevel,
          matriculationNumber: addMatric ? matriculationNumber.trim() : null,
          ...(heardSource
            ? {
                acquisition: { source: heardSource, other: heardSource === "OTHER" ? heardOther.trim() : "" },
              }
            : {}),
        }),
      });
      draftSave.discard();
      await writeCache(draftKey, null).catch(() => {});
      if (user) saved(user.id);
    } catch (caught) {
      if (
        caught instanceof ApiError &&
        caught.code === "CONFLICT" &&
        caught.message.includes("Setup is complete")
      ) {
        draftSave.discard();
        await writeCache(draftKey, null).catch(() => {});
        if (user) saved(user.id);
      } else setError(caught instanceof Error ? caught.message : "Your profile could not be completed.");
    } finally {
      setLoading(false);
    }
  }
  async function switchAccount() {
    setSigningOut(true);
    setError("");
    try {
      if (await signOut()) router.replace("/(auth)/sign-in");
      else setError("Check your connection and try signing out again.");
    } catch {
      setError("You’re still signed in. Try again.");
    } finally {
      setSigningOut(false);
    }
  }

  if (!restored.ready)
    return (
      <AuthShell
        gradient
        title="Your saved details"
        subtitle="Restore your previous work before continuing your setup."
      >
        <DraftRecovery error={restored.error} loading={restored.loading} onRetry={restored.retry} />
        <FormError message={error} />
        <PrimaryButton disabled={signingOut} loading={signingOut} onPress={() => void switchAccount()}>
          Switch account
        </PrimaryButton>
      </AuthShell>
    );

  const [title, subtitle] = steps[step]!;
  const skipMatric = () => {
    setMatriculationNumber("");
    setAddMatric(false);
    move(step + 1);
  };
  return (
    <AuthShell
      gradient
      key={step}
      title={title}
      subtitle={subtitle}
      back={step > 0}
      onBack={() => move(step - 1)}
      eyebrow={"Step " + (step + 1) + " of " + steps.length}
    >
      <View
        accessibilityRole="progressbar"
        accessibilityLabel="Setup progress"
        accessibilityValue={{ min: 1, max: steps.length, now: step + 1 }}
        style={styles.progress}
      >
        {steps.map(([key], index) => (
          <View key={key} style={[styles.bar, index <= step && { backgroundColor: theme.accentText }]} />
        ))}
      </View>
      <SlideIn from={direction * 30} reduced={reduced}>
        {step === 0 && (
          <>
            <Image
              accessible={false}
              resizeMode="contain"
              source={require("@/assets/illustrations/onboarding-walk-v2.png")}
              style={styles.illustration}
            />
            <AuthField
              label="First name"
              icon="person-outline"
              autoComplete="given-name"
              value={firstName}
              maxLength={60}
              onChangeText={setFirstName}
            />
            <AuthField
              label="Last name"
              icon="person-outline"
              autoComplete="family-name"
              value={lastName}
              maxLength={60}
              onChangeText={setLastName}
            />
          </>
        )}
        {step === 1 && (
          <>
            <Selector
              label="Birth year"
              selected={birthYear}
              items={birthYears}
              onSelect={(year) => {
                setBirthYear(year);
                setConsent(false);
              }}
            />
            <AuthField
              label="Day and month"
              icon="calendar-outline"
              placeholder="DD/MM"
              keyboardType="number-pad"
              value={date}
              maxLength={5}
              onChangeText={(value) => {
                const digits = value.replace(/\D/g, "").slice(0, 4);
                setDate(digits.length > 2 ? digits.slice(0, 2) + "/" + digits.slice(2) : digits);
                setConsent(false);
              }}
            />
            {date.length === 5 && birthYear && !iso ? (
              <FormError message="Enter a valid day and month." />
            ) : null}
            {age !== null && age < 16 && (
              <FormError message="You need to be at least 16 to join KampusOne." />
            )}
            {age !== null && age >= 16 && age < 18 && (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: consent }}
                onPress={() => setConsent(!consent)}
                style={styles.row}
              >
                <Ionicons name={consent ? "checkbox" : "square-outline"} size={25} color={theme.accentText} />
                <Text style={[styles.body, { flex: 1 }]}>
                  I have my parent’s or guardian’s permission to use KampusOne.
                </Text>
              </Pressable>
            )}
          </>
        )}
        {step >= 2 && step <= 5 && (
          <>
            {directory.loading && !directory.catalog ? (
              <ListSkeleton count={3} />
            ) : directory.error ? (
              <View style={{ marginBottom: 12 }}>
                <FormError
                  message={directory.error + (directory.catalog ? " Showing your saved choices." : "")}
                />
                <TextLink onPress={directory.retry}>Try again</TextLink>
              </View>
            ) : null}
            {step === 2 && (
              <Selector
                label="University"
                items={directory.catalog?.universities ?? []}
                selected={universityId}
                onSelect={changeSchool}
              />
            )}
            {step === 3 &&
              (customFaculty ? (
                <>
                  <AuthField
                    label="Faculty or college"
                    icon="school-outline"
                    value={missingFaculty}
                    maxLength={180}
                    onChangeText={setMissingFaculty}
                  />
                  <TextLink onPress={() => chooseFaculty("")}>Back to listed faculties</TextLink>
                </>
              ) : (
                <>
                  <Selector label="Faculty" items={faculties} selected={facultyId} onSelect={chooseFaculty} />
                  <TextLink
                    onPress={() => {
                      chooseFaculty("");
                      setMissingKind("FACULTY");
                    }}
                  >
                    My faculty isn’t listed
                  </TextLink>
                </>
              ))}
            {step === 4 &&
              (customDepartment ? (
                <>
                  <AuthField
                    label="Department"
                    icon="library-outline"
                    value={missingDepartment}
                    maxLength={180}
                    onChangeText={setMissingDepartment}
                  />
                  {!customFaculty && (
                    <TextLink onPress={() => chooseDepartment("")}>Back to listed departments</TextLink>
                  )}
                </>
              ) : (
                <>
                  <Selector
                    label="Department"
                    items={departments}
                    selected={departmentId}
                    onSelect={chooseDepartment}
                  />
                  <TextLink
                    onPress={() => {
                      chooseDepartment("");
                      setMissingKind("DEPARTMENT");
                    }}
                  >
                    My department isn’t listed
                  </TextLink>
                </>
              ))}
            {step === 5 &&
              (missingKind ? (
                <>
                  <AuthField
                    label={customDepartment ? "Programme (optional)" : "Programme"}
                    icon="book-outline"
                    value={missingProgramme}
                    maxLength={180}
                    onChangeText={setMissingProgramme}
                  />
                  <Text style={styles.help}>
                    We’ll review your missing details. You can finish setup now.
                  </Text>
                  {!customDepartment && (
                    <TextLink
                      onPress={() => {
                        setMissingKind("");
                        setMissingProgramme("");
                      }}
                    >
                      Back to listed programmes
                    </TextLink>
                  )}
                </>
              ) : (
                <>
                  <Selector
                    label="Programme"
                    optional
                    items={courses}
                    selected={courseId}
                    onSelect={setCourseId}
                  />
                  <TextLink
                    onPress={() => {
                      setCourseId("");
                      setMissingKind("PROGRAMME");
                    }}
                  >
                    My programme isn’t listed
                  </TextLink>
                </>
              ))}
          </>
        )}
        {step === 6 && (
          <>
            <Selector
              label="Admission year"
              items={admissions}
              selected={admissionYear}
              onSelect={(value) => {
                setAdmissionYear(value);
                if (Number(graduationYear) < Number(value)) setGraduationYear("");
              }}
            />
            <Selector
              label="Expected graduation year"
              items={graduation}
              selected={graduationYear}
              disabled={!admissionYear}
              onSelect={setGraduationYear}
            />
            {suggested && graduation.some((y) => y.id === suggested) ? (
              <TextLink onPress={() => setGraduationYear(suggested)}>
                {"Use " + suggested + " for this programme"}
              </TextLink>
            ) : null}
          </>
        )}
        {step === 7 && (
          <View accessibilityRole="radiogroup" style={styles.levels}>
            {levelChoices.map((level) => (
              <Pressable
                key={level.id}
                accessibilityRole="radio"
                accessibilityLabel={level.name}
                accessibilityState={{ checked: currentLevel === level.id }}
                style={[styles.level, currentLevel === level.id && { backgroundColor: theme.deepBrand }]}
                onPress={() => setCurrentLevel(level.id)}
              >
                <Text style={[styles.body, currentLevel === level.id && { color: "white" }]}>{level.id}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {step === 8 && addMatric && (
          <AuthField
            label="Matric number"
            icon="id-card-outline"
            value={matriculationNumber}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={40}
            onChangeText={setMatriculationNumber}
          />
        )}
        {step === 9 && (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Choose an avatar"
              onPress={() => setAvatars(true)}
              style={styles.row}
            >
              <ProfileAvatar name={name} size={82} imageUrl={"k1:avatar:" + avatar} />
              <Text style={[styles.body, { color: theme.accentText }]}>Choose an avatar</Text>
              <Ionicons name="chevron-forward" size={18} color={theme.accentText} />
            </Pressable>
            <View style={styles.levels} accessibilityRole="radiogroup" accessibilityLabel="Avatar style">
              {["Female", "Male"].map((style) => {
                const checked = !!avatarId && portraits[avatar - 1]?.gender === style;
                return (
                  <Pressable key={style} accessibilityRole="radio" accessibilityState={{ checked }}
                    style={[styles.level, { flex: 1, minHeight: 44 }, checked && { backgroundColor: theme.deepBrand }]}
                    onPress={() => setAvatarId(String(studentAvatarId(null, name, style)))}>
                    <Text style={[styles.body, checked && { color: "white" }]}>{style} avatar</Text>
                  </Pressable>
                );
              })}
            </View>
            <AvatarPicker
              visible={avatars}
              name={name}
              imageUrl={"k1:avatar:" + avatar}
              onClose={() => setAvatars(false)}
              onSelect={(id) => {
                setAvatarId(String(id));
                setAvatars(false);
              }}
            />
            <AuthField
              label="Username"
              icon="at-outline"
              value={username}
              maxLength={30}
              autoCorrect={false}
              autoCapitalize="none"
              autoComplete="username-new"
              onChangeText={(value) => setUsername(value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
            />
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.help, availability === "taken" && { color: theme.error }]}
            >
              {
                {
                  idle: "Use at least three letters, numbers or underscores.",
                  checking: "Checking username…",
                  available: "Username available",
                  taken: "This username is taken. Choose another.",
                  error: "We’ll check availability again when you finish.",
                }[availability]
              }
            </Text>
          </>
        )}
        {step === 10 && (
          <>
            <Selector
              label="Where did you hear about us?"
              optional
              selected={heardSource}
              items={sources}
              onSelect={setHeardSource}
            />
            {heardSource === "OTHER" && (
              <AuthField
                label="Tell us where"
                icon="chatbubble-outline"
                value={heardOther}
                onChangeText={setHeardOther}
                maxLength={240}
              />
            )}
            <Text style={styles.help}>
              {[
                university?.name,
                course?.name || department?.name || missingDepartment,
                currentLevel + " level",
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </>
        )}
        <FormError message={error || draftSave.warning} />
        {step === 8 && !addMatric ? (
          <PrimaryButton onPress={() => setAddMatric(true)}>Yes, add my matric number</PrimaryButton>
        ) : (
          <PrimaryButton
            disabled={busy || !valid[step]}
            loading={loading}
            onPress={() => (step === 10 ? void submit() : move(step + 1))}
          >
            {step === 10
              ? "Finish setup"
              : step === 5 && !courseId && !missingProgramme
                ? "Skip programme"
                : "Continue"}
          </PrimaryButton>
        )}
        {step === 8 && <TextLink onPress={skipMatric}>Skip for now</TextLink>}
        {step === 5 && (courseId || missingKind === "PROGRAMME" || missingProgramme) && (
          <TextLink
            onPress={() => {
              setCourseId("");
              setMissingProgramme("");
              if (missingKind === "PROGRAMME") setMissingKind("");
              move(step + 1);
            }}
          >
            Skip programme
          </TextLink>
        )}
        {step === 10 && heardSource && (
          <TextLink
            onPress={() => {
              setHeardSource("");
              setHeardOther("");
            }}
          >
            Clear answer
          </TextLink>
        )}
      </SlideIn>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Switch account or sign out"
        disabled={busy}
        onPress={() => void switchAccount()}
        style={styles.switch}
      >
        <Text style={[styles.body, { fontSize: 13, color: theme.textMuted }]}>
          {signingOut ? "Signing out…" : "Switch account / Sign out"}
        </Text>
      </Pressable>
    </AuthShell>
  );
}
const createStyles = (theme: Theme) =>
  StyleSheet.create({
    progress: { flexDirection: "row", gap: 5, marginBottom: 27 },
    bar: { height: 4, borderRadius: 3, flex: 1, backgroundColor: theme.border },
    illustration: { width: "100%", height: 135, marginTop: -15, marginBottom: 15 },
    body: { fontFamily: theme.font.semibold, fontSize: 15, lineHeight: 22, color: theme.text },
    help: {
      fontFamily: theme.font.body,
      fontSize: 13,
      color: theme.textMuted,
      lineHeight: 19,
      marginBottom: 18,
    },
    row: { flexDirection: "row", gap: 12, alignItems: "center", marginBottom: 22, minHeight: 48 },
    levels: { flexDirection: "row", gap: 10, flexWrap: "wrap", marginBottom: 20 },
    level: {
      width: "30%",
      borderWidth: 1,
      borderRadius: 16,
      borderColor: theme.border,
      minHeight: 56,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.surface,
    },
    switch: { minHeight: 50, alignItems: "center", justifyContent: "center", marginTop: 6 },
  });
