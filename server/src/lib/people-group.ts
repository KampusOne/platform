import { z } from "@kampusone/contracts";
import { sql, type SQL } from "drizzle-orm";

/** What an account can still lack after signing up. */
export const accountParts = ["timetable", "school", "department", "photo"] as const;
export type AccountPart = (typeof accountParts)[number];
export const partWords: Record<AccountPart, { without: string; has: string }> = {
  timetable: { without: "without a timetable", has: "a timetable" }, school: { without: "without a school", has: "a school" },
  department: { without: "without a department or level", has: "a department and level" }, photo: { without: "without a profile picture", has: "a profile picture" },
};

/** A group of people that a notice or an email goes to: by school, by when they joined, by what their account still lacks. */
export const peopleGroup = z.object({ name: z.string().trim().min(2).max(300), schools: z.array(z.string().uuid()).min(1).max(400).optional(), since: z.string().datetime().optional(), without: z.enum(accountParts).optional() }).strict()
  // Without a condition it would be everybody, and nobody should reach everybody by accident.
  .refine((group) => Boolean(group.schools || group.since || group.without), "Say which people belong to this group.");
export type PeopleGroup = z.infer<typeof peopleGroup>;

/** The conditions below stand in a query that calls public.users `u` and public.profiles `p`. */
export const hasPart: Record<AccountPart, SQL> = {
  timetable: sql`exists(select 1 from public.timetable_entries lesson where lesson.user_id=u.id and lesson.status<>'ARCHIVED')`,
  school: sql`p.university_id is not null`,
  department: sql`(p.department_id is not null and coalesce(p.current_level,'')<>'')`,
  photo: sql`coalesce(p.profile_image_url,'')<>''`,
};
export const inGroup = (group: PeopleGroup): SQL => sql`(true${group.schools ? sql` and coalesce(p.university_id=any(${sql.param(group.schools)}::uuid[]),false)` : sql``}${group.since ? sql` and u.created_at at time zone 'UTC'>=${group.since}::timestamptz` : sql``}${group.without ? sql` and not ${hasPart[group.without]}` : sql``})`;
