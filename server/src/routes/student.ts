import { publicBrandList } from "./featured-brands";
import { setting } from "../lib/platform-settings";
import { cataloguePage, cataloguePageInfo } from '../lib/catalogue-pagination';
import { learningSearchTerms, learningTypeLabels } from '../../../packages/contracts/src/learning-search';
import { ageOn } from "../lib/platform-policy";
import {acquisitionSchema} from '../lib/acquisition';
import {adminWorkspaceReady} from '../lib/admin-workspace';
import {isSingleCourseCode,courseCodeIdentity} from "../lib/course-code";
import { sql } from "drizzle-orm";
import { Hono } from "hono";

import {
  completionConfirmationSchema,
  disputeSchema,
  gpaTermSchema,
  onboardingProfileSchema,
  productReviewSchema,
  storeOrderSchema,
  timetableEntrySchema,
  tutorialBookingSchema,
  tutorialCancellationSchema,
  tutorialReviewSchema,
} from "@kampusone/contracts";

import { database, firstRow, sqlClient } from "../lib/database";
import { cachedVersionedRead } from "../lib/cache-revision";
import { campusDirectoryDefaultForUniversity } from "../lib/campus-defaults";
import { id, input as validatedInput } from "../lib/input";
import { riderPickupAvailability } from "../lib/delivery-routing";
import { z } from "@kampusone/contracts";
import { sha256 } from "../lib/security";
import { AppError } from "../lib/errors";
import {
  featureEnabled,
  phase2SchemaReady,
  phase3SchemaReady,
  requireFeature,
  storeDemoEnabled,
} from "../lib/features";
import { deriveHandoffCode } from "../lib/security";
import { demoStoreCatalogue } from "../lib/store-demo";
import { fulfilmentSchemaReady } from "../lib/fulfilment";
import { inclusiveStoreReady,inclusiveListings,storeQuoteSchema,prepareStoreQuote,requireSingleStore } from '../lib/commerce-pricing';
import { pricedTutorialReady,createPricedTutorial } from '../lib/tutorial-pricing';
import { materialCommerceReady } from '../lib/material-commerce';
import { tutorialEngagementRoutes } from "./tutorial-engagement";
import { publishingRoutes } from "./publishing";
import { currentUser, requireAuth } from "../middleware/auth";
import { requireUnblocked, unblockedAuthor } from "../lib/profile-safety";
import type { Bindings, Variables } from "../types";

export const studentRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();

const defaultCampusTimeZone = "Africa/Lagos";
const weekdayNumber: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function campusClock(at = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    timeZone: defaultCampusTimeZone,
    weekday: "short",
    year: "numeric",
  })
    .formatToParts(at)
    .reduce<Record<string, string>>((result, part) => {
      if (part.type !== "literal") result[part.type] = part.value;
      return result;
    }, {});

  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    timeZone: defaultCampusTimeZone,
    weekday: weekdayNumber[parts.weekday ?? ""] ?? at.getUTCDay(),
  };
}

async function jsonBody(context: { req: { json(): Promise<unknown> } }) {
  return context.req.json().catch(() => null);
}

function requireUniversity(user: ReturnType<typeof currentUser>) {
  if (!user.universityId) {
    throw new AppError(
      409,
      "CONFLICT",
      "Complete your student profile before using this feature.",
      {
        onboardingRequired: true,
      },
    );
  }
  return user.universityId;
}

studentRoutes.get("/catalog", async (context) => {
  const requested = context.req.query("universityId");
  if (requested && !z.string().uuid().safeParse(requested).success)
    throw new AppError(400, "BAD_REQUEST", "Choose a valid university and try again.");
  const scope = (context.req.query("institutionsOnly") === "true" ? "institutions" : "full") +
    ":" + (requested ?? "all");
  const catalog = await cachedVersionedRead(context, "academic-catalog", "academic.catalog", scope, 300, async () => {
  const db = database(context.env);
  const institutionsOnly = context.req.query("institutionsOnly") === "true";
  const requestedUniversityId = context.req.query("universityId");

  let universityId: string | undefined;
  if (requestedUniversityId) {
    const parsed = z.string().uuid().safeParse(requestedUniversityId);
    if (!parsed.success) {
      throw new AppError(
        400,
        "BAD_REQUEST",
        "Choose a valid university and try again.",
      );
    }
    universityId = parsed.data;
  }

  if (institutionsOnly) {
    const universities = await db.execute(sql`
      select id, name, slug, country, state
      from public.universities
      where deleted_at is null
      order by name
    `);
    return {
      universities: universities.rows,
      faculties: [],
      departments: [],
      courses: [],
    };
  }

  if (universityId) {
    const [universities, faculties, departments, courses] = await Promise.all([
      db.execute(sql`
        select id, name, slug, country, state
        from public.universities
        where id = ${universityId}::uuid and deleted_at is null
        order by name
      `),
      db.execute(sql`
        select id, university_id, name, slug
        from public.faculties
        where university_id = ${universityId}::uuid and deleted_at is null
        order by name
      `),
      db.execute(sql`
        select departments.id, departments.faculty_id, departments.name, departments.slug
        from public.departments departments
        join public.faculties faculties
          on faculties.id = departments.faculty_id
         and faculties.deleted_at is null
        where faculties.university_id = ${universityId}::uuid
          and departments.deleted_at is null
        order by departments.name
      `),
      db.execute(sql`
        select courses.id, courses.department_id, courses.name, courses.code,
          to_jsonb(courses)->>'normal_duration_years' as normal_duration_years,
          to_jsonb(courses)->>'award' as award
        from public.courses courses
        join public.departments departments
          on departments.id = courses.department_id
         and departments.deleted_at is null
        join public.faculties faculties
          on faculties.id = departments.faculty_id
         and faculties.deleted_at is null
        where faculties.university_id = ${universityId}::uuid
          and courses.deleted_at is null
        order by courses.code nulls last, courses.name
      `),
    ]);
    return {
      universities: universities.rows,
      faculties: faculties.rows,
      departments: departments.rows,
      courses: courses.rows,
    };
  }

  const [universities, faculties, departments, courses] = await Promise.all([
    db.execute(sql`
      select id, name, slug, country, state
      from public.universities where deleted_at is null order by name
    `),
    db.execute(sql`
      select id, university_id, name, slug
      from public.faculties where deleted_at is null order by name
    `),
    db.execute(sql`
      select id, faculty_id, name, slug
      from public.departments where deleted_at is null order by name
    `),
    db.execute(sql`
      select id, department_id, name, code,
        to_jsonb(courses)->>'normal_duration_years' as normal_duration_years,
        to_jsonb(courses)->>'award' as award
      from public.courses
      where deleted_at is null
      order by code nulls last, name
    `),
  ]);
  return {
    universities: universities.rows,
    faculties: faculties.rows,
    departments: departments.rows,
    courses: courses.rows,
  };
  });
  return context.json(catalog);
});

studentRoutes.use("/*", requireAuth);
studentRoutes.route("/tutorial-engagement",tutorialEngagementRoutes);
studentRoutes.route("/",publishingRoutes);

studentRoutes.get('/feed/mentions',async context=>{
 const user=currentUser(context),query=(context.req.query('q')??'').replace(/^@/,'').trim().slice(0,40);
 const result=await database(context.env).execute(sql`select p.user_id,p.username,p.display_name from public.profiles p join public.users u on u.id=p.user_id where p.deleted_at is null and u.deleted_at is null and u.status='ACTIVE' and p.username is not null and p.university_id=${user.universityId}::uuid and ${unblockedAuthor(user.id,sql`p.user_id`)} and (${query}='' or p.username ilike ${query+'%'} or p.display_name ilike ${'%'+query+'%'}) order by case when p.username ilike ${query+'%'} then 0 else 1 end,p.username limit 8`);
 return context.json({profiles:result.rows});
});
studentRoutes.get('/username-availability',async context=>{
 const user=currentUser(context),username=(context.req.query('username')??'').trim().toLowerCase();
 if(!/^[a-z0-9_]{3,30}$/.test(username))return context.json({available:false,reason:'Use 3–30 letters, numbers or underscores.'});
 const taken=firstRow(await database(context.env).execute(sql`select user_id from public.profiles where username=${username} and user_id<>${user.id}::uuid limit 1`));
 return context.json({available:!taken,reason:taken?'This username is taken.':'Username available.'});
});
studentRoutes.get("/me", async (context) => {
  const user = currentUser(context);
  const result = await database(context.env).execute(sql`
    select
      users.id, users.email, users.email_verified_at, users.roles,
      profiles.username, profiles.display_name, profiles.first_name, profiles.last_name,
      profiles.biography, profiles.profile_image_url, profiles.cover_image_url,
      profiles.university_id, universities.name as university_name,
      profiles.faculty_id, faculties.name as faculty_name,
      profiles.department_id, departments.name as department_name,
      profiles.course_id, courses.name as course_name,
      profiles.current_level, profiles.current_level as level_code, profiles.matriculation_number,
      profiles.settings->>'academicSession' as current_session,
      profiles.graduation_year, profiles.verification_status,
      ${context.env.UNIFIED_SCHEMA_READY === "true" ? sql`(select current_days from public.user_streaks
        where user_id=users.id and last_day >= (now() at time zone 'Africa/Lagos')::date - 1)` : sql`null::int`} as streak_days,
      (select count(*)::int from public.profile_follows follows where follows.followed_id = users.id) as follower_count,
      (select count(*)::int from public.profile_follows follows where follows.follower_id = users.id) as following_count,
      profiles.onboarding_step, profiles.onboarding_completed_at, (to_jsonb(profiles)->>'admission_year')::integer as admission_year,
      to_jsonb(profiles)->'settings'->>'birthDate' as birth_date,
      to_jsonb(profiles)->>'provisional_academic_submission_id' as provisional_academic_submission_id,
      ${context.env.UNIFIED_SCHEMA_READY === "true" ? sql`profiles.settings` : sql`'{}'::jsonb`} as settings
    from public.users users
    join public.profiles profiles on profiles.user_id = users.id and profiles.deleted_at is null
    left join public.universities universities on universities.id = profiles.university_id
    left join public.faculties faculties on faculties.id = profiles.faculty_id
    left join public.departments departments on departments.id = profiles.department_id
    left join public.courses courses on courses.id = profiles.course_id
    where users.id = ${user.id}::uuid
    limit 1
  `);
  const profile = firstRow(result);
  if (!profile)
    throw new AppError(404, "NOT_FOUND", "Your profile could not be found.");
  // JSON projection keeps existing profiles readable before the additive migration.
  let provisional: { department_name: string | null; faculty_name: string | null; programme_name: string | null; kind: string } | undefined;
  if (profile.provisional_academic_submission_id) {
    provisional = firstRow(await database(context.env).execute<{
      department_name: string | null; faculty_name: string | null; programme_name: string | null; kind: string;
    }>(sql`
      select department_name, faculty_name, programme_name, kind
      from public.academic_missing_submissions
      where id = ${profile.provisional_academic_submission_id}::uuid
      limit 1
    `));
  }
  return context.json({ profile: {
    ...profile,
    department_name: profile.department_name ?? provisional?.department_name ?? null,
    faculty_name: profile.faculty_name ?? provisional?.faculty_name ?? null,
    course_name: profile.course_name ?? provisional?.programme_name ?? null,
    provisional_department_name: provisional?.department_name ?? null,
    provisional_faculty_name: provisional?.faculty_name ?? null,
    provisional_programme_name: provisional?.programme_name ?? null,
    provisional_academic_kind: provisional?.kind ?? null,
  }, operatorRoles: user.operatorRoles });
});

