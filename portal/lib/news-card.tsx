/* eslint-disable @next/next/no-img-element -- this file draws a picture, it is not a page */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import type { JWTVerifyGetKey } from "jose";
import sharp from "sharp";
import { privateWorkerBody, workerSigningKey } from "./private-worker-request";
import { moods, picture, topics } from "./news-pictures";

export type NewsCard = { headline: string; school: string; topic: string; seed: number; photo?: string; credit?: string };
const size = 1080, picHeight = 636;

/** Only free photos from Wikimedia are fetched, never an address from anywhere else. */
export const photoAllowed = (address: string) => { try { const url = new URL(address); return url.protocol === "https:" && (url.hostname === "upload.wikimedia.org" || url.hostname === "thumb.wikimedia.org"); } catch { return false; } };
async function photoOf(address: string) {
  const response = await fetch(address, { signal: AbortSignal.timeout(9000), headers: { "User-Agent": "KampusOneNews/1.0 (https://kampusone.app; support@kampusone.app)" } });
  if (!photoAllowed(response.url || address)) throw new Error("PHOTO_MOVED");
  if (!response.ok || !/^image\/(jpeg|png|webp)/.test(response.headers.get("content-type") ?? "") || Number(response.headers.get("content-length") ?? 0) > 9_000_000) throw new Error("PHOTO_" + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 9_000_000) throw new Error("PHOTO_SIZE");
  return sharp(bytes, { limitInputPixels: 40_000_000 }).rotate().resize(size, picHeight, { fit: "cover", position: "attention" }).jpeg({ quality: 86 }).toBuffer();
}
const drawn = (topic: string, seed: number) => sharp(Buffer.from(picture(topics.includes(topic) ? topic : "news", String(seed)))).resize(size, picHeight, { fit: "cover" }).jpeg({ quality: 90 }).toBuffer();
const dataUri = (bytes: Buffer, type: string) => `data:${type};base64,${bytes.toString("base64")}`;
const font = (name: string) => readFile(path.join(process.cwd(), "app/fonts", name));

/** The headline gets smaller as it gets longer, so three or four lines always fit. */
export const headlineSize = (headline: string) => headline.length <= 38 ? 84 : headline.length <= 62 ? 72 : headline.length <= 88 ? 62 : 53;
export async function newsCard(card: NewsCard) {
  const [top, bold, plain, mark] = await Promise.all([card.photo ? photoOf(card.photo) : drawn(card.topic, card.seed), font("lato-900.ttf"), font("inter-500.ttf"), readFile(path.join(process.cwd(), "public/brand/kampusone-symbol-gradient.svg"))]);
  const image = new ImageResponse(<div style={{ display: "flex", flexDirection: "column", width: size, height: size, background: "#143a2f", color: "#f8fbf5", fontFamily: "Inter" }}>
    <div style={{ display: "flex", position: "relative", width: size, height: picHeight }}>
      <img src={dataUri(top, "image/jpeg")} width={size} height={picHeight} alt="" />
      {card.credit ? <div style={{ display: "flex", position: "absolute", right: 0, bottom: 0, padding: "8px 16px", background: "rgba(14, 22, 18, .72)", color: "#f8fbf5", fontSize: 20 }}>{card.credit.slice(0, 110)}</div> : null}
    </div>
    <div style={{ display: "flex", width: size, height: 10, background: moods.clay!.mid }} />
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", flexGrow: 1, padding: "40px 56px 40px" }}>
      <div style={{ display: "flex", fontFamily: "Lato", fontWeight: 900, fontSize: headlineSize(card.headline), lineHeight: 1.14, letterSpacing: "-0.02em" }}>{card.headline.slice(0, 150)}</div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 29 }}>
        <div style={{ display: "flex", alignItems: "center" }}><div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 58, height: 58, marginRight: 16, borderRadius: 14, background: "#f8fbf5" }}><img src={dataUri(mark, "image/svg+xml")} width={38} height={38} alt="" /></div>Campus One News</div>
        <div style={{ display: "flex", color: "#b7cbbf" }}>{card.school.length > 40 ? card.school.slice(0, 39).trimEnd() + "…" : card.school}</div>
      </div>
    </div>
  </div>, { width: size, height: size, fonts: [{ name: "Lato", data: bold, weight: 900, style: "normal" }, { name: "Inter", data: plain, weight: 500, style: "normal" }] });
  return sharp(Buffer.from(await image.arrayBuffer())).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
}

