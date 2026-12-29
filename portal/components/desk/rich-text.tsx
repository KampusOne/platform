import type { ReactNode } from "react";

/**
 * Blog posts and Noah's answers are plain text with light marks. The text is parsed into
 * elements here and never inserted as HTML, so a post cannot carry a script.
 * The website keeps the same file: change both together.
 */
export type Video = { kind: "youtube" | "vimeo" | "file"; src: string; watch: string; poster: string | null };
export function videoOf(value: string): Video | null {
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.replace(/^(?:www|m)\./, "");
  const id = host === "youtu.be" ? url.pathname.slice(1) : /^(?:youtube\.com|youtube-nocookie\.com)$/.test(host) ? url.searchParams.get("v") ?? /^\/(?:shorts|embed|live)\/([\w-]+)/.exec(url.pathname)?.[1] ?? "" : "";
  if (/^[\w-]{6,20}$/.test(id)) return { kind: "youtube", src: `https://www.youtube-nocookie.com/embed/${id}?rel=0`, watch: `https://www.youtube.com/watch?v=${id}`, poster: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
  const clip = /^(?:player\.)?vimeo\.com$/.test(host) ? /(\d{6,12})/.exec(url.pathname)?.[1] : undefined;
  if (clip) return { kind: "vimeo", src: `https://player.vimeo.com/video/${clip}`, watch: `https://vimeo.com/${clip}`, poster: null };
  return /\.(?:mp4|webm|mov)$/i.test(url.pathname) || /\/v1\/(?:website\/)?media\//.test(url.pathname) ? { kind: "file", src: url.href, watch: url.href, poster: null } : null;
}
export const safeLink = (value: string) => /^(?:https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i.test(value.trim()) ? value.trim() : null;

type Block =
  | { kind: "text"; text: string } | { kind: "head"; level: 2 | 3; text: string; id: string } | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "quote"; text: string; tone: string | null } | { kind: "image"; alt: string; src: string; caption: string } | { kind: "video"; title: string; video: Video }
  | { kind: "button"; label: string; href: string } | { kind: "table"; head: string[]; rows: string[][] } | { kind: "code"; text: string } | { kind: "rule" };
const anchor = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 70) || "part";
const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());

export function blocksOf(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n"), blocks: Block[] = [], used = new Map<string, number>();
  const start = /^(?:#{1,4}\s|[-*•]\s+|\d{1,3}[.)]\s+|>\s?|!\[|::|```|\||-{3,}\s*$)/;
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]!.trimEnd(), text = line.trim();
    if (!text) { at++; continue; }
    let found: RegExpExecArray | null;
    if ((found = /^#{1,4}\s+(.+?)\s*#*$/.exec(text))) {
      const id = anchor(found[1]!), seen = used.get(id) ?? 0; used.set(id, seen + 1);
      blocks.push({ kind: "head", level: text.startsWith("###") ? 3 : 2, text: found[1]!, id: seen ? `${id}-${seen + 1}` : id }); at++; continue;
    }
    if (/^-{3,}$|^\*{3,}$/.test(text)) { blocks.push({ kind: "rule" }); at++; continue; }
    if (text.startsWith("```")) { const body: string[] = []; at++; while (at < lines.length && !lines[at]!.trim().startsWith("```")) body.push(lines[at++]!); at++; blocks.push({ kind: "code", text: body.join("\n") }); continue; }
    if ((found = /^!\[([^\]]*)\]\((\S+?)(?:\s+"([^"]*)")?\)$/.exec(text)) && safeLink(found[2]!)) { blocks.push({ kind: "image", alt: found[1]!, src: found[2]!, caption: found[3] ?? "" }); at++; continue; }
    if ((found = /^::video\[([^\]]*)\]\((\S+)\)$/.exec(text))) { const video = videoOf(found[2]!); if (video) { blocks.push({ kind: "video", title: found[1] || "Video", video }); at++; continue; } }
    if ((found = /^::button\[([^\]]+)\]\((\S+)\)$/.exec(text)) && safeLink(found[2]!)) { blocks.push({ kind: "button", label: found[1]!, href: found[2]! }); at++; continue; }
    if (text.startsWith("|") && /^\|?[\s:|-]+\|[\s:|-]*$/.test(lines[at + 1]?.trim() ?? "")) { const head = cells(text), rows: string[][] = []; at += 2; while (at < lines.length && lines[at]!.trim().startsWith("|")) rows.push(cells(lines[at++]!)); blocks.push({ kind: "table", head, rows }); continue; }
    if (/^>/.test(text)) { const body: string[] = []; while (at < lines.length && lines[at]!.trim().startsWith(">")) body.push(lines[at++]!.trim().replace(/^>\s?/, "")); const tone = /^\[!(note|tip|warning)\]\s*/i.exec(body[0] ?? ""); if (tone) body[0] = body[0]!.slice(tone[0].length); blocks.push({ kind: "quote", text: body.join("\n").trim(), tone: tone ? tone[1]!.toLowerCase() : null }); continue; }
    const mark = /^(?:([-*•])|(\d{1,3})[.)])\s+/.exec(text);
    if (mark) {
      const ordered = Boolean(mark[2]), items: string[] = [];
      while (at < lines.length) {
        const next = lines[at]!, own = /^\s*(?:([-*•])|(\d{1,3})[.)])\s+(.*)$/.exec(next);
        if (own && (Boolean(own[2]) === ordered || /^\s{2,}/.test(next))) { items.push(own[3]!); at++; continue; }
        if (/^\s{2,}\S/.test(next) && items.length) { items[items.length - 1] += ` ${next.trim()}`; at++; continue; }
        if (!next.trim() && /^\s*(?:[-*•]|\d{1,3}[.)])\s+/.test(lines[at + 1] ?? "") && Boolean(/^\s*\d/.test(lines[at + 1]!)) === ordered) { at++; continue; }
        break;
      }
      blocks.push({ kind: "list", ordered, items }); continue;
    }
    const body = [text]; at++;
    while (at < lines.length && lines[at]!.trim() && !start.test(lines[at]!.trim())) body.push(lines[at++]!.trim());
    blocks.push({ kind: "text", text: body.join("\n") });
  }
  return blocks;
}