studentRoutes.patch("/me/onboarding", async (context) => {
  const user = currentUser(context);
  const missingAcademicSchema = z.object({
    kind:z.enum(["FACULTY","DEPARTMENT","PROGRAMME"]),
    facultyName:z.string().trim().max(180).optional(),
    departmentName:z.string().trim().max(180).optional(),
    programmeName:z.string().trim().max(180).optional(),
    sourceNote:z.string().trim().max(2000).optional(),
  }).superRefine((value,ctx)=>{
    if(value.kind==="FACULTY" && (value.facultyName?.length??0)<2) ctx.addIssue({code:"custom",path:["facultyName"],message:"Enter the missing faculty or college."});
    if(value.kind!=="PROGRAMME" && (value.departmentName?.length??0)<2) ctx.addIssue({code:"custom",path:["departmentName"],message:"Enter your department."});
    if(value.kind==="PROGRAMME" && (value.programmeName?.length??0)<2) ctx.addIssue({code:"custom",path:["programmeName"],message:"Enter the missing programme."});
  });
  const parsed = onboardingProfileSchema.extend({
    facultyId:z.string().uuid().nullable().optional(),departmentId:z.string().uuid().nullable().optional(),
    admissionYear:z.number().int().min(1950).max(new Date().getFullYear()+1).optional(),
    missingAcademic:missingAcademicSchema.optional(),
    acquisition:acquisitionSchema.optional(),
  }).refine(v=>{
    if(!v.missingAcademic) return Boolean(v.facultyId&&v.departmentId);
    if(v.missingAcademic.kind==="FACULTY") return true;
    if(v.missingAcademic.kind==="DEPARTMENT") return Boolean(v.facultyId);
    return Boolean(v.facultyId&&v.departmentId);
  },"Choose the available academic details, then enter the missing item.").safeParse(await jsonBody(context));
  if (!parsed.success) {
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Check the school and profile details and try again.",
      {
        fields: parsed.error.flatten().fieldErrors,
      },
    );
  }

  if(parsed.data.admissionYear && parsed.data.graduationYear<parsed.data.admissionYear) throw new AppError(400,"BAD_REQUEST","Expected graduation cannot precede admission.");
  const age = ageOn(parsed.data.birthDate);
  if (age < 16) throw new AppError(403, "INELIGIBLE", "You must be at least 16 to join KampusOne.");
  if (age < 18 && parsed.data.parentalConsent !== true)
    throw new AppError(403, "INELIGIBLE", "You need permission from a parent or guardian to continue.");
  const existing = firstRow(await database(context.env).execute(sql`
    select user_id from public.profiles where user_id=${user.id}::uuid and deleted_at is null and onboarding_completed_at is null
  `));
  if (!existing) throw new AppError(409, "CONFLICT", "Setup is complete. Edit your details in Account information.");
  let selected;
  if(parsed.data.missingAcademic?.kind==="FACULTY"){
    selected=await database(context.env).execute<{university_id:string}>(sql`
      select id university_id from public.universities
      where id=${parsed.data.universityId}::uuid and deleted_at is null
    `);
  }else if(parsed.data.missingAcademic?.kind==="DEPARTMENT"){
    selected=await database(context.env).execute<{university_id:string}>(sql`
      select universities.id university_id
      from public.universities universities
      join public.faculties faculties on faculties.university_id=universities.id
      where universities.id=${parsed.data.universityId}::uuid
        and faculties.id=${parsed.data.facultyId}::uuid
        and universities.deleted_at is null
        and faculties.deleted_at is null
      limit 1
    `);
  }else if(parsed.data.missingAcademic?.kind==="PROGRAMME"){
    selected=await database(context.env).execute<{university_id:string}>(sql`
      select universities.id university_id
      from public.universities universities
      join public.faculties faculties on faculties.university_id=universities.id
      join public.departments departments on departments.faculty_id=faculties.id
      where universities.id=${parsed.data.universityId}::uuid
        and faculties.id=${parsed.data.facultyId}::uuid
        and departments.id=${parsed.data.departmentId}::uuid
        and universities.deleted_at is null
        and faculties.deleted_at is null
        and departments.deleted_at is null
      limit 1
    `);
  }else{
    selected=await database(context.env).execute<{university_id:string}>(sql`
      select universities.id as university_id
      from public.universities universities
      join public.faculties faculties on faculties.university_id = universities.id
      join public.departments departments on departments.faculty_id = faculties.id
      left join public.courses courses on courses.department_id = departments.id and courses.deleted_at is null
      where universities.id = ${parsed.data.universityId}::uuid
        and faculties.id = ${parsed.data.facultyId}::uuid
        and departments.id = ${parsed.data.departmentId}::uuid
        and (${parsed.data.courseId ?? null}::uuid is null or courses.id = ${parsed.data.courseId ?? null}::uuid)
        and universities.deleted_at is null
        and faculties.deleted_at is null
        and departments.deleted_at is null
      limit 1
    `);
  }
  if (!firstRow(selected)) {
    throw new AppError(
      400,
      "BAD_REQUEST",
      "The selected school details do not belong together.",
    );
  }

  const conflict = await database(context.env).execute(sql`
    select id from public.profiles
    where user_id <> ${user.id}::uuid and deleted_at is null
      and (username = ${parsed.data.username}
        or (university_id = ${parsed.data.universityId}::uuid
          and matriculation_number = ${parsed.data.matriculationNumber ?? null}))
    limit 1
  `);
  if (firstRow(conflict)) {
    throw new AppError(
      409,
      "CONFLICT",
      "That username or matriculation number is already in use.",
    );
  }

  let provisionalId:string|null=null;
  if(parsed.data.missingAcademic){
    const missing=parsed.data.missingAcademic;
    const facultyName=missing.kind==="FACULTY" ? missing.facultyName??null : null;
    const departmentName=missing.kind!=="PROGRAMME" ? missing.departmentName??null : null;
    const programmeName=missing.programmeName??null;
    provisionalId=firstRow(await database(context.env).execute<{id:string}>(sql`
      with inserted as (
        insert into public.academic_missing_submissions(
          user_id,institution_id,kind,selected_faculty_id,selected_department_id,
          faculty_name,department_name,programme_name,source_note,status,updated_at
        ) values(
          ${user.id}::uuid,${parsed.data.universityId}::uuid,${missing.kind},
          ${missing.kind==="FACULTY"?null:parsed.data.facultyId??null}::uuid,
          ${missing.kind==="PROGRAMME"?parsed.data.departmentId??null:null}::uuid,
          ${facultyName},${departmentName},${programmeName},${missing.sourceNote??null},'PENDING',now()
        )
        on conflict do nothing
        returning id
      )
      select id from inserted
      union all
      select id from public.academic_missing_submissions
      where user_id=${user.id}::uuid
        and institution_id=${parsed.data.universityId}::uuid
        and kind=${missing.kind}
        and faculty_name is not distinct from ${facultyName}
        and department_name is not distinct from ${departmentName}
        and programme_name is not distinct from ${programmeName}
        and status in ('PENDING','NEEDS_CORRECTION')
      order by id
      limit 1
    `))?.id??null;
  }
  const saved = await database(context.env).execute(sql`
    update public.profiles set
      first_name = ${parsed.data.firstName},
      last_name = ${parsed.data.lastName},
      display_name = ${`${parsed.data.firstName} ${parsed.data.lastName}`},
      username = ${parsed.data.username},
      university_id = ${parsed.data.universityId}::uuid,
      faculty_id = ${parsed.data.missingAcademic?.kind==="FACULTY" ? null : parsed.data.facultyId}::uuid,
      department_id = ${parsed.data.missingAcademic && parsed.data.missingAcademic.kind!=="PROGRAMME" ? null : parsed.data.departmentId}::uuid,
      course_id = ${provisionalId ? null : parsed.data.courseId ?? null}::uuid,
      admission_year = ${parsed.data.admissionYear??null},
      settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('birthDate', ${parsed.data.birthDate}::text)
        || case when ${age < 18} then jsonb_build_object('parentalConsentAt', now()) else '{}'::jsonb end,
      profile_image_url = coalesce(profile_image_url, ${parsed.data.avatarId ? "k1:avatar:" + parsed.data.avatarId : null}::text),
      provisional_academic_submission_id = ${provisionalId}::uuid,
      current_level = ${parsed.data.currentLevel},
      matriculation_number = ${parsed.data.matriculationNumber ?? null},
      graduation_year = ${parsed.data.graduationYear},
      onboarding_step = 'COMPLETE',
      onboarding_completed_at = coalesce(onboarding_completed_at, now()),
      updated_at = now()
    where user_id = ${user.id}::uuid and deleted_at is null and onboarding_completed_at is null
    returning user_id
  `);
  if (!firstRow(saved)) throw new AppError(409, "CONFLICT", "Setup is complete. Edit your details in Account information.");
  if(parsed.data.acquisition)await database(context.env).execute(sql`insert into app_private.user_acquisition(user_id,institution_id,context,source,other_text)
    values(${user.id}::uuid,${parsed.data.universityId}::uuid,'STUDENT',${parsed.data.acquisition.source},${parsed.data.acquisition.source==='OTHER'?parsed.data.acquisition.other:''}) on conflict(user_id,context) do nothing`);
  return context.json({ status: "complete" });
});

studentRoutes.get("/home", async (context) => {
  const user = currentUser(context);
  const universityId = requireUniversity(user);
  const currentCampusClock = campusClock();
  const today = currentCampusClock.weekday;
  const db = database(context.env);
  const managedPublishersReady =
    firstRow(
      await db.execute<{ ready: boolean }>(sql`
        select to_regclass('app_private.managed_publishers') is not null as ready
      `),
    )?.ready === true;
  const managedPublisherFilter = managedPublishersReady
    ? sql`and posts.author_user_id is not null
        and exists (
          select 1
          from app_private.managed_publishers managed
          where managed.user_id = posts.author_user_id
            and managed.active
            and (
              managed.all_universities
              or managed.institution_id = posts.university_id
            )
        )`
    : sql`and false`;

  const [profile, timetable, posts, gpa, streak] = await Promise.all([
    database(context.env).execute(sql`
      select first_name, display_name, current_level, verification_status,
        (select coalesce(jsonb_agg(subject), '[]'::jsonb) from (
          select distinct course_code,title from public.timetable_entries
          where user_id=${user.id}::uuid and status='ACTIVE'
            and (to_jsonb(timetable_entries)->>'occurs_on' is null or to_jsonb(timetable_entries)->>'occurs_on'>=to_char(now() at time zone 'Africa/Lagos','YYYY-MM-DD'))
          order by course_code,title limit 40
        ) subject) as courses
      from public.profiles where user_id = ${user.id}::uuid and deleted_at is null limit 1
    `),
    database(context.env).execute(sql`
      select id, title, course_code, venue, lecturer, day_of_week,to_jsonb(timetable_entries)->>'occurs_on' as occurs_on,
        to_char(starts_at, 'HH24:MI') as starts_at,
        to_char(ends_at, 'HH24:MI') as ends_at,
        reminder_minutes, reminder_enabled
      from public.timetable_entries
      where user_id = ${user.id}::uuid and status = 'ACTIVE'
        and day_of_week = ${today}
        and (to_jsonb(timetable_entries)->>'occurs_on' is null or to_jsonb(timetable_entries)->>'occurs_on'=to_char(now() at time zone 'Africa/Lagos','YYYY-MM-DD'))
      order by starts_at limit 6
    `),
    database(context.env).execute(sql`
      select posts.id, posts.category, posts.title, posts.summary, posts.image_url,
        posts.urgent, posts.sponsored, posts.published_at,
        case when posts.audience->>'studentPost' = 'true' or sources.name like 'student:%'
          then coalesce(nullif(author.display_name, ''), 'KampusOne student') else sources.name end as source_name,
        case when posts.audience->>'studentPost' = 'true' or sources.name like 'student:%' then nullif(author.username, '') else null end as source_username,
        exists(select 1 from public.feed_bookmarks bookmarks
          where bookmarks.post_id = posts.id and bookmarks.user_id = ${user.id}::uuid) as bookmarked
      from public.feed_posts posts
      join public.content_sources sources on sources.id = posts.source_id
      left join public.profiles author on author.user_id = posts.author_user_id and author.deleted_at is null
      where posts.university_id = ${universityId}::uuid
        and posts.status in ('PUBLISHED', 'CORRECTED')
        and posts.published_at <= now()
        ${managedPublisherFilter}
        and ${unblockedAuthor(user.id, sql`posts.author_user_id`)}
        and (${context.env.NEWSLETTER_AUTHOR_ID ?? null}::uuid is null or posts.author_user_id=${context.env.NEWSLETTER_AUTHOR_ID ?? null}::uuid)
        and posts.published_at>now()-interval '30 days'
      order by posts.urgent desc,
        ((1+(select count(*) from public.feed_post_views v where v.post_id=posts.id and v.user_id<>posts.author_user_id))
          / power(1+extract(epoch from now()-posts.published_at)/86400,1.3)) desc,
        posts.published_at desc,posts.id desc limit 5
    `),
    database(context.env).execute(sql`
      select round(sum(quality_points) / nullif(sum(earned_units), 0), 3) as cgpa,
        sum(earned_units) as total_units
      from public.gpa_terms where user_id = ${user.id}::uuid
    `),
    context.env.UNIFIED_SCHEMA_READY === "true"
      ? database(context.env).execute<{ current_days: number }>(
          sql`select case when last_day < (now() at time zone 'Africa/Lagos')::date - 1 then 0 else current_days end current_days from public.user_streaks where user_id=${user.id}::uuid`,
        )
      : Promise.resolve({ rows: [] }),
  ]);

  return context.json({
    profile: firstRow(profile),
    today: timetable.rows,
    updates: posts.rows,
    academics: firstRow(gpa) ?? { cgpa: null, total_units: 0 },
    campusClock: currentCampusClock,
    generatedAt: new Date().toISOString(),
    streak_days: firstRow(streak)?.current_days ?? null,
  });
});

studentRoutes.get("/feed", async (context) => {
  const user = currentUser(context);
  const universityId = requireUniversity(user);
  const category = context.req.query("category")?.toUpperCase();
  const result = await database(context.env).execute(sql`
    select posts.id, posts.category, posts.title, posts.summary, posts.body,
      posts.image_url, posts.audience->>'format' as publishing_format, posts.audience->>'mediaType' as media_type, posts.audience->>'mediaContentType' as media_content_type, posts.author_user_id, author.profile_image_url as author_avatar_url, posts.urgent, posts.sponsored, posts.published_at,
      posts.correction_note,
      case when posts.audience->>'studentPost'='true' then coalesce(author.display_name,sources.name) else sources.name end as source_name,
      case when posts.audience->>'studentPost'='true' then nullif(author.username,'') else null end as source_username,
      case when posts.audience->>'studentPost'='true' then coalesce(author.verification_status::text='VERIFIED',false) else sources.verified end as source_verified,
      exists(select 1 from public.feed_bookmarks bookmarks
        where bookmarks.post_id = posts.id and bookmarks.user_id = ${user.id}::uuid) as bookmarked
    from public.feed_posts posts
    join public.content_sources sources on sources.id = posts.source_id
    left join public.profiles author on author.user_id=posts.author_user_id and author.deleted_at is null
    where posts.university_id = ${universityId}::uuid
      and posts.status in ('PUBLISHED', 'CORRECTED')
      and posts.published_at <= now()
      and (${category ?? null}::text is null or posts.category = ${category ?? null})
    order by posts.urgent desc, posts.published_at desc
    limit 100
  `);
  return context.json({ posts: result.rows });
});

