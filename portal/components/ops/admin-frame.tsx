"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePortalAuth } from "@/components/auth-provider";
import { useAdminContext } from "@/components/admin-context";
import { adminGroups, adminModules, primaryNavigation, type AdminModule } from "@/lib/admin-modules";
import { OpsIcon } from "./icons";
import { useResource } from "./use-resource";
import type { AttentionResponse } from "./types";

type FrameProps = { eyebrow: string; title: string; description: string; actions?: ReactNode; permitted: boolean; currentLabel?: string; children: ReactNode };

function useAttentionBadges() {
  const { can, scopedPath } = useAdminContext();
  const [attention] = useResource<AttentionResponse>(can("overview.view") ? scopedPath("/v1/admin/attention") : null);
  const counts: Record<string, number> = {};
  if (attention.state === "ready") for (const item of attention.data.items) if (item.count) counts[item.key] = item.count;
  return counts;
}

function AllWorkspaces({ pathname, onNavigate }: { pathname: string; onNavigate(): void }) {
  const { user } = usePortalAuth();
  const { can } = useAdminContext();
  const storageKey = `k1-admin-navigation:${user?.id}`;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [favorites, setFavorites] = useState<string[]>([]);
  useEffect(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as { favorites?: string[]; allOpen?: boolean } | null;
      queueMicrotask(() => { if (stored?.favorites) setFavorites(stored.favorites); if (stored?.allOpen) setOpen(true); });
    } catch { /* Preferences are optional. */ }
  }, [storageKey]);
  function persist(next: { favorites?: string[]; allOpen?: boolean }) {
    try {
      const current = JSON.parse(sessionStorage.getItem(storageKey) ?? "{}") as Record<string, unknown>;
      sessionStorage.setItem(storageKey, JSON.stringify({ ...current, ...next }));
    } catch { /* Preferences are optional. */ }
  }
  const normalized = query.trim().toLowerCase();
  const groups = adminGroups
    .filter((group) => group.id !== "daily")
    .map((group) => ({ ...group, items: group.items.filter((item) => can(item.permission) && (!normalized || `${group.label} ${item.label}`.toLowerCase().includes(normalized))) }))
    .filter((group) => group.items.length);
  const favoriteItems = adminModules.filter((item) => favorites.includes(item.id) && item.href && can(item.permission));
  const link = (item: AdminModule) => item.href ? (
    <div className="ops-ws-row" key={item.id}>
      <Link href={item.href} prefetch={false} aria-current={pathname === item.href ? "page" : undefined} onClick={onNavigate}>{item.label}</Link>
      <button type="button" className="ops-ws-fav" aria-pressed={favorites.includes(item.id)} aria-label={`${favorites.includes(item.id) ? "Remove" : "Add"} ${item.label} ${favorites.includes(item.id) ? "from" : "to"} favorites`} onClick={() => { const next = favorites.includes(item.id) ? favorites.filter((f) => f !== item.id) : [...favorites, item.id]; setFavorites(next); persist({ favorites: next }); }}>{favorites.includes(item.id) ? "★" : "☆"}</button>
    </div>
  ) : (
    <div className="ops-ws-row ops-ws-row--planned" key={item.id} title={item.dependency}><span>{item.label}</span><small>Planned</small></div>
  );
  return (
    <section className="ops-ws" aria-label="All workspaces">
      {favoriteItems.length > 0 && <div className="ops-ws-favorites"><p className="ops-nav-caption">Favorites</p>{favoriteItems.map(link)}</div>}
      <button type="button" className="ops-ws-toggle" aria-expanded={open || Boolean(normalized)} aria-controls="ops-ws-list" onClick={() => { setOpen(!open); persist({ allOpen: !open }); }}>
        <OpsIcon name="grid" size={18} /><span>All workspaces</span><span className="ops-ws-toggle__chevron" aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      <div id="ops-ws-list" hidden={!open && !normalized}>
        <label className="ops-ws-search"><OpsIcon name="search" size={16} /><span className="sr-only">Search workspaces</span><input type="search" placeholder="Find a workspace" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        {groups.map((group) => (
          <div className="ops-ws-group" key={group.id}>
            <p className="ops-nav-caption">{group.label}</p>
            {group.items.map(link)}
          </div>
        ))}
        {!groups.length && <p className="ops-empty-inline">No matching workspace.</p>}
      </div>
    </section>
  );
}

