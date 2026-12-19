"use client";
import Link from "next/link";
import { PortalShell } from "@/components/portal-shell";
import { useAdminContext } from "@/components/admin-context";
import { formatNumber } from "./format";
import { OpsIcon } from "./icons";
import { useResource } from "./use-resource";
import type { AttentionResponse } from "./types";

type Tool = { label: string; detail: string; href: string; permission: string };
type Pending = { label: string; detail: string };
type Hub = { eyebrow: string; title: string; description: string; attentionKey?: string; tools: Tool[]; pending: Pending[]; rules: string[] };

// Each hub lists only what works today, links to it, and names what is not connected yet.
const HUBS: Record<string, Hub> = {
  moderation: {
    eyebrow: "Events & Moderation",
    title: "Events & Moderation",
    description: "One place for reported content and event operations.",
    attentionKey: "moderation",
    tools: [
      { label: "Campus publishing & sources", detail: "Publish, review and remove campus content", href: "/admin/content", permission: "content.manage" },
      { label: "All posts", detail: "Search and inspect Feed posts", href: "/admin/workspaces/posts", permission: "content.view" },
      { label: "Products, stores & disputes", detail: "Marketplace moderation and disputes", href: "/admin/operations", permission: "marketplace.view" },
      { label: "Restrictions & blocklist", detail: "Account restrictions with reasons", href: "/admin/blocklists", permission: "users.view" },
      { label: "Communities", detail: "Community and cohort management", href: "/admin/communities", permission: "universities.view" },
    ],
    pending: [
      { label: "Unified report queue", detail: "Open Feed post reports are counted above, but there is no review screen yet. Next: one queue for Events, Feed posts, Padi listings and Stories with filters, reasons and action history. Events, Padi and Stories reports are not in this checkout." },
      { label: "Event cards and registration", detail: "Feed event cards will link to the original event. Free events use the organiser's external link (no RSVP inside KampusOne); paid events use in-app checkout." },
      { label: "Ticket inspection", detail: "Staff will see payment and ticket status without any control that charges a student." },
    ],
    rules: ["Every removal records who did it and why.", "Staff only see reports from universities in their access."],
  },
  "kira-studio": {
    eyebrow: "Kira & Studio",
    title: "Kira & Studio",
    description: "Usage and failures for Kira, KampusOne's study assistant.",
    tools: [
      { label: "Kira usage & configuration", detail: "Requests by mode and status for 30 days", href: "/admin/ai", permission: "ai.view" },
      { label: "Kira requests & job states", detail: "Inspect individual request states", href: "/admin/workspaces/ai-jobs", permission: "ai.view" },
      { label: "Kira price plan", detail: "Read-only view of the configured plan", href: "/admin/pricing", permission: "finance.view" },
    ],
    pending: [
      { label: "Per-account usage and limits", detail: "Account allowance, failed audio jobs, duration and estimated cost need usage telemetry that is not connected yet." },
      { label: "Studio video", detail: "Paused. No Studio video controls are shown." },
    ],
    rules: ["A new Kira chat does not reset the account's overall free allowance.", "Pricing and credits are not changed from this dashboard."],
  },
  payments: {
    eyebrow: "Payments",
    title: "Payments",
    description: "Orders, payment events and payouts. Sandbox data only for this work.",
    attentionKey: "payments",
    tools: [
      { label: "Orders & delivery", detail: "Order status, payment and fulfilment", href: "/admin/orders", permission: "marketplace.view" },
      { label: "Revenue · expenses · profit", detail: "Ledger-backed reporting", href: "/admin/revenue", permission: "finance.view" },
      { label: "Payout eligibility", detail: "Bank review and eligible agents", href: "/admin/payouts", permission: "finance.review" },
      { label: "Payout history", detail: "Requests and verified transfers", href: "/admin/withdrawals", permission: "finance.view" },
    ],
    pending: [
      { label: "Paid order without a ticket", detail: "Event ticket issuance is not in this checkout. When it is, an order that is paid but has no ticket will be shown here as an exception." },
    ],
    rules: ["Live checkout, payouts and refunds are not enabled by this work.", "Financial records are append-only; nothing here edits a balance."],
  },
  "app-health": {
    eyebrow: "App Health",
    title: "App Health",
    description: "Failures the team should know about, starting with messages, Feed and Stories.",
    attentionKey: "failures",
    tools: [
      { label: "Push devices & test notifications", detail: "Delivery attempts and receipts", href: "/admin/notifications", permission: "notifications.test" },
      { label: "Recorded product events", detail: "Error codes reported by the app", href: "/admin/workspaces/analytics", permission: "analytics.view" },
      { label: "Message counts & formats", detail: "Messaging volume by day", href: "/admin/messages-statistics", permission: "analytics.view" },
    ],
    pending: [
      { label: "Deployed versions", detail: "App and backend versions per environment need a release manifest endpoint." },
      { label: "Request errors and slow routes", detail: "Needs Worker telemetry (for example Cloudflare analytics) connected to the dashboard." },
      { label: "Feature availability", detail: "Feature flags are read from Worker configuration and are not exposed here yet." },
    ],
    rules: ["The 5,000-session test was a local burst, not evidence of live capacity.", "Staging and production stay separate; nothing here mixes their numbers."],
  },
};