studentRoutes.post("/feed", async (c) => {
  if (c.env.UNIFIED_SCHEMA_READY !== "true")
    throw new AppError(
      503,
      "PROVIDER_UNAVAILABLE",
      "Posting is unavailable until the required server update is installed. Your draft is safe.",
    );
  const u = currentUser(c);
  const d = await validatedInput(
    c,
    z.object({
      body: z.string().trim().max(5000).default(""),
      mediaId: z.string().uuid().optional(),
      requestId: z.string().uuid(),
    }).refine((value) => value.body.length > 0 || Boolean(value.mediaId), "Write something or attach a photo or video."),
  );
  const existing = firstRow(await database(c.env).execute<{id:string;body:string;image_url:string|null}>(sql`select id,body,image_url from public.feed_posts where author_user_id=${u.id}::uuid and client_request_id=${d.requestId}::uuid`));
  if (existing) {
    if (existing.body !== d.body || Boolean(existing.image_url) !== Boolean(d.mediaId) || (d.mediaId && !existing.image_url?.endsWith('/'+d.mediaId))) throw new AppError(409,"CONFLICT","This request identifier was already used for another post.");
    return c.json({id:existing.id},200);
  }
  const allowed = firstRow(await database(c.env).execute<{allowed:boolean}>(sql`select app_private.consume_request_rate_limit('STUDENT_POST',${await sha256(u.id)},10,3600,3600) allowed`));
  if (!allowed?.allowed) throw new AppError(429,"RATE_LIMITED","Please wait before posting again.");
  const media = d.mediaId ? firstRow(await database(c.env).execute<{content_type:string}>(sql`select content_type from public.media_objects where id=${d.mediaId}::uuid and owner_user_id=${u.id}::uuid and institution_id=${requireUniversity(u)}::uuid and kind='post' and deleted_at is null`)) : null;
  if (d.mediaId && !media) throw new AppError(400,"BAD_REQUEST","Upload your photo or video before publishing.");
  const audience = JSON.stringify({studentPost:true,...(media ? {mediaType:media.content_type.startsWith("video/")?"video":"image",mediaContentType:media.content_type} : {})});
  const url = d.mediaId
    ? (c.env.PUBLIC_API_ORIGIN ?? new URL(c.req.url).origin) +
      "/v1/media/" +
      d.mediaId
    : null;
  const result = await database(c.env).execute(
    sql`with source as(insert into public.content_sources(university_id,name,owner_user_id) values(${requireUniversity(u)}::uuid,${"student:" + u.id},${u.id}::uuid) on conflict(university_id,name) do update set owner_user_id=excluded.owner_user_id returning id) insert into public.feed_posts(university_id,source_id,author_user_id,category,title,summary,body,image_url,audience,status,published_at,client_request_id) select ${requireUniversity(u)}::uuid,id,${u.id}::uuid,'UPDATE',${d.body.slice(0, 180) || 'Campus media'},${d.body.slice(0, 500) || 'Photo or video'},${d.body},${url},${audience}::jsonb,'PUBLISHED',now(),${d.requestId}::uuid from source on conflict(author_user_id,client_request_id) where client_request_id is not null do update set client_request_id=excluded.client_request_id where feed_posts.body=excluded.body and feed_posts.image_url is not distinct from excluded.image_url returning id`,
  );
  if(!firstRow(result))throw new AppError(409,"CONFLICT","This request identifier was already used for another post.");
  return c.json(firstRow(result), 201);
});

studentRoutes.delete('/feed/:id',async c=>{
 const result=await database(c.env).execute(sql`update public.feed_posts set status='ARCHIVED',updated_at=now() where id=${id(c.req.param('id'))}::uuid and author_user_id=${currentUser(c).id}::uuid and university_id=${requireUniversity(currentUser(c))}::uuid returning id`);
 if(!firstRow(result))throw new AppError(404,'NOT_FOUND','Post not found.');
 return c.json({status:'removed'});
});
studentRoutes.post('/feed/:id/report',async c=>{
 const d=await validatedInput(c,z.object({reason:z.string().trim().min(5).max(1000)})),u=currentUser(c);
 const result=await database(c.env).execute(sql`insert into public.feed_reports(post_id,reporter_user_id,institution_id,reason) select id,${u.id}::uuid,university_id,${d.reason} from public.feed_posts where id=${id(c.req.param('id'))}::uuid and university_id=${requireUniversity(u)}::uuid and status in ('PUBLISHED','CORRECTED') on conflict(post_id,reporter_user_id) do update set reason=excluded.reason returning id`);
 if(!firstRow(result))throw new AppError(404,'NOT_FOUND','Post not found.');
 return c.json({status:'reported'},201);
});
const eventToken=z.string().regex(/^[a-z0-9][a-z0-9_-]{0,99}$/);
const eventSchema=z.object({requestId:z.string().uuid(),event:z.enum(['screen_view','feature_started','feature_completed','feature_failed','timetable_import','study_session','application_submitted','ui_interaction','content_action','scroll_depth']),screen:z.string().regex(/^[a-zA-Z0-9_\/-]{1,100}$/).optional(),feature:z.string().regex(/^[a-zA-Z0-9_-]{1,60}$/).optional(),errorCode:z.string().regex(/^[A-Z0-9_]{1,60}$/).optional(),platform:z.enum(['android','ios','web']).optional(),action:eventToken.optional(),component:eventToken.optional(),percentScrolled:z.union([z.literal(25),z.literal(50),z.literal(75),z.literal(90)]).optional()}).strict();
type StudentEvent=z.infer<typeof eventSchema>&{at?:string};
/** One statement for the hourly limit and all rows. */
async function recordEvents(env:Bindings,user:{id:string;universityId?:string|null},events:StudentEvent[]){
 // The answer is remembered for each environment, so this asks the database once and not for every event.
 const extended=await adminWorkspaceReady(env);
 if(!extended){
  // A database that still waits for its update keeps the simple events only.
  if(!firstRow(await database(env).execute<{ready:boolean}>(sql`select to_regclass('public.product_events')is not null ready`))?.ready)return false;
  events=events.filter(({event})=>!['ui_interaction','content_action','scroll_depth'].includes(event));
  if(!events.length)return false;
 }
 const row=firstRow(await database(env).execute<{allowed:boolean}>(sql`with rate as materialized(select app_private.consume_request_rate_limit('PRODUCT_EVENT',${user.id},2000,3600,3600) allowed),
   kept as(insert into public.product_events(user_id,institution_id,event_name,screen,feature,error_code,client_request_id,created_at${extended?sql`,platform,action,component,percent_scrolled`:sql``}) select ${user.id}::uuid,${user.universityId??null}::uuid,x.event,x.screen,x.feature,x."errorCode",x."requestId",coalesce(x.at,now())${extended?sql`,x.platform,x.action,x.component,x."percentScrolled"`:sql``} from jsonb_to_recordset(${JSON.stringify(events)}::jsonb) x("requestId" uuid,event text,screen text,feature text,"errorCode" text,platform text,action text,component text,"percentScrolled" smallint,at timestamptz) cross join rate where rate.allowed on conflict(user_id,client_request_id) do nothing)
  select allowed from rate`));
 if(!row?.allowed)throw new AppError(429,'RATE_LIMITED','Too many activity events.');
 return true;
}
studentRoutes.post('/events',async c=>{
 const d=await validatedInput(c,eventSchema),u=currentUser(c);
 if(d.event==='scroll_depth'&&!d.percentScrolled)throw new AppError(400,'BAD_REQUEST','Choose a supported scroll milestone.');
 return c.json({status:await recordEvents(c.env,u,[d])?'recorded':'not_connected'},202);
});
/** Apps gather what happened for a short while and send it once, with how long ago each thing was. */
studentRoutes.post('/events/batch',async c=>{
 const {events}=await validatedInput(c,z.object({events:z.array(z.object({ago:z.number().min(0).max(3600),event:z.unknown()}).strict()).min(1).max(60)}).strict()),u=currentUser(c),now=Date.now();
 const good=events.flatMap(({ago,event})=>{const read=eventSchema.safeParse(event);return read.success&&(read.data.event!=='scroll_depth'||read.data.percentScrolled)?[{...read.data,at:new Date(now-ago*1000).toISOString()}]:[];});
 if(good.length)await recordEvents(c.env,u,good);
 return c.json({status:'recorded',taken:good.length},202);
});
studentRoutes.put("/feed/:id/bookmark", async (context) => {
  const user = currentUser(context);
  await database(context.env).execute(sql`
    insert into public.feed_bookmarks (user_id, post_id)
    select ${user.id}::uuid, posts.id from public.feed_posts posts
    where posts.id = ${context.req.param("id")}::uuid and posts.university_id = ${requireUniversity(user)}::uuid
    on conflict do nothing
  `);
  return context.json({ bookmarked: true });
});

studentRoutes.delete("/feed/:id/bookmark", async (context) => {
  const user = currentUser(context);
  await database(context.env).execute(sql`
    delete from public.feed_bookmarks
    where user_id = ${user.id}::uuid and post_id = ${context.req.param("id")}::uuid
  `);
  return context.json({ bookmarked: false });
});

studentRoutes.get("/campus/places", async (context) => {
  const user = currentUser(context);
  const universityId = requireUniversity(user);
  const query = context.req.query("q")?.trim().toLowerCase();
  const category = context.req.query("category")?.trim().toUpperCase();
  const db = database(context.env);

  type CampusPlaceRow = {
    id: string;
    name: string;
    category: string;
    description: string | null;
    latitude: string | null;
    longitude: string | null;
    accessibility_notes: string | null;
    image_url: string | null;
    verified_at: string | null;
    search_aliases: string[] | null;
  };

  const [result, university] = await cachedVersionedRead(context, "campus-places", "campus.maps", JSON.stringify(["directory", universityId]), 120, () => Promise.all([
    db.execute<CampusPlaceRow>(sql`
      select id, name, category, description, latitude, longitude,
        accessibility_notes, image_url, verified_at, search_aliases
      from public.campus_places
      where university_id = ${universityId}::uuid and status = 'PUBLISHED'
      order by name
      limit 200
    `),
    db.execute<{ name: string }>(sql`
      select name from public.universities
      where id = ${universityId}::uuid and deleted_at is null
      limit 1
    `),
  ]));

  const starter = campusDirectoryDefaultForUniversity(firstRow(university)?.name);
  const databasePlaces = result.rows;
  const existingNames = new Set(
    databasePlaces.map((place) => place.name.trim().toLowerCase()),
  );
  const starterFill = starter
    ? starter.places.filter(
        (place) => !existingNames.has(place.name.trim().toLowerCase()),
      )
    : [];
  const merged = [...databasePlaces, ...starterFill];

  const places = merged.filter((place) => {
    if (category && place.category.toUpperCase() !== category) return false;
    if (!query) return true;
    const aliases = Array.isArray(place.search_aliases)
      ? place.search_aliases.join(" ")
      : "";
    return `${place.name} ${place.description ?? ""} ${aliases}`
      .toLowerCase()
      .includes(query);
  });

  return context.json({
    campus: starter?.campus ?? null,
    places,
    directorySource:
      databasePlaces.length > 0
        ? starterFill.length > 0
          ? ("DATABASE+STARTER" as const)
          : ("DATABASE" as const)
        : starter
          ? ("STARTER" as const)
          : ("EMPTY" as const),
  });
});

studentRoutes.get("/timetable", async (context) => {
  const user = currentUser(context);
  const result = await database(context.env).execute(sql`
    select id, course_id, title, course_code, venue, lecturer, day_of_week,
      to_char(starts_at, 'HH24:MI') as starts_at,
      to_char(ends_at, 'HH24:MI') as ends_at,
      reminder_minutes, reminder_enabled, status,to_jsonb(timetable_entries)->>'occurs_on' as occurs_on
    from public.timetable_entries
    where user_id = ${user.id}::uuid and status <> 'ARCHIVED'
      and (to_jsonb(timetable_entries)->>'occurs_on' is null or (to_jsonb(timetable_entries)->>'occurs_on')::date>=(now() at time zone 'Africa/Lagos')::date)
    order by day_of_week, starts_at
  `);
  return context.json({ entries: result.rows });
});

studentRoutes.post("/timetable", async (context) => {
  const user = currentUser(context);
  const parsed = timetableEntrySchema.safeParse(await jsonBody(context));
  if (!parsed.success) {
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Check the timetable entry and try again.",
      {
        fields: parsed.error.flatten().fieldErrors,
      },
    );
  }
  if (parsed.data.endsAt <= parsed.data.startsAt) {
    throw new AppError(
      400,
      "BAD_REQUEST",
      "The class must end after it starts.",
    );
  }
  const id = crypto.randomUUID();
  await database(context.env).execute(sql`
    insert into public.timetable_entries (
      id, university_id, user_id, title, course_code, venue, lecturer,
      day_of_week, starts_at, ends_at, reminder_minutes, reminder_enabled
    ) values (
      ${id}::uuid, ${requireUniversity(user)}::uuid, ${user.id}::uuid,
      ${parsed.data.title}, ${parsed.data.courseCode ?? null}, ${parsed.data.venue ?? null},
      ${parsed.data.lecturer ?? null}, ${parsed.data.dayOfWeek}, ${parsed.data.startsAt}::time,
      ${parsed.data.endsAt}::time, 15, ${parsed.data.reminderEnabled}
    )
  `);
  return context.json({ id }, 201);
});

