import { Hono, type Context } from "hono";
import { sql, type SQL } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { calendarCoverage } from "../lib/calendar-coverage";
import { database, firstRow } from "../lib/database";
import { adminAccess, resolveAdminScope, type AdminUser } from "../lib/admin-access";
import { AppError } from "../lib/errors";
import { id, input } from "../lib/input";
import { recordAudit } from "../lib/audit";
import { lagosDay } from "../lib/admin-reporting";
import { extractAIPdf } from "../lib/ai-document";
import { googleAnalyticsLifetimeTotals } from "../lib/google-analytics-reporting";
import { MILESTONE_LADDERS, milestoneProgress, newlyReached, type MilestoneMetric } from "../lib/milestone-ladder";
import {
  OFFICIAL_CALENDAR_OCR_FIXTURE,
  calendarItemIssues,
  draftReadiness,
  normalizeDraftItems,
  parseOfficialCalendarText,
  type CalendarDraftItem,
} from "../lib/official-calendar-parse";
import { currentUser } from "../middleware/auth";
import type { Bindings, Variables } from "../types";

export const adminV2Routes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
type V2Context = Context<{ Bindings: Bindings; Variables: Variables }>;

async function v2Readiness(env: Bindings) {
  return firstRow(await database(env).execute<{ calendar: boolean; support: boolean; milestones: boolean; waitlist: boolean; downloads: boolean }>(sql`
    select to_regclass('public.official_calendar_versions') is not null as calendar,
      to_regclass('public.support_request_messages') is not null as support,
      to_regclass('app_private.admin_milestones_reached') is not null as milestones,
      to_regclass('app_private.website_waitlist') is not null as waitlist,
      to_regclass('app_private.android_download_events') is not null as downloads
  `)) ?? { calendar: false, support: false, milestones: false, waitlist: false, downloads: false };
}

/** Resolve the scope for one permission, or null when the operator lacks it (the item is then hidden). */
async function scopeFor(c: V2Context, permission: string): Promise<{ scope: string | null } | null> {
  try {
    return { scope: await resolveAdminScope(c.env, currentUser(c) as AdminUser, c.req.query("universityId"), permission) };
  } catch (error) {
    if (error instanceof AppError && error.status === 403) return null;
    throw error;
  }
}

type AttentionItem = {
  key: string;
  label: string;
  detail: string;
  count: number | null;
  state: "ready" | "not_connected";
  severity: "critical" | "attention" | "clear" | "unknown";
  href: string | null;
  breakdown?: { label: string; value: number }[];
};

