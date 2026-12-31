"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AuthorChoice, AuthorPreview, type Authors } from "../authors";
import { useDesk } from "../context";
import { shrink, upload } from "../files";
import { count, day, fromLocalInput, localInput, plural, slug as toSlug, when } from "../format";
import { Icon, type IconName } from "../icons";
import { useNoah } from "../noah";
import { problem, useRead } from "../read";
import { headingsOf, plainText, readingMinutes, RichText, VideoFrame, videoOf } from "../rich-text";
import { Block, Button, Check, Decide, Empty, Field, Go, Head, Note, Pick, Search, Segments, Sheet, Show, Table, Tag, Text, useAct, useToast } from "../ui";

type Article = { id: string; slug: string; title: string; excerpt: string; body: string; cover_url: string; cover_urls: string[]; author_name: string; status: "DRAFT" | "PUBLISHED" | "ARCHIVED"; revision: number; published_at: string | null; created_at: string; updated_at: string; seo_title: string; seo_description: string; category: string; tags: string[]; cover_alt: string; video_url: string; hide_from_search: boolean };
type Draft = { id?: string; revision?: number; slug: string; title: string; excerpt: string; body: string; covers: string[]; coverAlt: string; author: string; status: Article["status"]; seoTitle: string; seoDescription: string; category: string; tags: string; video: string; hidden: boolean; publishAt: string };
const site = "https://kampusone.app", empty: Draft = { slug: "", title: "", excerpt: "", body: "", covers: [], coverAlt: "", author: "KampusOne team", status: "DRAFT", seoTitle: "", seoDescription: "", category: "Campus life", tags: "", video: "", hidden: false, publishAt: "" };
const categories = ["Campus life", "Study tips", "Product news", "Marketplace", "Admissions", "Money", "Opportunities", "How to"];
const from = (row: Article): Draft => ({ id: row.id, revision: row.revision, slug: row.slug, title: row.title, excerpt: row.excerpt, body: row.body, covers: row.cover_urls.length ? row.cover_urls : row.cover_url ? [row.cover_url] : [], coverAlt: row.cover_alt, author: row.author_name, status: row.status, seoTitle: row.seo_title, seoDescription: row.seo_description, category: row.category, tags: row.tags.join(", "), video: row.video_url, hidden: row.hide_from_search, publishAt: row.published_at && Date.parse(row.published_at) > Date.now() ? localInput(row.published_at) : "" });
const state = (row: Article, now: number) => row.status === "ARCHIVED" ? { label: "Taken down", tone: "plain" as const } : row.status === "DRAFT" ? { label: "Draft", tone: "warn" as const } : row.published_at && Date.parse(row.published_at) > now ? { label: "Planned", tone: "plain" as const } : { label: "Published", tone: "good" as const };
const list = (text: string) => [...new Set(text.split(",").map((tag) => tag.trim().toLowerCase()).filter((tag) => tag.length > 1))].slice(0, 10);

