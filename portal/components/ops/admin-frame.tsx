"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePortalAuth } from "@/components/auth-provider";
import { useAdminContext } from "@/components/admin-context";
import { primaryNavigation, shortcuts, visibleTools, type AdminModule } from "@/lib/admin-modules";
import { OpsIcon } from "./icons";
import { useResource } from "./use-resource";
import type { AttentionResponse } from "./types";

type FrameProps = { eyebrow: string; title: string; description: string; actions?: ReactNode; permitted: boolean; currentLabel?: string; children: ReactNode };
type Preferences = { favorites: string[]; collapsed: boolean };
type Overlay = "tools" | "drawer" | null;
const labels: Record<string, string> = { users: "Student directory", "application-review": "Applications", campaigns: "Email campaigns", "analytics-reports": "Reports", "order-management": "Orders" };
const icons: Record<string, string> = { users: "user", "application-review": "file", campaigns: "mail", "analytics-reports": "chart", "order-management": "cart" };

function usePreferences(key: string) {
  const [value, update] = useState<Preferences>(() => {
    try {
      const raw = JSON.parse(sessionStorage.getItem(key) ?? "{}");
      return { favorites: Array.isArray(raw?.favorites) ? raw.favorites.filter((id: unknown) => typeof id === "string") : [], collapsed: raw?.collapsed === true };
    } catch { return { favorites: [], collapsed: false }; }
  });
  function save(change: Partial<Preferences>) {
    const next = { ...value, ...change };
    update(next);
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* Optional on shared devices. */ }
  }
  return { ...value, save };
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

function Tools({ favorites, toggle, close }: { favorites: string[]; toggle(id: string): void; close(): void }) {
  const { can } = useAdminContext();
  const [query, search] = useState("");
  const [group, select] = useState("");
  const groups = visibleTools(can, query, group);
  const pathname = usePathname();
  const first = groups.flatMap(section => section.items).find(item => item.href);
  const results = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  function renderItem(item: AdminModule) {
    const pinned = favorites.includes(item.id);
    return (
      <div key={item.id} className="ops-tool-row">
        {item.href ? <>
          <Link href={item.href} onClick={close} prefetch={false} aria-current={pathname === item.href ? "page" : undefined}>
            {item.label}<OpsIcon name="chevron" size={15} />
          </Link>
          <button type="button" className="ops-pin" aria-label={`${pinned ? "Unpin" : "Pin"} ${item.label}`} aria-pressed={pinned} onClick={() => toggle(item.id)}><OpsIcon name="pin" size={17} /></button>
        </> : <span title={item.dependency}>{item.label}<small>Planned</small></span>}
      </div>
    );
  }
  return (
    <>
      <header className="ops-finder__head">
        <OpsIcon name="search" />
        <input ref={input} type="search" aria-label="Search tools" placeholder="Search tools and reports"
          onChange={event => { search(event.target.value); select(""); results.current?.scrollTo(0, 0); }}
          onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing && first) results.current?.querySelector("a")?.click(); }}
          value={query} />
        <button type="button" className="ops-icon-button" aria-label="Close tools" onClick={close}><OpsIcon name="close" /></button>
      </header>
      <div className="ops-finder__options">
        <select aria-label="Filter by category" value={group} onChange={event => { select(event.target.value); results.current?.scrollTo(0, 0); }}>
          <option value="">All categories</option>
          {visibleTools(can).map(section => <option key={section.id} value={section.id}>{section.label}</option>)}
        </select>
        <span role="status">{groups.reduce((sum, section) => sum + section.items.length, 0)} results</span>
      </div>
      <div className="ops-finder__results" ref={results}>
        {groups.map(section => <section key={section.id}>
          <h2>{section.label}</h2>
          {section.items.map(renderItem)}
        </section>)}
        {!groups.length && <p className="ops-empty-inline">No matches in your workspaces.</p>}
      </div>
      <footer className="ops-finder__foot"><OpsIcon name="pin" size={16} />Pin a tool to keep it in the sidebar.</footer>
    </>
  );
}