// ---------------------------------------------------------------------------
// Overview: what needs the team's attention today. Every count is real or
// explicitly marked not connected; nothing is estimated.
// ---------------------------------------------------------------------------
adminV2Routes.get("/attention", async (c) => {
  // Every part looks something up on its own, so they all start together.
  const db = database(c.env), ready = await v2Readiness(c.env);
  const parts: (() => Promise<AttentionItem[]>)[] = [async () => {
    const items: AttentionItem[] = [];
  const support = await scopeFor(c, "support.view");
  if (support) {
    const row = firstRow(await db.execute<{ waiting: number; overdue: number; unassigned: number }>(ready.support ? sql`
      select count(*) filter (where awaiting = 'STAFF' and status <> 'RESOLVED')::int waiting,
        count(*) filter (where awaiting = 'STAFF' and status <> 'RESOLVED' and coalesce(last_message_at, created_at) < now() - interval '24 hours')::int overdue,
        count(*) filter (where status <> 'RESOLVED' and assigned_to is null)::int unassigned
      from public.support_requests where (${support.scope}::uuid is null or institution_id = ${support.scope}::uuid)
    ` : sql`
      select count(*) filter (where status <> 'RESOLVED' and reply is null)::int waiting,
        count(*) filter (where status <> 'RESOLVED' and reply is null and created_at < now() - interval '24 hours')::int overdue,
        0 unassigned
      from public.support_requests where (${support.scope}::uuid is null or institution_id = ${support.scope}::uuid)
    `));
    const waiting = Number(row?.waiting ?? 0), overdue = Number(row?.overdue ?? 0);
    items.push({ key: "support", label: "Tickets waiting for a reply", detail: overdue ? `${overdue} waiting more than 24 hours` : waiting ? "All within 24 hours" : "Inbox is clear", count: waiting, state: "ready", severity: overdue ? "critical" : waiting ? "attention" : "clear", href: "/admin/support", breakdown: [{ label: "Over 24 hours", value: overdue }, { label: "Unassigned", value: Number(row?.unassigned ?? 0) }] });
  }
    return items;
  }, async () => {
    const items: AttentionItem[] = [];
  const calendar = await scopeFor(c, "calendar.view");
  if (calendar) {
    if (!ready.calendar) items.push({ key: "calendar", label: "Calendar drafts to review", detail: "Awaiting the calendar database update", count: null, state: "not_connected", severity: "unknown", href: "/admin/calendar" });
    else {
      const rows = await db.execute<{ items: CalendarDraftItem[] }>(sql`select items from app_private.official_calendar_drafts where status = 'DRAFT' and (${calendar.scope}::uuid is null or institution_id = ${calendar.scope}::uuid)`);
      const flagged = rows.rows.reduce((sum, row) => sum + draftReadiness(normalizeDraftItems(row.items)).blocked, 0);
      items.push({ key: "calendar", label: "Calendar drafts to review", detail: rows.rows.length ? flagged ? `${flagged} rows need a decision before publishing` : "Ready for an authorised publisher" : "No draft is waiting", count: rows.rows.length, state: "ready", severity: rows.rows.length ? "attention" : "clear", href: "/admin/calendar" });
    }
  }
    return items;
  }, async () => {
    const items: AttentionItem[] = [];
  const moderation = await scopeFor(c, "content.view");
  if (moderation) {
    const row = firstRow(await db.execute<{ feed: number; messages: number }>(sql`
      select (select count(*)::int from public.feed_reports where status = 'OPEN' and (${moderation.scope}::uuid is null or institution_id = ${moderation.scope}::uuid)) feed,
        (select count(*)::int from public.direct_message_reports where created_at > now() - interval '7 days' and (${moderation.scope}::uuid is null or institution_id = ${moderation.scope}::uuid)) messages
    `));
    const feed = Number(row?.feed ?? 0);
    items.push({ key: "moderation", label: "Moderation reports", detail: "Feed posts open for review. Events, Padi listings and Stories reports are not connected yet.", count: feed, state: "ready", severity: feed ? "attention" : "clear", href: "/admin/moderation", breakdown: [{ label: "Feed posts (open)", value: feed }, { label: "Message reports (7 days)", value: Number(row?.messages ?? 0) }] });
  }
    return items;
  }, async () => {
    const items: AttentionItem[] = [];
  const applications = await scopeFor(c, "agents.view");
  if (applications) {
    const row = firstRow(await db.execute<{ pending: number }>(sql`select count(*)::int pending from public.agent_applications where status in ('SUBMITTED','IN_REVIEW') and (${applications.scope}::uuid is null or university_id = ${applications.scope}::uuid)`));
    const pending = Number(row?.pending ?? 0);
    items.push({ key: "applications", label: "Agent applications", detail: "Submitted and in review", count: pending, state: "ready", severity: pending ? "attention" : "clear", href: "/admin/sellers" });
  }
    return items;
  }, async () => {
    const items: AttentionItem[] = [];
  const health = await scopeFor(c, "overview.view");
  if (health) {
    // Outbox and Kira failures are platform-wide and carry no university, so only
    // all-university operators see them; scoped staff see their campus push failures.
    const row = firstRow(await db.execute<{ push: number; outbox: number | null; ai: number | null }>(sql`
      select (select count(*)::int from app_private.push_attempts where status = 'FAILED' and created_at > now() - interval '24 hours' and (${health.scope}::uuid is null or institution_id = ${health.scope}::uuid)) push,
        case when ${health.scope}::uuid is null then (select count(*)::int from app_private.notification_outbox where state = 'FAILED' and created_at > now() - interval '7 days') end outbox,
        case when ${health.scope}::uuid is null then (select count(*)::int from app_private.ai_requests where status = 'FAILED' and created_at > now() - interval '24 hours') end ai
    `));
    const breakdown = [{ label: "Push deliveries failed (24h)", value: Number(row?.push ?? 0) }, ...(row?.outbox === null || row?.outbox === undefined ? [] : [{ label: "Email/push outbox failed (7d)", value: Number(row.outbox) }]), ...(row?.ai === null || row?.ai === undefined ? [] : [{ label: "Kira requests failed (24h)", value: Number(row.ai) }])];
    const total = breakdown.reduce((sum, item) => sum + item.value, 0);
    items.push({ key: "failures", label: "Operational failures", detail: "Request errors and slow routes need telemetry that is not connected yet", count: total, state: "ready", severity: total ? "critical" : "clear", href: "/admin/controls/system", breakdown });
  }
    return items;
  }, async () => {
    const items: AttentionItem[] = [];
  const finance = await scopeFor(c, "finance.view");
  if (finance) {
    const row = firstRow(await db.execute<{ anomalies: number }>(sql`
      select count(*)::int anomalies from public.payment_provider_events events
        left join public.tutorial_bookings bookings on events.resource_type = 'TUTORIAL_BOOKING' and bookings.id = events.resource_id
        left join public.orders orders on events.resource_type = 'STORE_ORDER' and orders.id = events.resource_id
      where events.state = 'REQUIRES_REVIEW' and (${finance.scope}::uuid is null or coalesce(bookings.university_id, orders.university_id) = ${finance.scope}::uuid)
    `));
    const anomalies = Number(row?.anomalies ?? 0);
    items.push({ key: "payments", label: "Payments needing review", detail: "Paid event orders without an issued ticket are not connected yet", count: anomalies, state: "ready", severity: anomalies ? "critical" : "clear", href: "/admin/finance/refunds" });
  }
    return items;
  }];
  const items = (await Promise.all(parts.map((part) => part()))).flat();
  return c.json({ generatedAt: new Date().toISOString(), today: lagosDay(), items });
});

