import { escapeEmailHtml as esc } from "./email-template";

/**
 * The looks a campaign can have. Every one works with pictures blocked, on a phone, in Outlook and in
 * dark mode: tables, inline styles, a solid colour behind each picture and no background images.
 */
export const emailStyles = ["poster", "news", "invite", "offer", "letter", "notice", "night"] as const;
export type EmailStyle = (typeof emailStyles)[number];
export type EmailDesign = { style: EmailStyle; banner?: string | undefined; bannerAlt?: string | undefined; heading?: string | undefined; button?: { label: string; url: string } | undefined };
export type StyledEmail = { subject: string; body: string; senderName: string; kind: "OPERATIONAL" | "MARKETING"; postalAddress?: string; unsubscribeUrl?: string; isTest?: boolean; design: EmailDesign; date?: Date };

const brand = { clay: "#C35D38", deep: "#A8462E", ink: "#29231F", soft: "#5C5049", faint: "#85776E", line: "#E6DED6", sand: "#F4F0EB", cream: "#FBF7F2", board: "#143A2F", board2: "#1F4F41", chalk: "#F3F6EE", chalk2: "#B7CBBF", white: "#FFFFFF" } as const;
const head = "Lato,'Helvetica Neue',Arial,sans-serif", text = "Inter,'Helvetica Neue',Arial,sans-serif";
type Look = { page: string; card: string; ink: string; soft: string; faint: string; line: string; link: string; fill: string; onFill: string; round: number; centre?: boolean };
const looks: Record<Exclude<EmailStyle, "night">, Look> = {
  poster: { page: brand.sand, card: brand.white, ink: brand.ink, soft: brand.soft, faint: brand.faint, line: brand.line, link: brand.deep, fill: brand.clay, onFill: brand.white, round: 12 },
  news: { page: brand.white, card: brand.white, ink: brand.ink, soft: brand.soft, faint: brand.faint, line: brand.line, link: brand.deep, fill: brand.ink, onFill: brand.white, round: 6 },
  invite: { page: brand.board, card: brand.board, ink: brand.chalk, soft: "#D5E0D8", faint: brand.chalk2, line: brand.board2, link: brand.white, fill: brand.chalk, onFill: brand.board, round: 30, centre: true },
  offer: { page: "#F7E9DF", card: brand.white, ink: brand.ink, soft: brand.soft, faint: "#8A6F61", line: "#EFDCCF", link: brand.deep, fill: brand.ink, onFill: brand.white, round: 12 },
  letter: { page: brand.white, card: brand.white, ink: brand.ink, soft: "#3D342E", faint: brand.faint, line: brand.line, link: brand.deep, fill: brand.ink, onFill: brand.white, round: 8 },
  notice: { page: "#EEF1F0", card: brand.white, ink: brand.ink, soft: brand.soft, faint: "#74807B", line: "#DDE4E1", link: brand.board, fill: brand.board, onFill: brand.white, round: 8 },
};