export function AdminFrame({ eyebrow, title, description, actions, permitted, currentLabel, children }: FrameProps) {
  const { user, signOut } = usePortalAuth();
  const { can, scopeLabel, scopedPath } = useAdminContext();
  const { favorites, collapsed, save } = usePreferences(`k1-admin-navigation:${user?.id}`);
  const pathname = usePathname();
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [signOutError, setSignOutError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const [attention] = useResource<AttentionResponse>(can("overview.view") ? scopedPath("/v1/admin/attention") : null);
  const initials = user?.email.slice(0, 2).toUpperCase() ?? "K1";
  const pinned = shortcuts(can, favorites);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        setOverlay(open => open === "tools" ? null : "tools");
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    const node = dialog.current;
    if (!overlay || !node) return;
    node.showModal();
    node.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
    document.body.classList.add("ops-lock");
    return () => { node.close(); document.body.classList.remove("ops-lock"); };
  }, [overlay]);
  const close = () => setOverlay(null);
  const launch = () => setOverlay("tools");
  function navLink(href: string, icon: string, label: string, count = 0) {
    const current = pathname === href || href !== "/admin" && pathname.startsWith(href + "/");
    return (
      <Link href={href} title={label} aria-label={count ? `${label}, ${count} waiting` : label}
        className="ops-nav__item" prefetch={false} aria-current={current ? "page" : undefined} onClick={close}>
        <OpsIcon name={icon}/><span className="ops-nav__text">{label}</span>
        {count > 0 && <span className="ops-badge">{count > 99 ? "99+" : count}</span>}
      </Link>
    );
  }
  const navigation = (
    <>
      <nav className="ops-nav" aria-label="Operations">
        <button type="button" className="ops-launch" aria-label="Explore tools" title="Explore tools" onClick={launch}>
          <OpsIcon name="grid" /><span className="ops-nav__text">Explore tools</span><kbd>{typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"} K</kbd>
        </button>
        <p className="ops-nav-caption">Workspace</p>
        <ul>
          {primaryNavigation.filter(item => can(item.permission)).map(item => (
            <li key={item.id}>{navLink(item.href, item.icon, item.label, item.badge ? attention.data?.items.find(i => i.key === item.badge)?.count ?? 0 : 0)}</li>
          ))}
        </ul>
        {!!pinned.length && <>
          <p className="ops-nav-caption">{favorites.length ? "Pinned" : "Shortcuts"}</p>
          <ul>{pinned.map(item => <li key={item.id}>{navLink(item.href, icons[item.id] ?? "pin", labels[item.id] ?? item.label)}</li>)}</ul>
        </>}
      </nav>
      <div className="ops-rail__account">
        <span className="ops-avatar" aria-hidden="true">{initials}</span>
        <span className="ops-rail__who"><strong>{user?.email}</strong><small>Staff account</small></span>
        <button type="button" className="ops-icon-button" aria-label="Sign out" title="Sign out" onClick={() => {
          close();
          setSignOutError("");
          void signOut().catch((error: unknown) => setSignOutError(error instanceof Error ? error.message : "Sign out could not be completed. Try again."));
        }}><OpsIcon name="logout" size={18} /></button>
      </div>
    </>
  );
  return (
    <div className={`ops-frame portal-frame--admin${collapsed ? " ops-frame--compact" : ""}`}>
      <a className="ops-skip" href="#ops-main">Skip to content</a>
      <aside className="ops-rail" id="ops-rail" aria-label="Workspace navigation">
        <Link href="/admin" className="ops-brand" aria-label="KampusOne operations home">
          <Image src={collapsed ? "/brand/kampusone-symbol-gradient.svg" : "/kampusone-horizontal-ink.png"} width={collapsed ? 32 : 138} height={34} priority alt="KampusOne" unoptimized />
        </Link>
        {navigation}
      </aside>
      <header className="ops-mobilebar">
        <button type="button" className="ops-icon-button" onClick={() => setOverlay("drawer")} aria-label="Open navigation"><OpsIcon name="menu" /></button>
        <span className="ops-mobilebar__title">{title}</span>
        <button type="button" className="ops-icon-button" aria-label="Explore tools" onClick={launch}><OpsIcon name="search" /></button>
      </header>
      {overlay && (
        <dialog ref={dialog} className={overlay === "tools" ? "ops-finder" : "ops-drawer-layer"} aria-label={overlay === "tools" ? "Explore tools" : "Navigation"}
          onKeyDown={event => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.preventDefault(); close(); }
          }}
          onCancel={close} onClick={event => { if (event.target === event.currentTarget) close(); }}>
          {overlay === "tools" ? (
            <Tools favorites={favorites} close={close} toggle={id => save({favorites: favorites.includes(id) ? favorites.filter(f => f !== id) : [...favorites, id]})} />
          ) : (
            <div className="ops-drawer">
              <div className="ops-drawer__head">
                <Image src="/kampusone-horizontal-ink.png" width={130} height={32} alt="KampusOne" />
                <button type="button" className="ops-icon-button" aria-label="Close navigation" onClick={close}><OpsIcon name="close" /></button>
              </div>
              <ScopeSelect />
              {navigation}
            </div>
          )}
        </dialog>
      )}
      <div className="ops-body">
        <header className="ops-topbar">
          <button type="button" title={collapsed ? "Expand sidebar" : "Collapse sidebar"} className="ops-icon-button"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed} aria-controls="ops-rail"
            onClick={() => save({collapsed:!collapsed})}><OpsIcon name="rail" /></button>
          <nav className="ops-crumbs" aria-label="Breadcrumb"><Link href="/admin">Operations</Link><OpsIcon name="chevron" size={14} /><span>{currentLabel ?? title}</span></nav>
          <div className="ops-topbar__right">
            <button type="button" className="ops-search-key" onClick={launch}><OpsIcon name="search" size={18} />Find a tool</button>
            <ScopeSelect />
          </div>
        </header>
        {signOutError && <p className="form-error" role="alert">{signOutError}</p>}
        <main className="ops-main" id="ops-main">
          <header className="ops-page-head">
            <div>
              {eyebrow && eyebrow !== title && eyebrow !== "Operations" && <p className="ops-eyebrow">{eyebrow}</p>}
              <h1>{title}</h1>
              {description && <p className="ops-page-head__desc">{description}</p>}
              <p className="ops-scope-caption">{scopeLabel}</p>
            </div>
            {actions && permitted && <div className="ops-page-head__actions">{actions}</div>}
          </header>
          {permitted ? children : <section className="ops-state ops-state--error" role="alert"><h2>This workspace is restricted</h2><p>Your staff access does not include this area. Ask a platform administrator if you need it.</p></section>}
        </main>
      </div>
    </div>
  );
}