// ---------------------------------------------------------------------------
// Milestones: a permanent record of where KampusOne is and where it is heading.
// ---------------------------------------------------------------------------
type MetricResult = {
  key: MilestoneMetric;
  label: string;
  definition: string;
  state: "ready" | "not_connected";
  message?: string;
  value: number | null;
  progress: ReturnType<typeof milestoneProgress> | null;
  reached: { threshold: number; reachedAt: string; exact: boolean }[];
  series: { day: string; value: number }[];
  coverageStartedAt?: string | null | undefined;
};

adminV2Routes.get("/reports/milestones/progress", async (c) => {
  const actor = currentUser(c), scope = await resolveAdminScope(c.env, actor as AdminUser, c.req.query("universityId"), "analytics.view");
  const db = database(c.env), ready = await v2Readiness(c.env), scopeKey = scope ?? "all";
  const since = new Date(Date.now() - 89 * 86400000).toISOString();
  const recorded = ready.milestones
    ? (await db.execute<{ metric: MilestoneMetric; threshold: string; reached_at: string; reached_at_exact: boolean }>(sql`select metric, threshold::text, reached_at::text, reached_at_exact from app_private.admin_milestones_reached where scope_key = ${scopeKey}`)).rows
    : [];

  // Exact reach dates for countable histories: the Nth account, waitlist entry or download.
  async function exactDates(source: SQL, thresholds: number[]) {
    if (!thresholds.length) return new Map<number, string>();
    const rows = await db.execute<{ rn: string; at: string }>(sql`with ordered as (select occurred_at, row_number() over (order by occurred_at, ref) rn from (${source}) s) select rn::text, occurred_at::text at from ordered where rn = any(${sql.param(thresholds)}::bigint[])`);
    return new Map(rows.rows.map((r) => [Number(r.rn), r.at]));
  }
  async function dailyCumulative(source: SQL) {
    const rows = await db.execute<{ day: string; value: number }>(sql`
      with days as (select generate_series((${since}::timestamptz at time zone 'Africa/Lagos')::date, (now() at time zone 'Africa/Lagos')::date, interval '1 day')::date d),
        counted as (select greatest((s.occurred_at at time zone 'Africa/Lagos')::date, (${since}::timestamptz at time zone 'Africa/Lagos')::date) d, count(*)::int n from (${source}) s group by 1)
      select days.d::text as day, coalesce(sum(counted.n) over (order by days.d), 0)::int value from days left join counted on counted.d = days.d order by days.d`);
    return rows.rows.map((r) => ({ day: r.day, value: Number(r.value) }));
  }
  async function build(key: MilestoneMetric, label: string, definition: string, value: number, exact: Map<number, string> | null, series: { day: string; value: number }[], coverageStartedAt?: string | null): Promise<MetricResult> {
    const ladder = MILESTONE_LADDERS[key], progress = milestoneProgress(value, ladder);
    const known = recorded.filter((r) => r.metric === key);
    const fresh = newlyReached(value, ladder, known.map((r) => Number(r.threshold)));
    if (ready.milestones && fresh.length) {
      for (const threshold of fresh) {
        const at = exact?.get(threshold) ?? null;
        await db.execute(sql`insert into app_private.admin_milestones_reached(scope_key, metric, threshold, reached_at, observed_value, reached_at_exact) values (${scopeKey}, ${key}, ${threshold}, coalesce(${at}::timestamptz, now()), ${value}, ${at !== null}) on conflict do nothing`);
        known.push({ metric: key, threshold: String(threshold), reached_at: at ?? new Date().toISOString(), reached_at_exact: at !== null });
      }
    }
    const reached = progress.reached.map((threshold) => {
      const row = known.find((r) => Number(r.threshold) === threshold);
      const at = exact?.get(threshold) ?? row?.reached_at ?? null;
      return { threshold, reachedAt: at ?? new Date().toISOString(), exact: exact?.has(threshold) ?? row?.reached_at_exact ?? false };
    });
    return { key, label, definition, state: "ready", value, progress, reached, series, coverageStartedAt };
  }
  const notConnected = (key: MilestoneMetric, label: string, definition: string, message: string): MetricResult => ({ key, label, definition, state: "not_connected", message, value: null, progress: null, reached: [], series: [] });

  const usersSource = sql`select u.created_at::timestamptz occurred_at, u.id::text ref from public.users u left join public.profiles p on p.user_id = u.id where u.deleted_at is null and (${scope}::uuid is null or p.university_id = ${scope}::uuid)`;
  const countOf = async (source: SQL) => Number(firstRow(await db.execute<{ n: number }>(sql`select count(*)::int n from (${source}) s`))?.n ?? 0);
  const history = async (key: MilestoneMetric, label: string, definition: string, source: SQL, startedAt?: string | null) => {
    const total = await countOf(source);
    const [exact, series] = await Promise.all([exactDates(source, milestoneProgress(total, MILESTONE_LADDERS[key]).reached), dailyCumulative(source)]);
    return build(key, label, definition, total, exact, series, startedAt);
  };
  const inScope = sql`(${scope}::uuid is null or institution_id = ${scope}::uuid)`;
  /** People and activity come from the same records, so both are read in one go. */
  const activity = async () => {
    const [totals, days] = await Promise.all([
      db.execute<{ mau: number; started: string | null; n: number }>(sql`select (select count(*)::int from (select user_id from public.product_events where created_at > now() - interval '30 days' and ${inScope} group by user_id) recent) mau,
        min(created_at)::text started, count(*)::int n from public.product_events where ${inScope}`),
      db.execute<{ day: string; people: number; events: number }>(sql`select day::text as day, count(*)::int people, sum(n)::int events from (
          select (created_at at time zone 'Africa/Lagos')::date as day, user_id, count(*) n from public.product_events where created_at >= ${since}::timestamptz and ${inScope} group by 1, 2) each_day group by day order by day`),
    ]);
    const row = firstRow(totals), started = row?.started ?? null;
    return Promise.all([
      build("active_users", "Active users", "Distinct people with recorded app activity in the last 30 days. Reach dates are when the dashboard first observed the level.", Number(row?.mau ?? 0), null, days.rows.map((r) => ({ day: r.day, value: Number(r.people) })), started),
      build("activity", "Activity", "Recorded in-app activities (screen views, actions) since collection began.", Number(row?.n ?? 0), null, days.rows.map((r) => ({ day: r.day, value: Number(r.events) })), started),
    ]);
  };
  const websiteViews = async () => {
    if (scope) return notConnected("website_views", "Website views", "All-time page and screen views reported by GA4.", "GA4 reports the whole property, not one university. Choose All universities to see website views.");
    const ga = await googleAnalyticsLifetimeTotals(c.env);
    return ga.state === "ready"
      ? build("website_views", "Website views", "All-time page and screen views reported by GA4. Reach dates are when the dashboard first observed the level.", ga.pageViews, null, [])
      : build("website_views", "Website views", "Pages opened on kampusone.app since the website started counting by itself.", await countOf(sql`select 1 from app_private.website_visits`), null, []);
  };
  const downloads = async () => {
    if (!ready.downloads) return notConnected("downloads", "Downloads", "Android APK downloads from the KampusOne website.", "Download counting starts after the milestone database update is applied.");
    if (scope) return notConnected("downloads", "Downloads", "Android APK downloads from the KampusOne website.", "Website downloads are not tied to a university. Choose All universities.");
    const started = firstRow(await db.execute<{ started_at: string | null }>(sql`select started_at::text from app_private.reporting_collection where key = 'android_downloads'`))?.started_at ?? null;
    return history("downloads", "Downloads", "Android APK downloads started from the KampusOne website, counted from the date shown. Play Store installs are not included.", sql`select created_at occurred_at, id::text ref from app_private.android_download_events`, started);
  };
  const waitlist = async () => {
    if (!ready.waitlist) return notConnected("waitlist", "Waitlist", "People who joined the website waitlist.", "The website waitlist table is not available in this environment.");
    if (scope) return notConnected("waitlist", "Waitlist", "People who joined the website waitlist.", "The waitlist records a typed university name, not a university account. Choose All universities.");
    return history("waitlist", "Waitlist", "People who joined the website waitlist.", sql`select created_at occurred_at, id::text ref from app_private.website_waitlist`);
  };
  const metrics: MetricResult[] = (await Promise.all([
    history("users", "Users", "Accounts created on KampusOne, excluding deleted accounts.", usersSource), activity(), websiteViews(), downloads(), waitlist(),
  ])).flat();
  return c.json({ generatedAt: new Date().toISOString(), scope: scopeKey, recordingReady: ready.milestones, metrics });
});