/** Bold, italic, code, links and bare addresses inside a line. */
export function inline(text: string, key = "i"): ReactNode[] {
  const out: ReactNode[] = [], pattern = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|[*_]([^\s*_](?:[^*_\n]*[^\s*_])?)[*_]|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|\n/g;
  let from = 0, n = 0;
  for (const found of text.matchAll(pattern)) {
    // An underscore inside a name (first_name) is not italic text.
    if (found[5] !== undefined && (/\w/.test(text[found.index - 1] ?? "") || /\w/.test(text[found.index + found[0].length] ?? ""))) continue;
    if (found.index > from) out.push(text.slice(from, found.index));
    from = found.index + found[0].length; const id = `${key}-${n++}`, link = found[4] ?? found[6];
    if (found[1] !== undefined) out.push(<strong key={id}>{inline(found[1], id)}</strong>);
    else if (found[2] !== undefined) out.push(<code key={id}>{found[2]}</code>);
    else if (link !== undefined) { const href = safeLink(link); out.push(href ? <a key={id} href={href} {...(/^https?:/i.test(href) ? { target: "_blank", rel: "noopener" } : {})}>{found[3] !== undefined ? inline(found[3], id) : link.replace(/^https?:\/\/(?:www\.)?/, "")}</a> : found[3] ?? link); }
    else if (found[5] !== undefined) out.push(<em key={id}>{inline(found[5], id)}</em>);
    else out.push(<br key={id} />);
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}
export function VideoFrame({ video, title }: { video: Video; title: string }) {
  return <div className="rt-video">{video.kind === "file" ? <video src={video.src} controls preload="metadata" playsInline aria-label={title} /> : <iframe src={video.src} title={title} loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" referrerPolicy="strict-origin-when-cross-origin" />}</div>;
}
/** Pictures that follow each other with no text between them stand together as one gallery. */
type Shown = Block | { kind: "gallery"; images: Extract<Block, { kind: "image" }>[] };
function together(blocks: Block[]): Shown[] {
  const out: Shown[] = [];
  for (const block of blocks) {
    const last = out.at(-1);
    if (block.kind !== "image") out.push(block);
    else if (last?.kind === "gallery") last.images.push(block);
    else if (last?.kind === "image") out[out.length - 1] = { kind: "gallery", images: [last, block] };
    else out.push(block);
  }
  return out;
}
export function RichText({ text }: { text: string }) {
  return <>{together(blocksOf(text)).map((block, index) => {
    switch (block.kind) {
      case "head": return block.level === 2 ? <h2 key={index} id={block.id}>{inline(block.text)}</h2> : <h3 key={index} id={block.id}>{inline(block.text)}</h3>;
      case "list": { const items = block.items.map((item, line) => <li key={line}>{inline(item)}</li>); return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>; }
      case "quote": return block.tone ? <aside key={index} className={`rt-callout rt-callout--${block.tone}`}>{inline(block.text)}</aside> : <blockquote key={index}>{inline(block.text)}</blockquote>;
      // eslint-disable-next-line @next/next/no-img-element -- pictures come from many addresses chosen by the writer
      case "image": return <figure key={index} className="rt-image"><img src={block.src} alt={block.alt} loading="lazy" decoding="async" />{block.caption ? <figcaption>{inline(block.caption)}</figcaption> : null}</figure>;
      // eslint-disable-next-line @next/next/no-img-element -- pictures come from many addresses chosen by the writer
      case "gallery": return <div key={index} className={`rt-gallery rt-gallery--${Math.min(block.images.length, 4)}`}>{block.images.map((image) => <figure key={image.src}><img src={image.src} alt={image.alt} loading="lazy" decoding="async" />{image.caption ? <figcaption>{inline(image.caption)}</figcaption> : null}</figure>)}</div>;
      case "video": return <figure key={index}><VideoFrame video={block.video} title={block.title} />{block.title === "Video" ? null : <figcaption>{block.title}</figcaption>}</figure>;
      case "button": return <p key={index}><a className="rt-button" href={block.href}>{block.label}</a></p>;
      case "table": return <div key={index} className="rt-table"><table><thead><tr>{block.head.map((cell, column) => <th key={column} scope="col">{inline(cell)}</th>)}</tr></thead><tbody>{block.rows.map((row, line) => <tr key={line}>{row.map((cell, column) => <td key={column}>{inline(cell)}</td>)}</tr>)}</tbody></table></div>;
      case "code": return <pre key={index}><code>{block.text}</code></pre>;
      case "rule": return <hr key={index} />;
      default: return <p key={index}>{inline(block.text)}</p>;
    }
  })}</>;
}
export const plainText = (source: string) => blocksOf(source).map((block) => "text" in block ? block.text : block.kind === "list" ? block.items.join(". ") : block.kind === "table" ? block.rows.map((row) => row.join(", ")).join(". ") : "").join(" ").replace(/\*\*|`|\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\s+/g, " ").trim();
export const readingMinutes = (source: string) => Math.max(1, Math.round(plainText(source).split(" ").length / 210));
export const headingsOf = (source: string) => blocksOf(source).filter((block) => block.kind === "head");
