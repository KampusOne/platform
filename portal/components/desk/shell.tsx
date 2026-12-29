"use client";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { usePortalAuth } from "@/components/auth-provider";
import { ToolsContext, useDesk } from "./context";
import { count } from "./format";
import { Icon } from "./icons";
import { LinkSheet, isAppLink } from "./link";
import { chooseLook, useDark, useLook, type Look } from "./look";
import { NoahPanel, useNoah } from "./noah";
import { query, useRead, useSettled } from "./read";
import { hrefOf, pathOf, roomOf, rooms, type Room, type Section } from "./rooms";
import { Face, Segments, Sheet, useToast, type Person } from "./ui";

type Queues = Partial<Record<string, number>>;
type Allowed = Room & { sections: Section[] };
const phoneRooms = ["today", "money", "people"];
const kept = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };

export function Shell({ children }: { children: ReactNode }) {
  const path = pathOf(usePathname()), { can, owner, at } = useDesk(), { mine, open, setOpen } = useNoah();
  const [menu, setMenu] = useState<"" | "tools" | "find">(""), [slim, setSlim] = useState(() => kept("k1-tools") === "slim"), search = useRef<HTMLInputElement>(null);
  const work = useRead<{ queues: Queues }>(can("overview.view") ? at("/v1/admin/queues") : null, { every: 60_000 });
  const allowed = useMemo(() => rooms.map((room) => ({ ...room, sections: room.sections.filter((section) => can(section.need) && (!section.owner || owner)) })).filter((room) => room.sections.length), [can, owner]);
  const waiting = useCallback((section: Section) => (section.badge ?? []).reduce((sum, key) => sum + (work.data?.queues[key] ?? 0), 0), [work.data]);
  const room = allowed.find((item) => item.id === roomOf(path)?.id), total = allowed.flatMap((item) => item.sections).reduce((sum, section) => sum + waiting(section), 0);
  const narrow = (value: boolean) => { setSlim(value); try { localStorage.setItem("k1-tools", value ? "slim" : "wide"); } catch { /* private windows */ } };
  useEffect(() => {
    /** On a wide screen the field is always there. On a phone the tools open first. */
    const find = () => { if (window.matchMedia("(max-width: 1020px)").matches) setMenu("find"); else { setSlim(false); requestAnimationFrame(() => search.current?.focus()); } };
    const keys = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); find(); } };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
  // On a phone the row of pages is longer than the screen, so the open one is brought into view.
  useEffect(() => { document.querySelectorAll(".d-tab[aria-current]").forEach((tab) => { const row = tab.parentElement; if (row && row.scrollWidth > row.clientWidth) row.scrollLeft = (tab as HTMLElement).offsetLeft - row.clientWidth / 2 + (tab as HTMLElement).offsetWidth / 2; }); }, [path, room?.id]);
  const tabs = room && room.sections.length > 1 ? <nav className="d-tabs" aria-label={room.label}>{room.sections.map((section) => { const n = waiting(section); return <Link key={section.path} href={hrefOf(section.path)} className="d-tab" prefetch={false} aria-current={section.path === path ? "page" : undefined}>{section.label}{n ? <b aria-label={`${n} waiting`}>{count(n)}</b> : null}</Link>; })}</nav> : <span className="d-tabs" />;
  const phoneLink = (id: string) => { const item = allowed.find((entry) => entry.id === id); if (!item) return null; const n = item.sections.reduce((sum, section) => sum + waiting(section), 0); return <Link key={id} href={hrefOf(item.sections[0]!.path)} prefetch={false} aria-current={item.id === room?.id ? "true" : undefined}><Icon name={item.icon} size={22} />{item.label}{n ? <span className="d-count" aria-label={`${n} waiting`}>{n > 99 ? "99+" : n}</span> : null}</Link>; };
  const beside = open && path !== "noah", openTools = () => setMenu("tools");
  return <ToolsContext.Provider value={openTools}><div className={`d-frame${slim ? " is-slim" : ""}${path === "noah" ? " is-chat" : ""}`}>
    <a className="d-skip" href="#d-main">Skip to the page</a>
    <div className="d-body">
      <div className="d-top"><div className="d-top__in"><Link href="/admin" className="d-logo" aria-label="Campus One dashboard" prefetch={false}><Image src="/brand/kampusone-symbol-gradient.svg" width={30} height={30} alt="" priority unoptimized /></Link>
        <span className="d-roomname">{room?.label ?? "Noah"}</span>{tabs}
        <div className="d-top__right"><SchoolPick /><button type="button" className="d-top__menu" aria-label={total ? `All tools, ${total} waiting` : "All tools"} onClick={() => setMenu("tools")}><Icon name="menu" size={22} />{total ? <i /> : null}</button></div></div>
        <div className="d-phonetabs">{tabs}</div></div>
      <main className="d-main" id="d-main" tabIndex={-1}>{children}</main>
    </div>
    {beside ? <NoahPanel onClose={() => setOpen(false)} /> : null}
    <aside className="d-tools" aria-label="Tools"><Tools rooms={allowed} path={path} waiting={waiting} slim={slim} field={search} onSlim={narrow} /></aside>
    <nav className="d-phonebar" aria-label="Main">{phoneRooms.slice(0, 2).map(phoneLink)}
      {mine ? <Link href="/admin/noah" className="d-phonebar__noah" aria-label="Ask Noah" prefetch={false}><Icon name="noah" size={27} /></Link> : null}
      {phoneRooms.slice(2).map(phoneLink)}
      <button type="button" onClick={() => setMenu("tools")}><Icon name="all" size={22} />Tools</button></nav>
    {menu ? <Drawer label="All tools" onClose={() => setMenu("")}><Tools rooms={allowed} path={path} waiting={waiting} typing={menu === "find"} onClose={() => setMenu("")} /></Drawer> : null}
  </div></ToolsContext.Provider>;
}