studentRoutes.post("/timetable/bulk-delete", async (context) => {
  const user = currentUser(context);
  const d = await validatedInput(context,z.object({ids:z.array(z.string().uuid()).min(1).max(1000)}).strict());
  const result = await database(context.env).execute(sql`update public.timetable_entries set status='ARCHIVED',updated_at=now() where user_id=${user.id}::uuid and id=any(${sql.param(d.ids)}::uuid[]) and status<>'ARCHIVED' returning id`);
  return context.json({deleted:result.rows.length});
});
studentRoutes.post("/gpa/bulk-delete", async (context) => {
  const user=currentUser(context);
  const d=await validatedInput(context,z.object({ids:z.array(z.string().uuid()).max(1000),clearDrafts:z.boolean().optional()}).strict().refine(d=>d.ids.length>0||d.clearDrafts===true));
  const client=sqlClient(context.env);
  const rows=await client.transaction([
    client`delete from public.gpa_results where term_id in(select id from public.gpa_terms where user_id=${user.id}::uuid and id=any(${d.ids}::uuid[]))`,
    client`delete from public.gpa_terms where user_id=${user.id}::uuid and id=any(${d.ids}::uuid[]) returning id`,
    client`delete from public.course_drafts where user_id=${user.id}::uuid and ${d.clearDrafts===true}`,
  ]);
  return context.json({deleted:rows[1]?.length??0});
});
studentRoutes.delete("/timetable/:id", async (context) => {
  const user = currentUser(context);
  const result = await database(context.env).execute(sql`
    update public.timetable_entries set status = 'ARCHIVED', updated_at = now()
    where id = ${context.req.param("id")}::uuid and user_id = ${user.id}::uuid
    returning id
  `);
  if (!firstRow(result))
    throw new AppError(
      404,
      "NOT_FOUND",
      "That timetable entry does not exist.",
    );
  return context.json({ status: "archived" });
});

studentRoutes.get("/gpa", async (context) => {
  const user = currentUser(context);
  const result = await database(context.env).execute(sql`
    select terms.id, terms.session_label, terms.semester, terms.level_code,
      terms.gpa, terms.earned_units, terms.quality_points,
      coalesce(json_agg(json_build_object(
        'id', results.id, 'courseCode', results.course_code, 'courseTitle', results.course_title,
        'units', results.units, 'grade', results.grade, 'gradePoint', results.grade_point
      ) order by results.course_code) filter (where results.id is not null), '[]'::json) as results
    from public.gpa_terms terms
    left join public.gpa_results results on results.term_id = terms.id
    where terms.user_id = ${user.id}::uuid
    group by terms.id
    order by terms.session_label desc, terms.semester desc
  `);
  const summary = await database(context.env).execute(sql`
    select round(sum(quality_points) / nullif(sum(earned_units), 0), 3) as cgpa,
      sum(earned_units) as total_units, sum(quality_points) as quality_points
    from public.gpa_terms where user_id = ${user.id}::uuid
  `);
  return context.json({ terms: result.rows, summary: firstRow(summary) });
});

studentRoutes.post("/gpa", async (context) => {
  const user = currentUser(context);
  const parsed = gpaTermSchema.safeParse(await jsonBody(context));
  if (!parsed.success) {
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Check the semester results and try again.",
      {
        fields: parsed.error.flatten().fieldErrors,
      },
    );
  }
  if(parsed.data.results.some(result=>!isSingleCourseCode(result.courseCode)))throw new AppError(400,"BAD_REQUEST","Each grade needs one course code. Separate combined courses and confirm each course’s units before calculating GPA.");
  const termId = crypto.randomUUID();
  const scale =
    context.env.UNIFIED_SCHEMA_READY === "true"
      ? firstRow(
          await database(context.env).execute<{
            grading_scale: Record<string, number>;
          }>(
            sql`select grading_scale from public.institution_config where institution_id=${requireUniversity(user)}::uuid and grading_source_status='VERIFIED'`,
          ),
        )?.grading_scale
      : undefined;
  const gradingScale = scale;
  if (
    new Set(parsed.data.results.map((result) => courseCodeIdentity(result.courseCode))).size !==
    parsed.data.results.length
  )
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Each course can appear only once in a semester.",
    );
  for (const result of parsed.data.results) {
    if (gradingScale && gradingScale[result.grade] === undefined)
      throw new AppError(
        400,
        "BAD_REQUEST",
        "Choose a grade in your university scale.",
      );
    if(gradingScale) result.gradePoint = gradingScale[result.grade]!;
  }
  const units = parsed.data.results.reduce(
    (sum, result) => sum + result.units,
    0,
  );
  const qualityPoints = parsed.data.results.reduce(
    (sum, result) => sum + result.units * result.gradePoint,
    0,
  );
  const gpa = qualityPoints / units;
  const client = sqlClient(context.env);
  await client.transaction([
    client`select pg_advisory_xact_lock(hashtextextended(${user.id + "-gpa"},0))`,
    client`
      insert into public.gpa_terms (
        id, university_id, user_id, session_label, semester, level_code,
        gpa, earned_units, quality_points
      ) values (
        ${termId}::uuid, ${requireUniversity(user)}::uuid, ${user.id}::uuid,
        ${parsed.data.sessionLabel}, ${parsed.data.semester}, ${parsed.data.levelCode},
        ${gpa}, ${units}, ${qualityPoints}
      )
      on conflict (user_id, session_label, semester) do update set
        level_code = excluded.level_code, gpa = excluded.gpa,
        earned_units = excluded.earned_units, quality_points = excluded.quality_points,
        updated_at = now()
      returning id
    `,
    client`delete from public.gpa_results where term_id=(select id from public.gpa_terms where user_id=${user.id}::uuid and session_label=${parsed.data.sessionLabel} and semester=${parsed.data.semester})`,
    ...parsed.data.results.map(
      (result) => client`
      insert into public.gpa_results (
        id, term_id, course_code, course_title, units, grade, grade_point
      ) values (
        ${crypto.randomUUID()}::uuid,
        (select id from public.gpa_terms where user_id = ${user.id}::uuid
          and session_label = ${parsed.data.sessionLabel} and semester = ${parsed.data.semester}),
        ${result.courseCode}, ${result.courseTitle}, ${result.units}, ${result.grade}, ${result.gradePoint}
      )
      on conflict (term_id, course_code) do update set
        course_title = excluded.course_title, units = excluded.units,
        grade = excluded.grade, grade_point = excluded.grade_point
    `,
    ),
  ]).catch((error: unknown) => {
    if (error instanceof Error && error.message.includes("GPA_SESSION_OVERLAP")) {
      throw new AppError(409, "CONFLICT", "You already have results for this session. Open the saved record to avoid counting the same courses twice.");
    }
    throw error;
  });
  return context.json({ gpa: Number(gpa.toFixed(3)), earnedUnits: units });
});

studentRoutes.get("/tutorials", async (context) => {
  requireFeature(
    context.env,
    "TUTORIALS_ENABLED",
    "Tutorial discovery is not enabled in this environment.",
  );
  const user = currentUser(context);
  const universityId = requireUniversity(user);
  const paidAccessEnabled = featureEnabled(context.env, "PAYMENTS_ENABLED");
  const query = context.req.query("q")?.trim();
  const terms = learningSearchTerms(query ?? '');
  const pattern = (term: string) => `%${term.replace(/[\\%_]/g, '\\$&')}%`;
  const resourceLabels = sql`case resources.resource_type ${sql.join(Object.entries(learningTypeLabels).map(([type, labels]) => sql`when ${type} then ${labels}`), sql` `)} else resources.resource_type end`;
  const resourceType = context.req.query("resourceType")?.trim().toUpperCase();
  const allowedResourceTypes = new Set([
    "PAST_QUESTION",
    "NOTE",
    "PDF",
    "AUDIOBOOK",
    "VIDEO",
  ]);
  if (resourceType && !allowedResourceTypes.has(resourceType)) {
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Choose a valid learning-resource type.",
    );
  }
  const paging = cataloguePage(context.req.query('page'), 30);
  const category = context.req.query('category');
  const format = context.req.query('format');
  const cost = context.req.query('cost');
  const subject = context.req.query('subject');
  const focused = context.req.query('listing');
  if (focused && !z.string().uuid().safeParse(focused).success) throw new AppError(400, 'BAD_REQUEST', 'Choose a valid tutorial.');
  const tutorVisible = unblockedAuthor(user.id, sql`profiles.user_id`);
  const tutorialReviewerVisible = unblockedAuthor(user.id, sql`reviews.student_user_id`);
  const resourceTutorVisible = unblockedAuthor(user.id, sql`resource_tutor.user_id`);
  const listingQuery = sql`select listings.id, listings.updated_at, listings.course_id, listings.tutor_profile_id, listings.course_code, listings.title,
        listings.description, listings.format, listings.price_kobo, listings.capacity,
        listings.location_text, listings.cancellation_cutoff_hours, listings.is_demo,
        coalesce(profiles.display_name, listings.publisher_name, 'KampusOne tutor') as tutor_name,
        profiles.biography as tutor_biography,
        (profiles.verified_at is not null and not listings.is_demo) as tutor_verified,
        coalesce((select round(avg(reviews.rating)::numeric, 1) from public.tutorial_reviews reviews
          where reviews.listing_id = listings.id and reviews.status = 'PUBLISHED'
            and ${tutorialReviewerVisible}), 0) as rating,
        (select count(*)::int from public.tutorial_reviews reviews
          where reviews.listing_id = listings.id and reviews.status = 'PUBLISHED'
            and ${tutorialReviewerVisible}) as review_count,
        (select count(*)::int from public.tutorial_bookings completed
          where completed.listing_id = listings.id and completed.status = 'COMPLETED') as completed_sessions,
        coalesce((
          select json_agg(json_build_object(
            'id', windows.id,
            'starts_at', windows.starts_at,
            'ends_at', windows.ends_at,
            'capacity', least(windows.capacity, listings.capacity),
            'booked_spaces', (
              select count(*)::int from public.tutorial_bookings window_bookings
              where window_bookings.availability_window_id = windows.id and (
                window_bookings.status in ('CONFIRMED','COMPLETED') or
                (window_bookings.status = 'PENDING_PAYMENT' and window_bookings.payment_expires_at > now())
              )
            )
          ) order by windows.starts_at)
          from public.tutorial_availability_windows windows
          where windows.listing_id = listings.id and windows.status = 'OPEN'
            and windows.starts_at > now()
            and (select count(*) from public.tutorial_bookings window_bookings
              where window_bookings.availability_window_id = windows.id and (
                window_bookings.status in ('CONFIRMED','COMPLETED') or
                (window_bookings.status = 'PENDING_PAYMENT' and window_bookings.payment_expires_at > now())
              )) < least(windows.capacity, listings.capacity)
        ), '[]'::json) as availability
      from public.tutorial_listings listings
      left join public.agent_profiles profiles on profiles.id = listings.tutor_profile_id
      where listings.university_id = ${universityId}::uuid
        and listings.status = 'PUBLISHED' and listings.review_status = 'APPROVED'
        and listings.deleted_at is null
        and listings.is_demo = false
        and (${paidAccessEnabled} or listings.price_kobo = 0)
        and profiles.status = 'ACTIVE'
        and ${tutorVisible}
        and ${terms.length ? sql.join(terms.map(term => sql`concat_ws(' ', listings.title, listings.description, listings.course_code,
          profiles.display_name, listings.publisher_name, 'tutor tutors tutorial tutorials') ilike ${pattern(term)}`), sql` and `) : sql`true`}
        and exists (
          select 1 from public.tutorial_availability_windows windows
          where windows.listing_id = listings.id and windows.status = 'OPEN' and windows.starts_at > now()
            and (select count(*) from public.tutorial_bookings window_bookings
              where window_bookings.availability_window_id = windows.id and (
                window_bookings.status in ('CONFIRMED','COMPLETED') or
                (window_bookings.status = 'PENDING_PAYMENT' and window_bookings.payment_expires_at > now())
              )) < least(windows.capacity, listings.capacity)
        )
        and (${category == null || category === 'All' || category === 'Tutors'})
        and (${format ?? null}::text is null or listings.format = ${format ?? null})
        and (${cost !== 'Free'} or listings.price_kobo = 0)
        and (${cost !== 'Paid'} or listings.price_kobo > 0)
        and (${focused ?? null}::uuid is null or listings.id = ${focused ?? null}::uuid)`;
  const resourceCatalogueQuery = sql`select resources.id, resources.listing_id, resources.course_code, resources.title,
        resources.description, resources.resource_type, resources.access_model, resources.cover_url,resources.subject,resources.parts,resources.created_at,
        resources.price_kobo, resources.level_code, resources.batch_label,
        resources.publisher_name, resource_tutor.display_name as tutor_name, resources.publisher_verified, resources.preview_text,
        resources.page_count, resources.duration_seconds, resources.download_count,
        resources.is_demo,
        ${context.env.UNIFIED_SCHEMA_READY === "true" ? sql`resources.media_object_id` : sql`null::uuid`} media_object_id,
        case when resources.access_model = 'FREE' then resources.file_url else null end as file_url
      from public.tutorial_resources resources
      left join public.agent_profiles resource_tutor on resource_tutor.id = resources.tutor_profile_id
      where resources.university_id = ${universityId}::uuid
        and ${resourceTutorVisible}
        and resources.status = 'PUBLISHED' and resources.deleted_at is null
        and resources.is_demo = false
        and resource_tutor.status='ACTIVE'
        and (${paidAccessEnabled} or resources.access_model <> 'PAID')
        and (${resourceType ?? null}::text is null or resources.resource_type = ${resourceType ?? null})
        and ${terms.length ? sql.join(terms.map(term => sql`concat_ws(' ', resources.title, resources.description, resources.course_code,
          resources.publisher_name, resource_tutor.display_name, resources.subject, ${resourceLabels},
          case when jsonb_array_length(resources.parts)>1 then 'playlist playlists playbook playbooks collection collections' end,
          (select string_agg(part->>'title',' ') from jsonb_array_elements(resources.parts) part)) ilike ${pattern(term)}`), sql` and `) : sql`true`}
        and (${category !== 'Tutors'})`;
  const resourceQuery = sql`${resourceCatalogueQuery}
        and (${cost !== 'Free'} or resources.access_model = 'FREE')
        and (${cost !== 'Paid'} or resources.access_model = 'PAID')
        and (${subject ?? null}::text is null or coalesce(nullif(resources.subject,''),resources.course_code) = ${subject ?? null})
        and (${focused == null})`;
  // Materials sort first. Their offset never depends on the session count,
  // so fetch the page alongside counts and avoid empty session reads entirely.
  const [summary, resources] = await Promise.all([
    paging.enabled ? database(context.env).execute<{listings:number;resources:number;subjects:string[]}>(sql`
      select (select count(*)::int from (${listingQuery}) l) as listings,
        count(*) filter (where (${cost !== 'Free'} or r.access_model='FREE')
        and (${cost !== 'Paid'} or r.access_model='PAID')
          and (${subject ?? null}::text is null or coalesce(nullif(r.subject,''),r.course_code)=${subject ?? null})
          and (${focused == null}))::int as resources,
        coalesce(array_agg(distinct coalesce(nullif(r.subject,''),r.course_code)
          order by coalesce(nullif(r.subject,''),r.course_code)), array[]::text[]) as subjects
      from (${resourceCatalogueQuery}) r`) : Promise.resolve({ rows: [] }),
    category==='Tutors'||focused ? Promise.resolve({ rows: [] }) :
      database(context.env).execute(sql`${resourceQuery} order by resources.created_at desc, resources.id desc
        limit ${paging.enabled ? paging.pageSize : 150} offset ${paging.offset}`),
  ]);
  const listingCount = Number(summary.rows[0]?.listings ?? 0), resourceCount = Number(summary.rows[0]?.resources ?? 0);
  const listingLimit = paging.enabled ? paging.pageSize - resources.rows.length : 100;
  const listings = listingLimit && (!paging.enabled || listingCount)
    ? await database(context.env).execute(sql`${listingQuery} order by listings.updated_at desc, listings.id desc
        limit ${listingLimit} offset ${paging.enabled ? Math.max(0,paging.offset-resourceCount) : 0}`)
    : { rows: [] };
  const pageMeta = paging.enabled ? { subjects: summary.rows[0]?.subjects ?? [], pagination: cataloguePageInfo(paging, listingCount + resourceCount) } : {};
  if (!listings.rows.length && !resources.rows.length)
    return context.json({ listings: [], resources: [], ...pageMeta });
  // Do not resolve payment providers or billing migrations for a free page.
  if (listings.rows.every(row => Number(row.price_kobo) === 0)
    && resources.rows.every(row => row.access_model !== 'PAID')) {
    return context.json({
      ...pageMeta,
      listings: listings.rows.map(row => ({...row, pricing_ready:true})),
      resources: resources.rows.map(row => ({...row, pricing_ready:true})),
    });
  }
  // Both collections use the same campus policy. Resolve it once, alongside
  // the independent readiness checks, rather than repeating a pricing waterfall.
  const [pricing, tutorialBillingReady, materialReady] = await Promise.all([
    inclusiveListings(context.env, universityId, 'TUTORIAL', [...listings.rows, ...resources.rows]),
    pricedTutorialReady(context.env), materialCommerceReady(context.env),
  ]);
  return context.json({
    ...pageMeta,
    listings: pricing.items.slice(0, listings.rows.length).map(l => ({ ...l, pricing_ready: Number(l.price_kobo) === 0 || (l.pricing_ready && paidAccessEnabled && tutorialBillingReady) })),
    resources: pricing.items.slice(listings.rows.length).map(r => ({ ...r, pricing_ready: r.access_model !== 'PAID' || (r.pricing_ready && paidAccessEnabled && materialReady) })),
  });
});

