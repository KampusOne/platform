"use client";
import { useState } from "react";
import type { Point } from "./charts";
import { useDesk } from "./context";
import { FileButton, shrink, upload, type Uploaded } from "./files";
import { number, today } from "./format";
import { useRead } from "./read";
import type { Period, Slot } from "./types";
import { Button, Check, useToast, Field, People, Pick, Segments, Sheet, Text, Trouble, useAct, type Person } from "./ui";

export const periods = [
  { value: "today", label: "Today" }, { value: "yesterday", label: "Yesterday" }, { value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" }, { value: "90d", label: "Last 90 days" },
  { value: "month", label: "This month" }, { value: "last_month", label: "Last month" }, { value: "year", label: "This year" }, { value: "all", label: "All time" }, { value: "custom", label: "Choose dates" },
];
const against: Record<string, string> = { today: "yesterday by now", yesterday: "the day before", "7d": "the 7 days before", "30d": "the 30 days before", "90d": "the 90 days before", month: "last month by now", last_month: "the month before" };
export const comparedWith = (period: Period) => against[period.key] ?? "the period before";

/** One period for every chart on the page, kept while moving between rooms. */
export function PeriodPick() {
  const { period, setPeriod } = useDesk(), [choosing, setChoosing] = useState(false), custom = period.includes(".."), [from = "", to = ""] = custom ? period.split("..") : [];
  const [start, setStart] = useState(from || today().slice(0, 8) + "01"), [end, setEnd] = useState(to || today());
  return <><Pick small label="Period" value={custom ? "custom" : period} onChange={(value) => value === "custom" ? setChoosing(true) : setPeriod(value)} options={custom ? periods.map((item) => item.value === "custom" ? { ...item, label: `${from} to ${to}` } : item) : periods} />
    {custom ? <Button small icon="edit" label="Change the dates" onClick={() => setChoosing(true)} /> : null}
    {choosing ? <Sheet title="Choose dates" onClose={() => setChoosing(false)} foot={<Button kind="main" disabled={!start || !end || start > end} onClick={() => { setPeriod(`${start}..${end}`); setChoosing(false); }}>Show these dates</Button>}><div className="d-grid2"><Field label="From"><Text type="date" value={start} onChange={setStart} /></Field><Field label="To"><Text type="date" value={end} onChange={setEnd} /></Field></div></Sheet> : null}</>;
}

const dayMonth = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }), monthOnly = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "short", year: "2-digit" });
/** The API sends only the hours or days on which something happened. The quiet ones are zero, not missing. */
export function fill(slots: readonly Slot[], period: Period, keys: string[]): Point[] {
  const found = new Map(slots.map((slot) => [slot.at, slot])), at = new Date(Date.parse(period.start) + 36e5), end = Date.parse(period.end) + 36e5, points: Point[] = [];
  at.setUTCMinutes(0, 0, 0);
  if (period.bucket !== "hour") at.setUTCHours(0);
  if (period.bucket === "week") at.setUTCDate(at.getUTCDate() - (at.getUTCDay() + 6) % 7);
  if (period.bucket === "month") at.setUTCDate(1);
  while (at.getTime() < end && points.length < 800) {
    const key = at.toISOString().slice(0, 16), slot = found.get(key);
    points.push({ label: period.bucket === "hour" ? key.slice(11) : period.bucket === "month" ? monthOnly.format(at) : dayMonth.format(at), values: keys.map((name) => number(slot?.[name])) });
    if (period.bucket === "hour") at.setUTCHours(at.getUTCHours() + 1); else if (period.bucket === "month") at.setUTCMonth(at.getUTCMonth() + 1); else at.setUTCDate(at.getUTCDate() + (period.bucket === "week" ? 7 : 1));
  }
  // The last day (or hour) is still running, so its low number is not a fall.
  const last = points.at(-1);
  if (last && points.length > 1 && ["7d", "30d", "90d", "month", "year", "all", "today"].includes(period.key)) last.open = true;
  return points;
}

