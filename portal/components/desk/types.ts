/** What GET /v1/admin/insights answers. */
export type Slot = { at: string; [key: string]: string | number };
export type Leader = { id: string; name: string; sales: number; gross: number };
export type Period = { key: string; label: string; start: string; end: string; previousStart: string; bucket: "hour" | "day" | "week" | "month" };
export type Insights = {
  period: Period; generatedAt: string;
  money: { mrr?: number; arr?: number; paidSubscribers?: number; sales: number; gross: number; service: number; delivery: number; sellers: number; previous: { sales: number; gross: number; service: number }; kinds: { kind: string; name: string; sales: number; gross: number; service: number; delivery: number; previousSales: number; previousGross: number; previousService: number }[]; timeline: Slot[]; schools: Leader[]; topSellers: Leader[]; topBuyers: Leader[]; topItems: Leader[] } | null;
  people: { total: number; joined: number; joinedBefore: number; sellers: number; timeline: Slot[]; schools: { name: string; total: number; joined: number }[] };
  activity: { notes?: { created: number; books: number; creators: number; totalCreated: number; totalBooks: number }; signedIn?: number; signInTimeline?: Slot[]; sessions: number; sessionsBefore: number; minutes: number; views: number; viewsBefore: number; active: number; activeBefore: number; timeline: Slot[]; screens: { name: string; views: number; people: number }[]; platforms: { name: string; views: number; people: number }[] } | null;
  website: { recentVisitors?: number | null; views: number; visitors: number; viewsBefore: number; visitorsBefore: number; timeline: Slot[]; pages: { name: string; views: number; visitors: number }[]; sources: { name: string; views: number; visitors: number }[] } | null;
  kira: { requests: number; failed: number; likes: number; dislikes: number; modes: { mode: string; requests: number; people: number; failed: number; likes: number; dislikes: number }[] };
  queues: Partial<Record<"reviews" | "reports" | "applications" | "products" | "materials" | "support" | "payouts" | "disputes" | "jobs", number>>;
};
export type Alert = { id: number | string; kind: string; title: string; body: string; path: string | null; created_at: string; school: string | null; fresh: boolean };
