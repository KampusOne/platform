"use client";
import { useRef, useState } from "react";
import { useDesk } from "../context";
import { FileButton, upload } from "../files";
import { count, day, plural } from "../format";
import { Icon } from "../icons";
import { problem, useRead } from "../read";
import { Block, Button, Check, Empty, Field, Head, Note, Pick, Schools, Search, Sheet, Show, Status, Table, Text, useAct, useToast } from "../ui";

type Song = { id: string; title: string; artist: string; mood: string; licence: string; licenceEndsOn: string | null; durationMs: number; schoolIds: string[]; status: string; revision: number; uses: number; createdAt: string; playable: boolean; url: string | null; addedBy: string | null };
const length = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.round(ms % 60000 / 1000)).padStart(2, "0")}`;
/** "I got it from Xender" says where the file came from. A licence says who allowed it. */
const onlySource = (licence: string) => /xender|share ?it|whats ?app|telegram|you ?tube|tik ?tok|instagram|facebook|tubidy|mp3 ?juice|naijaloaded|audiomack|boomplay|spotify|soundcloud|google|internet|online|download|my phone|a friend|quick ?share|bluetooth/i.test(licence)
  && !/permi|licen[cs]e|agree|contract|sign(?:ed|ature)|royalt|owner|rights|allowed|approved|label|cc[ -]?(?:by|0)|creative commons|public domain|my own|i (?:made|wrote|own|composed|produced)|invoice|receipt|bought|purchased|paid/i.test(licence);
/** The browser reads the real length of the file before it is sent. */
const measure = (file: File) => new Promise<number>((resolve, reject) => { const audio = new Audio(), url = URL.createObjectURL(file); audio.preload = "metadata"; audio.onloadedmetadata = () => { URL.revokeObjectURL(url); if (Number.isFinite(audio.duration)) resolve(Math.round(audio.duration * 1000)); else reject(new Error("The length of this file could not be read. Try an MP3 or M4A file.")); }; audio.onerror = () => { URL.revokeObjectURL(url); reject(new Error("This is not a sound file that phones can play. Use MP3 or M4A.")); }; audio.src = url; });

export default function Songs() {
  const { can, schoolName } = useDesk(), read = useRead<{ songs: Song[] }>("/v1/admin/songs"), [text, setText] = useState(""), [open, setOpen] = useState<Song | "new" | null>(null), [playing, setPlaying] = useState(""), player = useRef<HTMLAudioElement>(null), toast = useToast(), manage = can("content.manage");
  async function play(song: Song) {
    const node = player.current;
    if (!node) return;
    if (playing === song.id) { node.pause(); setPlaying(""); return; }
    if (!song.url) { toast("This song is hidden or its licence has ended, so it cannot play.", true); return; }
    try { node.src = song.url; await node.play(); setPlaying(song.id); } catch (caught) { toast(problem(caught), true); }
  }
  return <><Head title="Music" lead="Songs that people can put on their stories. Add only music that KampusOne has a licence for.">{manage ? <Button kind="main" icon="plus" onClick={() => setOpen("new")}>Add a song</Button> : null}</Head><audio ref={player} hidden onEnded={() => setPlaying("")} />
    <Block title={read.data ? plural(read.data.songs.length, "song") : "Songs"} side={<Search value={text} onChange={setText} placeholder="Song or artist" />}><Show read={read} rows={6}>{(data) => <Table label="Songs" rows={data.songs.filter((song) => `${song.title} ${song.artist}`.toLowerCase().includes(text.trim().toLowerCase()))} keyOf={(song) => song.id} onOpen={manage ? setOpen : undefined} empty={<Empty title={text ? "No song matches" : "No songs yet"} action={manage && !text ? <Button kind="main" onClick={() => setOpen("new")}>Add the first song</Button> : undefined}>Once you add one, people can choose it when they post a story.</Empty>} columns={[{ label: "Song", show: (song) => <>{song.title}<span className="d-sub">{song.artist}{song.mood ? `, ${song.mood}` : ""}</span></>, phone: "full" }, { label: "Listen", show: (song) => <Button small icon={playing === song.id ? "pause" : "play"} label={playing === song.id ? `Stop ${song.title}` : `Play ${song.title}`} onClick={() => void play(song)} /> }, { label: "Length", show: (song) => length(song.durationMs), phone: "hide" }, { label: "Used in", show: (song) => plural(song.uses, "story", "stories"), phone: "hide" }, { label: "Schools", show: (song) => { const ids = song.schoolIds; return ids.length === 1 ? schoolName(ids[0]) : ids.length ? plural(ids.length, "school") : "All schools"; }, phone: "hide" }, { label: "Licence ends", show: (song) => song.licenceEndsOn ? day(song.licenceEndsOn) : "No end date", phone: "hide" }, { label: "State", show: (song) => <Status value={song.status} />, end: true, phone: "lead" }]} />}</Show></Block>
    {open ? <EditSong song={open === "new" ? null : open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); read.reload(); }} /> : null}</>;
}
function EditSong({ song, onClose, onDone }: { song: Song | null; onClose(): void; onDone(): void }) {
  const { act, busy } = useAct(), [file, setFile] = useState<File | null>(null), [ms, setMs] = useState(song?.durationMs ?? 0), [title, setTitle] = useState(song?.title ?? ""), [artist, setArtist] = useState(song?.artist ?? ""), [mood, setMood] = useState(song?.mood ?? ""), [licence, setLicence] = useState(song?.licence ?? ""), [ends, setEnds] = useState(song?.licenceEndsOn?.slice(0, 10) ?? ""), [schools, setSchools] = useState<string[]>(song?.schoolIds ?? []), [status, setStatus] = useState(song?.status ?? "ACTIVE"), [sure, setSure] = useState(false), [sending, setSending] = useState(false), [error, setError] = useState("");
  const details = { title: title.trim(), artist: artist.trim(), mood: mood.trim() || "Campus", licence: licence.trim(), licenceEndsOn: ends || null, schoolIds: schools }, source = onlySource(details.licence), ready = details.title && details.artist && details.licence.length > 4 && !source && (song || file && ms >= 5000 && sure);
  async function choose(next: File) { setError(""); try { setMs(await measure(next)); setFile(next); if (!title) { const [who, ...rest] = next.name.replace(/\.\w+$/, "").replace(/_/g, " ").split(" - "); if (rest.length) { setArtist(who!.trim()); setTitle(rest.join(" - ").trim()); } else setTitle(who!.trim()); } } catch (caught) { setError(problem(caught)); } }
  async function save() {
    setError("");
    if (song) { const failed = await act("PATCH", `/v1/admin/songs/${song.id}`, { ...details, status, revision: song.revision }, "Song saved", onDone); if (failed) setError(failed); return; }
    setSending(true);
    try { const media = await upload(file!, "resource", undefined, "song"), failed = await act("POST", "/v1/admin/songs", { ...details, mediaId: media.id, durationMs: ms, rightsConfirmed: true }, "Song added", onDone); if (failed) setError(failed); } catch (caught) { setError(problem(caught)); } finally { setSending(false); }
  }
  return <Sheet title={song ? song.title : "Add a song"} lead={song ? `${song.artist}, used in ${count(song.uses)} stories` : "MP3 or WAV up to 25 MB, or M4A up to 10 MB."} onClose={onClose} foot={<Button kind="main" busy={busy || sending} disabled={!ready} onClick={() => void save()}>{sending ? "Uploading…" : song ? "Save the song" : "Add the song"}</Button>}>{error ? <Note tone="bad">{error}</Note> : null}
    {song ? null : <div className="d-row"><FileButton accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,.mp3,.m4a,.wav" label={file ? "Choose another file" : "Choose the sound file"} onFile={(next) => void choose(next)} />{file ? <span className="d-row"><Icon name="music" size={18} />{file.name}, {length(ms)}</span> : null}</div>}
    <div className="d-grid2"><Field label="Title"><Text value={title} onChange={setTitle} max={120} /></Field><Field label="Artist"><Text value={artist} onChange={setArtist} max={120} /></Field><Field label="Mood" hint="For example: happy, calm, afrobeats"><Text value={mood} onChange={setMood} max={30} /></Field>{song ? <Field label="State"><Pick value={status} onChange={setStatus} options={[{ value: "ACTIVE", label: "People can use it" }, { value: "PAUSED", label: "Hidden for now" }, { value: "REMOVED", label: "Removed, also from old stories" }]} /></Field> : null}</div>
    <Field label="Licence" hint="Who gave permission, and the number or date of the agreement."><Text rows={2} value={licence} onChange={setLicence} max={600} /></Field>{source ? <Note tone="warn">That says where the file came from, not who allowed it. Songs from a file-sharing app or a download site belong to the artist or the label, and the app can be reported for using them. Add music you made, music that is free to use, or songs whose owner agreed, and write that here.</Note> : null}<Field label="Licence ends" hint="The song stops being offered on this day. Leave empty if it has no end."><Text type="date" value={ends} onChange={setEnds} /></Field><Schools label="Schools" value={schools} onChange={setSchools} everyone="All schools" />
    {song ? null : <Check on={sure} onChange={setSure}>KampusOne has the right to let people use this song in their stories</Check>}</Sheet>;
}