studentRoutes.get('/tutors', async c => {
  requireFeature(c.env, 'TUTORIALS_ENABLED', 'Tutor discovery is not enabled in this environment.');
  const u = currentUser(c), universityId = requireUniversity(u);
  const terms = learningSearchTerms(c.req.query('q') ?? '');
  const paging = cataloguePage(c.req.query('page'), 30);
  const tutorQuery = sql`
    select a.id, a.user_id, a.display_name, a.biography, a.verified_at, (a.verified_at is not null) as verified,
      a.public_details->'categories' as specialties,
      coalesce(a.public_details->>'profileImageUrl',p.profile_image_url) as profile_image_url
    from public.agent_profiles a left join public.profiles p on p.user_id=a.user_id
    where a.university_id=${universityId}::uuid and a.agent_type='TUTOR' and a.status='ACTIVE'
      and not exists(select 1 from public.user_blocks b where (b.blocker_id=${u.id}::uuid and b.blocked_id=a.user_id) or (b.blocked_id=${u.id}::uuid and b.blocker_id=a.user_id))
      and ${terms.length ? sql.join(terms.map(term => sql`concat_ws(' ',a.display_name,a.biography,a.public_details->'categories','tutor tutors tutorial tutorials') ilike ${'%' + term.replace(/[\\%_]/g, '\\$&') + '%'}`), sql` and `) : sql`true`}
  `;
  if (c.req.query('compact') === '1') {
    const result=await database(c.env).execute(sql`${tutorQuery} order by a.display_name,a.id limit 6`);
    return c.json({ tutors: result.rows });
  }
  const [rows, count] = await Promise.all([
    database(c.env).execute(sql`${tutorQuery} order by a.display_name, a.id limit ${paging.enabled ? 30 : 200} offset ${paging.enabled ? paging.offset : 0}`),
    paging.enabled ? database(c.env).execute<{total:number}>(sql`select count(*)::int as total from (${tutorQuery}) tutors`) : Promise.resolve({ rows: [] }),
  ]);
  return c.json({ tutors: rows.rows, ...(paging.enabled ? { pagination: cataloguePageInfo(paging,Number(count.rows[0]?.total ?? 0)) } : {}) });
});

studentRoutes.get('/learning-saved',async c=>{
 const user=currentUser(c);return c.json({resources:(await database(c.env).execute(sql`select r.id,r.title,r.resource_type,r.cover_url,r.publisher_name,r.subject,r.price_kobo,r.access_model from public.learning_saves s join public.tutorial_resources r on r.id=s.resource_id join public.agent_profiles a on a.id=r.tutor_profile_id where s.user_id=${user.id}::uuid and r.university_id=${user.universityId}::uuid and r.status='PUBLISHED' and r.deleted_at is null and a.status='ACTIVE' order by s.created_at desc limit 150`)).rows});
});
studentRoutes.put('/tutorial-resources/:id/save',async c=>{
 const user=currentUser(c),resourceId=id(c.req.param('id'));const d=await validatedInput(c,z.object({saved:z.boolean()}));
 const resource=firstRow(await database(c.env).execute(sql`select id from public.tutorial_resources where id=${resourceId}::uuid and university_id=${user.universityId}::uuid and status='PUBLISHED' and deleted_at is null`));
 if(!resource)throw new AppError(404,'NOT_FOUND','This learning material is unavailable.');
 if(d.saved)await database(c.env).execute(sql`insert into public.learning_saves(user_id,resource_id)values(${user.id}::uuid,${resourceId}::uuid)on conflict do nothing`);else await database(c.env).execute(sql`delete from public.learning_saves where user_id=${user.id}::uuid and resource_id=${resourceId}::uuid`);
 return c.json({saved:d.saved});
});

studentRoutes.get("/tutorial-resources/:id", async (context) => {
  context.header("Cache-Control", "private, no-store");
  requireFeature(
    context.env,
    "TUTORIALS_ENABLED",
    "Learning resources are not enabled in this environment.",
  );
  const user = currentUser(context);
  const resourceId = id(context.req.param("id"));
  const resourceTutorVisible = unblockedAuthor(user.id, sql`resource_tutor.user_id`);
  const result = await database(context.env).execute(sql`
    select resources.id, resources.listing_id, resources.course_code, resources.title,
      resources.description, resources.resource_type, resources.access_model, resources.cover_url,resources.subject,resources.parts,resources.created_at,
      resources.price_kobo, resources.level_code, resources.batch_label,
      resources.publisher_name, resources.publisher_verified, resources.preview_text,
      resource_tutor.id as tutor_profile_id,
      coalesce(nullif(btrim(resource_tutor.display_name), ''), resources.publisher_name) as tutor_name,
      coalesce(nullif(to_jsonb(resource_tutor)->'public_details'->>'profileImageUrl', ''), tutor_owner.profile_image_url) as tutor_image_url,
      (resource_tutor.verified_at is not null and not resources.is_demo) as tutor_verified,
      exists(select 1 from public.learning_saves saves where saves.user_id=${user.id}::uuid and saves.resource_id=resources.id) as is_saved,
      resources.page_count, resources.duration_seconds, resources.download_count,
      resources.is_demo,
      ${context.env.UNIFIED_SCHEMA_READY === "true" ? sql`resources.media_object_id` : sql`null::uuid`} media_object_id,
      case when resources.access_model = 'FREE' or (resources.access_model='BOOKING_INCLUDED' and exists (
        select 1 from public.tutorial_bookings bookings
        join public.tutorial_listings listings on listings.id = bookings.listing_id
        where bookings.student_user_id = ${user.id}::uuid
          and bookings.status in ('CONFIRMED','COMPLETED')
          and bookings.listing_id = resources.listing_id
      )) then resources.file_url else null end as file_url,
      (resources.access_model = 'FREE' or (resources.access_model='BOOKING_INCLUDED' and exists (
        select 1 from public.tutorial_bookings bookings
        join public.tutorial_listings listings on listings.id = bookings.listing_id
        where bookings.student_user_id = ${user.id}::uuid
          and bookings.status in ('CONFIRMED','COMPLETED')
          and bookings.listing_id = resources.listing_id
      ))) as can_access
    from public.tutorial_resources resources
    left join public.agent_profiles resource_tutor on resource_tutor.id = resources.tutor_profile_id
      and resource_tutor.university_id = resources.university_id and resource_tutor.agent_type = 'TUTOR'
    left join public.profiles tutor_owner on tutor_owner.user_id = resource_tutor.user_id and tutor_owner.deleted_at is null
    where resources.id = ${resourceId}::uuid
      and resources.university_id = ${requireUniversity(user)}::uuid
      and ${resourceTutorVisible}
      and resources.status = 'PUBLISHED' and resources.deleted_at is null
      and resources.is_demo = false
        and resource_tutor.status='ACTIVE'
    limit 1
  `);
  const resource = firstRow(result);
  if (!resource)
    throw new AppError(
      404,
      "NOT_FOUND",
      "That learning resource is unavailable.",
    );
  if(resource.access_model==='PAID' && await materialCommerceReady(context.env)) {
    const owned=firstRow(await database(context.env).execute<{media_object_id:string}>(sql`select media_object_id from app_private.tutorial_material_purchases
      where resource_id=${resource.id}::uuid and student_user_id=${user.id}::uuid and university_id=${user.universityId}::uuid and status='PAID' limit 1`));
    const pricing=await inclusiveListings(context.env,user.universityId,'TUTORIAL',[resource]);
    return context.json({resource:{...pricing.items[0],can_access:!!owned,media_object_id:owned?.media_object_id??resource.media_object_id}});
  }
  return context.json({ resource });
});

studentRoutes.post("/tutorial-bookings", async (context) => {
  requireFeature(
    context.env,
    "TUTORIALS_ENABLED",
    "Tutorial bookings are not enabled in this environment.",
  );
  const user = currentUser(context);
  const parsed = tutorialBookingSchema.safeParse(await jsonBody(context));
  if (!parsed.success)
    throw new AppError(
      400,
      "BAD_REQUEST",
      "The tutorial booking request is invalid.",
    );
  const listing = firstRow(await database(context.env).execute<{
    price_kobo: number;
    tutor_user_id: string | null;
  }>(sql`
    select listings.price_kobo, profiles.user_id as tutor_user_id
    from public.tutorial_listings listings
    left join public.agent_profiles profiles on profiles.id = listings.tutor_profile_id
    where listings.id = ${parsed.data.listingId}::uuid
      and listings.university_id = ${requireUniversity(user)}::uuid
      and listings.deleted_at is null
    limit 1
  `));
  if (!listing) throw new AppError(404, "NOT_FOUND", "That tutorial is unavailable.");
  if (listing.tutor_user_id) {
    await requireUnblocked(context.env, user.id, listing.tutor_user_id);
  }
  if (!featureEnabled(context.env, "PAYMENTS_ENABLED") && Number(listing.price_kobo ?? 0) > 0) {
    throw new AppError(
      409,
      "CONFLICT",
      "Payments are not connected yet. Please try again later.",
    );
  }
  const id = crypto.randomUUID();
  try {
    if(Number(listing.price_kobo)>0 && await pricedTutorialReady(context.env)) {
      const booking=await createPricedTutorial(context.env,user,parsed.data);
      return context.json({id:booking.id,status:booking.status,amountKobo:Number(booking.amount_kobo)},201);
    }
    const result = await database(context.env).execute<{
      id: string;
      amount_kobo: number;
    }>(sql`
      select * from app_private.create_tutorial_booking(
        ${id}::uuid, ${requireUniversity(user)}::uuid, ${parsed.data.listingId}::uuid,
        ${parsed.data.availabilityWindowId}::uuid, ${user.id}::uuid
      )
    `);
    const booking = firstRow(result);
    const amountKobo = Number(booking?.amount_kobo ?? 0);
    return context.json(
      {
        id,
        status: amountKobo === 0 ? "CONFIRMED" : "PENDING_PAYMENT",
        amountKobo,
      },
      201,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if(message.includes('QUOTE_PRICE_CHANGED')||message.includes('QUOTE_REQUEST_CONFLICT'))throw new AppError(409,'CONFLICT','The tutorial changed. Refresh it before booking again.');
    if (message.includes("TUTORIAL_FULL"))
      throw new AppError(409, "CONFLICT", "That tutorial is full.");
    if (message.includes("TUTORIAL_ALREADY_BOOKED"))
      throw new AppError(
        409,
        "CONFLICT",
        "You already have an active booking for that session.",
      );
    if (message.includes("TUTORIAL_WINDOW_UNAVAILABLE"))
      throw new AppError(
        409,
        "CONFLICT",
        "That tutorial time is no longer available.",
      );
    if (message.includes("TUTORIAL_UNAVAILABLE"))
      throw new AppError(404, "NOT_FOUND", "That tutorial is unavailable.");
    throw error;
  }
});

studentRoutes.post("/tutorial-bookings/:id/confirm", async (context) => {
  requireFeature(
    context.env,
    "TUTORIALS_ENABLED",
    "Tutorial bookings are not enabled in this environment.",
  );
  const user = currentUser(context);
  const parsed = completionConfirmationSchema.safeParse(
    await jsonBody(context),
  );
  if (!parsed.success)
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Completion confirmation is required.",
    );
  const result = await database(context.env).execute<{
    id: string;
    tutor_confirmed_at: string | null;
  }>(sql`
    update public.tutorial_bookings bookings set
      student_confirmed_at = coalesce(student_confirmed_at, now()),
      status = case when tutor_confirmed_at is not null then 'COMPLETED' else status end,
      completed_at = case when tutor_confirmed_at is not null then coalesce(completed_at, now()) else completed_at end,
      dispute_deadline = case when tutor_confirmed_at is not null then coalesce(dispute_deadline, now() + interval '48 hours') else dispute_deadline end,
      earnings_state = case when tutor_confirmed_at is not null then 'PENDING' else earnings_state end,
      updated_at = now()
    where bookings.id = ${context.req.param("id")}::uuid and bookings.student_user_id = ${user.id}::uuid
      and bookings.status = 'CONFIRMED'
      and exists (
        select 1 from public.tutorial_availability_windows windows
        where windows.id = bookings.availability_window_id
          and windows.listing_id = bookings.listing_id
          and windows.ends_at <= now()
      )
    returning id, tutor_confirmed_at
  `);
  const booking = firstRow(result);
  if (!booking)
    throw new AppError(409, "CONFLICT", "That booking cannot be confirmed.");
  return context.json({
    status: booking.tutor_confirmed_at ? "COMPLETED" : "AWAITING_TUTOR",
  });
});