export function webAddress(value: string | undefined) {
  try { const url = new URL((value ?? "").trim()); return url.protocol === "https:" && !url.username && !url.password || url.protocol === "http:" && url.hostname === "localhost" ? url.toString() : null; } catch { return null; }
}
/** Bold, italic, links and bare addresses. Everything else in the text is shown as it was typed. */
function inline(value: string, look: Look): string {
  const link = (url: string, label: string) => `<a href="${esc(url)}" style="color:${look.link};text-decoration:underline">${label}</a>`;
  let out = "", from = 0;
  for (const found of value.matchAll(/\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|\*([^*\n]+)\*/g)) {
    out += esc(value.slice(from, found.index)); from = found.index + found[0].length;
    const url = found[3] ?? found[4], safe = url ? url.startsWith("mailto:") ? url : webAddress(url) : null;
    out += found[1] !== undefined ? `<strong style="color:${look.ink}">${inline(found[1], look)}</strong>` : found[5] !== undefined ? `<em>${esc(found[5])}</em>` : safe ? link(safe, esc(found[2] ?? url!.replace(/^https?:\/\/(?:www\.)?/, "").replace(/\/$/, ""))) : esc(found[0]);
  }
  return out + esc(value.slice(from));
}
const picture = (src: string, alt: string, width: number, style = "") => `<img src="${esc(src)}" alt="${esc(alt)}" width="${width}" style="display:block;width:100%;max-width:${width}px;height:auto;border:0;${style}">`;
const row = (inside: string, look: Look, pad = "0 44px", extra = "") => `<tr><td class="pad" bgcolor="${look.card}" style="padding:${pad};background:${look.card};${look.centre ? "text-align:center;" : ""}${extra}">${inside}</td></tr>`;
function facts(lines: string[], look: Look, style: EmailStyle) {
  const invite = style === "invite", ink = invite ? brand.ink : look.ink, faint = invite ? brand.faint : look.faint, back = invite ? brand.cream : style === "offer" ? "#FBF1EA" : style === "notice" ? "#F5F8F7" : brand.sand, line = invite ? "#D9CFC5" : look.line;
  const cells = lines.map((item, index) => { const at = item.indexOf(":"); return `<tr><td style="padding:13px 0;${index ? `border-top:1px ${invite ? "dashed" : "solid"} ${line};` : ""}width:92px;vertical-align:top;color:${faint};font:500 14px/1.5 ${text}">${esc(item.slice(0, at).trim())}</td><td style="padding:13px 0;${index ? `border-top:1px ${invite ? "dashed" : "solid"} ${line};` : ""}vertical-align:top;text-align:left;color:${ink};font:700 16px/1.45 ${text}">${inline(item.slice(at + 1).trim(), { ...look, ink, link: brand.deep })}</td></tr>`; }).join("");
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:6px 0 26px;text-align:left"><tr><td bgcolor="${back}" style="padding:7px 24px;background:${back};border-radius:14px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${cells}</table></td></tr></table>`;
}
const isFact = (line: string) => /^[\p{L}][\p{L} ]{1,20}:\s*\S/u.test(line.trim()) && !/^https?:/i.test(line.trim());
/** The same light marks as the blog: headings, lists, quotes, pictures, and "When: Friday" lines as a small table. */
function content(body: string, look: Look, style: EmailStyle) {
  const paragraph = `margin:0 0 20px;color:${look.soft};font:400 ${style === "letter" ? 17 : 16}px/1.68 ${text}`, out: string[] = [];
  for (const block of body.replace(/\r\n?/g, "\n").trim().split(/\n{2,}/)) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length) continue;
    const image = lines.length === 1 ? /^!\[([^\]]*)\]\((\S+)\)$/.exec(lines[0]!) : null, code = lines.length === 1 ? /^(?:code|promo code|voucher):\s*(\S{3,24})$/i.exec(lines[0]!) : null;
    if (image && webAddress(image[2])) out.push(`<div style="margin:4px 0 24px">${picture(webAddress(image[2])!, image[1] ?? "", 532, `border-radius:${Math.min(look.round, 14)}px;`)}</div>`);
    else if (code) out.push(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:6px 0 26px"><tr><td align="center" style="padding:20px 16px;border:2px dashed ${brand.clay};border-radius:14px"><div style="color:${look.faint};font:500 13px/1.4 ${text}">Your code</div><div style="margin-top:5px;color:${look.ink};font:900 30px/1.2 ${head};letter-spacing:.06em">${esc(code[1]!)}</div></td></tr></table>`);
    else if (lines.every((line) => /^-{3,}$/.test(line))) out.push(`<div style="height:1px;margin:10px 0 28px;background:${look.line};line-height:1px;font-size:1px">&nbsp;</div>`);
    else if (/^#{1,3}\s/.test(lines[0]!)) {
      out.push(`<h2 style="margin:${style === "news" ? "14px 0 12px;padding:20px 0 0;border-top:1px solid " + look.line : "12px 0 12px"};color:${look.ink};font:900 22px/1.25 ${head};letter-spacing:-.01em">${inline(lines[0]!.replace(/^#+\s+/, ""), look)}</h2>`);
      if (lines.length > 1) out.push(`<p style="${paragraph}">${lines.slice(1).map((line) => inline(line, look)).join("<br>")}</p>`);
    } else if (lines.every((line) => /^[-•*]\s+/.test(line))) out.push(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px;text-align:left">${lines.map((line) => `<tr><td style="width:26px;padding:5px 0;vertical-align:top;color:${style === "invite" ? look.ink : brand.clay};font:900 17px/1.55 ${text}">${style === "offer" ? "&#10003;" : "&bull;"}</td><td style="padding:5px 0;color:${look.soft};font:400 16px/1.6 ${text}">${inline(line.replace(/^[-•*]\s+/, ""), look)}</td></tr>`).join("")}</table>`);
    else if (lines.every((line) => /^\d{1,2}[.)]\s+/.test(line))) out.push(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px;text-align:left">${lines.map((line, index) => `<tr><td style="width:34px;padding:6px 0;vertical-align:top;color:${look.ink};font:900 16px/1.6 ${head}">${index + 1}</td><td style="padding:6px 0;color:${look.soft};font:400 16px/1.6 ${text}">${inline(line.replace(/^\d{1,2}[.)]\s+/, ""), look)}</td></tr>`).join("")}</table>`);
    else if (lines.every((line) => line.startsWith(">"))) out.push(`<blockquote style="margin:4px 0 24px;padding:2px 0 2px 18px;border-left:4px solid ${style === "invite" ? look.line : brand.clay};color:${look.ink};font:700 18px/1.55 ${head}">${lines.map((line) => inline(line.replace(/^>\s?/, ""), look)).join("<br>")}</blockquote>`);
    else if (lines.length > 1 && lines.every(isFact)) out.push(facts(lines, look, style));
    else out.push(`<p style="${paragraph}">${lines.map((line) => inline(line, look)).join("<br>")}</p>`);
  }
  return out.join("");
}
function button(design: EmailDesign, look: Look) {
  const url = webAddress(design.button?.url), label = design.button?.label.trim();
  return url && label ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" ${look.centre ? 'align="center" ' : ""}style="margin:8px ${look.centre ? "auto" : "0"} 30px"><tr><td bgcolor="${look.fill}" style="background:${look.fill};border-radius:${look.round}px"><a href="${esc(url)}" style="display:inline-block;padding:16px 30px;color:${look.onFill};font:700 16px/1.25 ${text};text-decoration:none">${esc(label)}</a></td></tr></table>` : "";
}
const wordmark = (color: string, size = 24) => `<span style="color:${color};font:400 ${size}px/1.15 ${head};letter-spacing:-.03em">KampusOne</span>`;
const title = (value: string, look: Look, size: number, margin = "0 0 18px") => `<h1 class="big" style="margin:${margin};color:${look.ink};font:900 ${size}px/1.14 ${head};letter-spacing:-.02em">${esc(value)}</h1>`;

