"use client";
import { useRef, useState } from "react";
import { portalApi } from "@/lib/api";
import { Icon } from "./icons";
import { problem } from "./read";
import { Button, Trouble } from "./ui";

export type Uploaded = { id: string; url?: string };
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