function Navigation({ pathname, onNavigate, counts }: { pathname: string; onNavigate(): void; counts: Record<string, number> }) {
  const { can } = useAdminContext();
  const items = primaryNavigation.filter((item) => can(item.permission));
  return (
    <nav className="ops-nav" aria-label="Operations">
      <ul>
        {items.map((item) => {
          const current = item.href === "/admin" ? pathname === "/admin" : pathname === item.href || pathname.startsWith(item.href + "/");
          const count = item.badge === "support" ? counts.support : item.badge === "calendar" ? counts.calendar : item.badge === "moderation" ? counts.moderation : item.badge === "failures" ? counts.failures : item.badge === "payments" ? counts.payments : 0;
          return (
            <li key={item.id}>
              <Link href={item.href} prefetch={false} className="ops-nav__item" aria-current={current ? "page" : undefined} onClick={onNavigate}>
                <OpsIcon name={item.icon} />
                <span>{item.label}</span>
                {count ? <span className={`ops-badge ${item.badge === "failures" || item.badge === "payments" ? "ops-badge--critical" : ""}`} aria-label={`${count} need attention`}>{count > 99 ? "99+" : count}</span> : null}
              </Link>
            </li>
          );
        })}
      </ul>
      <AllWorkspaces pathname={pathname} onNavigate={onNavigate} />
    </nav>
  );
}

