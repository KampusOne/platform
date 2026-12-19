export type AcademicItem = {
  id: string;
  name: string;
  university_id?: string;
  faculty_id?: string;
  department_id?: string;
  code?: string;
  normal_duration_years?: number | string | null;
  slug?: string;
  aliases?: string[];
};
export type Catalog = {
  universities: AcademicItem[];
  faculties: AcademicItem[];
  departments: AcademicItem[];
  courses: AcademicItem[];
};
export function academicChoices(
  catalog: Catalog | null,
  universityId: string,
  facultyId: string,
  departmentId: string,
) {
  const university = catalog?.universities.find((row) => row.id === universityId);
  const faculties = university ? catalog!.faculties.filter((row) => row.university_id === universityId) : [];
  const faculty = faculties.find((row) => row.id === facultyId);
  const departments = faculty ? catalog!.departments.filter((row) => row.faculty_id === facultyId) : [];
  const department = departments.find((row) => row.id === departmentId);
  const courses = department ? catalog!.courses.filter((row) => row.department_id === departmentId) : [];
  return { university, faculties, faculty, departments, department, courses };
}

export function admissionChoices(year = new Date().getFullYear()) {
  return Array.from({ length: year - 1948 }, (_, index) => {
    const id = String(year + 1 - index);
    return { id, name: id };
  });
}
export function graduationChoices(admission: string, year = new Date().getFullYear()) {
  const earliest = Math.max(Number(admission) || year, 2020);
  const latest = year + 12;
  return Array.from({ length: Math.max(0, latest - earliest + 1) }, (_, index) => {
    const id = String(earliest + index);
    return { id, name: id };
  });
}
export const levelChoices = Array.from({ length: 9 }, (_, index) => ({
  id: String((index + 1) * 100),
  name: (index + 1) * 100 + " level",
}));
export function birthDateIso(dayMonth: string, year: string) {
  if (!/^\d{2}\/\d{2}$/.test(dayMonth) || !/^\d{4}$/.test(year)) return null;
  const iso = year + "-" + dayMonth.slice(3) + "-" + dayMonth.slice(0, 2);
  const date = new Date(iso + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}
export function studentAge(iso: string | null, now = new Date()) {
  if (!iso) return null;
  // Nigerian campus dates turn over at 23:00 UTC.
  const today = new Date(now.getTime() + 3600000).toISOString().slice(0, 10);
  return Number(today.slice(0, 4)) - Number(iso.slice(0, 4)) - (today.slice(5) < iso.slice(5) ? 1 : 0);
}
export function parentalPermission(age: number | null, consent: boolean) {
  return age !== null && age >= 16 && (age >= 18 || consent);
}