const styles=[
  {value:"announcement",label:"Announcement"},
  {value:"reminder",label:"Reminder"},
  {value:"promotion",label:"Promotion"},
  {value:"support",label:"Support"},
  {value:"urgent",label:"Urgent update"},
];
const destinations=[
  ["","Read only"],["school","Choose institution"],["upload","Upload timetable"],["timetable","View timetable"],
  ["settings","Settings"],["profile","Profile setup"],["study","Study notebook"],["results","CGPA"],
  ["calendar","Academic calendar"],["kira","Kira"],["plans","Subscription plans"],["feed","Feed"],
  ["store","Marketplace"],["tutorials","Tutorials"],["agents","Agent dashboard"],["events","Events"],
  ["map","Map"],["messages","Messages"],["support","Contact support"],["appeals","Appeals"],["alerts","Notification preferences"],
].map(([value,label])=>({value:value!,label:label!}));

/** A phone push is an optional pointer to the same private inbox item. */
export function NoticeSheet({ to = [], onClose }: { to?: Person[]; onClose(): void }) {
  const { school, schoolName, access } = useDesk(), [people, setPeople] = useState(to), [who, setWho] = useState(to.length ? "people" : "school"), [title, setTitle] = useState(""), [body, setBody] = useState("");
  const [requestId] = useState(() => crypto.randomUUID()), [sure, setSure] = useState(false), [error, setError] = useState(""), { act, busy } = useAct();
  const [template,setTemplate]=useState("announcement"),[opens,go]=useState(""),[button,label]=useState("");
  const [push,setPush]=useState(true),[image,picture]=useState<Uploaded|null>(null),[loading,wait]=useState(false),toast=useToast();
  const everyone = who === "school", target = everyone ? school ? `everyone at ${schoolName(school)}` : "everyone on KampusOne" : people.length === 1 ? people[0]!.display_name || people[0]!.email : `${people.length} people`;
  const destination=destinations.find(item=>item.value===opens)?.label??"Open";
  async function send() {
    setError("");
    const failed = await act("POST", "/v1/admin/notices", {
      requestId,userIds:everyone?[]:people.map(person=>person.id),schoolId:everyone&&school?school:null,
      title:title.trim(),body:body.trim(),template,push,
      ...(opens?{opens,button:button.trim()||destination}:{}),...(image?{imageId:image.id}:{})
    },null,result=>{
      const {people:n,phones}=result as {people:number;phones:number};
      if(!n) {setError("No new notices were queued. Check the recipients or whether you already sent this notice."); setSure(false);return;}
      toast(`Added to ${n} ${n===1?"inbox":"inboxes"}.`+(push?` ${phones} signed-in accounts have a phone registered.`:""));
      onClose();
    });
    if (failed) { setError(failed); setSure(false); }
  }
  async function attach(file:File){
    if(loading||busy)return;
    wait(true);setError("");
    try{
      const saved=await upload(await shrink(file,1440),"post");
      if(!saved.url)throw Error("No preview was returned. Please upload this picture again.");
      picture(saved);
    }catch(error){setError(error instanceof Error?error.message:"Upload failed. Please try again.");}
    finally{wait(false);}
  }
  const ready=!loading && title.trim().length>2 && body.trim().length>2 && (everyone ? Boolean(school)||access.allUniversities : people.length>0);
  return <Sheet title="Send a notice" lead={sure?"Review the full message before sending.":"Reach students in their inbox, with an optional phone alert."} onClose={onClose} foot={sure ? <><Button disabled={busy} onClick={() => setSure(false)}>Go back</Button><Button kind="main" busy={busy} onClick={() => void send()}>Send to {target}</Button></> : <Button kind="main" disabled={!ready} onClick={() => setSure(true)}>Check and send</Button>}>
    <Trouble text={error} />
    {sure ? <>
      <section className="d-notice-card" data-template={template}>
        <span>{styles.find(item=>item.value===template)?.label}</span>
        {/* eslint-disable-next-line @next/next/no-img-element -- image chosen by this operator */}
        {image?.url&&<img src={image.url} alt="Notice banner"/>}
        <h3>{title}</h3><p>{body}</p>
        {opens&&<b>{button.trim()||destination} →</b>}
      </section>
      <p className="d-hint">{push?"Inbox and push":"Inbox only"} · {target}.{opens?" Opens "+destination+".":""} This cannot be recalled.</p>
    </> : <>
      <Segments label="Who gets it" value={who} onChange={setWho} options={[{value:"people",label:"Certain people"},{value:"school",label:school?"The whole school":"Everyone"}]}/>
      {everyone ? <p className="d-hint">Goes to {target}. Change the school at the top of the page.</p> : <People label="People" value={people} onChange={setPeople}/>}
      <Field label="Template"><Pick options={styles} value={template} onChange={setTemplate}/></Field>
      <Field label="Title" hint={`${title.length} of 100`}><Text value={title} onChange={setTitle} max={100}/></Field>
      <Field label="Message" hint={`${body.length} of 600`}><Text rows={5} value={body} onChange={setBody} max={600}/></Field>
      <div className="d-stack d-stack--tight">
        {image?.url&&<>
          {/* eslint-disable-next-line @next/next/no-img-element -- preview the selected banner */}
          <img style={{maxHeight:185,maxWidth:"100%",borderRadius:12}} src={image.url} alt="Banner preview"/>
          <Button small onClick={()=>picture(null)}>Remove banner</Button>

        </>}
        <FileButton accept="image/jpeg,image/webp,image/png" label={image?"Replace banner":"Add banner"} busy={loading} onFile={file=>void attach(file)}/>
        <p className="d-hint">Use a public image. Keep personal information and private evidence out of banners.</p>
      </div>
      <Field label="Button destination"><Pick options={destinations} value={opens} onChange={go}/></Field>
      {opens&&<Field label="Button text"><Text value={button} onChange={label} max={32} placeholder={destination}/></Field>}
      <Check on={push} onChange={setPush}>Also send a push notification</Check>
    </>}
  </Sheet>;
}

