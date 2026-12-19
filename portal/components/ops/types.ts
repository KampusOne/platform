export type AttentionItem = {
  key: "support" | "calendar" | "moderation" | "applications" | "failures" | "payments" | string;
  label: string;
  detail: string;
  count: number | null;
  state: "ready" | "not_connected";
  severity: "critical" | "attention" | "clear" | "unknown";
  href: string | null;
  breakdown?: { label: string; value: number }[];
};
export type AttentionResponse = { generatedAt: string; today: string; items: AttentionItem[] };

export type MilestoneMetric = {
  key: "users" | "active_users" | "activity" | "website_views" | "downloads" | "waitlist";
  label: string;
  definition: string;
  state: "ready" | "not_connected";
  message?: string;
  value: number | null;
  progress: { value: number; reached: number[]; previous: number; next: number | null; remaining: number; progress: number } | null;
  reached: { threshold: number; reachedAt: string; exact: boolean }[];
  series: { day: string; value: number }[];
  coverageStartedAt?: string | null;
};
export type MilestonesResponse = { generatedAt: string; scope: string; recordingReady: boolean; metrics: MilestoneMetric[] };

export type EngagementReport =
  | { ready: false; message: string }
  | {
      ready?: true;
      totals: { active_users: number; events: number };
      daily: { day: string; events: number; active_users: number }[];
      platforms: { platform?: string; label?: string; active_users?: number; events?: number }[];
      screens?: { screen: string; views: number; active_users: number }[];
      universities?: { id: string; name: string; active_users: number; events: number }[];
      generatedAt: string;
    };

export type WorkspaceReport = { ready: false; message: string } | { ready: true; categories: { label: string; value: number }[]; daily: { day: string; events: number }[]; definition: string };

export type DashboardMetrics = {
  metrics: {
    users: { total: number; new_30d: number; onboarded: number; email_verified: number };
    applications: { pending: number; approved: number };
    commerce: { open_disputes: number; payment_anomalies: number; active_deliveries: number };
    content: { published_posts: number; published_places: number };
    revenue?: Record<string, number | null> | null;
  };
};

export type CalendarCategory = "REGISTRATION" | "LECTURES" | "EXAMINATIONS" | "HOLIDAY" | "RESUMPTION" | "CEREMONY" | "DEADLINE" | "OTHER";
export type CalendarFlag = "MISSING_DATE" | "MISSING_YEAR" | "AMBIGUOUS_DATE" | "INVALID_DATE" | "WEEKDAY_MISMATCH" | "RANGE_ORDER" | "DUPLICATE" | "MISSING_TITLE";
export type CalendarItem = { key: string; title: string; startsOn: string | null; endsOn: string | null; semester: string; category: CalendarCategory; flags: CalendarFlag[]; sourceText: string; excluded: boolean; reviewed: boolean; issues?: string[] };
export type Readiness = { included: number; blocked: number; flagged: number; ready: boolean };
export type CalendarDraft = {
  id: string; institution_id: string; title: string; academic_session: string; hasSource: boolean; source_file_name: string; source_content_type: string;
  extraction_provider: "PDF_TEXT" | "FIXTURE" | "MANUAL" | "UNAVAILABLE"; extraction_note: string; items: CalendarItem[]; status: string; revision: number;
  created_at: string; updated_at: string; created_by_email: string | null; updated_by_email: string | null; readiness: Readiness; published_version_id: string | null;
};
export type CalendarOverview = {
  schools?: { institution_id: string; university: string; session_year: number | null; first_day: string | null; last_day: string | null; total: number; has_draft: boolean }[];
  drafts: { id: string; institution_id: string; university: string; title: string; status: string; extraction_provider: string; updated_at: string; updated_by_email: string | null; readiness: Readiness }[];
  versions: { id: string; institution_id: string; university: string; version_number: number; title: string; academic_session: string; rows: number; published_at: string; published_by_email: string | null; superseded_at: string | null; restored_from_version_id: string | null; publish_note: string }[];
  canPublish: boolean; canEdit: boolean; ocr: { provider: "fixture" | "none"; pdfText: boolean };
};

export type SupportRow = {
  id: string; user_id: string; email: string; display_name: string | null; category: string; subject: string; status: string; awaiting: string; handler: string;
  assigned_to: string | null; assignee_email: string | null; created_at: string; last_message_at: string; first_staff_reply_at: string | null; overdue: boolean;
  message_count: number; preview: string | null; last_author: string | null;
};
export type SupportList =
  | { threaded: true; rows: SupportRow[]; hasMore: boolean; page: number; counts: Record<"waiting" | "mine" | "unassigned" | "overdue" | "resolved" | "all", number> }
  | { threaded: false; rows: { id: string; user_id: string; email: string; category: string; subject: string; body: string; status: string; reply: string | null; created_at: string }[] };
export type SupportThread = {
  ticket: { id: string; user_id: string; email: string; display_name: string | null; institution_id: string | null; university: string | null; category: string; subject: string; status: string; awaiting: string; handler: string; assigned_to: string | null; assignee_email: string | null; created_at: string; last_message_at: string | null; first_staff_reply_at: string | null; resolved_at: string | null };
  messages: { id: string; author_role: "STUDENT" | "STAFF" | "AUTOMATED" | "SYSTEM"; body: string; created_at: string; staff_email: string | null }[];
  assignees: { id: string; email: string }[];
};