studentRoutes.post("/tutorial-bookings/:id/cancel", async (context) => {
  requireFeature(
    context.env,
    "TUTORIALS_ENABLED",
    "Tutorial bookings are not enabled in this environment.",
  );
  const user = currentUser(context);
  const parsed = tutorialCancellationSchema.safeParse(await jsonBody(context));
  if (!parsed.success)
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Add a short reason for cancelling the tutorial.",
    );
  const found = await database(context.env).execute<{
    id: string;
    university_id: string;
    amount_kobo: number;
    status: string;
    scheduled_for: string | null;
    cancellation_cutoff_hours: number;
  }>(sql`
    select bookings.id, bookings.university_id, bookings.amount_kobo, bookings.status,
      bookings.scheduled_for::text, listings.cancellation_cutoff_hours
    from public.tutorial_bookings bookings
    join public.tutorial_listings listings on listings.id = bookings.listing_id
    where bookings.id = ${context.req.param("id")}::uuid
      and bookings.student_user_id = ${user.id}::uuid
      and bookings.status in ('PENDING_PAYMENT','CONFIRMED')
    limit 1
  `);
  const booking = firstRow(found);
  if (!booking)
    throw new AppError(
      409,
      "CONFLICT",
      "That booking can no longer be cancelled.",
    );
  const cutoff = booking.scheduled_for
    ? new Date(booking.scheduled_for).getTime() -
      Number(booking.cancellation_cutoff_hours) * 60 * 60 * 1000
    : Number.POSITIVE_INFINITY;
  if (Date.now() >= cutoff) {
    throw new AppError(
      409,
      "CONFLICT",
      "The cancellation window has closed. Report a problem so support can review it.",
    );
  }

  if (
    Number(booking.amount_kobo) === 0 ||
    booking.status === "PENDING_PAYMENT"
  ) {
    const updated = await database(context.env).execute<{ id: string }>(sql`
      update public.tutorial_bookings set status = 'CANCELLED',
        cancellation_reason = ${parsed.data.reason}, cancelled_at = now(),
        cancelled_by_user_id = ${user.id}::uuid, earnings_state = 'NOT_EARNED', updated_at = now()
      where id = ${booking.id}::uuid and student_user_id = ${user.id}::uuid
        and status = ${booking.status}
      returning id
    `);
    if (!firstRow(updated))
      throw new AppError(
        409,
        "CONFLICT",
        "This booking changed while it was being cancelled.",
      );
    return context.json({ status: "CANCELLED", refundReviewRequired: false });
  }

  const disputeId = crypto.randomUUID();
  const disputed = await database(context.env).execute<{ id: string }>(sql`
    with changed as (
      update public.tutorial_bookings set status = 'DISPUTED',
      cancellation_reason = ${parsed.data.reason}, cancelled_at = now(),
      cancelled_by_user_id = ${user.id}::uuid, earnings_state = 'RESERVED', updated_at = now()
      where id = ${booking.id}::uuid and status = 'CONFIRMED'
      returning id
    ), opened as (
      insert into public.disputes (
        id, university_id, opened_by_user_id, tutorial_booking_id, category, reason
      ) select
        ${disputeId}::uuid, ${booking.university_id}::uuid, ${user.id}::uuid,
        changed.id, 'OTHER', ${`Cancellation request: ${parsed.data.reason}`}
      from changed returning id
    ) select id from opened
  `);
  if (!firstRow(disputed))
    throw new AppError(
      409,
      "CONFLICT",
      "This booking changed while it was being cancelled.",
    );
  return context.json({ status: "DISPUTED", refundReviewRequired: true });
});

studentRoutes.post("/tutorial-reviews", async (context) => {
  if(!phase2SchemaReady(context.env))throw new AppError(503,"FEATURE_DISABLED","Tutorial reviews are unavailable until the account service is ready.");
  const user = currentUser(context);
  const parsed = tutorialReviewSchema.safeParse(await jsonBody(context));
  if (!parsed.success)
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Choose a rating and add a useful review.",
    );
  const bookingResult = await database(context.env).execute<{
    id: string;
    university_id: string;
    listing_id: string;
  }>(sql`
    select id, university_id, listing_id from public.tutorial_bookings
    where id = ${parsed.data.bookingId}::uuid and student_user_id = ${user.id}::uuid
      and university_id=${user.universityId}::uuid
      and status = 'COMPLETED' limit 1
  `);
  const booking = firstRow(bookingResult);
  if (!booking)
    throw new AppError(
      403,
      "FORBIDDEN",
      "Only a student who completed this tutorial can review it.",
    );
  const id = crypto.randomUUID();
  const inserted = await database(context.env).execute<{ id: string }>(sql`
    insert into public.tutorial_reviews (
      id, university_id, booking_id, listing_id, student_user_id, rating, body
    ) values (
      ${id}::uuid, ${booking.university_id}::uuid, ${booking.id}::uuid,
      ${booking.listing_id}::uuid, ${user.id}::uuid, ${parsed.data.rating}, ${parsed.data.body ?? null}
    ) on conflict (booking_id) do nothing returning id
  `);
  if (!firstRow(inserted))
    throw new AppError(409, "CONFLICT", "You already reviewed this tutorial.");
  return context.json({ id, status: "PUBLISHED" }, 201);
});

studentRoutes.get('/delivery-places', async c => {
  const universityId = requireUniversity(currentUser(c));
  const cursorInput = c.req.query('cursor');
  const cursor = cursorInput ? id(cursorInput) : null;
  const result = await database(c.env).execute<{ id: string }>(sql`
    select p.id,p.name,p.campus_id,c.name as campus_name,p.search_aliases,
      (c.id is not null and ((p.latitude is not null and p.longitude is not null) or exists(select 1 from public.campus_entrances e where e.place_id=p.id and e.institution_id=p.university_id and e.preferred and e.verified_at is not null and e.geom is not null))) as has_map_point,
      (select z.id from public.delivery_zones z where z.university_id=p.university_id and z.active
        and (to_jsonb(z)->>'campus_id'=p.campus_id::text or to_jsonb(z)->>'campus_id' is null) order by (to_jsonb(z)->>'campus_id'=p.campus_id::text) desc nulls last,z.created_at,z.id limit 1) as delivery_zone_id
    from public.campus_places p
    left join public.institution_campuses c on c.id=p.campus_id and c.institution_id=p.university_id
    where p.university_id=${universityId}::uuid and p.status='PUBLISHED'
      and (p.campus_id is null or c.status='PUBLISHED')
      and (${cursor}::uuid is null or p.id>${cursor}::uuid)
    order by p.id limit 201
  `);
  const places = result.rows.slice(0, 200);
  return c.json({ places, nextCursor: result.rows.length > 200 ? places.at(-1)!.id : null });
});

studentRoutes.get('/pickup-hubs',async c=>{const user=currentUser(c);return c.json({hubs:(await database(c.env).execute(sql`select name from public.commerce_pickup_hubs where university_id=${user.universityId}::uuid order by position`)).rows});});

