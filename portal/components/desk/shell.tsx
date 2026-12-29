"use client";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePortalAuth } from "@/components/auth-provider";
import { useDesk } from "./context";
import { count } from "./format";
import { Icon } from "./icons";
import { NoahPanel, useNoah } from "./noah";
import { query, useRead, useSettled } from "./read";
import { hrefOf, noahPage, pathOf, roomOf, rooms, sections, type Room, type Section } from "./rooms";
import { Face, Sheet, useToast, type Person } from "./ui";

type Queues = Partial<Record<string, number>>;
const phoneRooms = ["today", "money", "people"];

export function Shell({ children }: { children: ReactNode }) {
  const path = pathOf(usePathname()), { can, owner, at } = useDesk(), { mine, open, setOpen, ask } = useNoah();
  const [finding, setFinding] = useState(false), [menu, setMenu] = useState(false);
  const work = useRead<{ queues: Queues }>(can("overview.view") ? at("/v1/admin/queues") : null, { every: 60_000 });
  const allowed = useMemo(() => rooms.map((room) => ({ ...room, sections: room.sections.filter((section) => can(section.need) && (!section.owner || owner)) })).filter((room) => room.sections.length), [can, owner]);
  const waiting = (section: Section) => (section.badge ?? []).reduce((sum, key) => sum + (work.data?.queues[key] ?? 0), 0);
  const roomWaiting = (room: Room) => room.sections.reduce((sum, section) => sum + waiting(section), 0);
  const room = allowed.find((item) => item.id === roomOf(path)?.id);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setFinding((value) => !value); } };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);
  const tabs = room && room.sections.length > 1 ? <nav className="d-tabs" aria-label={room.label}>{room.sections.map((section) => { const n = waiting(section); return <Link key={section.path} href={hrefOf(section.path)} className="d-tab" prefetch={false} aria-current={section.path === path ? "page" : undefined}>{section.label}{n ? <b aria-label={`${n} waiting`}>{count(n)}</b> : null}</Link>; })}</nav> : null;
  const roomLink = (item: Room, className: string) => { const n = roomWaiting(item); return <Link key={item.id} href={hrefOf(item.sections[0]!.path)} className={className} prefetch={false} aria-current={item.id === room?.id ? "true" : undefined}><Icon name={item.icon} size={22} />{item.label}{n ? <span className="d-count" aria-label={`${n} waiting`}>{n > 99 ? "99+" : n}</span> : null}</Link>; };
  return <div className="d-frame">
    <a className="d-skip" href="#d-main">Skip to the page</a>
    <aside className="d-dock"><Link href="/admin" className="d-logo" aria-label="Campus One dashboard" prefetch={false}><Image src="/brand/kampusone-symbol-gradient.svg" width={34} height={34} alt="" priority unoptimized /></Link>
      <nav className="d-rooms" aria-label="Rooms">{allowed.map((item) => roomLink(item, "d-room"))}</nav>
      {mine ? <div className="d-dock__foot"><button type="button" className="d-ask" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="noah" size={23} />Ask Noah</button></div> : null}</aside>
    <div className="d-sheet"><div className="d-body">
      <div className="d-top"><div className="d-top__in"><span className="d-roomname">{room?.label ?? "Noah"}</span>{tabs ?? <span className="d-tabs" />}
        <div className="d-top__right"><SchoolPick /><button type="button" className="d-btn d-btn--small d-btn--square d-btn--plain" aria-label="Find a page or a person" title="Find a page or a person (Ctrl K)" onClick={() => setFinding(true)}><Icon name="search" /></button><Me /></div></div>
        {tabs ? <div className="d-phonetabs">{tabs}</div> : null}</div>
      <main className="d-main" id="d-main" tabIndex={-1}>{children}</main>
    </div>{open && path !== "noah" ? <NoahPanel onClose={() => setOpen(false)} /> : null}</div>
    <nav className="d-phonebar" aria-label="Main">{allowed.filter((item) => phoneRooms.includes(item.id)).slice(0, 2).map((item) => roomLink(item, ""))}
      {mine ? <button type="button" className="d-phonebar__noah" aria-label="Ask Noah" onClick={() => setOpen(true)}><Icon name="noah" size={27} /></button> : null}
      {allowed.filter((item) => phoneRooms.includes(item.id)).slice(2).map((item) => roomLink(item, ""))}
      <button type="button" onClick={() => setMenu(true)}><Icon name="all" size={22} />All rooms</button></nav>
    {finding ? <Finder onClose={() => setFinding(false)} onAsk={(text) => { setFinding(false); ask(text); }} /> : null}
    {menu ? <Sheet title="All rooms" onClose={() => setMenu(false)}><div className="d-all">{allowed.map((item) => <section key={item.id}><h3><Icon name={item.icon} size={22} />{item.label}</h3>{item.sections.map((section) => <Link key={section.path} href={hrefOf(section.path)} prefetch={false} onClick={() => setMenu(false)}>{section.label}{waiting(section) ? ` (${waiting(section)} waiting)` : ""}</Link>)}</section>)}</div></Sheet> : null}
  </div>;
}