function page(input: StyledEmail, look: Look, inside: string, footer: string) {
  const preview = input.body.replace(/[#*>_`]|!\[[^\]]*\]\([^)]*\)|\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\s+/g, " ").trim().slice(0, 140);
  return `<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(input.subject)}</title><style>@media screen and (max-width:640px){.pad{padding-left:24px!important;padding-right:24px!important}.big{font-size:29px!important}.edge{padding-left:0!important;padding-right:0!important}}</style></head><body style="margin:0;padding:0;background:${look.page};-webkit-text-size-adjust:100%;text-size-adjust:100%"><div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all">${esc(preview)}</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${look.page}" style="background:${look.page}"><tr><td class="edge" align="center" style="padding:28px 12px 40px"><table role="presentation" width="620" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:620px;border-collapse:separate">${inside}<tr><td class="pad" style="padding:26px 44px 0;${look.centre ? "text-align:center;" : ""}">${footer}</td></tr></table></td></tr></table></body></html>`;
}
function footer(input: StyledEmail, look: Look) {
  const leave = input.kind === "MARKETING" ? webAddress(input.unsubscribeUrl) : null, small = (inside: string) => `<p style="margin:0 0 9px;color:${look.faint};font:400 13px/1.6 ${text}">${inside}</p>`;
  return small(`You get this because ${input.kind === "MARKETING" ? "you follow news from KampusOne" : "you have a KampusOne account"}.`) + small(`Sent by the KampusOne team as ${esc(input.senderName)}.${input.kind === "MARKETING" && input.postalAddress ? ` ${esc(input.postalAddress)}` : ""}`) + (leave ? small(`<a href="${esc(leave)}" style="color:${look.faint};text-decoration:underline">Unsubscribe</a>`) : "");
}

export function renderStyledEmail(input: StyledEmail) {
  const { design } = input, style = design.style === "night" ? "poster" : design.style, look = looks[style], heading = design.heading?.trim() || input.subject, banner = webAddress(design.banner), alt = design.bannerAlt?.trim() ?? "";
  const body = content(input.body, look, style), action = button(design, look), test = input.isTest ? `<p style="margin:0 0 14px;color:${look.faint};font:500 13px/1.4 ${text}">This is a test. Only you received it.</p>` : "";
  const top = (radius: string, back: string) => banner ? `<tr><td bgcolor="${back}" style="background:${back};border-radius:${radius};font-size:0;line-height:0">${picture(banner, alt, 620, `border-radius:${radius};color:${look.onFill};font:700 18px/1.4 ${head};`)}</td></tr>` : "";
  const parts: Record<Exclude<EmailStyle, "night">, () => string> = {
    poster: () => `<tr><td class="pad" style="padding:0 6px 18px">${wordmark(brand.clay)}</td></tr>` +
      (top("18px 18px 0 0", brand.clay) || `<tr><td bgcolor="${brand.clay}" style="height:14px;background:${brand.clay};border-radius:18px 18px 0 0;font-size:0;line-height:0">&nbsp;</td></tr>`) +
      row(test + title(heading, look, 36) + body + action, look, "38px 44px 14px", "border-radius:0 0 18px 18px;"),
    news: () => { const day = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" }).format(input.date ?? new Date());
      return row(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-top:5px solid ${brand.ink};border-bottom:1px solid ${brand.ink}"><tr><td style="padding:15px 0 13px">${wordmark(brand.ink, 32)}</td><td align="right" style="padding:15px 0 13px;color:${look.faint};font:500 13px/1.4 ${text}">${esc(day)}</td></tr></table>`, look, "0 44px 24px") +
        (banner ? `<tr><td class="pad" style="padding:0 44px 24px">${picture(banner, alt, 532, "border-radius:6px;")}</td></tr>` : "") + row(test + title(heading, look, 38, "0 0 20px") + body + action, look, "0 44px 8px") + row(`<div style="height:5px;background:${brand.ink};font-size:0;line-height:0">&nbsp;</div>`, look); },
    invite: () => row(wordmark(brand.chalk), look, "14px 44px 26px") + row(test + title(heading, look, 42, "0 0 26px"), look) + (banner ? `<tr><td class="pad" style="padding:0 44px 28px">${picture(banner, alt, 532, "border-radius:20px;")}</td></tr>` : "") + row(body + action, look, "0 44px 10px"),
    offer: () => `<tr><td class="pad" bgcolor="${brand.clay}" style="padding:34px 44px 38px;background:${brand.clay};border-radius:18px 18px 0 0">${wordmark("#FBE5D8", 21)}<h1 class="big" style="margin:22px 0 0;color:${brand.white};font:900 42px/1.08 ${head};letter-spacing:-.025em">${esc(heading)}</h1></td></tr>` + top("0", brand.deep) + row(test + body + action, look, "34px 44px 12px", "border-radius:0 0 18px 18px;"),
    letter: () => row(wordmark(brand.clay, 21), look, "8px 44px 30px") + (banner ? `<tr><td class="pad" style="padding:0 44px 28px">${picture(banner, alt, 532, "border-radius:8px;")}</td></tr>` : "") + row(test + (design.heading?.trim() ? title(heading, look, 26, "0 0 20px") : "") + body + action + `<p style="margin:14px 0 20px;color:${look.ink};font:700 17px/1.5 ${text}">${esc(input.senderName)}</p><div style="height:1px;background:${look.line};font-size:0;line-height:0">&nbsp;</div>`, look),
    notice: () => `<tr><td class="pad" style="padding:0 6px 16px">${wordmark(brand.board, 22)}</td></tr>` + top("12px 12px 0 0", brand.board) + `<tr><td class="pad" bgcolor="${brand.white}" style="padding:32px 44px 12px;background:${brand.white};border-left:6px solid ${brand.board};border-radius:${banner ? "0 0 12px 12px" : "12px"}">${test}${title(heading, look, 27, "0 0 16px")}${body}${action}</td></tr>`,
  };
  const html = page(input, look, parts[style](), footer(input, look)), leave = input.kind === "MARKETING" ? webAddress(input.unsubscribeUrl) : null, url = webAddress(design.button?.url);
  const plain = [heading, input.body.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)").replace(/\*\*|^#{1,3}\s+/gm, "").trim(), url && design.button?.label ? `${design.button.label}: ${url}` : "", style === "letter" ? input.senderName : "", `Sent by the KampusOne team as ${input.senderName}.`, input.kind === "MARKETING" ? input.postalAddress ?? "" : "", leave ? `Unsubscribe: ${leave}` : ""].filter(Boolean).join("\n\n");
  return { html, text: plain };
}