/** Comes in from the right, over the page. */
function Drawer({ label, onClose, children }: { label: string; onClose(): void; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { const node = box.current; node?.showModal(); return () => node?.close(); }, []);
  return <dialog ref={box} className="d-drawer" aria-label={label} onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>{children}</dialog>;
}

/** Every page of the dashboard in one place, with a search that also finds people and hands anything else to Noah. */
function Tools({ rooms: list, path, waiting, slim, typing, field, onSlim, onClose }: { rooms: Allowed[]; path: string; waiting(section: Section): number; slim?: boolean; typing?: boolean; field?: RefObject<HTMLInputElement | null>; onSlim?(value: boolean): void; onClose?(): void }) {
  const { can } = useDesk(), { mine, ask, open, setOpen } = useNoah(), router = useRouter(), [text, setText] = useState(""), [link, setLink] = useState<string | null>(null), linked = isAppLink(text) && can("content.view");
  const late = useSettled(text.trim(), 300), found = useRead<{ users: Person[] }>(late.length > 2 && can("users.view") ? query("/v1/admin/users", { q: late }) : null);
  const parts = text.toLowerCase().split(/\s+/).filter(Boolean), hit = (section: Section, room: Room) => parts.every((part) => `${section.label} ${section.title} ${section.also ?? ""} ${room.label}`.toLowerCase().includes(part));
  const shown = list.map((room) => ({ ...room, sections: room.sections.filter((section) => hit(section, room)) })).filter((room) => room.sections.length), people = late.length > 2 ? (found.data?.users ?? []).slice(0, 5) : [];
  const first = shown[0]?.sections[0], done = () => { setText(""); onClose?.(); }, hand = () => { ask(text.trim()); done(); };
  const go = () => { if (linked) { setLink(text.trim()); setText(""); } else if (first) { router.push(hrefOf(first.path)); done(); } else if (people[0]) { router.push(`/admin/people?person=${people[0].id}`); done(); } else if (mine && text.trim()) hand(); };
  return <>
    <div className="d-tools__head"><Link href="/admin" className="d-tools__name" prefetch={false} onClick={onClose}><Image src="/brand/kampusone-symbol-gradient.svg" width={28} height={28} alt="" unoptimized /><span>Campus One</span></Link>
      {onClose ? <button type="button" className="d-tools__x" aria-label="Close" onClick={onClose}><Icon name="close" /></button> : <button type="button" className="d-tools__x" aria-label={slim ? "Show the names of the tools" : "Show only the icons"} title={slim ? "Wider" : "Narrower"} onClick={() => onSlim?.(!slim)}><Icon name="panel" /></button>}</div>
    {slim ? null : <form className="d-tools__find" role="search" onSubmit={(event) => { event.preventDefault(); go(); }}><Icon name="search" size={18} /><input ref={field} value={text} autoFocus={typing} placeholder="Find a tool, person or link" aria-label="Find a tool or a person, or paste a link from the app" onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape" && text) { event.stopPropagation(); setText(""); } }} />{text ? <button type="button" aria-label="Clear" onClick={() => setText("")}><Icon name="close" size={16} /></button> : null}</form>}
    <div className="d-tools__list">
      {mine && !text ? (path === "noah" || onClose ? <Link href="/admin/noah" className="d-tools__noah" prefetch={false} title="Noah" aria-current={path === "noah" ? "page" : undefined} onClick={onClose}><Icon name="noah" size={21} /><span>Ask Noah</span></Link> : <button type="button" className="d-tools__noah" aria-expanded={open} title="Ask Noah" onClick={() => setOpen(!open)}><Icon name="noah" size={21} /><span>Ask Noah</span></button>) : null}
      {shown.map((room) => <section key={room.id} aria-label={room.label}><h2>{room.label}</h2><div className="d-tools__set">{room.sections.map((section) => { const n = waiting(section); return <Link key={section.path} href={hrefOf(section.path)} className="d-tool" prefetch={false} title={slim ? section.title : undefined} aria-current={section.path === path ? "page" : undefined} onClick={done}><Icon name={section.icon} size={20} /><span>{section.label}</span>{n ? <b aria-label={`${n} waiting`}>{n > 99 ? "99+" : n}</b> : null}</Link>; })}</div></section>)}
      {people.length ? <section aria-label="People"><h2>People</h2><div className="d-tools__people">{people.map((person) => <Link key={person.id} href={`/admin/people?person=${person.id}`} prefetch={false} onClick={done}><Face name={person.display_name || person.email} src={person.profile_image_url} /><span>{person.display_name || "No name yet"}<small>{person.email}</small></span></Link>)}</div></section> : null}
      {linked ? <button type="button" className="d-tools__noah" onClick={() => { setLink(text.trim()); setText(""); }}><Icon name="link" size={21} /><span>Open this link</span></button> : null}
      {text && mine ? <button type="button" className="d-tools__noah" onClick={hand}><Icon name="noah" size={21} /><span>Ask Noah: {text}</span></button> : null}
      {text && !shown.length && !people.length && !mine ? <p className="d-hint">Nothing matches “{text}”.</p> : null}
    </div>
    <Me slim={slim ?? false} />
    {link ? <LinkSheet key={link} link={link} onClose={() => { setLink(null); onClose?.(); }} /> : null}
  </>;
}

function SchoolPick() {
  const { access, schools, school, setSchool, schoolName } = useDesk();
  if (!access.allUniversities && schools.length < 2) return <span className="d-hint">{schoolName(school)}</span>;
  return <select className="d-input d-input--small" style={{ maxWidth: "min(230px, 40vw)" }} aria-label="School" value={school} onChange={(event) => setSchool(event.target.value)}>{access.allUniversities ? <option value="">All schools</option> : null}{schools.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>;
}
function Me({ slim }: { slim: boolean }) {
  const { user, signOut } = usePortalAuth(), { owner } = useDesk(), toast = useToast(), dark = useDark(), look = useLook(), [open, setOpen] = useState(false);
  return <><div className="d-tools__foot"><button type="button" className="d-tools__me" aria-label="Your account" title={user?.email} onClick={() => setOpen(true)}><Face name={user?.email} />{slim ? null : <span>{user?.email}<small>{owner ? "Owner" : "Staff"}</small></span>}</button>
    <button type="button" className="d-tools__look" aria-label={dark ? "Light look" : "Dark look"} title={dark ? "Light look" : "Dark look"} onClick={() => chooseLook(dark ? "light" : "dark")}><Icon name={dark ? "sun" : "moon"} size={20} /></button></div>
    {open ? <Sheet title="Your account" lead={user?.email} onClose={() => setOpen(false)} foot={<button type="button" className="d-btn" onClick={() => void signOut().catch(() => toast("Sign out did not finish. Try again.", true))}><Icon name="out" size={18} />Sign out</button>}><p>{owner ? "You are the owner. You can open every tool and change every setting. Revenue totals, wallet totals and Noah are visible to you alone." : "You see the tools that your staff access includes. Ask the owner if you need another one."}</p><div className="d-field" style={{ marginTop: 20 }}><span className="d-legend">Look</span><Segments label="Look" value={look} onChange={(value) => chooseLook(value as Look)} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "device", label: "Like this device" }]} /></div></Sheet> : null}</>;
}