studentRoutes.get("/store", async (context) => {
  const user = currentUser(context), universityId = requireUniversity(user);
  const category = context.req.query("category")?.trim();
  const query = context.req.query("q")?.trim();
  const paging = cataloguePage(context.req.query('page'), 24);
  const browseShops = context.req.query("view") === "shops";
  const vendor = context.req.query("vendor");
  if (vendor !== undefined && !z.string().uuid().safeParse(vendor).success)
    throw new AppError(400, "BAD_REQUEST", "Choose a valid shop.");
  const rawIds = context.req.query('includeIds');
  const checkedIds = z.array(z.string().uuid()).max(52).safeParse(rawIds ? rawIds.split(',') : []);
  if (!checkedIds.success) throw new AppError(400, 'BAD_REQUEST', 'Reopen your cart and try again.');
  const includedIds = [...new Set(checkedIds.data)];
  if (!featureEnabled(context.env, "STORE_ENABLED")) {
    if (!storeDemoEnabled(context.env)) requireFeature(context.env, "STORE_ENABLED", "The campus store is not enabled in this environment.");
    const demo = demoStoreCatalogue({ category, query });
    const matching = demo.products.filter(p => !vendor || p.vendor_profile_id === vendor);
    const shops = demo.sellers.flatMap(seller => {
      const offers = matching.filter(p => p.vendor_profile_id === seller.id);
      return offers.length ? [{ ...offers[0], id: seller.id, vendor_description: seller.description,
        preview_products: offers.slice(0, 2), product_count: offers.length }] : [];
    });
    const rows = browseShops ? shops : matching;
    return context.json({ ...demo,
      products: browseShops ? [] : paging.enabled ? rows.slice(paging.offset, paging.offset + paging.pageSize) : rows,
      ...(browseShops ? { shops } : {}),
      includedProducts: demoStoreCatalogue().products.filter(p => includedIds.includes(p.id)),
      categories: [...new Set(demoStoreCatalogue().products.filter(p => !vendor || p.vendor_profile_id === vendor).map(p => p.category))],
      ...(paging.enabled ? { pagination: cataloguePageInfo(paging, rows.length) } : {}),
      catalogueMode: "DEMO" as const, checkoutEnabled: false, deliveryZones: [],
    });
  }
  const search = query ? `%${query.replace(/[\\%_]/g, '\\$&')}%` : null;
  const sellerVisible = unblockedAuthor(user.id, sql`profiles.user_id`);
  const productReviewerVisible = unblockedAuthor(user.id, sql`product_reviews.buyer_user_id`);
  const productJoins = sql`from public.vendor_products products
      join public.agent_profiles profiles
        on profiles.id = products.vendor_profile_id
        and profiles.university_id = products.university_id
        and profiles.agent_type = 'VENDOR'
        and profiles.status = 'ACTIVE'
      join public.vendor_storefronts storefronts
        on storefronts.vendor_profile_id = products.vendor_profile_id
        and storefronts.university_id = products.university_id
        and storefronts.status = 'APPROVED'
      join public.product_categories categories
        on categories.id = products.category_id
        and categories.university_id = products.university_id
        and categories.status = 'APPROVED'`;
  const productScope = sql`products.university_id = ${requireUniversity(user)}::uuid and products.status = 'PUBLISHED'
        and products.stock_quantity > 0
        and ${sellerVisible}`;
  // Include IDs are resolved against the same eligibility rules but separately
  // from the current shop, so an existing basket survives browsing elsewhere.
  const shopScope = sql`${productScope} and (${vendor ?? null}::uuid is null or products.vendor_profile_id = ${vendor ?? null}::uuid)`;
  // Project only the public fields used by the business profile. Keep the
  // approved order pickup separate from the seller's public location text.
  const brandName = sql`coalesce(nullif(trim(to_jsonb(profiles)->'public_details'->>'displayName'),''), storefronts.display_name, profiles.display_name)`;
  const brandFields = sql`${brandName} as vendor_name,
      coalesce(to_jsonb(profiles)->'public_details'->>'biography', nullif(trim(storefronts.description),''), profiles.biography) as vendor_description,
      profiles.verified_at is not null as vendor_verified,
      coalesce(nullif(trim(to_jsonb(profiles)->'public_details'->>'profileImageUrl'),''), owner.profile_image_url) as vendor_avatar,
      coalesce(nullif(trim(to_jsonb(profiles)->'public_details'->>'coverImageUrl'),''), to_jsonb(owner)->>'cover_image_url') as vendor_cover,
      coalesce(nullif(trim(to_jsonb(profiles)->'public_details'->>'pickupLocation'),''), storefronts.pickup_location) as vendor_location,
      to_jsonb(profiles)->'public_details'->'categories' as vendor_categories,
      owner.username as vendor_username`;
  const brandOwner = sql`left join public.profiles owner on owner.user_id=profiles.user_id
      and owner.university_id=profiles.university_id and owner.deleted_at is null`;
  const productFilters = sql`true and (${category ?? null}::text is null or categories.name = ${category ?? null})
        and (${search}::text is null or products.name ilike ${search} or products.description ilike ${search} or categories.name ilike ${search} or ${brandName} ilike ${search})`;
  const productDetail = sql`select products.id, products.vendor_profile_id, products.name, products.description,
        categories.name as category, products.price_kobo, products.stock_quantity, products.image_url, coalesce(to_jsonb(products)->'image_urls','[]'::jsonb) as image_urls,profiles.user_id as vendor_user_id,
        products.preparation_minutes, ${brandFields},
        storefronts.pickup_location,coalesce(to_jsonb(storefronts)->'pickup_locations','[]'::jsonb) as pickup_locations,
        coalesce((to_jsonb(storefronts)->>'pickup_enabled')::boolean,false) as pickup_enabled,
        coalesce((to_jsonb(storefronts)->>'self_delivery_enabled')::boolean,false) as self_delivery_enabled,
        coalesce(reviews.rating, 0) as rating, coalesce(reviews.review_count, 0)::int as review_count ${productJoins} ${brandOwner} left join lateral (
        select avg(product_reviews.rating)::numeric(3,2) as rating, count(*)::int as review_count
        from public.product_reviews product_reviews
        where product_reviews.product_id = products.id and product_reviews.status = 'PUBLISHED'
          and ${productReviewerVisible}
      ) reviews on true where ${productScope}`;
  if (browseShops) {
    // Rank inside a vendor before paging. No paid quote, review or routing
    // lookups are needed to draw a pair of product photos.
    const firstShelf = paging.offset===0 && !query && !category;
    const [shops, summary, included, brands] = await Promise.all([
      database(context.env).execute(sql`
        with ranked as (
          select products.vendor_profile_id, products.id, products.name, categories.name as category,
            products.image_url, products.stock_quantity, products.updated_at,
            row_number() over (partition by products.vendor_profile_id order by
              (nullif(products.image_url, '') is not null) desc, products.updated_at desc, products.id desc) as position,
            count(*) over (partition by products.vendor_profile_id)::int as product_count,
            max(products.updated_at) over (partition by products.vendor_profile_id) as last_update
          ${productJoins} where ${shopScope} and ${productFilters}
        ), page as (
          select vendor_profile_id, product_count, last_update,
            jsonb_agg(jsonb_build_object('id', id, 'name', name, 'image_url', image_url,
              'category', category, 'stock_quantity', stock_quantity) order by position) as preview_products
          from ranked where position <= 2 group by vendor_profile_id, product_count, last_update
          order by last_update desc, vendor_profile_id limit 24 offset ${paging.offset}
        )
        select page.vendor_profile_id as id, page.vendor_profile_id, page.product_count, page.preview_products,
          ${brandFields}
        from page join public.agent_profiles profiles on profiles.id=page.vendor_profile_id
        join public.vendor_storefronts storefronts on storefronts.vendor_profile_id=profiles.id and storefronts.university_id=profiles.university_id
        ${brandOwner}
        order by page.last_update desc, page.vendor_profile_id`),
      database(context.env).execute<{total:number; categories:string[]}>(sql`
        select count(distinct products.vendor_profile_id) filter (where ${productFilters})::int as total,
          array_agg(distinct categories.name order by categories.name) as categories
        ${productJoins} where ${shopScope}`),
      includedIds.length ? database(context.env).execute(sql`${productDetail} and products.id in (${sql.join(includedIds.map(value => sql`${value}::uuid`), sql`, `)})`) : Promise.resolve({ rows: [] }),
      // One authenticated response and one cache boundary for brands and shops.
      // A missing promotion table during rollout must not hide the catalogue.
      firstShelf ? publicBrandList(context.env,user).catch(()=>[]) : Promise.resolve([]),
    ]);
    const cart = included.rows.length ? (await inclusiveListings(context.env, universityId, 'STORE', included.rows)).items : [];
    return context.json({
      brands, shops: shops.rows, products: [], includedProducts: cart, categories: summary.rows[0]?.categories ?? [],
      pagination: cataloguePageInfo(paging, Number(summary.rows[0]?.total ?? 0)),
      catalogueMode: 'LIVE', deliveryZones: [],
    });
  }
  const [products, zones, summary, included] = await Promise.all([
    // The page is chosen first. Ratings and shop details are read for these products only.
    database(context.env).execute(sql`with page as materialized(select products.id ${productJoins} where ${shopScope} and ${productFilters}
        order by products.updated_at desc, products.id desc limit ${paging.enabled ? 24 : 200} offset ${paging.enabled ? paging.offset : 0})
      ${productDetail} and products.id in (select page.id from page) order by products.updated_at desc, products.id desc`),
    database(context.env).execute(sql`select id, name, base_fee_kobo, operating_hours, max_package_weight_grams,
        max_package_dimension_cm, earning_formula_version
      from public.delivery_zones
      where university_id = ${requireUniversity(user)}::uuid and active = true order by base_fee_kobo, name`),
    paging.enabled ? database(context.env).execute<{total:number;categories:string[]}>(sql`
      select count(*) filter (where ${productFilters})::int as total,
        coalesce(array_agg(distinct categories.name order by categories.name),array[]::text[]) as categories
      ${productJoins} where ${shopScope}`) : Promise.resolve({ rows: [] }),
    includedIds.length ? database(context.env).execute(sql`${productDetail} and products.id in (${sql.join(includedIds.map(value => sql`${value}::uuid`), sql`, `)})`) : Promise.resolve({ rows: [] }),
  ]);
  const all = [...products.rows, ...included.rows];
  const [inclusive, pickupAvailability] = await Promise.all([
    inclusiveListings(context.env, user.universityId, 'STORE', all),
    riderPickupAvailability(context.env, universityId, [...new Set(all.map(product => String(product.vendor_profile_id)))])
  ]);
  const deliveryRule = await setting(context.env, "delivery_fee");
  const priced = inclusive.items.map(product => ({ ...product, rider_pickup_ready: pickupAvailability.get(String(product.vendor_profile_id)) === true }));
  return context.json({
    products: priced.slice(0, products.rows.length), includedProducts: priced.slice(products.rows.length),
    ...(paging.enabled ? { categories: summary.rows[0]?.categories ?? [], pagination: cataloguePageInfo(paging, Number(summary.rows[0]?.total ?? 0)) } : {}),
    sellers: [], catalogueMode: "LIVE" as const,
    checkoutEnabled: !!inclusive.policy && featureEnabled(context.env, 'PAYMENTS_ENABLED'), inclusivePricing: !!inclusive.policy,
    riderDeliveryEnabled: featureEnabled(context.env, "LOGISTICS_ENABLED"),
    // The fee depends on distance and quantity, so an older app shows "Review for price".
    riderDeliveryKobo: null, riderDeliveryRange: { fromKobo: deliveryRule.minimumKobo, toKobo: deliveryRule.maximumKobo },
    deliveryZones: await inclusiveStoreReady(context.env) ? (await database(context.env).execute<{id:string;name:string;route_distance_metres:number}>(sql`
      select id,name,route_distance_metres from public.delivery_zones where university_id=${user.universityId}::uuid and active
    `)).rows.map(zone => ({ ...zone, base_fee_kobo: deliveryRule.minimumKobo, distance_basis: 'QUOTE_REQUIRED' })) : zones.rows,
  });
});

const checkoutFieldLabels = {
  recipientName: 'Recipient name', recipientPhoneE164: 'Recipient phone',
  deliveryLocation: 'Delivery address', deliveryZoneId: 'Delivery zone',
  deliveryPlaceId: 'Delivery point', deliveryNote: 'Delivery note',
  deliveryPaymentMethod: 'Payment method',
};
function requireInAppCheckout(data: { deliveryPaymentMethod: string }) {
  if (data.deliveryPaymentMethod !== 'IN_APP') {
    const message = 'Pay for items and delivery in the app.';
    throw new AppError(400, 'BAD_REQUEST', message, { fields: { deliveryPaymentMethod: [message] } });
  }
}
studentRoutes.post('/order-quotes',async context=>{
  requireFeature(context.env,'STORE_ENABLED','Store checkout is not available yet.');
  requireFeature(context.env,'PAYMENTS_ENABLED','Store payments are not available yet.');
  const data=await validatedInput(context,storeQuoteSchema,checkoutFieldLabels);
  requireInAppCheckout(data);
  return context.json({quote:await prepareStoreQuote(context.env,currentUser(context),data)},201);
});

studentRoutes.post("/orders", async (context) => {
  requireFeature(
    context.env,
    "STORE_ENABLED",
    "Store orders are not enabled in this environment.",
  );
  const user = currentUser(context);
  const parsed = { data: await validatedInput(context,storeOrderSchema,checkoutFieldLabels) };
  requireInAppCheckout(parsed.data);
  if (
    new Set(parsed.data.items.map((item) => item.productId)).size !==
    parsed.data.items.length
  ) {
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Each product may appear only once in an order.",
    );
  }
  const universityId = requireUniversity(user);
  await requireSingleStore(context.env, universityId, parsed.data);
  const fulfilmentReady = await fulfilmentSchemaReady(context.env);
  if (!fulfilmentReady && parsed.data.fulfilmentMode !== "RIDER") {
    throw new AppError(503,"FEATURE_DISABLED","Pickup and vendor delivery are awaiting the scheduled database update.");
  }
  if (parsed.data.fulfilmentMode === "RIDER") {
    requireFeature(context.env,"LOGISTICS_ENABLED","Rider delivery is not available yet. Choose store pickup if offered.");
  }
  const vendor = firstRow(await database(context.env).execute<{user_id:string}>(sql`
    select profiles.user_id
    from public.agent_profiles profiles
    where profiles.id=${parsed.data.vendorProfileId}::uuid
      and profiles.university_id=${universityId}::uuid
      and profiles.agent_type='VENDOR'
      and profiles.status='ACTIVE'
    limit 1
  `));
  if (vendor?.user_id) {
    await requireUnblocked(context.env, user.id, vendor.user_id);
  }
  const inclusiveReady=await inclusiveStoreReady(context.env);
  if(inclusiveReady && !parsed.data.quoteId)throw new AppError(409,'CONFLICT','Review the exact checkout total before creating this order.');
  if(inclusiveReady){
    const {quoteId,...details}=parsed.data;
    const matching=firstRow(await database(context.env).execute<{matching:boolean}>(sql`select (request_payload-'requestId'-'quoteId'=${JSON.stringify(details)}::jsonb or (${details.deliveryZoneId == null} and request_payload-'requestId'-'quoteId'-'deliveryZoneId'=${JSON.stringify(details)}::jsonb-'deliveryZoneId')) as matching
      from app_private.store_checkout_quotes where id=${quoteId}::uuid and buyer_user_id=${user.id}::uuid and university_id=${universityId}::uuid`));
    if(!matching?.matching)throw new AppError(409,'CONFLICT','Your checkout details changed. Review a fresh total before creating the order.');
  }
  const orderId = inclusiveReady?parsed.data.quoteId!:crypto.randomUUID();
  const [pickup, delivery] = await Promise.all([
    deriveHandoffCode(context.env, orderId, "pickup"),
    deriveHandoffCode(context.env, orderId, "delivery"),
  ]);
  try {
    const result = await database(context.env).execute<{
      id: string;
      subtotal_kobo: number;
      delivery_fee_kobo: number;
      total_kobo: number;
      status?:string;payable_kobo?:number;cash_due_kobo?:number;
    }>(inclusiveReady?sql`select * from app_private.create_priced_store_order(${orderId}::uuid,${user.id}::uuid,${universityId}::uuid,${pickup.hash},${delivery.hash})`:fulfilmentReady ? sql`
      select * from app_private.create_store_order_v3(
        ${orderId}::uuid, ${universityId}::uuid, ${user.id}::uuid,
        ${parsed.data.vendorProfileId}::uuid, ${parsed.data.fulfilmentMode}, ${parsed.data.deliveryZoneId ?? null}::uuid,
        ${parsed.data.recipientName}, ${parsed.data.recipientPhoneE164},
        ${parsed.data.deliveryLocation ?? null}, ${parsed.data.deliveryLandmark ?? null},
        ${parsed.data.deliveryLatitude ?? null}, ${parsed.data.deliveryLongitude ?? null},
        ${parsed.data.deliveryNote ?? null},
        ${JSON.stringify(parsed.data.items.map((item) => ({ product_id: item.productId, quantity: item.quantity })))}::jsonb,
        ${pickup.hash}, ${delivery.hash}
      )
    ` : sql`
      select * from app_private.create_store_order_v2(
        ${orderId}::uuid, ${universityId}::uuid, ${user.id}::uuid,
        ${parsed.data.vendorProfileId}::uuid, ${parsed.data.deliveryZoneId ?? null}::uuid,
        ${parsed.data.recipientName}, ${parsed.data.recipientPhoneE164},
        ${parsed.data.deliveryLocation ?? null}, ${parsed.data.deliveryLandmark ?? null},
        ${parsed.data.deliveryLatitude ?? null}, ${parsed.data.deliveryLongitude ?? null},
        ${parsed.data.deliveryNote ?? null},
        ${JSON.stringify(parsed.data.items.map((item) => ({ product_id: item.productId, quantity: item.quantity })))}::jsonb,
        ${pickup.hash}, ${delivery.hash}
      )
    `);
    const order = firstRow(result);
    return context.json(
      {
        id: orderId,
        status: order?.status??"PENDING_PAYMENT",
        subtotalKobo: Number(order?.subtotal_kobo ?? 0),
        deliveryFeeKobo: Number(order?.delivery_fee_kobo ?? 0),
        totalKobo: Number(order?.total_kobo ?? 0),
        payableKobo:Number(order?.payable_kobo??order?.total_kobo??0),cashDueKobo:Number(order?.cash_due_kobo??0),
      },
      201,
    );
  } catch (error) {
    let message="",cause=error;for(let n=0;n<5&&cause instanceof Error;n++){message+=cause.message;cause=cause.cause;}
    if(message.includes('PRICE_QUOTE')||message.includes('PRODUCT_PRICE_CHANGED'))throw new AppError(409,'CONFLICT','Your quote expired or an item price changed. Review a fresh checkout total.');
    if (message.includes("PRODUCT_UNAVAILABLE_OR_STOCK_LOW"))
      throw new AppError(
        409,
        "CONFLICT",
        "A product is unavailable or there is not enough stock.",
      );
    if (message.includes("DELIVERY_ZONE_UNAVAILABLE"))
      throw new AppError(400, "BAD_REQUEST", "Choose an active delivery zone.");
    if (message.includes("FULFILMENT_MODE_UNAVAILABLE"))
      throw new AppError(409,"CONFLICT","That store no longer offers this delivery option. Refresh and choose another option.");
    if (message.includes("BUYER_TENANT_MISMATCH")) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Your student profile does not belong to this order's university.",
      );
    }
    if (message.includes("VENDOR_STOREFRONT_UNAVAILABLE")) {
      throw new AppError(
        409,
        "CONFLICT",
        "This vendor is not currently approved to receive store orders.",
      );
    }
    throw error;
  }
});

