"use client";
import { lazy, Suspense, type ComponentType } from "react";
import { useDesk } from "./context";
import { sectionAt } from "./rooms";
import { Bones, Empty } from "./ui";

/** Each room is fetched the first time it is opened, so the first screen stays light. */
const views: Record<string, ComponentType> = {
  "": lazy(() => import("./rooms/today")), reports: lazy(() => import("./rooms/reports")), alerts: lazy(() => import("./rooms/alerts")), noah: lazy(() => import("./rooms/noah-page")),
  growth: lazy(() => import("./rooms/marketing")), "growth/product": lazy(() => import("./rooms/product")), "growth/sales": lazy(() => import("./rooms/sales")),
  finance: lazy(() => import("./rooms/money")), "finance/orders": lazy(() => import("./rooms/orders")), "finance/payouts": lazy(() => import("./rooms/payouts")), "finance/refunds": lazy(() => import("./rooms/refunds")), "finance/fees": lazy(() => import("./rooms/fees")),
  people: lazy(() => import("./rooms/people")), support: lazy(() => import("./rooms/support")), sellers: lazy(() => import("./rooms/applications")), "sellers/active": lazy(() => import("./rooms/sellers")), "sellers/stores": lazy(() => import("./rooms/shops")), "people/staff": lazy(() => import("./rooms/staff")),
  moderation: lazy(() => import("./rooms/moderation")), "content/feed": lazy(() => import("./rooms/feed")), "content/news": lazy(() => import("./rooms/newsroom")), "content/newsletter": lazy(() => import("./rooms/newsletter")), "content/email": lazy(() => import("./rooms/email")), "content/blog": lazy(() => import("./rooms/blog")), "content/website": lazy(() => import("./rooms/website")), "content/team": lazy(() => import("./rooms/team")), "content/songs": lazy(() => import("./rooms/songs")), "content/materials": lazy(() => import("./rooms/materials")), "content/groups": lazy(() => import("./rooms/groups")),
  campus: lazy(() => import("./rooms/schools")), maps: lazy(() => import("./rooms/maps")), "campus/calendar": lazy(() => import("./rooms/calendar")), "campus/courses": lazy(() => import("./rooms/departments")), "campus/rules": lazy(() => import("./rooms/guidelines")), "campus/files": lazy(() => import("./rooms/files")),
  controls: lazy(() => import("./rooms/switches")), "controls/plans": lazy(() => import("./rooms/plans")), "controls/kira": lazy(() => import("./rooms/kira")), "controls/noah": lazy(() => import("./rooms/noah-setup")), "controls/teach": lazy(() => import("./rooms/teach")), "controls/repairs": lazy(() => import("./rooms/repairs")), "controls/system": lazy(() => import("./rooms/system")), "controls/audit": lazy(() => import("./rooms/audit")),
};
export function DeskPage({ path }: { path: string }) {
  const { can, owner, school } = useDesk(), section = sectionAt(path), View = views[path];
  if (!section || !View) return <Empty title="There is no such page">Choose a room from the menu.</Empty>;
  if (!can(section.need) || section.owner && !owner) return <Empty title="Your access does not include this">{section.owner ? "Only a platform administrator can open it." : "Ask the platform administrator to add it to your staff access."}</Empty>;
  return <Suspense fallback={<Bones rows={7} />}><View key={school} /></Suspense>;
}
