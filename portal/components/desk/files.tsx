"use client";
import { useRef, useState } from "react";
import { portalApi } from "@/lib/api";
import { Icon } from "./icons";
import { problem } from "./read";
import { Button, Trouble } from "./ui";

export type Uploaded = { id: string; url?: string };
/**
 * Phone pictures are often 5 to 12 MB, and iPhones save them in a format that browsers cannot show.
 * The longest side becomes 2,000 pixels, which is sharp on every screen and opens fast on a slow network.
 */
export async function shrink(file: File, longest = 2000, wanted: "image/webp" | "image/jpeg" = "image/webp"): Promise<File> {
  if (!file.type.startsWith("image/") && !/\.(?:heic|heif|avif|jpe?g|png|webp|bmp)$/i.test(file.name) || /image\/(?:gif|svg)/.test(file.type)) return file;
  try {
    const picture = await createImageBitmap(file, { imageOrientation: "from-image" }), part = Math.min(1, longest / Math.max(picture.width, picture.height)), known = /image\/(?:jpeg|png|webp)/.test(file.type);
    if (known && part === 1 && file.size < 600_000 && (wanted === "image/webp" || file.type === wanted)) { picture.close(); return file; }
    const canvas = document.createElement("canvas"); canvas.width = Math.round(picture.width * part); canvas.height = Math.round(picture.height * part);
    canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height); picture.close();
    // Safari answers with a PNG when it cannot write WebP, so the type is read back from the result.
    const made = await new Promise<Blob | null>((done) => canvas.toBlob(done, wanted, 0.86)), small = made?.type === wanted ? made : await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.88));
    if (!small || known && wanted === "image/webp" && small.size >= file.size) return file;
    return new File([small], file.name.replace(/\.\w+$/, "") + (small.type === "image/webp" ? ".webp" : ".jpg"), { type: small.type });
  } catch {
    if (/heic|heif/i.test(file.type + file.name)) throw new Error("This browser cannot read iPhone HEIC pictures. Save it as a JPG first, or open the dashboard in Safari.");
    return file;
  }
}
/** Sends the original bytes. `kind` decides the size limit, the allowed types and who may open the file. */
export function upload(file: File, kind: string, universityId?: string, use?: "song"): Promise<Uploaded> {
  const params = new URLSearchParams({ kind, name: file.name || "upload", ...(universityId ? { universityId } : {}), ...(use ? { use } : {}) });
  return portalApi<Uploaded>(`/v1/media?${params}`, { method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream" }, timeoutMs: 180_000 });
}
export function FileButton({ accept, label, busy, onFile, main }: { accept: string; label: string; busy?: boolean; onFile(file: File): void; main?: boolean }) {
  const box = useRef<HTMLInputElement>(null);
  return <><Button icon="upload" kind={main ? "main" : "quiet"} busy={busy} onClick={() => box.current?.click()}>{label}</Button><input ref={box} type="file" accept={accept} hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) onFile(file); }} /></>;
}
/** Private evidence opens through a short-lived address and is never kept in the page. */
export function PrivateFiles({ files }: { files: [string, string | null | undefined][] }) {
  const [shown, setShown] = useState<{ id: string; url: string; type: string } | null>(null), [busy, setBusy] = useState(""), [error, setError] = useState(""), list = files.filter((file): file is [string, string] => Boolean(file[1]));
  async function open(id: string) {
    setBusy(id); setError("");
    try { const access = await portalApi<{ url: string; contentType?: string; content_type?: string }>(`/v1/media/${id}/access`, { method: "POST", body: "{}" }); setShown({ id, url: access.url, type: access.contentType ?? access.content_type ?? "image/" }); }
    catch (caught) { setError(problem(caught)); } finally { setBusy(""); }
  }
  if (!list.length) return <p className="d-hint">No files were sent.</p>;
  return <div className="d-stack d-stack--tight" style={{ gap: 12 }}><Trouble text={error} /><div className="d-chips">{list.map(([name, id]) => <button key={id} type="button" className="d-chip" aria-pressed={shown?.id === id} disabled={busy === id} onClick={() => shown?.id === id ? setShown(null) : void open(id)}><Icon name="eye" size={16} />{busy === id ? "Opening…" : name}</button>)}</div>
    {shown ? shown.type.startsWith("image/") ? <a href={shown.url} target="_blank" rel="noreferrer">
      {/* eslint-disable-next-line @next/next/no-img-element -- private file behind a short-lived address */}
      <img className="d-shot d-shot--big" src={shown.url} alt="Private file" onError={() => setShown({ ...shown, type: "file" })} /></a> : <p><a className="d-link" href={shown.url} target="_blank" rel="noreferrer">Open the file in a new tab</a></p> : null}</div>;
}