// Ready orders still awaiting a rider use a separate vendor pickup code.
// Only issue the buyer's code once the recipient can confirm handoff.
function buyerCanConfirm(mode: unknown, status: unknown) {
  return mode === "PICKUP"
    ? status === "READY"
    : (mode === "VENDOR_DELIVERY" || mode === "RIDER") && status === "IN_DELIVERY";
}

// This is deliberately a separate buyer-only projection. The marketplace
// header needs a number, never the address, handoff secret or tutorial history.
studentRoutes.get("/orders", async (context) => {
  if (!phase3SchemaReady(context.env)) {
    throw new AppError(503, "FEATURE_DISABLED", "Order tracking is temporarily unavailable.");
  }
  const buyer = currentUser(context);
  const campus = requireUniversity(buyer);
  const owned = sql`
    o.buyer_user_id = ${buyer.id}::uuid and o.university_id = ${campus}::uuid
    and o.status in ('PENDING_PAYMENT','PAID','ACCEPTED','READY','IN_DELIVERY')
  `;
  context.header("Cache-Control", "private, no-store");
  const db = database(context.env);
  if (context.req.query("summary") === "1") {
    const row = firstRow(await db.execute<{ count:number }>(
      sql`select count(*)::int as count from public.orders o where ${owned}`
    ));
    return context.json({ count: row?.count ?? 0 });
  }
  const page = Number(context.req.query("page") ?? "1");
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000) {
    throw new AppError(400, "BAD_REQUEST", "Choose a valid page.");
  }
  const rows = await db.execute(sql`
    select o.id, o.status, o.total_kobo, o.created_at, o.updated_at,
      coalesce(to_jsonb(o)->>'fulfilment_mode','RIDER') as fulfilment_mode,
      vendor.display_name as vendor_name
    from public.orders o
    join public.agent_profiles vendor on vendor.id=o.vendor_profile_id and vendor.university_id=o.university_id
    where ${owned}
    order by (o.status = 'PENDING_PAYMENT') asc, o.created_at desc, o.id desc
    limit 21 offset ${(page - 1) * 20}
  `);
  return context.json({ orders: rows.rows.slice(0,20), hasMore: rows.rows.length > 20 });
});

studentRoutes.get("/orders/:id", async (context) => {
  context.header("Cache-Control", "private, no-store");
  if (!phase3SchemaReady(context.env)) {
    throw new AppError(
      503,
      "FEATURE_DISABLED",
      "Order details are temporarily unavailable. Please try again shortly.",
    );
  }
  const user = currentUser(context);
  const result = await database(context.env).execute<{
    id: string;
    status: string;
    university_id: string;
    fulfilment_mode: string;
  }>(sql`
    select orders.id, orders.status, orders.university_id,
      orders.subtotal_kobo, orders.delivery_fee_kobo, orders.total_kobo,
      coalesce(to_jsonb(orders)->>'fulfilment_mode','RIDER') as fulfilment_mode,
      orders.delivery_note, orders.pricing_formula_version,
      orders.created_at, orders.updated_at, profiles.display_name as vendor_name,
      zones.name as zone_name,
      snapshots.recipient_name, snapshots.recipient_phone_e164,
      snapshots.delivery_location, snapshots.delivery_landmark,
      snapshots.latitude, snapshots.longitude
      ,to_jsonb(snapshots)->>'pickup_location' as pickup_location,
      to_jsonb(snapshots)->>'pickup_instructions' as pickup_instructions
    from public.orders orders
    join public.agent_profiles profiles on profiles.id = orders.vendor_profile_id
    left join public.delivery_zones zones on zones.id = orders.delivery_zone_id
    left join public.order_delivery_snapshots snapshots on snapshots.order_id = orders.id
    where orders.id = ${id(context.req.param("id"))}::uuid
      and orders.buyer_user_id = ${user.id}::uuid
      and orders.university_id = ${user.universityId}::uuid
    limit 1
  `);
  const order = firstRow(result);
  if (!order)
    throw new AppError(404, "NOT_FOUND", "That store order does not exist.");
  const [items, timeline, reviews] = await Promise.all([
    database(context.env).execute(sql`
      select items.product_id, items.quantity, items.unit_price_kobo,
        products.name, products.image_url,(select display_name from public.agent_profiles where id=products.vendor_profile_id) as vendor_name
      from public.order_items items
      join public.vendor_products products on products.id = items.product_id
      where items.order_id = ${order.id}::uuid order by items.created_at, items.id
    `),
    database(context.env).execute(sql`
      select previous_status, status, source, note, metadata, occurred_at
      from public.order_status_events
      where order_id = ${order.id}::uuid order by occurred_at, id
    `),
    database(context.env).execute(sql`
      select id, product_id, rating, body, status, created_at
      from public.product_reviews
      where order_id = ${order.id}::uuid and buyer_user_id = ${user.id}::uuid
      order by created_at, id
    `),
  ]);
  const deliveryCode = buyerCanConfirm(order.fulfilment_mode, order.status)
    ? (await deriveHandoffCode(context.env, order.id, "delivery")).code
    : undefined;
  return context.json({
    order: {
      ...order,
      ...(deliveryCode ? { delivery_code: deliveryCode } : {}),
    },
    items: items.rows,
    timeline: timeline.rows,
    reviews: reviews.rows,
  });
});

studentRoutes.post("/product-reviews", async (context) => {
  if (!phase3SchemaReady(context.env)) {
    throw new AppError(
      503,
      "FEATURE_DISABLED",
      "Product reviews are temporarily unavailable. Please try again shortly.",
    );
  }
  const user = currentUser(context);
  const parsed = productReviewSchema.safeParse(await jsonBody(context));
  if (!parsed.success)
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Choose a rating and add a useful review.",
    );
  const reviewId = crypto.randomUUID();
  const purchase = firstRow(await database(context.env).execute(sql`
    select o.id from public.orders o join public.order_items i on i.order_id=o.id
    where o.id=${parsed.data.orderId}::uuid and o.buyer_user_id=${user.id}::uuid
      and o.university_id=${user.universityId}::uuid and o.status='DELIVERED'
      and i.product_id=${parsed.data.productId}::uuid
  `));
  if (!purchase) throw new AppError(403,"FORBIDDEN","Only the buyer of a completed product purchase can review it.");
  try {
    await database(context.env).execute(sql`
      select * from app_private.create_product_review(
        ${reviewId}::uuid, ${parsed.data.orderId}::uuid, ${parsed.data.productId}::uuid,
        ${user.id}::uuid, ${parsed.data.rating}::numeric, ${parsed.data.body ?? null}
      )
    `);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("VERIFIED_PURCHASE_REQUIRED")) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Only the buyer of a delivered product can review it.",
      );
    }
    if (message.includes("PRODUCT_ALREADY_REVIEWED")) {
      throw new AppError(409, "CONFLICT", "You already reviewed this product.");
    }
    throw error;
  }
  return context.json({ id:reviewId, status: "PUBLISHED" }, 201);
});

studentRoutes.get("/purchases", async (context) => {
  context.header("Cache-Control", "private, no-store");
  const user = currentUser(context);
  const bookingRecords = phase2SchemaReady(context.env)
    ? database(context.env).execute(sql`
        select bookings.id, bookings.status, bookings.amount_kobo, bookings.scheduled_for,
          windows.ends_at as completion_available_at,
          bookings.created_at, listings.title, listings.course_code,
          coalesce(profiles.display_name, listings.publisher_name, 'KampusOne tutor') as tutor_name,
          reviews.id as review_id, reviews.rating as review_rating
        from public.tutorial_bookings bookings
        join public.tutorial_listings listings on listings.id = bookings.listing_id
        left join public.agent_profiles profiles on profiles.id = listings.tutor_profile_id
        left join public.tutorial_reviews reviews on reviews.booking_id = bookings.id
        left join public.tutorial_availability_windows windows
          on windows.id = bookings.availability_window_id and windows.listing_id = bookings.listing_id
        where bookings.student_user_id = ${user.id}::uuid
          and listings.is_demo = false
        order by bookings.created_at desc limit 100
      `)
    : database(context.env).execute(sql`
        select bookings.id, bookings.status, bookings.amount_kobo, bookings.scheduled_for,
          windows.ends_at as completion_available_at,
          bookings.created_at, listings.title, listings.course_code,
          profiles.display_name as tutor_name,
          null::uuid as review_id, null::smallint as review_rating
        from public.tutorial_bookings bookings
        join public.tutorial_listings listings on listings.id = bookings.listing_id
        join public.agent_profiles profiles on profiles.id = listings.tutor_profile_id
        left join public.tutorial_availability_windows windows
          on windows.id = bookings.availability_window_id and windows.listing_id = bookings.listing_id
        where bookings.student_user_id = ${user.id}::uuid
          and listings.is_demo = false
        order by bookings.created_at desc limit 100
      `);
  const [bookings, orders] = await Promise.all([
    bookingRecords,
    database(context.env).execute(sql`
      select orders.id, orders.status, orders.subtotal_kobo, orders.delivery_fee_kobo,
        coalesce(to_jsonb(orders)->>'fulfilment_mode','RIDER') as fulfilment_mode,
        orders.total_kobo, orders.created_at, profiles.display_name as vendor_name
      from public.orders orders join public.agent_profiles profiles on profiles.id = orders.vendor_profile_id
      where orders.buyer_user_id = ${user.id}::uuid
        and orders.university_id=${user.universityId}::uuid
      order by orders.created_at desc limit 100
    `),
  ]);
  const ordersWithCodes = await Promise.all(
    orders.rows.map(async (order) => ({
      ...order,
      ...(buyerCanConfirm(order.fulfilment_mode, order.status)
        ? {
            delivery_code: (
              await deriveHandoffCode(context.env, String(order.id), "delivery")
            ).code,
          }
        : {}),
    })),
  );
  return context.json({
    tutorialBookings: bookings.rows,
    orders: ordersWithCodes,
  });
});

studentRoutes.post("/disputes", async (context) => {
  const user = currentUser(context);
  const parsed = disputeSchema.safeParse(await jsonBody(context));
  if (!parsed.success)
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Check the dispute details and try again.",
    );
  const isBooking = parsed.data.resourceType === "TUTORIAL_BOOKING";
  const resource = isBooking
    ? await database(context.env).execute<{
        id: string;
        university_id: string;
      }>(sql`
        select id, university_id from public.tutorial_bookings where id = ${parsed.data.resourceId}::uuid
          and student_user_id = ${user.id}::uuid and status in ('CONFIRMED','COMPLETED') limit 1
      `)
    : await database(context.env).execute<{
        id: string;
        university_id: string;
      }>(sql`
        select id, university_id from public.orders where id = ${parsed.data.resourceId}::uuid
          and buyer_user_id = ${user.id}::uuid and status in ('PAID','ACCEPTED','READY','IN_DELIVERY','DELIVERED') limit 1
      `);
  const item = firstRow(resource);
  if (!item)
    throw new AppError(404, "NOT_FOUND", "That purchase cannot be disputed.");
  const id = crypto.randomUUID();
  const client = sqlClient(context.env);
  await client.transaction([
    client`insert into public.disputes (id, university_id, opened_by_user_id, tutorial_booking_id, order_id, category, reason)
      values (${id}::uuid, ${item.university_id}::uuid, ${user.id}::uuid,
        ${isBooking ? item.id : null}::uuid, ${isBooking ? null : item.id}::uuid, ${parsed.data.category}, ${parsed.data.reason})`,
    ...(isBooking
      ? [
          client`update public.tutorial_bookings set status = 'DISPUTED', earnings_state = 'RESERVED', updated_at = now() where id = ${item.id}::uuid`,
        ]
      : [
          client`update public.orders set status = 'DISPUTED', earnings_state = 'RESERVED', updated_at = now() where id = ${item.id}::uuid`,
        ]),
  ]);
  return context.json({ id, status: "OPEN" }, 201);
});