export function SectionHub({ hub }: { hub: keyof typeof HUBS }) {
  const config = HUBS[hub]!;
  const { can, scopedPath } = useAdminContext();
  const [attention, retry] = useResource<AttentionResponse>(config.attentionKey && can("overview.view") ? scopedPath("/v1/admin/attention") : null);
  const item = attention.state === "ready" ? attention.data.items.find((i) => i.key === config.attentionKey) : undefined;
  const tools = config.tools.filter((tool) => can(tool.permission));
  return (
    <PortalShell active="admin" eyebrow={config.eyebrow} title={config.title} description={config.description}>
      <div className="ops-stack">
        {config.attentionKey && (attention.state === "loading" ? <div className="ops-skeleton" aria-busy="true" aria-label="Loading"><div className="ops-skeleton__line" /></div>
          : item ? (
            <section className={`ops-card ops-hub-status ops-tone-card--${item.severity}`}>
              <span className="ops-hub-status__count">{item.count === null ? "—" : formatNumber(item.count)}</span>
              <div><h2>{item.label}</h2><p>{item.detail}</p>{item.breakdown && <ul className="ops-breakdown">{item.breakdown.map((b) => <li key={b.label}><span>{b.label}</span><b>{formatNumber(b.value)}</b></li>)}</ul>}</div>
            </section>
          ) : attention.state === "error" && attention.status !== 403 ? <div className="ops-inline-error" role="alert"><span>Live counts could not load. {attention.error}</span><button type="button" className="ops-link-button" onClick={retry}>Retry</button></div> : null)}
        <section className="ops-grid ops-grid--two">
          <article className="ops-card">
            <header className="ops-card__head"><div><p className="ops-eyebrow">Working now</p><h2>Tools</h2></div></header>
            {tools.length ? <ul className="ops-tool-list">{tools.map((tool) => <li key={tool.href + tool.label}><Link href={tool.href}><span><strong>{tool.label}</strong><small>{tool.detail}</small></span><OpsIcon name="chevron" size={16} /></Link></li>)}</ul> : <p className="ops-empty-inline">None of these tools are part of your access.</p>}
          </article>
          <article className="ops-card">
            <header className="ops-card__head"><div><p className="ops-eyebrow">Planned</p><h2>Not connected yet</h2></div></header>
            <ul className="ops-pending-list">{config.pending.map((p) => <li key={p.label}><span className="ops-status ops-status--unknown"><i aria-hidden="true" />Not connected</span><strong>{p.label}</strong><small>{p.detail}</small></li>)}</ul>
          </article>
        </section>
        <section className="ops-card ops-rules"><h2>Boundaries</h2><ul>{config.rules.map((r) => <li key={r}><OpsIcon name="check" size={16} />{r}</li>)}</ul></section>
      </div>
    </PortalShell>
  );
}
