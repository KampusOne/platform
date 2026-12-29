"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePortalAuth } from "@/components/auth-provider";
import { portalApi, PortalApiError } from "@/lib/api";
import { problem, query } from "./read";

export type Access = { permissions: string[]; universityIds: string[]; allUniversities: boolean; universities: { id: string; name: string }[] };
type Desk = {
  access: Access; schools: { id: string; name: string }[]; school: string; setSchool(id: string): void; schoolName(id: unknown): string;
  can(permission: string): boolean; owner: boolean; at(path: string, values?: Record<string, unknown>): string;
  period: string; setPeriod(period: string): void;
};
const DeskContext = createContext<Desk | null>(null);
/** Opens the drawer with every tool. Noah's page uses it on phones, where it has no other bar. */
export const ToolsContext = createContext<() => void>(() => {});
export function useDesk() { const desk = useContext(DeskContext); if (!desk) throw new Error("useDesk needs the dashboard around it"); return desk; }

const saved = (key: string) => { try { return sessionStorage.getItem(key) ?? ""; } catch { return ""; } };
const save = (key: string, value: string) => { try { sessionStorage.setItem(key, value); } catch { /* private windows */ } };

/** Checks staff access once, then keeps the chosen school and period while people move around. */
export function DeskProvider({ children }: { children: ReactNode }) {
  const { user, signOut } = usePortalAuth();
  const [access, setAccess] = useState<Access>(), [error, setError] = useState<{ text: string; status: number }>(), [turn, setTurn] = useState(0);
  const [school, keepSchool] = useState(""), [period, keepPeriod] = useState(() => saved("k1-period") || "30d");
  useEffect(() => {
    let live = true;
    portalApi<Access>("/v1/admin/access").then((result) => {
      if (!live) return;
      const last = saved(`k1-school:${user?.id}`), allowed = result.allUniversities || result.universityIds.includes(last);
      setAccess(result); setError(undefined); keepSchool(last && allowed ? last : result.allUniversities ? "" : result.universityIds[0] ?? "");
    }, (caught: unknown) => { if (live) setError({ text: problem(caught), status: caught instanceof PortalApiError ? caught.status : 0 }); });
    return () => { live = false; };
  }, [user?.id, turn]);
  const setSchool = useCallback((id: string) => { keepSchool(id); save(`k1-school:${user?.id}`, id); }, [user?.id]);
  const setPeriod = useCallback((next: string) => { keepPeriod(next); save("k1-period", next); }, []);
  const desk = useMemo<Desk | null>(() => {
    if (!access) return null;
    const names = new Map(access.universities.map((item) => [item.id, item.name]));
    return {
      access, schools: access.universities, school, setSchool, period, setPeriod, owner: access.permissions.includes("*") || Boolean(user?.operatorRoles.includes("PLATFORM_ADMIN")),
      schoolName: (id) => id ? names.get(String(id)) ?? "Another school" : "All schools",
      can: (permission) => access.permissions.includes("*") || access.permissions.includes(permission),
      at: (path, values = {}) => query(path, { universityId: school, ...values }),
    };
  }, [access, school, setSchool, period, setPeriod, user]);
  if (desk) return <DeskContext.Provider value={desk}>{children}</DeskContext.Provider>;
  if (!error) return <main className="d-door d-door--quiet" aria-busy="true"><p>Opening the dashboard…</p></main>;
  return <main className="d-door"><section className="d-door__in"><h1>{error.status === 403 ? "This account is not staff" : "The dashboard could not open"}</h1><p>{error.status === 403 ? `You are signed in as ${user?.email}. Ask the platform administrator for staff access, or sign in with another account.` : error.text}</p>
    <div className="d-row">{error.status === 403 ? null : <button type="button" className="d-btn d-btn--main" onClick={() => setTurn((value) => value + 1)}>Try again</button>}<button type="button" className="d-btn" onClick={() => void signOut()}>Sign out</button></div></section></main>;
}