export default function Blog() {
  const { can, school } = useDesk(), { mine, ask } = useNoah(), read = useRead<{ articles: Article[] }>(school ? null : "/v1/website/admin/articles"), [edit, setEdit] = useState<Draft | null>(null), [text, setText] = useState(""), [kind, setKind] = useState("all"), [now] = useState(() => Date.now()), manage = can("content.manage");
  if (school) return <><Head title="Blog" /><Empty title="The blog belongs to every school">Choose “All schools” at the top to write for it.</Empty></>;
  if (edit) return <Editor key={edit.id ?? "new"} start={edit} onClose={() => setEdit(null)} onSaved={read.reload} />;
  const rows = (read.data?.articles ?? []).filter((row) => (kind === "all" || row.status === kind) && `${row.title} ${row.category} ${row.tags.join(" ")}`.toLowerCase().includes(text.trim().toLowerCase()));
  return <><Head title="Blog" lead="Articles on kampusone.app/blog. Search engines read them as soon as they are published."><Go href={`${site}/blog`} icon="expand">Open the blog</Go>{manage ? <>{mine ? <Button icon="noah" onClick={() => ask("Suggest five blog articles that would bring students at tertiary institutions to KampusOne through Google search. Give each a title, the words people would search for, and a short outline.")}>Ask Noah for ideas</Button> : null}<Button kind="main" icon="edit" onClick={() => setEdit(empty)}>Write an article</Button></> : null}</Head>
    <Block><div className="d-row" style={{ marginBottom: 8 }}><Segments label="State" value={kind} onChange={setKind} options={[{ value: "all", label: "All" }, { value: "PUBLISHED", label: "Published" }, { value: "DRAFT", label: "Drafts" }, { value: "ARCHIVED", label: "Taken down" }]} /><Search value={text} onChange={setText} placeholder="Title or topic" /></div>
      <Show read={read} rows={6}>{() => <Table label="Articles" rows={rows} keyOf={(row) => row.id} onOpen={(row) => setEdit(from(row))} empty={<Empty title={text ? "Nothing matches" : "No articles yet"} action={manage && !text ? <Button kind="main" onClick={() => setEdit(empty)}>Write the first one</Button> : undefined}>{text ? "Try another word." : "Write about features, study tips and campus life. Add pictures, videos and tables."}</Empty>} columns={[{ label: "Article", show: (row) => <>{row.title}<span className="d-sub">{row.category}, {plural(readingMinutes(row.body), "minute")} to read</span></>, phone: "full" }, { label: "State", show: (row) => { const at = state(row, now); return <Tag tone={at.tone}>{at.label}</Tag>; } }, { label: "Search", show: (row) => row.hide_from_search ? "Hidden" : checks(from(row)).filter((item) => !item.good).length ? `${plural(checks(from(row)).filter((item) => !item.good).length, "thing")} to improve` : "Good", phone: "hide" }, { label: "Date", show: (row) => day(row.published_at ?? row.updated_at), end: true, phone: "lead" }]} />}</Show></Block></>;
}

/** What search engines and people sharing the link look for, checked while you write. */
function checks(draft: Draft) {
  const words = plainText(draft.body).split(" ").filter(Boolean).length, heads = headingsOf(draft.body).length, title = (draft.seoTitle || draft.title).trim().length, about = (draft.seoDescription || draft.excerpt).trim().length;
  return [
    { good: title >= 25 && title <= 62, text: "Search title", help: title ? `${title} letters. Between 25 and 60 fits on a phone.` : "Add a title." },
    { good: about >= 90 && about <= 165, text: "Search description", help: about ? `${about} letters. Between 90 and 160 is shown in full.` : "Say in one or two sentences what the reader gets." },
    { good: draft.covers.length > 0 && draft.coverAlt.trim().length > 4, text: "Cover picture with a description", help: draft.covers.length ? "Describe the picture for people who cannot see it." : "Links without a picture get fewer taps on WhatsApp and X." },
    { good: words >= 300, text: "Enough to read", help: `${count(words)} words. Aim for 300 or more.` },
    { good: heads >= 2, text: "Headings", help: heads ? `${plural(heads, "heading")}. Two or more help people scan.` : "Split the text with two or more headings." },
    { good: /\]\((?:\/|https:\/\/(?:www\.)?kampusone\.app)/.test(draft.body), text: "Link to another page of KampusOne", help: "Link to a feature, the download page or an older article." },
    { good: list(draft.tags).length >= 2, text: "Topics", help: "Add two or more, so related articles find each other." },
  ];
}
const tools: { icon: IconName; label: string; wrap?: [string, string]; line?: string; block?: string }[] = [
  { icon: "heading", label: "Heading", line: "## " }, { icon: "bold", label: "Bold", wrap: ["**", "**"] }, { icon: "italic", label: "Italic", wrap: ["*", "*"] }, { icon: "list", label: "List", line: "- " }, { icon: "numbers", label: "Numbered list", line: "1. " }, { icon: "quote", label: "Quote", line: "> " }, { icon: "tip", label: "Tip box", line: "> [!tip] " }, { icon: "link", label: "Link", wrap: ["[", "](https://)"] }, { icon: "table", label: "Table", block: "| Plan | Price |\n| --- | --- |\n| Free | ₦0 |" }, { icon: "button", label: "Button", block: "::button[Get KampusOne](/download)" }, { icon: "divider", label: "Divider", block: "---" },
];
const memory = (id?: string) => `k1-blog-${id ?? "new"}`;

