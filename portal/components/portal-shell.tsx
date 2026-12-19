"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import {portalApi} from '@/lib/api';
import { usePortalAuth } from "@/components/auth-provider";
import { useAdminContext } from "@/components/admin-context";
import { adminModules } from "@/lib/admin-modules";
import { AdminFrame } from "@/components/ops/admin-frame";

export type SurfaceKey = "admin" | "agents" | "engineering";
type PortalShellProps = { active: SurfaceKey; eyebrow: string; title: string; description: string; actions?: ReactNode; children: ReactNode };

export function PortalShell({ active, eyebrow, title, description, actions, children }: PortalShellProps) {
  const { user, signOut } = usePortalAuth();
  const { can } = useAdminContext();
  const [signOutError, setSignOutError] = useState("");
  const [approvedAgent,setApprovedAgent]=useState(false);
  useEffect(()=>{if(active!=='agents'||!user?.id)return;let live=true;void portalApi<{applications:{status:string}[]}>('/v1/applications').then(r=>{if(live)setApprovedAgent(r.applications.some(a=>a.status==='APPROVED'));}).catch(()=>{});return()=>{live=false;};},[active,user?.id]);
  const pathname = usePathname();
  const routeModules = adminModules.filter((module) => module.href === pathname);
  const current = routeModules.find((module) => can(module.permission)) ?? routeModules[0];
  const permitted = active !== "admin" || !routeModules.length || routeModules.some((module) => can(module.permission));
  const initials = user?.email.slice(0, 2).toUpperCase() ?? "K1";
  // Administration uses the V2 operations frame; agent and engineering surfaces are unchanged.
  if (active === "admin") return <AdminFrame eyebrow={eyebrow} title={title} description={description} actions={actions} permitted={permitted} currentLabel={current?.label}>{children}</AdminFrame>;
  return <div className={`portal-frame ${active === "agents" ? "portal-frame--agents" : ""}`}>
    <aside className="sidebar">
      <Link href={`/${active}`} className="brand-link" aria-label="KampusOne workspace home"><Image src="/kampusone-horizontal-ink.png" width={168} height={41} priority alt="KampusOne" /></Link>
      <p className="workspace-label">{active === "agents" ? "Your agent account" : "Engineering"}</p>
      {<nav className="portal-nav" aria-label="Workspaces"><Link className="nav-item" href={`/${active}`} aria-current={pathname === `/${active}` ? "page" : undefined}>{active === "agents" ? approvedAgent ? "My applications" : "Application status" : "System status"}</Link>{active === "agents" && approvedAgent && <><Link className="nav-item" href="/agents/dashboard" aria-current={pathname === "/agents/dashboard" ? "page" : undefined}>Agent dashboard</Link><Link className="nav-item" href="/agents/payouts" aria-current={pathname === "/agents/payouts" ? "page" : undefined}>Payout setup</Link></>}</nav>}
    </aside>
    <div className="portal-content">
      <header className="topbar">
        <div>Signed in to KampusOne</div>
        <div className="operator-menu"><span className="operator-avatar">{initials}</span><span><strong>{user?.email}</strong><small>KampusOne account</small></span><button className="text-button" onClick={() => { setSignOutError(""); void signOut().catch((error: unknown) => setSignOutError(error instanceof Error ? error.message : "Sign out could not be completed. Try again.")); }}>Sign out</button></div>
      </header>
      {signOutError && <p className="form-error" role="alert">{signOutError}</p>}
      <main className="portal-main">
                <header className="portal-header"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h1>{title}</h1>{description && <p className="portal-header__description">{description}</p>}</div>{actions && <div className="portal-header__actions">{actions}</div>}</header>
        {children}
      </main>
    </div>
  </div>;
}
