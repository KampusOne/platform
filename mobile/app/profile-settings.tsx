import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Text } from "react-native";
import { SettingsPage, SettingRow, SettingDivider, SettingNote } from "@/src/components/settings-layout";
import { ToolField, ToolButton, ToolPage } from "@/src/components/toolkit";
import { useAuth } from "@/src/auth/auth-context";
import { api, authApi } from "@/src/lib/api";
import { useAppearance } from "@/src/lib/appearance";
import { useToast } from "@/src/components/toast";
import { ProfileSave } from "@/src/components/profile-save";
import { Selector, useAcademicDirectory } from "@/src/components/academic-selector";
import { academicChoices, admissionChoices, graduationChoices, levelChoices } from "@/src/lib/student-setup";

type Section = "school" | "matric" | "study";
const titles = { school: "School and department", matric: "Matric number", study: "Study years and level" };
const editSection = (section: Section) => router.push({ pathname: "/profile-settings", params: { section } });

export default function ProfileSettings() {
  const { profile, user } = useAuth();
  const { section } = useLocalSearchParams<{ section?: string }>();
  if (profile && (section === "school" || section === "matric" || section === "study"))
    return <EditAcademic key={profile.id + section} profile={profile} section={section} />;
  const edit = () => router.push("/account-edit");
  const matric = profile?.matriculation_number;
  return (
    <SettingsPage title="Account information">
      <SettingRow
        icon="at-outline"
        title="Username"
        value={profile?.username ? "@" + profile.username : "Add"}
        onPress={edit}
      />
      <SettingRow icon="person-outline" title="Name" value={profile?.display_name} onPress={edit} />
      <SettingRow icon="mail-outline" title="Email" value={user?.email ?? profile?.email} />
      <SettingRow title="Edit profile" icon="create-outline" onPress={edit} />
      <SettingDivider />
      <SettingNote>Academic details</SettingNote>
      <SettingRow
        icon="school-outline"
        title="University"
        detail={profile?.university_name || "Choose your university"}
        onPress={() => editSection("school")}
      />
      <SettingRow
        icon="business-outline"
        title="Faculty"
        detail={profile?.faculty_name || "Choose your faculty"}
        onPress={() => editSection("school")}
      />
      <SettingRow
        icon="book-outline"
        title="Department"
        detail={profile?.department_name || "Choose your department"}
        onPress={() => editSection("school")}
      />
      <SettingRow
        icon="library-outline"
        title="Programme"
        detail={profile?.course_name || "Optional"}
        onPress={() => editSection("school")}
      />
      <SettingRow
        icon="id-card-outline"
        title="Matric number"
        value={matric ? "••••" + matric.slice(-2) : "Add"}
        onPress={() => editSection("matric")}
      />
      <SettingRow
        icon="calendar-outline"
        title="Study years and level"
        detail={
          [
            profile?.admission_year,
            profile?.graduation_year,
            profile?.level_code && profile.level_code + " level",
          ]
            .filter(Boolean)
            .join(" · ") || "Not set"
        }
        onPress={() => editSection("study")}
      />
      <SettingDivider />
      <SettingRow
        title="Privacy and safety"
        icon="shield-checkmark-outline"
        onPress={() => router.push({ pathname: "/settings", params: { page: "privacy" } })}
      />
      <SettingRow
        title="Account ownership"
        icon="key-outline"
        onPress={() => router.push("/account-ownership")}
      />
    </SettingsPage>
  );
}
function EditAcademic({
  section,
  profile,
}: {
  section: Section;
  profile: NonNullable<ReturnType<typeof useAuth>["profile"]>;
}) {
  const { reloadProfile } = useAuth(),
    { theme } = useAppearance(),
    toast = useToast();
  const [universityId, setUniversity] = useState(profile.university_id || ""),
    [facultyId, setFaculty] = useState(profile.faculty_id || ""),
    [departmentId, setDepartment] = useState(profile.department_id || ""),
    [courseId, setCourse] = useState(profile.course_id || "");
  const [matric, setMatric] = useState(profile.matriculation_number || "");
  const [admission, setAdmission] = useState(String(profile.admission_year || "")),
    [graduation, setGraduation] = useState(String(profile.graduation_year || "")),
    [currentLevel, setLevel] = useState(String(profile.level_code || ""));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const directory = useAcademicDirectory(section === "school");
  const { faculty, faculties, department, departments, courses } = academicChoices(
    directory.catalog,
    universityId,
    facultyId,
    departmentId,
  );
  const changingUniversity = universityId !== profile.university_id;
  const schoolChanged =
    changingUniversity ||
    facultyId !== (profile.faculty_id || "") ||
    departmentId !== (profile.department_id || "") ||
    courseId !== (profile.course_id || "");
  const studyChanged =
    Number(admission) !== profile.admission_year ||
    Number(graduation) !== profile.graduation_year ||
    currentLevel !== String(profile.level_code || "");
  const changed =
    section === "school"
      ? schoolChanged
      : section === "study"
        ? studyChanged
        : matric.trim() !== (profile.matriculation_number || "");
  const valid =
    section === "school"
      ? Boolean(faculty && department && (!courseId || courses.some((row) => row.id === courseId)))
      : section === "study"
        ? Boolean(admission && graduation && Number(graduation) >= Number(admission) && currentLevel)
        : !matric.trim() || matric.trim().length >= 3;
  async function save(verificationCode?: string) {
    if (busy || !valid || !changed || !verificationCode) return;
    setBusy(true);
    setError("");
    try {
      const changes =
        section === "school"
          ? { school: { universityId, facultyId, departmentId, courseId: courseId || null } }
          : section === "matric"
            ? { matriculationNumber: matric.trim() || null }
            : {
                study: { admissionYear: Number(admission), graduationYear: Number(graduation), currentLevel },
              };
      await api("/v1/account/academic-profile", {
        method: "PATCH",
        body: JSON.stringify({ ...changes, verificationCode }),
      });
      if (section === "school" && changingUniversity) await authApi.refresh().catch(() => null);
      await reloadProfile()
        .then(() => toast("Academic details updated", "success"))
        .catch(() => toast("Saved. Reconnect to refresh your profile.", "info"));
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your academic details.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <ToolPage title={titles[section]}>
      {section === "school" && (
        <>
          {directory.loading && <SettingNote>Loading the school directory…</SettingNote>}
          {!!directory.error && (
            <>
              <SettingNote error>{directory.error}</SettingNote>
              <ToolButton secondary label="Try again" onPress={directory.retry} />
            </>
          )}
          <Selector
            label="University"
            items={directory.catalog?.universities ?? []}
            selected={universityId}
            disabled={busy}
            onSelect={(id) => {
              if (id !== universityId) {
                setUniversity(id);
                setFaculty("");
                setDepartment("");
                setCourse("");
              }
            }}
          />
          <Selector
            label="Faculty"
            items={faculties}
            selected={facultyId}
            disabled={busy}
            onSelect={(id) => {
              if (id !== facultyId) {
                setFaculty(id);
                setDepartment("");
                setCourse("");
              }
            }}
          />
          <Selector
            label="Department"
            items={departments}
            selected={departmentId}
            disabled={busy}
            onSelect={(id) => {
              if (id !== departmentId) {
                setDepartment(id);
                setCourse("");
              }
            }}
          />
          <Selector
            label="Programme"
            optional
            items={courses}
            selected={courseId}
            disabled={busy}
            onSelect={setCourse}
          />
          {!!courseId && (
            <ToolButton secondary label="Remove programme" disabled={busy} onPress={() => setCourse("")} />
          )}
          {changingUniversity && (
            <SettingNote>
              Changing university clears your previous matric number. Add the new one later. Existing grades
              and business roles stay with your previous university.
            </SettingNote>
          )}
          {!!directory.catalog && (!faculties.length || (faculty && !departments.length)) && (
            <ToolButton
              secondary
              label="Report a missing faculty or department"
              onPress={() => router.push("/support")}
            />
          )}
        </>
      )}
      {section === "matric" && (
        <>
          <SettingNote>Your matric number stays private. Leave it blank to remove it.</SettingNote>
          <ToolField
            label="Matric number"
            maxLength={40}
            autoCorrect={false}
            autoCapitalize="characters"
            editable={!busy}
            value={matric}
            onChangeText={setMatric}
          />
          {!valid && <SettingNote error>Use at least three characters or clear the field.</SettingNote>}
        </>
      )}
      {section === "study" && (
        <>
          <Selector
            label="Admission year"
            disabled={busy}
            selected={admission}
            items={admissionChoices()}
            onSelect={(value) => {
              setAdmission(value);
              if (Number(graduation) < Number(value)) setGraduation("");
            }}
          />
          <Selector
            label="Expected graduation year"
            disabled={busy || !admission}
            selected={graduation}
            items={graduationChoices(admission)}
            onSelect={setGraduation}
          />
          <Selector
            label="Current level"
            disabled={busy}
            selected={currentLevel}
            items={levelChoices}
            onSelect={setLevel}
          />
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={{ fontFamily: theme.font.body, color: theme.error }}>
          {error}
        </Text>
      )}
      <ProfileSave purpose="ACADEMIC" busy={busy} disabled={!valid || !changed} onSave={save} />
    </ToolPage>
  );
}