// Mirror the exact input, including Markdown punctuation, so selection,
// undo, pasting and IME input remain native while styling updates in place.
function StyledCopy({text}:{text:string}) {
  const spans = [];
  let end = 0;
  for(const match of text.matchAll(/(\*\*|\*)([^*\n]+?)\1/g)) {
    const start = match.index;
    spans.push(text.slice(end,start));
    spans.push(<span key={start}><i>{match[1]}</i>{match[1]==="**"?<b>{match[2]}</b>:<em>{match[2]}</em>}<i>{match[1]}</i></span>);
    end=start+match[0].length;
  }
  return <>{spans}{text.slice(end)}{"\n"}</>;
}

function Attachments({draft,change}:{draft:Draft;change:(patch:Partial<Draft>)=>void}) {
  const items = Array.from(draft.body.matchAll(/^[ \t]*(!|::video)\[([^\]\n]*)\]\((\S+?)(?:[ \t]+"[^"\n]*")?\)[ \t]*$/gm));
  if(!items.length&&!draft.covers.length&&!draft.video)return null;
  return <section className="d-attached" aria-label="Attached media">
    {draft.covers.map((url,i)=><div key={url}>
      {/* eslint-disable-next-line @next/next/no-img-element -- editor thumbnail */}
      <img loading="lazy" alt="" src={url}/>
      <span>Cover {i+1}</span><button type="button" onClick={()=>change({covers:draft.covers.filter((_,index)=>index!==i),...(i===0?{coverAlt:""}:{})})} aria-label={"Remove cover "+(i+1)}>Remove</button>
    </div>)}
    {draft.video && <div><Icon name="play"/><span>Opening video</span><button type="button" onClick={()=>change({video:""})} aria-label="Remove opening video">Remove</button></div>}
    {items.map((match,index)=>{
      const picture=match[1]==="!", type=picture?"picture":"video", start=match.index, end=start+match[0].length;
      return <div key={start}>
        {/* eslint-disable-next-line @next/next/no-img-element -- editor thumbnail */}
        {picture&&/^https:\/\//i.test(match[3]!)?<img loading="lazy" src={match[3]} alt=""/>:<Icon name={picture?"image":"play"}/>}
        <span>{match[2]||type}</span>
        <button type="button" aria-label={"Remove "+type+" "+(index+1)}
          onClick={()=>change({body:draft.body.slice(0,start)+draft.body.slice(end).replace(/^\n/,"")})}>Remove</button>
      </div>;
    })}
  </section>;
}

function Editor({ start, onClose, onSaved }: { start: Draft; onClose(): void; onSaved(): void }) {
  const mirror=useRef<HTMLDivElement>(null), titleInput=useRef<HTMLTextAreaElement>(null);
  const authors = useRead<Authors>("/v1/website/admin/team");
  const { act, busy } = useAct(), toast = useToast(), { mine, ask } = useNoah(), [draft, setDraft] = useState(start), [saved, setSaved] = useState(start), [view, setView] = useState("write"), [ask_, setAsk] = useState<"publish" | "down" | "leave" | null>(null), [video, setVideo] = useState(false), [sending, setSending] = useState(""), [sent, setSent] = useState(""), [error, setError] = useState(""), [kept, setKept] = useState<{ at: number; draft: Draft } | null>(null), box = useRef<HTMLTextAreaElement>(null), picture = useRef<HTMLInputElement>(null), cover = useRef<HTMLInputElement>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved), address = draft.slug || toSlug(draft.title).slice(0, 110), list_ = useMemo(() => checks(draft), [draft]), open = list_.filter((item) => !item.good).length, set = (next: Partial<Draft>) => { setError(""); setDraft((old) => ({ ...old, ...next })); };
  useEffect(()=>{
    const input=box.current,copy=mirror.current;
    if(!input || !copy)return;
    function sync(){
      if(!input || !copy)return;
      copy.style.width=input.clientWidth+"px";
      copy.style.height=input.clientHeight+"px";
      copy.scrollTop=input.scrollTop;
    }
    const observer=new ResizeObserver(sync);
    observer.observe(input);
    input.addEventListener("scroll",sync);
    sync();
    return ()=>{observer.disconnect();input.removeEventListener("scroll",sync)};
  },[]);
  // The text is kept on this device while it is not saved, so a closed tab loses nothing.
  useEffect(() => { const timer = setTimeout(() => { try { const old = localStorage.getItem(memory(start.id)); if (old) { const found = JSON.parse(old) as { at: number; draft: Draft }; if (JSON.stringify(found.draft) !== JSON.stringify(start) && found.draft.revision === start.revision) setKept(found); else localStorage.removeItem(memory(start.id)); } } catch { /* Nothing kept. */ } }, 0); return () => clearTimeout(timer); }, [start]);
  useEffect(() => { if (!dirty) return; const timer = setTimeout(() => { try { localStorage.setItem(memory(draft.id), JSON.stringify({ at: Date.now(), draft })); } catch { /* Storage is full or closed. */ } }, 800); const warn = (event: BeforeUnloadEvent) => event.preventDefault(); window.addEventListener("beforeunload", warn); return () => { clearTimeout(timer); window.removeEventListener("beforeunload", warn); }; }, [dirty, draft]);
  const forget = () => { try { localStorage.removeItem(memory(draft.id)); } catch { /* Nothing kept. */ } setKept(null); };

  /** Puts marks around the chosen words, or starts the line with them, and keeps the cursor in place. */
  function insert(tool: { wrap?: [string, string]; line?: string; block?: string }) {
    const node = box.current; if (!node) return;
    const { selectionStart: a, selectionEnd: b } = node, text = node.value; let next = text, at = b, from: number | undefined;
    if (tool.wrap) {
      const [left,right]=tool.wrap, chosen=text.slice(a,b)||"words";
      if(a!==b && text.slice(a-left.length,a)===left && text.slice(b,b+right.length)===right) {
        from=a-left.length;at=from+chosen.length;
        next=text.slice(0,from)+chosen+text.slice(b+right.length);
      } else {
        from=a+left.length;at=from+chosen.length;
        next=text.slice(0,a)+left+chosen+right+text.slice(b);
      }
    }
    else if (tool.line) { const first = text.lastIndexOf("\n", a - 1) + 1, part = text.slice(first, b) || "", lines = part.split("\n").map((line) => line.startsWith(tool.line!) ? line.slice(tool.line!.length) : tool.line + line).join("\n"); next = text.slice(0, first) + lines + text.slice(b); at = first + lines.length; }
    else {
      // A block must start on its own line. Dropping one on selected bold
      // text must never separate the words from their closing marks.
      const breakAt=text.indexOf("\n",b);
      const pos=breakAt<0?text.length:breakAt;
      const before=text.slice(0,pos).trimEnd(),after=text.slice(pos).trimStart();
      next = `${before}${before ? "\n\n" : ""}${tool.block}\n\n${after}`;
      at=next.length-after.length;
    }
    if(next.length>80000) { toast("The article exceeds 80,000 characters. Shorten it before adding more.",true);return; }
    set({ body: next }); requestAnimationFrame(() => { node.focus(); node.setSelectionRange(from??at, at); });
  }
  /** One after the other, so a slow network finishes the first picture before it starts the next. */
  async function add(files: File[], where: "text" | "cover") {
    const list = (where === "cover" ? files.slice(0, Math.max(0, 5 - draft.covers.length)) : files.slice(0, 12)), done: string[] = [], failed: string[] = [];
    if (!list.length || sending || busy) return;
    setSending(where); setError("");
    for (const [index, original] of list.entries()) {
      setSent(list.length > 1 ? `${index + 1} of ${list.length}` : "");
      try {
        const file = await shrink(original), media = await upload(file, "post");
        if (!media.url) throw new Error("The file was stored but has no public address. Try again.");
        const name = original.name.replace(/\.\w+$/, "").replace(/[\][]/g, " ").trim(), url = media.url;
        if (where === "cover") setDraft((old) => ({ ...old, covers: [...old.covers.filter((other) => other !== url), url].slice(0, 5) }));
        else done.push(file.type.startsWith("video/") ? `::video[${name}](${url})` : `![${/^(?:img|image|photo|screenshot|dsc|pxl|wa)?[\s_-]*[\d\s_-]*(?:wa\d+)?$/i.test(name) ? "Describe this picture" : name}](${url})`);
      } catch (caught) { failed.push(`${original.name}: ${problem(caught)}`); }
    }
    if (done.length) insert({ block: done.join("\n") });
    if (failed.length) { setError(failed.join(" ")); toast(failed.join(" "), true); }
    setSending(""); setSent("");
  }
  const pictures = (list: FileList | null | undefined) => Array.from(list ?? []).filter((file) => file.type.startsWith("image/") || /\.hei[cf]$/i.test(file.name));
  function validate(publishing:boolean){
    let reason="";
    let field: "title"|"body"|"find"|"author"="find";
    if(publishing && (draft.title.trim().length<3||draft.title.trim()==="Untitled article")){reason="Add a title of at least three characters to publish.";field="title";}
    else if(draft.body.trim().length<10 && !draft.covers.length){reason="Write at least 10 characters in the article or add a cover picture.";field="body";}
    else if(draft.author.trim().length<2){reason="Choose an author for the byline.";field="author";}
    else if(publishing && address.length<2)reason="Choose a web address of at least two letters or numbers.";
    else if(draft.video.trim()&&!videoOf(draft.video))reason="Check the opening video link or remove it.";
    else if(list(draft.tags).some(tag=>!/^([\p{L}\p{N}])[\p{L}\p{N} -]{1,39}$/u.test(tag)))reason="Each topic should be 2–40 letters, numbers, spaces or hyphens.";
    if(!reason)return;
    setView(field==="find"?"find":"write");
    setError(reason); toast(reason,true);
    requestAnimationFrame(()=>{if(field==="title")titleInput.current?.focus();if(field==="body")box.current?.focus();});
    return reason;
  }
  async function save(status: Article["status"], done: string) {
    setError("");
    const invalid=validate(status==="PUBLISHED");
    if(invalid)return invalid;
    const title=draft.title.trim().length>2?draft.title.trim():plainText(draft.body).trim().split(/[.?!\n]/)[0]?.slice(0,80) || "";
    const next = { ...draft, status, title:title.length>2?title:"Untitled article",
      slug: address.length>1?address:toSlug(title).length>1?toSlug(title).slice(0,110):"draft-"+crypto.randomUUID().slice(0,8) }, body = { ...(next.id ? { id: next.id, revision: next.revision } : {}), slug: next.slug, title: next.title.trim(), excerpt: next.excerpt.trim(), body: next.body.trim(), coverUrl: next.covers[0] ?? "", coverUrls: next.covers, authorName: next.author.trim(), status, seoTitle: next.seoTitle.trim(), seoDescription: next.seoDescription.trim(), category: next.category.trim() || "Campus life", tags: list(next.tags), coverAlt: next.coverAlt.trim(), videoUrl: next.video.trim(), hideFromSearch: next.hidden, ...(status === "PUBLISHED" && next.publishAt ? { publishAt: fromLocalInput(next.publishAt) } : {}) };
    const failed = await act("PUT", "/v1/website/admin/articles", body, done, (result) => { const { id, revision } = (result as { article: { id: string; revision: number } }).article, now = { ...next, id, revision }; setDraft(current=>current===draft?now:{...current,id,revision,status,slug:current.slug||now.slug}); setSaved(now); forget(); onSaved(); });
    if (failed) setError(failed); return failed;
  }
  const live = saved.status === "PUBLISHED", clip = videoOf(draft.video);
  return <><header className="d-writer__bar"><Button kind="plain" icon="left" onClick={() => dirty ? setAsk("leave") : onClose()}>All articles</Button><span className="d-hint grow">{dirty ? "Not saved" : draft.id ? `Saved. ${live ? "Published" : "Draft"}` : "New article"}</span><Button busy={busy} disabled={!!sending||(!dirty&&!!draft.id)} onClick={() => void save(live ? "PUBLISHED" : draft.status === "ARCHIVED" ? "ARCHIVED" : "DRAFT", live ? "Published version updated" : "Draft saved")}>{live ? "Update it" : "Save"}</Button>{live ? <Button kind="danger" onClick={() => setAsk("down")}>Take it down</Button> : <Button kind="main" disabled={busy||!!sending} onClick={() => {if(!validate(true))setAsk("publish")}}>Publish</Button>}</header>
    {error ? <Note tone="bad">{error}</Note> : null}{kept ? <Note>Text you did not save on this device was found, from {when(new Date(kept.at).toISOString())}. <button type="button" onClick={() => { setDraft(kept.draft); setKept(null); }}>Use it</button> <button type="button" onClick={forget}>Forget it</button></Note> : null}
    <div className="d-writer__tabs"><Segments label="View" value={view} onChange={setView} options={[{ value: "write", label: "Write" }, { value: "see", label: "Preview" }, { value: "find", label: "Search and sharing", count: open }]} /></div>
    <Attachments draft={draft} change={set}/>
    <div className={`d-writer is-${view}`}><section className="d-writer__text" aria-label="Write"><textarea ref={titleInput} className="d-writer__title" rows={1} value={draft.title} maxLength={180} placeholder="Title of the article" aria-label="Title" onChange={(event) => set({ title: event.target.value.replace(/\n/g, " ") })} /><AuthorChoice read={authors} value={draft.author} choose={author => set({author})} /><Field label="Short introduction" hint={`${draft.excerpt.length} of 600. Shown under the title and on cards.`}><Text rows={2} value={draft.excerpt} onChange={(excerpt) => set({ excerpt })} max={600} /></Field>
      <div><div className="d-writer__tools" role="toolbar" aria-label="Format">{tools.map((tool) => <button key={tool.label} type="button" title={tool.label} aria-label={tool.label} onClick={() => insert(tool)}><Icon name={tool.icon} size={19} /></button>)}<button type="button" title="Picture" aria-label="Picture" disabled={Boolean(sending)} onClick={() => picture.current?.click()}><Icon name="image" size={19} /></button><button type="button" title="Video" aria-label="Video" disabled={!!sending} onClick={() => setVideo(true)}><Icon name="play" size={19} /></button><input ref={picture} type="file" hidden multiple accept="image/*,.heic,.heif" onChange={(event) => { const files = pictures(event.target.files); event.target.value = ""; void add(files, "text"); }} />{sending === "text" ? <span className="d-hint" role="status">Uploading {sent}</span> : null}</div>
        <div className="d-writing">
          <div ref={mirror} className="d-copy" aria-hidden="true"><StyledCopy text={draft.body}/></div>
          <textarea ref={box} onKeyDown={event=>{
            if((event.ctrlKey||event.metaKey)&&!event.altKey&&["b","i"].includes(event.key.toLowerCase())){
              event.preventDefault();
              const mark=event.key.toLowerCase()==="b"?"**":"*";
              insert({wrap:[mark,mark]});
            }
          }} className="d-input d-writer__body" rows={22} onDrop={(event) => { const files = pictures(event.dataTransfer.files); if (files.length) { event.preventDefault(); void add(files, "text"); } }} onPaste={(event) => { const files = pictures(event.clipboardData.files); if (files.length) { event.preventDefault(); void add(files, "text"); } }} value={draft.body} maxLength={80000} aria-label="Article" placeholder={"Start with what the reader gets.\n\n## First heading\n\nWrite in short paragraphs."} onChange={(event) => set({ body: event.target.value })} /></div></div>
      <p className="d-hint">{count(plainText(draft.body).split(" ").filter(Boolean).length)} words, {plural(readingMinutes(draft.body), "minute")} to read. {mine ? <button type="button" className="d-link" onClick={() => ask(`Help me improve this blog article for students and for Google search. Keep it true. Title: ${draft.title}\n\n${draft.body.slice(0, 3200)}`)}>Ask Noah to improve it</button> : null}</p></section>
      <section className="d-writer__side"><div className="d-writer__see" aria-label="Preview"><article className="d-article">{draft.covers[0] ? 
        // eslint-disable-next-line @next/next/no-img-element -- the writer's own picture
        <img src={draft.covers[0]} alt={draft.coverAlt} /> : null}<p className="d-hint">{draft.category}</p><h1>{draft.title || "Title of the article"}</h1><AuthorPreview read={authors} value={draft.author}/>{draft.excerpt ? <p className="d-article__lead">{draft.excerpt}</p> : null}{clip ? <VideoFrame video={clip} title={draft.title || "Video"} /> : null}{draft.body.trim() ? <div className="d-text"><RichText text={draft.body} /></div> : <p className="d-hint">Your text shows here as you write.</p>}</article></div>
        <div className="d-writer__find"><Block title="How Google shows it"><div className="d-google"><span>{site.slice(8)}/blog/{address || "address"}</span><strong>{(draft.seoTitle || draft.title || "Title of the article").slice(0, 62)}</strong><p>{(draft.seoDescription || draft.excerpt || plainText(draft.body) || "The first sentences of the article.").slice(0, 160)}</p></div><ul className="d-checks">{list_.map((item) => <li key={item.text} className={item.good ? "is-good" : ""}><Icon name={item.good ? "check" : "alert"} size={18} /><span>{item.text}{item.good ? null : <small>{item.help}</small>}</span></li>)}</ul></Block>
          <div className="d-stack d-stack--tight"><Field label="Search title" hint="Empty: the title is used."><Text value={draft.seoTitle} onChange={(seoTitle) => set({ seoTitle })} max={70} /></Field><Field label="Search description" hint={`${draft.seoDescription.length} of 200. Empty: the introduction is used.`}><Text rows={3} value={draft.seoDescription} onChange={(seoDescription) => set({ seoDescription })} max={200} /></Field><Field label="Web address" hint={live ? "Changing it breaks links people already shared." : undefined}><Text value={draft.slug || address} onChange={(value) => set({ slug: toSlug(value).slice(0, 110) })} /></Field><div className="d-grid2"><Field label="Category"><Pick value={categories.includes(draft.category) ? draft.category : ""} onChange={(category) => set({ category })} options={[...categories.map((value) => ({ value, label: value })), ...(categories.includes(draft.category) ? [] : [{ value: "", label: draft.category }])]} /></Field></div><Field label="Topics" hint="Separate them with commas. For example: exams, uniben, study tips"><Text value={draft.tags} onChange={(tags) => set({ tags })} /></Field></div>
          <Block title="Cover" note="Up to five pictures. The first one shows when the link is shared.">{draft.covers.length ? <div className="d-covers">{draft.covers.map((url, index) => <figure key={url}>
            {/* eslint-disable-next-line @next/next/no-img-element -- the writer's own picture */}
            <img src={url} alt="" /><figcaption>{index ? <button type="button" className="d-link" onClick={() => set({ covers: [url, ...draft.covers.filter((other) => other !== url)] })}>Make it first</button> : "First"}<button type="button" className="d-link" onClick={() => set({ covers: draft.covers.filter((other) => other !== url) })}>Remove</button></figcaption></figure>)}</div> : null}{draft.covers.length < 5 ? <Button small icon="image" busy={sending === "cover"} onClick={() => cover.current?.click()}>{sending === "cover" ? `Uploading ${sent}` : draft.covers.length ? "Add more pictures" : "Add pictures"}</Button> : null}<input ref={cover} type="file" hidden multiple accept="image/*,.heic,.heif" onChange={(event) => { const files = pictures(event.target.files); event.target.value = ""; void add(files, "cover"); }} />
            <div className="d-stack d-stack--tight" style={{ marginTop: 14 }}><Field label="Describe the first picture" hint="Read aloud to people who cannot see it, and used by Google."><Text value={draft.coverAlt} onChange={(coverAlt) => set({ coverAlt })} max={200} /></Field><Field label="Video at the top" hint="A YouTube or Vimeo link." error={draft.video.trim() && !clip ? "This link is not a video that can play here." : undefined}><Text mode="url" value={draft.video} onChange={(value) => set({ video: value })} placeholder="https://youtu.be/…" /></Field><Check on={draft.hidden} onChange={(hidden) => set({ hidden })}>Hide it from search engines<span className="d-sub">People with the link can still read it.</span></Check></div></Block></div></section></div>
    {ask_ === "publish" ? <Decide title="Publish this article" lead={open ? `${plural(open, "thing")} could be better for search. You can still publish now and improve it later.` : "It is ready for search engines."} verb={draft.publishAt ? "Plan it" : "Publish now"} least={0} onClose={() => setAsk(null)} onSend={async () => { const failed = await save("PUBLISHED", draft.publishAt ? "Article planned" : "Article published"); if (!failed) setAsk(null); return failed; }} extra={<Field label="Publish later (Lagos time)" hint="Leave it empty to publish now."><Text type="datetime-local" value={draft.publishAt} onChange={(publishAt) => set({ publishAt })} /></Field>} /> : null}
    {ask_ === "down" ? <Decide danger title="Take this article down" lead="Its page stops working. The text stays here and you can publish it again." verb="Take it down" least={0} onClose={() => setAsk(null)} onSend={async () => { const failed = await save("ARCHIVED", "Article taken down"); if (!failed) setAsk(null); return failed; }} /> : null}
    {ask_ === "leave" ? <Decide danger title="Leave without saving" lead="Your changes stay on this device and are offered the next time you open this article." verb="Leave" least={0} onClose={() => setAsk(null)} onSend={async () => { onClose(); }} /> : null}
    {video ? <VideoSheet busy={sending === "text"} onFile={(file) => { setVideo(false); void add([file], "text"); }} onLink={(url, title) => { setVideo(false); insert({ block: `::video[${title.replace(/[\][]/g, "") || "Video"}](${url})` }); }} onClose={() => setVideo(false)} /> : null}</>;
}
function VideoSheet({ busy, onFile, onLink, onClose }: { busy: boolean; onFile(file: File): void; onLink(url: string, title: string): void; onClose(): void }) {
  const [url, setUrl] = useState(""), [title, setTitle] = useState(""), box = useRef<HTMLInputElement>(null), clip = videoOf(url);
  return <Sheet title="Add a video" lead="YouTube is best for long videos: it adjusts to a slow network." onClose={onClose} foot={<Button kind="main" disabled={!clip} onClick={() => onLink(url.trim(), title.trim())}>Add it to the article</Button>}><Field label="YouTube or Vimeo link" error={url.trim() && !clip ? "This link is not a video that can play here." : undefined}><Text mode="url" value={url} onChange={setUrl} placeholder="https://youtu.be/…" /></Field><Field label="What it shows" hint="Shown under the video and read by search engines."><Text value={title} onChange={setTitle} max={140} /></Field>{clip ? <VideoFrame video={clip} title={title || "Video"} /> : null}<div><p className="d-hint" style={{ marginBottom: 8 }}>Or upload a short one: MP4 or WebM, up to 50 MB and 5 minutes.</p><Button icon="upload" busy={busy} onClick={() => box.current?.click()}>Upload a video</Button><input ref={box} type="file" hidden accept="video/mp4,video/webm" onChange={(event) => { const file = event.target.files?.[0]; if (file) onFile(file); }} /></div></Sheet>;
}
