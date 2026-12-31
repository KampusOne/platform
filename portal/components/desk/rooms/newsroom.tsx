"use client";
import { useRef, useState } from "react";
import { portalApi } from "@/lib/api";
import { useDesk } from "../context";
import { plural, when, words } from "../format";
import { Icon } from "../icons";
import { LinkSheet } from "../link";
import { problem, useRead } from "../read";
import { Block, Button, Check, Empty, Field, Go, Head, Note, Pick, Schools, Segments, Sheet, Show, Switch, Tag, Text, useAct } from "../ui";

type Picture = { kind: "DRAWING" | "PHOTO" | "OWN" | "NONE"; credit?: string; problem?: string };
type Story = { id: string; url: string; source: string; sourceTitle: string; happened: string | null; headline: string; body: string; topic: string; reach: "SCHOOLS" | "EVERYONE"; schools: string[]; readers: string; why: string; weight: number; picture: Picture; image: string | null; trend: boolean; state: string; posts: number; firstPost: string | null; found: string; decided: string | null };
type Out = { id: string; headline: string; readers: string; empty?: boolean };
type Room = { settings: { on: boolean; hours: number[]; auto: boolean }; state: { at?: string; running?: string | null; problem?: string | null; unavailable?: string[]; found?: number }; stories: Story[]; counts: Partial<Record<"READY" | "POSTED" | "SKIPPED", number>>; topics: string[]; regions: string[]; states: string[]; kinds?: { value: string; label: string }[] };
const base = "/v1/admin/newsletter/room", clock = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`;
const topicName: Record<string, string> = { gate: "Campus gate", exam: "Exam", vote: "Election", tech: "Technology", work: "Jobs", stage: "Show", power: "Electricity", rain: "Flood or rain", court: "Court", books: "Library" };

export default function Newsroom() {
  const { owner } = useDesk(), [tab, setTab] = useState("READY"), read = useRead<Room>(`${base}?state=${tab}`, { every: 15_000 }), { run, busy } = useAct(), [chosen, setChosen] = useState<string[]>([]), [editing, setEditing] = useState<string | null>(null), [setup, setSetup] = useState(false), [link, setLink] = useState(""), [out, setOut] = useState<Out[]>([]);
  const data = read.data, stories = data?.stories ?? [], picked = stories.filter((story) => chosen.includes(story.id)), open = stories.find((story) => story.id === editing), looking = Boolean(data?.state.running);
  const send = (path: "post" | "skip", ids: string[]) => void run("POST", `${base}/${path}`, { ids }, null, (result) => { setChosen([]); read.reload(); if (path === "post") setOut((result.done as Out[] | undefined) ?? []); }, 40_000);
  return <><Head title="Newsroom" lead="Noah reads the news, writes the campus stories in his own words and adds a picture. You decide what goes out."><Button icon="edit" onClick={() => setSetup(true)}>Times</Button><Button kind="main" icon="news" busy={busy || looking} onClick={() => void run("POST", `${base}/look`, {}, "Noah is reading the news", read.reload)}>{looking ? "Reading" : "Look now"}</Button></Head>
    <div className="d-row" style={{ marginBottom: 18 }}><Segments label="Stories" value={tab} onChange={(value) => { setTab(value); setChosen([]); }} options={[{ value: "READY", label: "Ready", count: data?.counts.READY }, { value: "POSTED", label: "Posted" }, { value: "SKIPPED", label: "Skipped" }]} />
      {data ? <span className="d-hint">{looking ? "Noah is reading the news. New stories show here in one to three minutes." : data.state.at ? `Last look: ${when(data.state.at)}.${data.settings.on ? ` Next: ${nextOf(data.settings.hours)}.` : ""}` : data.settings.on ? `First look: ${nextOf(data.settings.hours)}.` : "Noah does not look by himself."}{data.settings.auto ? " He posts sure stories himself." : ""}</span> : null}</div>
    {data?.state.problem ? <div style={{ marginBottom: 16 }}><Note tone="warn">{data.state.problem}</Note></div> : null}
    {out.length ? <div style={{ marginBottom: 16 }}><Note><strong>{plural(out.length, "story is", "stories are")} live.</strong> {out.map((item) => `${item.headline}: for ${item.readers}${item.empty ? ", where nobody has joined yet" : ""}.`).join(" ")}</Note></div> : null}
    <Show read={read} rows={8}>{() => stories.length ? <ul className="d-news">{stories.map((story, index) => <li key={story.id} className={chosen.includes(story.id) ? "is-chosen" : undefined}>
      <Cover story={story} />
      <div className="d-news__in"><div className="d-row d-news__top"><span className="d-news__for"><Icon name={story.reach === "EVERYONE" ? "globe" : "campus"} size={16} />{story.readers}</span>{story.weight >= 5 ? <Tag tone="warn">Important</Tag> : null}{story.trend ? <Tag tone="note">Trending</Tag> : null}</div>
        <h3>{tab === "READY" ? <span className="d-news__n">{index + 1}</span> : null}{story.headline}</h3><p className="d-news__body">{story.body}</p>
        <p className="d-hint"><a className="d-link" href={story.url} target="_blank" rel="noreferrer">{story.source || "Source"}</a>{story.happened ? `, ${when(story.happened)}` : ""}. {story.why}</p>
        <div className="d-row">{tab === "READY" ? <><Button kind="main" busy={busy} onClick={() => send("post", [story.id])}>Post</Button><Button disabled={busy} onClick={() => setEditing(story.id)}>Edit</Button><Button disabled={busy} onClick={() => send("skip", [story.id])}>Skip</Button><Check on={chosen.includes(story.id)} onChange={(on) => setChosen(on ? [...chosen, story.id] : chosen.filter((id) => id !== story.id))}>Choose</Check></>
          : tab === "POSTED" ? <span className="d-hint">{plural(story.posts, "post")}, {when(story.decided)}</span> : <><Button busy={busy} onClick={() => setEditing(story.id)}>Edit and bring back</Button></>}{tab === "POSTED" && story.firstPost ? <Button small onClick={() => setLink(`https://kampusone.app/s/post/${story.firstPost}`)}>Open the post</Button> : null}</div></div></li>)}</ul>
      : <Empty title={tab === "READY" ? "Nothing is waiting" : tab === "POSTED" ? "Nothing posted yet" : "Nothing skipped"}>{tab === "READY" ? <p>{looking ? "Noah is reading the news now." : "Press “Look now”, or wait for the next time."}</p> : null}</Empty>}</Show>
    {picked.length ? <div className="d-save" role="region" aria-label="Chosen stories"><span>{plural(picked.length, "story", "stories")} chosen</span><Button onClick={() => setChosen([])}>Clear</Button><Button disabled={busy} onClick={() => send("skip", chosen)}>Skip them</Button><Button kind="main" busy={busy} onClick={() => send("post", chosen)}>Post them</Button></div> : null}
    {open && data ? <Editor key={open.id} story={open} room={data} onClose={() => setEditing(null)} onDone={() => { setEditing(null); if (tab !== "READY") setTab("READY"); read.reload(); }} onPicture={read.reload} /> : null}
    {link ? <LinkSheet key={link} link={link} onClose={() => setLink("")} /> : null}
    {setup && data ? <Times now={data.settings} owner={owner} onClose={() => setSetup(false)} onDone={() => { setSetup(false); read.reload(); }} /> : null}</>;
}
function nextOf(hours: number[]) {
  if (!hours.length) return "never";
  const now = new Date(Date.now() + 3_600_000).getUTCHours(), today = hours.filter((hour) => hour > now);
  return today.length ? `today at ${clock(today[0]!)}` : `tomorrow at ${clock(hours[0]!)}`;
}
function Cover({ story }: { story: Story }) {
  // eslint-disable-next-line @next/next/no-img-element -- drawn for this story and kept beside the pictures of posts
  return <div className="d-news__pic">{story.image ? <img src={story.image} alt={`Picture for: ${story.headline}`} loading="lazy" /> : <span>{story.picture.kind === "NONE" ? "No picture" : story.picture.problem ?? "The picture is being made"}</span>}</div>;
}