const headers = { "Cache-Control": "no-store" }, sent = (bytes: Buffer, cache = headers["Cache-Control"]) => new Response(new Uint8Array(bytes), { headers: { "Content-Type": "image/jpeg", "Content-Length": String(bytes.length), "Cache-Control": cache } });
/** Draws one card for our own API. The call carries a signature over its exact body, made for this purpose only, and is valid for a minute. */
export async function privateNewsCard(request: Request, getKey: JWTVerifyGetKey = workerSigningKey) {
  const body = await privateWorkerBody(request, "kampusone:private:news-card", 6000, getKey);
  if (body instanceof Response) return body;
  let card: NewsCard;
  try {
    card = JSON.parse(body) as NewsCard;
    if (typeof card.headline !== "string" || card.headline.length < 3 || typeof card.school !== "string" || typeof card.topic !== "string" || !Number.isInteger(card.seed) || card.photo !== undefined && !photoAllowed(card.photo) || card.photo && !card.credit) throw new Error();
  } catch { return new Response(null, { status: 400, headers }); }
  try { return sent(await newsCard(card)); }
  catch (error) { console.error(JSON.stringify({ event: "news.card_failed", reason: error instanceof Error ? error.message.slice(0, 80) : "unknown" })); return new Response(null, { status: 502, headers }); }
}
/** One fixed card with no words from outside, so anybody can see that the drawing works. */
export const sampleCard = async () => sent(await newsCard({ headline: "This is how campus news looks in the app", school: "All universities", topic: "news", seed: 1 }), "public, max-age=3600, s-maxage=86400");

/* The picture of somebody's year, in the shape of a story. */
export type YearCard = { kind: "year"; year: number; name: string; title: string; facts: [string, number][]; topic: string | null };
const grouped = (value: number) => value.toLocaleString("en-NG");
export async function yearCard(card: YearCard) {
  const [bold, plain, mark] = await Promise.all([font("lato-900.ttf"), font("inter-500.ttf"), readFile(path.join(process.cwd(), "public/brand/kampusone-symbol-gradient.svg"))]), clay = moods.clay!;
  const scene = await sharp(Buffer.from(picture("graduation", String(card.year), "clay"))).resize(size, 566, { fit: "cover" }).jpeg({ quality: 90 }).toBuffer();
  const image = new ImageResponse(<div style={{ display: "flex", flexDirection: "column", width: size, height: 1920, background: "#143a2f", color: "#f8fbf5", fontFamily: "Inter" }}>
    <img src={dataUri(scene, "image/jpeg")} width={size} height={566} alt="" />
    <div style={{ display: "flex", width: size, height: 12, background: clay.mid }} />
    <div style={{ display: "flex", flexDirection: "column", flexGrow: 1, justifyContent: "space-between", padding: "64px 72px 72px" }}>
      <div style={{ display: "flex", flexDirection: "column" }}><div style={{ display: "flex", fontSize: 38, color: "#b7cbbf" }}>{(card.name ? card.name + "’s " : "My ") + card.year + " on Campus One"}</div><div style={{ display: "flex", marginTop: 14, fontFamily: "Lato", fontWeight: 900, fontSize: card.title.length > 18 ? 92 : 112, lineHeight: 1.02, letterSpacing: "-0.025em" }}>{card.title}</div></div>
      <div style={{ display: "flex", flexDirection: "column" }}>{card.facts.map(([label, value]) => <div key={label} style={{ display: "flex", alignItems: "baseline", padding: "26px 0", borderTop: "2px solid #2b6252" }}><div style={{ display: "flex", width: 330, fontFamily: "Lato", fontWeight: 900, fontSize: 88, letterSpacing: "-0.02em", color: clay.sun }}>{grouped(value)}</div><div style={{ display: "flex", fontSize: 38 }}>{label}</div></div>)}
        {card.topic ? <div style={{ display: "flex", padding: "26px 0", borderTop: "2px solid #2b6252", fontSize: 38 }}><span style={{ color: "#b7cbbf", marginRight: 12 }}>Studied most:</span>{card.topic}</div> : null}</div>
      <div style={{ display: "flex", alignItems: "center", fontSize: 36 }}><div style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 74, height: 74, marginRight: 20, borderRadius: 18, background: "#f8fbf5" }}><img src={dataUri(mark, "image/svg+xml")} width={48} height={48} alt="" /></div>kampusone.app</div>
    </div>
  </div>, { width: size, height: 1920, fonts: [{ name: "Lato", data: bold, weight: 900, style: "normal" }, { name: "Inter", data: plain, weight: 500, style: "normal" }] });
  return sharp(Buffer.from(await image.arrayBuffer())).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
}
export async function privateYearCard(request: Request, getKey: JWTVerifyGetKey = workerSigningKey) {
  const body = await privateWorkerBody(request, "kampusone:private:year-card", 3000, getKey);
  if (body instanceof Response) return body;
  let card: YearCard;
  try {
    card = JSON.parse(body) as YearCard;
    if (card.kind !== "year" || !Number.isInteger(card.year) || typeof card.name !== "string" || typeof card.title !== "string" || !Array.isArray(card.facts) || card.facts.length > 4 || card.facts.some((fact) => typeof fact[0] !== "string" || !Number.isFinite(fact[1])) || card.topic !== null && typeof card.topic !== "string") throw new Error();
  } catch { return new Response(null, { status: 400, headers }); }
  try { return sent(await yearCard(card)); }
  catch (error) { console.error(JSON.stringify({ event: "year.card_failed", reason: error instanceof Error ? error.message.slice(0, 80) : "unknown" })); return new Response(null, { status: 502, headers }); }
}
export const sampleYear = async () => sent(await yearCard({ kind: "year", year: 2026, name: "Ada", title: "Night reader", facts: [["days on Campus One", 143], ["days in a row", 21], ["questions to Kira", 212], ["people saw your posts", 1804]], topic: "Chemistry" }), "public, max-age=3600, s-maxage=86400");