function ScopeSelect() {
  const { access, scope, setScope } = useAdminContext();
  if (!access) return null;
  const options = access.universities ?? [];
  if (!access.allUniversities && options.length <= 1) return <span className="ops-scope ops-scope--fixed"><OpsIcon name="home" size={16} />{options[0]?.name ?? "Your university"}</span>;
  return (
    <label className="ops-scope">
      <span className="sr-only">University</span>
      <select value={scope} onChange={(event) => setScope(event.target.value)} aria-label="University">
        {access.allUniversities && <option value="">All universities</option>}
        {options.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
  );
}

export function AdminFrame({ eyebrow, title, description, actions, permitted, currentLabel, children }: FrameProps) {
  const { user, signOut } = usePortalAuth();
  const { can, scopeLabel } = useAdminContext();
  const pathname = usePathname();
  const [drawer, setDrawer] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const drawerRef = useRef<HTMLDivElement>(null);
  const counts = useAttentionBadges();
  const initials = user?.email.slice(0, 2).toUpperCase() ?? "K1";
  useEffect(() => {
    if (!drawer) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setDrawer(false); };
    window.addEventListener("keydown", onKey);
    drawerRef.current?.querySelector<HTMLElement>("a, button")?.focus();
    document.body.classList.add("ops-lock");
    return () => { window.removeEventListener("keydown", onKey); document.body.classList.remove("ops-lock"); };
  }, [drawer]);
  const today = new Intl.DateTimeFormat("en-NG", { timeZone: "Africa/Lagos", weekday: "long", day: "numeric", month: "long" }).format(new Date());
  const tabs = primaryNavigation.filter((item) => ["today", "support-queue", "official-calendar", "milestones"].includes(item.id) && can(item.permission));
  return (
    <div className="ops-frame portal-frame--admin">
      <a className="ops-skip" href="#ops-main">Skip to content</a>
      <aside className="ops-rail" aria-label="Workspace navigation">
        <Link href="/admin" className="ops-brand" aria-label="KampusOne operations home"><Image src="/kampusone-horizontal-primary.png" width={150} height={42} priority alt="KampusOne" /></Link>
        <p className="ops-rail__label">Operations</p>
        <Navigation pathname={pathname} onNavigate={() => undefined} counts={counts} />
        <div className="ops-rail__account">
          <span className="ops-avatar" aria-hidden="true">{initials}</span>
          <span className="ops-rail__who"><strong>{user?.email}</strong><small>Staff access</small></span>
          <button type="button" className="ops-icon-button" aria-label="Sign out" onClick={() => { setSignOutError(""); void signOut().catch((error: unknown) => setSignOutError(error instanceof Error ? error.message : "Sign out could not be completed. Try again.")); }}><OpsIcon name="logout" size={18} /></button>
        </div>
      </aside>

      <header className="ops-mobilebar">
        <Link href="/admin" className="ops-mobilebar__brand" aria-label="KampusOne operations home"><Image src="/brand/kampusone-symbol-gradient.svg" width={30} height={24} alt="" unoptimized /></Link>
        <span className="ops-mobilebar__title">{currentLabel ?? title}</span>
        <button type="button" className="ops-icon-button" aria-expanded={drawer} aria-controls="ops-drawer" aria-label="Open navigation" onClick={() => setDrawer(true)}><OpsIcon name="menu" /></button>
      </header>
      {drawer && (
        <div className="ops-drawer-layer" onClick={(event) => { if (event.target === event.currentTarget) setDrawer(false); }}>
          <div className="ops-drawer" id="ops-drawer" ref={drawerRef} role="dialog" aria-modal="true" aria-label="Navigation">
            <div className="ops-drawer__head">
              <Image src="/kampusone-horizontal-primary.png" width={130} height={36} alt="KampusOne" />
              <button type="button" className="ops-icon-button" aria-label="Close navigation" onClick={() => setDrawer(false)}><OpsIcon name="close" /></button>
            </div>
            <ScopeSelect />
            <Navigation pathname={pathname} onNavigate={() => setDrawer(false)} counts={counts} />
            <div className="ops-rail__account">
              <span className="ops-avatar" aria-hidden="true">{initials}</span>
              <span className="ops-rail__who"><strong>{user?.email}</strong><small>Staff access</small></span>
              <button type="button" className="ops-icon-button" aria-label="Sign out" onClick={() => { void signOut().catch((error: unknown) => setSignOutError(error instanceof Error ? error.message : "Sign out could not be completed. Try again.")); }}><OpsIcon name="logout" size={18} /></button>
            </div>
          </div>
        </div>
      )}

      <div className="ops-body">
        <header className="ops-topbar">
          <nav className="ops-crumbs" aria-label="Breadcrumb"><Link href="/admin">Operations</Link><span aria-hidden="true">/</span><span>{currentLabel ?? title}</span></nav>
          <div className="ops-topbar__right">
            <span className="ops-today"><OpsIcon name="clock" size={16} />{today}</span>
            <ScopeSelect />
          </div>
        </header>
        {signOutError && <p className="form-error" role="alert">{signOutError}</p>}
        <main className="ops-main" id="ops-main">
          <header className="ops-page-head">
            <div>
              {eyebrow && <p className="ops-eyebrow">{eyebrow}</p>}
              <h1>{title}</h1>
              {description && <p className="ops-page-head__desc">{description}</p>}
              <p className="ops-scope-caption">Showing <strong>{scopeLabel}</strong></p>
            </div>
            {actions && permitted && <div className="ops-page-head__actions">{actions}</div>}
          </header>
          {permitted ? children : <section className="ops-state ops-state--error" role="alert"><h2>This workspace is restricted</h2><p>Your staff access does not include this area. Ask a platform administrator if you need it.</p></section>}
        </main>
      </div>

      <nav className="ops-tabbar" aria-label="Quick navigation">
        {tabs.map((item) => {
          const current = item.href === "/admin" ? pathname === "/admin" : pathname.startsWith(item.href);
          const count = item.badge === "support" ? counts.support : item.badge === "calendar" ? counts.calendar : 0;
          return <Link key={item.id} href={item.href} prefetch={false} aria-current={current ? "page" : undefined}><span className="ops-tabbar__icon"><OpsIcon name={item.icon} />{count ? <i className="ops-tabbar__dot" aria-label={`${count} waiting`} /> : null}</span><span>{item.label}</span></Link>;
        })}
        <button type="button" onClick={() => setDrawer(true)} aria-label="More workspaces"><span className="ops-tabbar__icon"><OpsIcon name="grid" /></span><span>More</span></button>
      </nav>
    </div>
  );
}