function Editor({ story, room, onClose, onDone, onPicture }: { story: Story; room: Room; onClose(): void; onDone(): void; onPicture(): void }) {
  const { act, run, busy } = useAct(), [now, setNow] = useState(story), [headline, setHeadline] = useState(story.headline), [body, setBody] = useState(story.body), [everyone, setEveryone] = useState(story.reach === "EVERYONE"), [schools, setSchools] = useState(story.schools), [group, setGroup] = useState(""), [trend, setTrend] = useState(story.trend), [error, setError] = useState(""), file = useRef<HTMLInputElement>(null);
  const picture = (value: Record<string, unknown>) => run("POST", `${base}/${story.id}/picture`, value, null, (result) => { setNow(result.story as Story); onPicture(); }, 45_000);
  async function own(chosen: File | undefined) {
    if (!chosen) return;
    const form = new FormData(); form.append("file", chosen); form.append("kind", "post"); setError("");
    let address = "";
    const failed = await act("POST", "/v1/media/upload", form, null, (result) => { address = String(result.url ?? ""); }, 60_000);
    if (failed || !address) setError(failed ?? "The picture did not upload."); else await picture({ kind: "OWN", photo: address });
  }
  const save = () => { setError(""); void act("PATCH", `${base}/${story.id}`, { headline: headline.trim(), body: body.trim(), reach: everyone ? "EVERYONE" : "SCHOOLS", schools: everyone ? [] : schools, ...(group && !everyone ? { group } : {}), trend }, "Saved", onDone, 60_000).then((failed) => { if (failed) setError(failed); }); };
  const region = (name: string) => { if (name) void portalApi<{ schools: string[] }>(`${base}/region?name=${encodeURIComponent(name)}`).then((found) => { setGroup(schools.length ? "" : name); setSchools((old) => [...new Set([...old, ...found.schools])]); }, (failed: unknown) => setError(problem(failed))); };
  return <Sheet wide title="Edit the story" lead={`From ${story.source}: ${story.sourceTitle}`} onClose={onClose} foot={<Button kind="main" busy={busy} disabled={headline.trim().length < 3 || body.trim().length < 3 || !everyone && !schools.length} onClick={save}>Save</Button>}>
    {error ? <Note tone="bad">{error}</Note> : null}
    <div className="d-news__edit"><div><Cover story={now} /><div className="d-row" style={{ marginTop: 10 }}><Button small busy={busy} onClick={() => void picture({ kind: "DRAWING", another: true })}>Another drawing</Button><Button small disabled={busy || everyone || schools.length !== 1} onClick={() => void picture({ kind: "PHOTO" })}>Photo of the school</Button><Button small disabled={busy} onClick={() => file.current?.click()}>My own picture</Button><Button small kind="plain" disabled={busy} onClick={() => void picture({ kind: "NONE" })}>No picture</Button><input ref={file} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => { void own(event.target.files?.[0]); event.target.value = ""; }} /></div>
        <div style={{ marginTop: 10 }}><Field label="Scene" hint={now.picture.credit ? `${now.picture.credit}. The name of the photographer goes out with the post.` : "The headline is written on the picture. It changes when you save a new one."}><Pick value={now.topic} disabled={busy} onChange={(topic) => void picture({ kind: "DRAWING", topic })} options={room.topics.map((topic) => ({ value: topic, label: topicName[topic] ?? words(topic) }))} /></Field></div></div>
      <div className="d-stack d-stack--tight"><Field label="Headline"><Text value={headline} onChange={setHeadline} max={180} /></Field><Field label="Text"><Text rows={7} value={body} onChange={setBody} max={2600} /></Field>
        <Switch on={everyone} onChange={setEveryone} title="Every school sees it" note="One post for all universities" />
        {everyone ? null : <><Schools value={schools} onChange={setSchools} label={`Schools (${schools.length})`} hint="Only students of these schools see it." /><Field label="Add a whole group" hint="A kind of university, a region or a state."><Pick value="" onChange={region} options={[{ value: "", label: "Choose" }, ...(room.kinds ?? []), ...room.regions.map((name) => ({ value: name, label: words(name) })), ...room.states.map((name) => ({ value: name, label: name === "FCT" ? "Abuja" : `${name} State` }))]} /></Field>{schools.length ? <div><Button small kind="plain" onClick={() => { setSchools([]); setGroup(""); }}>Remove all schools</Button></div> : null}</>}
        <Switch on={trend} onChange={setTrend} title="Hold it in Trending for a day" /></div></div>
  </Sheet>;
}
function Times({ now, owner, onClose, onDone }: { now: Room["settings"]; owner: boolean; onClose(): void; onDone(): void }) {
  const { act, busy } = useAct(), [on, setOn] = useState(now.on), [hours, setHours] = useState(now.hours), [auto, setAuto] = useState(now.auto), [error, setError] = useState("");
  const save = () => { setError(""); void act("PUT", `${base}/settings`, { on, hours, auto }, "Saved", onDone).then((failed) => { if (failed) setError(failed); }); };
  return <Sheet title="When Noah looks for news" lead="Nigerian time. Each look uses a part of the free AI allowance that Kira shares, so two a day are a good number." onClose={onClose} foot={<Button kind="main" busy={busy} disabled={on && !hours.length} onClick={save}>Save</Button>}>
    {error ? <Note tone="bad">{error}</Note> : null}
    <Switch on={on} onChange={setOn} title="Noah looks by himself" />
    {on ? <div className="d-field" style={{ marginTop: 18 }}><span className="d-legend">Times</span><div className="d-chips">{[6, 7, 8, 10, 12, 14, 16, 18, 20, 21].map((hour) => <button key={hour} type="button" className="d-chip" aria-pressed={hours.includes(hour)} disabled={!hours.includes(hour) && hours.length >= 4} onClick={() => setHours(hours.includes(hour) ? hours.filter((other) => other !== hour) : [...hours, hour].sort((a, b) => a - b))}>{clock(hour)}</button>)}</div></div> : null}
    <div style={{ marginTop: 18 }}><Switch on={auto} disabled={!owner || !on} onChange={setAuto} title="Noah posts sure stories himself" note="Only important ones, with a full report that names the schools. The others still wait for you." /></div>
    {auto ? <div style={{ marginTop: 14 }}><Note tone="warn">Students see these posts before you do. Noah tells you each time, and you can take a post down from the feed.</Note></div> : null}
  </Sheet>;
}
export const NewsBlock = () => <Block title="News that Noah finds"><p className="d-hint">He reads the news twice a day, writes the campus stories and adds a picture.</p><div style={{ marginTop: 12 }}><Go href="/admin/content/news" icon="news">Open the newsroom</Go></div></Block>;