function SchoolPick() {
  const { access, schools, school, setSchool, schoolName } = useDesk();
  if (!access.allUniversities && schools.length < 2) return <span className="d-hint">{schoolName(school)}</span>;
  return <select className="d-input d-input--small" style={{ maxWidth: "min(230px, 40vw)" }} aria-label="School" value={school} onChange={(event) => setSchool(event.target.value)}>{access.allUniversities ? <option value="">All schools</option> : null}{schools.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>;
}
function Me() {
  const { user, signOut } = usePortalAuth(), { owner } = useDesk(), toast = useToast(), [open, setOpen] = useState(false);
  return <><button type="button" aria-label="Your account" title={user?.email} onClick={() => setOpen(true)}><Face name={user?.email} /></button>
    {open ? <Sheet title="Your account" lead={user?.email} onClose={() => setOpen(false)} foot={<button type="button" className="d-btn" onClick={() => void signOut().catch(() => toast("Sign out did not finish. Try again.", true))}><Icon name="out" size={18} />Sign out</button>}><p>{owner ? "You are a platform administrator. You can open every room and change every setting." : "You see the rooms that your staff access includes."}</p></Sheet> : null}</>;
}

/** Ctrl K: pages, people, or hand the words to Noah. */
function Finder({ onClose, onAsk }: { onClose(): void; onAsk(text: string): void }) {
  const { can, owner } = useDesk(), { mine } = useNoah(), router = useRouter(), box = useRef<HTMLDialogElement>(null), [text, setText] = useState(""), [on, setOn] = useState(0);
  const late = useSettled(text.trim(), 300), found = useRead<{ users: Person[] }>(late.length > 2 && can("users.view") ? query("/v1/admin/users", { q: late }) : null);
  useEffect(() => { const node = box.current; node?.showModal(); return () => node?.close(); }, []);
  const parts = text.toLowerCase().split(/\s+/).filter(Boolean);
  const pages = sections.filter((section) => can(section.need) && (!section.owner || owner) && parts.every((part) => `${section.label} ${section.title} ${section.also ?? ""} ${roomOf(section.path)?.label ?? ""}`.toLowerCase().includes(part))).slice(0, parts.length ? 7 : 9);
  const people = late.length > 2 ? (found.data?.users ?? []).slice(0, 5) : [];
  const items = [...pages.map((section) => ({ id: `p-${section.path}`, go: () => { router.push(hrefOf(section.path)); onClose(); } })), ...people.map((person) => ({ id: `u-${person.id}`, go: () => { router.push(`/admin/people?person=${person.id}`); onClose(); } })), ...(mine && text.trim() ? [{ id: "noah", go: () => onAsk(text.trim()) }] : [])];
  const live = Math.min(on, Math.max(0, items.length - 1)), marked = items[live]?.id;
  return <dialog ref={box} className="d-find" aria-label="Find" onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="d-find__in"><Icon name="search" /><input autoFocus value={text} placeholder={mine ? "Find a page or a person, or ask Noah" : "Find a page or a person"} aria-label="Find" onChange={(event) => { setText(event.target.value); setOn(0); }} onKeyDown={(event) => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOn((live + (event.key === "ArrowDown" ? 1 : items.length - 1)) % Math.max(1, items.length)); } if (event.key === "Enter" && !event.nativeEvent.isComposing) items[live]?.go(); }} /></div>
    <div className="d-find__list">{pages.length ? <><h3>Pages</h3>{pages.map((section, index) => <button key={section.path} type="button" data-on={marked === `p-${section.path}`} onClick={() => items[index]?.go()}><Icon name={section === noahPage ? "noah" : roomOf(section.path)?.icon ?? "right"} size={19} />{section.title}<small>{roomOf(section.path)?.label}</small></button>)}</> : null}
      {people.length ? <><h3>People</h3>{people.map((person, index) => <button key={person.id} type="button" data-on={marked === `u-${person.id}`} onClick={() => items[pages.length + index]?.go()}><Face name={person.display_name || person.email} src={person.profile_image_url} />{person.display_name || "No name yet"}<small>{person.email}</small></button>)}</> : null}
      {mine && text.trim() ? <><h3>Noah</h3><button type="button" data-on={marked === "noah"} onClick={() => onAsk(text.trim())}><Icon name="noah" size={19} />Ask: {text.trim()}</button></> : null}</div>
  </dialog>;
}