type Badge = { badge: { display_name: string | null; verified: boolean; kind: "STANDARD" | "ALUMNI" } };
/** Gives or takes a badge without opening the whole record first. */
export function BadgeSheet({ onClose }: { onClose(): void }) {
  const { act, busy } = useAct(), [who, setWho] = useState<Person[]>([]), [choice, setChoice] = useState("STANDARD"), [reason, setReason] = useState("Known campus figure"), [error, setError] = useState(""), path = who[0] ? `/v1/admin/public-badges/${who[0].id}` : null, read = useRead<Badge>(path), now = read.data?.badge, has = now?.verified ? now.kind : "NONE";
  return <Sheet title="Give a badge" lead="It shows beside the name everywhere in the app. A verified account also reaches further in the feed." onClose={onClose} foot={<Button kind="main" busy={busy} disabled={!now || choice === has || reason.trim().length < 6} onClick={() => { if (!now || !path) return; setError(""); void act("PUT", path, { verified: choice !== "NONE", kind: choice === "ALUMNI" ? "ALUMNI" : "STANDARD", expected: now.verified, expectedKind: now.kind, reason: reason.trim() }, choice === "NONE" ? "Badge removed" : "Badge given", onClose).then((failed) => { if (failed) setError(failed); }); }}>{choice === "NONE" ? "Take the badge away" : "Give the badge"}</Button>}>
    <Trouble text={error || read.error} /><People one label="Who" value={who} onChange={setWho} />
    {now ? <p className="d-hint">{has === "NONE" ? "No badge now." : has === "ALUMNI" ? "Has the alumni badge now." : "Has the verified badge now."}</p> : null}
    <div className="d-field"><span className="d-legend">Badge</span><Segments label="Badge" value={choice} onChange={setChoice} options={[{ value: "STANDARD", label: "Verified" }, { value: "ALUMNI", label: "Alumni" }, { value: "NONE", label: "None" }]} /></div>
    <Field label="Reason" hint="Kept in the audit log."><Text value={reason} onChange={setReason} max={300} /></Field></Sheet>;
}