// ---------------------------------------------------------------------------
// Official calendar: upload → extraction → editable draft → confirmed publication.
// ---------------------------------------------------------------------------
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
function sniff(bytes: Uint8Array): "application/pdf" | "image/jpeg" | "image/png" | "image/webp" | null {
  const head = (n: number) => Array.from(bytes.subarray(0, n));
  if (new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-") return "application/pdf";
  if (head(3).join() === "255,216,255") return "image/jpeg";
  if (head(8).join() === "137,80,78,71,13,10,26,10") return "image/png";
  if (new TextDecoder().decode(bytes.subarray(0, 4)) === "RIFF" && new TextDecoder().decode(bytes.subarray(8, 12)) === "WEBP") return "image/webp";
  return null;
}
async function sha256Hex(bytes: Uint8Array<ArrayBuffer>) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function calendarReadyOrFail(env: Bindings) {
  if (!(await v2Readiness(env)).calendar) throw new AppError(503, "PROVIDER_UNAVAILABLE", "The official calendar awaits its database update.");
}
type DraftRow = { id: string; institution_id: string; title: string; academic_session: string; source_object_key: string | null; source_file_name: string; source_content_type: string; extraction_provider: string; extraction_note: string; items: CalendarDraftItem[]; status: string; revision: number; created_at: string; updated_at: string; created_by_email: string | null; updated_by_email: string | null; published_version_id: string | null };
async function loadDraft(c: V2Context, draftId: string, permission: string) {
  const draft = firstRow(await database(c.env).execute<DraftRow>(sql`
    select d.id, d.institution_id, d.title, d.academic_session, d.source_object_key, d.source_file_name, d.source_content_type, d.extraction_provider, d.extraction_note,
      d.items, d.status, d.revision, d.created_at::text, d.updated_at::text, d.published_version_id, cu.email created_by_email, uu.email updated_by_email
    from app_private.official_calendar_drafts d left join public.users cu on cu.id = d.created_by left join public.users uu on uu.id = d.updated_by
    where d.id = ${id(draftId)}::uuid`));
  if (!draft) throw new AppError(404, "NOT_FOUND", "This calendar draft no longer exists.");
  // Scope is checked against the draft's own university, never the request's filter.
  await resolveAdminScope(c.env, currentUser(c) as AdminUser, draft.institution_id, permission);
  return draft;
}
function presentDraft(draft: DraftRow) {
  const items = normalizeDraftItems(draft.items);
  return { ...draft, source_object_key: undefined, hasSource: Boolean(draft.source_object_key), items: items.map((item) => ({ ...item, issues: calendarItemIssues(item) })), readiness: draftReadiness(items) };
}

adminV2Routes.get("/calendar", async (c) => {
  await calendarReadyOrFail(c.env);
  const scope = await resolveAdminScope(c.env, currentUser(c) as AdminUser, c.req.query("universityId"), "calendar.view");
  const db = database(c.env);
  const [drafts, versions, schools] = await Promise.all([
    db.execute<{ id: string; institution_id: string; university: string; title: string; status: string; extraction_provider: string; items: CalendarDraftItem[]; updated_at: string; updated_by_email: string | null }>(sql`
      select d.id, d.institution_id, u.name university, d.title, d.status, d.extraction_provider, d.items, d.updated_at::text, uu.email updated_by_email
      from app_private.official_calendar_drafts d join public.universities u on u.id = d.institution_id left join public.users uu on uu.id = d.updated_by
      where d.status <> 'DISCARDED' and (${scope}::uuid is null or d.institution_id = ${scope}::uuid) order by (d.status = 'DRAFT') desc, d.updated_at desc limit 50`),
    db.execute<{ id: string; institution_id: string; university: string; version_number: number; title: string; academic_session: string; rows: number; published_at: string; published_by_email: string | null; superseded_at: string | null; restored_from_version_id: string | null; publish_note: string }>(sql`
      select v.id, v.institution_id, u.name university, v.version_number, v.title, v.academic_session, jsonb_array_length(v.items)::int rows, v.published_at::text, pu.email published_by_email, v.superseded_at::text, v.restored_from_version_id, v.publish_note
      from public.official_calendar_versions v join public.universities u on u.id = v.institution_id left join public.users pu on pu.id = v.published_by
      where (${scope}::uuid is null or v.institution_id = ${scope}::uuid) order by u.name, v.version_number desc limit 100`),
    db.execute(calendarCoverage(scope)),
  ]);
  const access = await adminAccess(c.env, currentUser(c));
  return c.json({
    drafts: drafts.rows.map(({ items, ...row }) => ({ ...row, readiness: draftReadiness(normalizeDraftItems(items)) })),
    versions: versions.rows,
    schools: schools.rows,
    canPublish: access.permissions.includes("calendar.publish"),
    canEdit: access.permissions.includes("calendar.manage"),
    ocr: { provider: c.env.CALENDAR_OCR_PROVIDER === "fixture" && c.env.ENVIRONMENT !== "production" ? "fixture" : "none", pdfText: true },
  });
});

adminV2Routes.post("/calendar/drafts", async (c) => {
  await calendarReadyOrFail(c.env);
  const user = currentUser(c);
  const form = await c.req.formData().catch(() => { throw new AppError(400, "BAD_REQUEST", "Upload the calendar as a form."); });
  const universityId = String(form.get("universityId") ?? "");
  const scope = await resolveAdminScope(c.env, user as AdminUser, universityId || undefined, "calendar.manage");
  if (!scope) throw new AppError(400, "BAD_REQUEST", "Choose the university this calendar belongs to.");
  const meta = z.object({ title: z.string().trim().min(3).max(160), academicSession: z.string().trim().max(40) }).safeParse({ title: form.get("title"), academicSession: form.get("academicSession") ?? "" });
  if (!meta.success) throw new AppError(400, "BAD_REQUEST", "Give the calendar a title of 3 to 160 characters.");
  const draftId = crypto.randomUUID(), file = form.get("file");
  let provider: "PDF_TEXT" | "FIXTURE" | "MANUAL" | "UNAVAILABLE" = "MANUAL", note = "Created without a source file. Add each date by hand.", items: CalendarDraftItem[] = [];
  let objectKey: string | null = null, fileName = "", contentType = "", digest: string | null = null;
  if (file && typeof file === "object" && "arrayBuffer" in file) {
    const bytes = new Uint8Array(await (file as File).arrayBuffer());
    if (!bytes.length || bytes.length > MAX_SOURCE_BYTES) throw new AppError(400, "BAD_REQUEST", "Upload a PDF or photo of up to 8 MB.");
    const kind = sniff(bytes);
    if (!kind) throw new AppError(400, "BAD_REQUEST", "Upload a PDF, JPEG, PNG or WebP file.");
    if (!c.env.PRIVATE_BUCKET) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Private storage is unavailable, so the source cannot be kept for review.");
    objectKey = `official-calendars/${scope}/${draftId}`;
    fileName = (file as File).name.replace(/[^\w .()-]/g, "").slice(0, 200);
    contentType = kind;
    digest = await sha256Hex(bytes);
    await c.env.PRIVATE_BUCKET.put(objectKey, bytes, { httpMetadata: { contentType: kind }, customMetadata: { owner: user.id, draft: draftId } });
    if (kind === "application/pdf") {
      try {
        items = parseOfficialCalendarText(await extractAIPdf(bytes));
        provider = "PDF_TEXT";
        note = items.length ? "Read from the PDF's text layer. Check every row against the source." : "The PDF text had no recognisable calendar rows. Add dates by hand.";
      } catch {
        provider = "UNAVAILABLE";
        note = "This PDF has no readable text layer (it may be a scan). OCR is not connected; add dates by hand.";
      }
    } else if (c.env.CALENDAR_OCR_PROVIDER === "fixture" && c.env.ENVIRONMENT !== "production") {
      items = parseOfficialCalendarText(OFFICIAL_CALENDAR_OCR_FIXTURE);
      provider = "FIXTURE";
      note = "FIXTURE OCR: these rows come from a synthetic test calendar, not from your photo. Real OCR is not connected.";
    } else {
      provider = "UNAVAILABLE";
      note = "Photo OCR is not connected yet. The photo is kept for side-by-side review; add dates by hand.";
    }
  }
  await database(c.env).execute(sql`
    insert into app_private.official_calendar_drafts(id, institution_id, title, academic_session, source_object_key, source_file_name, source_content_type, source_sha256, extraction_provider, extraction_note, items, created_by, updated_by)
    values (${draftId}::uuid, ${scope}::uuid, ${meta.data.title}, ${meta.data.academicSession}, ${objectKey}, ${fileName}, ${contentType}, ${digest}, ${provider}, ${note}, ${JSON.stringify(items)}::jsonb, ${user.id}::uuid, ${user.id}::uuid)`);
  await recordAudit(c.env, { actorUserId: user.id, universityId: scope, action: "calendar.official.draft_created", targetType: "official_calendar_draft", targetId: draftId, requestId: c.get("requestId"), metadata: { provider, rows: items.length, sha256: digest } });
  return c.json({ draft: presentDraft(await loadDraft(c, draftId, "calendar.manage")) }, 201);
});

adminV2Routes.get("/calendar/drafts/:id", async (c) => {
  await calendarReadyOrFail(c.env);
  return c.json({ draft: presentDraft(await loadDraft(c, c.req.param("id"), "calendar.view")) });
});

adminV2Routes.get("/calendar/drafts/:id/source", async (c) => {
  await calendarReadyOrFail(c.env);
  const draft = await loadDraft(c, c.req.param("id"), "calendar.view");
  if (!draft.source_object_key || !c.env.PRIVATE_BUCKET) throw new AppError(404, "NOT_FOUND", "This draft has no stored source file.");
  const object = await c.env.PRIVATE_BUCKET.get(draft.source_object_key);
  if (!object) throw new AppError(404, "NOT_FOUND", "The source file is no longer available.");
  return new Response(object.body, { headers: { "Content-Type": draft.source_content_type || "application/octet-stream", "Cache-Control": "private, no-store", "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff" } });
});

adminV2Routes.put("/calendar/drafts/:id", async (c) => {
  await calendarReadyOrFail(c.env);
  const draft = await loadDraft(c, c.req.param("id"), "calendar.manage");
  const d = await input(c, z.object({ revision: z.number().int().positive(), title: z.string().trim().min(3).max(160), academicSession: z.string().trim().max(40), items: z.array(z.unknown()).max(300) }).strict());
  if (draft.status !== "DRAFT") throw new AppError(409, "CONFLICT", "This draft has already been published or discarded.");
  let items: CalendarDraftItem[];
  try { items = normalizeDraftItems(d.items); } catch (error) { throw new AppError(400, "BAD_REQUEST", error instanceof Error ? error.message : "Check the calendar rows."); }
  const user = currentUser(c);
  const saved = firstRow(await database(c.env).execute<{ revision: number }>(sql`
    update app_private.official_calendar_drafts set title = ${d.title}, academic_session = ${d.academicSession}, items = ${JSON.stringify(items)}::jsonb, revision = revision + 1, updated_by = ${user.id}::uuid, updated_at = now()
    where id = ${draft.id}::uuid and status = 'DRAFT' and revision = ${d.revision} returning revision`));
  if (!saved) throw new AppError(409, "CONFLICT", "Someone else changed this draft. Reload it to see their edits before saving.");
  await recordAudit(c.env, { actorUserId: user.id, universityId: draft.institution_id, action: "calendar.official.draft_saved", targetType: "official_calendar_draft", targetId: draft.id, requestId: c.get("requestId"), metadata: { revision: saved.revision, rows: items.length } });
  return c.json({ draft: presentDraft(await loadDraft(c, draft.id, "calendar.manage")) });
});

adminV2Routes.post("/calendar/drafts/:id/discard", async (c) => {
  await calendarReadyOrFail(c.env);
  const draft = await loadDraft(c, c.req.param("id"), "calendar.manage"), user = currentUser(c);
  const d = await input(c, z.object({ revision: z.number().int().positive() }).strict());
  const row = firstRow(await database(c.env).execute(sql`update app_private.official_calendar_drafts set status = 'DISCARDED', revision = revision + 1, updated_by = ${user.id}::uuid, updated_at = now() where id = ${draft.id}::uuid and status = 'DRAFT' and revision = ${d.revision} returning id`));
  if (!row) throw new AppError(409, "CONFLICT", "This draft changed. Reload it first.");
  await recordAudit(c.env, { actorUserId: user.id, universityId: draft.institution_id, action: "calendar.official.draft_discarded", targetType: "official_calendar_draft", targetId: draft.id, requestId: c.get("requestId") });
  return c.json({ discarded: true });
});

adminV2Routes.post("/calendar/drafts/:id/publish", async (c) => {
  await calendarReadyOrFail(c.env);
  const draft = await loadDraft(c, c.req.param("id"), "calendar.publish"), user = currentUser(c);
  const d = await input(c, z.object({ revision: z.number().int().positive(), confirm: z.literal(true), note: z.string().trim().max(500).default("") }).strict(), { confirm: "Confirmation" });
  try {
    const row = firstRow(await database(c.env).execute<{ version_id: string; version_number: number }>(sql`select version_id, version_number from app_private.publish_official_calendar(${user.id}::uuid, ${draft.id}::uuid, ${d.revision}, ${d.note})`));
    return c.json({ published: true, versionId: row?.version_id, versionNumber: row?.version_number });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("CALENDAR_DRAFT_CONFLICT")) throw new AppError(409, "CONFLICT", "This draft changed or was already published. Reload it before publishing.");
    if (/CALENDAR_(INVALID_SESSION|OLDER_SESSION|DATE_OUTSIDE_SESSION|AMBIGUOUS_EVENT|REMOVAL_HAS_REMINDERS)/.test(message)) {
      throw new AppError(409, "CONFLICT", "Use the current academic session, review duplicate dates, and keep events that have student reminders.");
    }
    if (message.includes("CALENDAR_DRAFT_INCOMPLETE")) throw new AppError(400, "BAD_REQUEST", "Resolve every flagged or incomplete row (or exclude it) before publishing.");
    throw error;
  }
});

adminV2Routes.post("/calendar/versions/:id/restore", async (c) => {
  await calendarReadyOrFail(c.env);
  const version = firstRow(await database(c.env).execute<{ institution_id: string }>(sql`select institution_id from public.official_calendar_versions where id = ${id(c.req.param("id"))}::uuid`));
  if (!version) throw new AppError(404, "NOT_FOUND", "This calendar version does not exist.");
  await resolveAdminScope(c.env, currentUser(c) as AdminUser, version.institution_id, "calendar.publish");
  const d = await input(c, z.object({ reason: z.string().trim().min(3).max(500), confirm: z.literal(true) }).strict());
  try {
    const row = firstRow(await database(c.env).execute<{ version_number: number }>(sql`select version_number from app_private.restore_official_calendar_version(${currentUser(c).id}::uuid, ${c.req.param("id")}::uuid, ${d.reason})`));
    return c.json({ restored: true, versionNumber: row?.version_number });
  } catch (error) {
    if (error instanceof Error && error.message.includes("CALENDAR_VERSION_ALREADY_CURRENT")) throw new AppError(409, "CONFLICT", "That version is already the current calendar.");
    throw error;
  }
});
