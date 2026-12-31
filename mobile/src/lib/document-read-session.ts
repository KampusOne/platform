import { api } from "./api";
import { getDeviceCacheRevision, onDeviceCacheReset } from "./device-cache";
import { deviceOcrAvailable, readDeviceText } from "./device-ocr";
import type { SourcePage } from "./writing-review";

export const localPdfLimit = 24 * 1024 * 1024;
const chunkSize = 192 * 1024;
export type DocumentReadRequest = {
  id: number; mediaId: string; name: string; url: string; type: string; query: string; maxPages: number;
  localSize?: number; review?: boolean; privateScan?: boolean; resultPage?: number;
};
type ReadResult = { resultImage?: string; text: string; pages: SourcePage[]; skipped: number; scanned: number };
type ChunkReader = (offset: number) => Promise<string>;

let current: DocumentReadRequest | null = null;
let resolveCurrent: ((value: ReadResult) => void) | undefined;
let rejectCurrent: ((error: Error) => void) | undefined;
let reportProgress: ((page: number, total: number) => void) | undefined;
let nextChunk: ChunkReader | undefined;
let sequence = 0;
let activePage: AbortController | undefined;
onDeviceCacheReset(() => {
  if (current) finishDocumentRead(current.id, undefined, "Your account changed. Choose the document again.");
});

const listeners = new Set<() => void>();
export const getDocumentRead = () => current;
export const getServerDocumentRead = () => null;
export const subscribeDocumentRead = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export function reportDocumentProgress(id: number, page: number, total: number) {
  if (current?.id === id && Number.isInteger(page) && Number.isInteger(total) && page > 0 &&
      page <= total && total <= current.maxPages) reportProgress?.(page, total);
}
export function finishDocumentRead(id: number, text?: string, error?: string, details?: Omit<ReadResult, "text">) {
  if (current?.id !== id) return;
  activePage?.abort();
  activePage = undefined;
  const resolve = resolveCurrent, reject = rejectCurrent;
  const limit = current.localSize ? 160_000 : 50_000;
  reportProgress = undefined;
  nextChunk = undefined;
  current = null;
  resolveCurrent = undefined;
  rejectCurrent = undefined;
  listeners.forEach(listener => listener());
  if (typeof text === "string" && (text.trim() || details?.resultImage) && text.length <= limit)
    resolve?.({ text, pages: details?.pages ?? [], skipped: details?.skipped ?? 0, scanned: details?.scanned ?? 0, ...(details?.resultImage ? {resultImage:details.resultImage} : {}) });
  else reject?.(new Error(error || "This document could not be read. Attach a clear page as an image or a text export."));
}

function assertReady(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error("Reading stopped.");
  if (current) throw new Error("Finish reading the current document first.");
  if (!listeners.size) throw new Error("The document reader is opening. Please retry in a moment.");
}
function beginRead(request: Omit<DocumentReadRequest, "id">, revision: number, signal?: AbortSignal,
  progress?: (label: string) => void, read?: ChunkReader) {
  assertReady(signal);
  if (revision !== getDeviceCacheRevision()) throw new Error("The reader changed. Reopen your document.");
  return new Promise<ReadResult>((resolve, reject) => {
    const id = ++sequence;
    const expired = () => finishDocumentRead(id, undefined, "Reading stalled. Retry your file.");
    let timer = setTimeout(expired, 90_000);
    reportProgress = (page, total) => {
      clearTimeout(timer);
      timer = setTimeout(expired, 90_000);
      progress?.("Reading page " + page + " of " + total);
    };
    const abort = () => finishDocumentRead(id, undefined, "Reading stopped.");
    resolveCurrent = value => { clearTimeout(timer); signal?.removeEventListener("abort", abort); resolve(value); };
    rejectCurrent = error => { clearTimeout(timer); signal?.removeEventListener("abort", abort); reject(error); };
    current = { ...request, id };
    nextChunk = read;
    signal?.addEventListener("abort", abort, { once: true });
    listeners.forEach(listener => listener());
  });
}

export async function readUploadedDocument(mediaId: string, name: string, type: string, query = "", tier = "standard",
  signal?: AbortSignal, progress?: (label: string) => void, privateScan = false) {
  assertReady(signal);
  const revision = getDeviceCacheRevision();
  const { url } = await api<{ url: string }>("/v1/media/" + mediaId + "/access", { method: "POST", signal: signal ?? null });
  const result = await beginRead({ mediaId, name, url, type, query, privateScan, maxPages: tier === "pro" ? 300 : 150 }, revision, signal, progress);
  return result.text;
}

/** Read only the cached file chosen by the user. The WebView receives no file path or file access. */
export async function readLocalDocument(uri: string, tier: string, signal?: AbortSignal,
  progress?: (label: string) => void, review = false, resultPage?:number) {
  assertReady(signal);
  if (!deviceOcrAvailable()) throw new Error("On-device reading needs the updated Android app.");
  const revision = getDeviceCacheRevision();
  const fs = await import("expo-file-system/legacy");
  if (!fs.cacheDirectory || !uri.startsWith(fs.cacheDirectory) || /(?:^|\/)\.\.(?:\/|$)/.test(decodeURIComponent(uri)))
    throw new Error("Choose the PDF again from your device.");
  const info = await fs.getInfoAsync(uri);
  if (!info.exists || info.isDirectory || !Number.isSafeInteger(info.size) || info.size <= 0)
    throw new Error("This PDF is unavailable. Choose it again.");
  const size = info.size;
  if (size > localPdfLimit) throw new Error("On-device reading supports PDFs up to 24 MB. Split the PDF or choose private upload.");
  let offset = 0, reading = false;
  const read = async (start: number) => {
    if (reading || start !== offset || offset >= size) throw new Error("Invalid page data.");
    reading = true;
    const length = Math.min(chunkSize, size - offset);
    const data = await fs.readAsStringAsync(uri, { encoding: fs.EncodingType.Base64, position: offset, length });
    if (data.length !== 4 * Math.ceil(length / 3)) throw new Error("Incomplete page data.");
    reading = false;
    offset += length;
    return data;
  };
  return beginRead({ name: "", mediaId: "", url: "", type: "application/pdf", query: "", localSize: size,
    maxPages: review ? 120 : tier === "pro" ? 300 : 150, review, ...(resultPage!==undefined ? {resultPage} : {}) }, revision, signal, progress, read);
}

export async function transcribeDocumentPage(request: DocumentReadRequest, value: { page: number; image: string }) {
  if (current !== request || !Number.isInteger(value.page) || value.page < 1 || value.page > request.maxPages ||
      typeof value.image !== "string" || !/^data:image\/jpeg;base64,/.test(value.image) || value.image.length > 2_500_000)
    throw new Error("This scanned page could not be read.");
  const ctrl = new AbortController();
  if (activePage) throw new Error("Wait for the current page.");
  activePage = ctrl;
  try {
    if (!request.privateScan) {
      const text = await readDeviceText(value.image, ctrl.signal);
      // A local import never falls back to a network request. Only an already
      // uploaded document can use the existing signed page-reading service.
      if (request.localSize || text) return text ?? "";
    }
    if (current !== request || ctrl.signal.aborted || !request.mediaId) throw new Error("Reading stopped.");
    const result = await api<{ text: string }>("/v1/ai/document-pages", {
      method: "POST", signal: ctrl.signal, timeoutMs: 60_000,
      body: JSON.stringify({ mediaId: request.mediaId, pageNumber: value.page, image: value.image }),
    });
    return result.text;
  } finally {
    if (activePage === ctrl) activePage = undefined;
  }
}

export function receiveReaderMessage(request: DocumentReadRequest, raw: string, send: (data: object) => void) {
  if (current !== request) return;
  try {
    const data = JSON.parse(raw);
    if (data.type === "ready") { send(request); return; }
    if (data.id !== request.id) return;
    if (data.type === "progress") reportDocumentProgress(data.id, data.page, data.total);
    if (data.type === "chunk" && nextChunk) {
      void nextChunk(data.offset).then(bytes => {
        if (current === request) send({ type: "chunk-result", id: request.id, offset: data.offset, bytes });
      }).catch(() => finishDocumentRead(request.id, undefined, "Could not open this PDF. Choose the file again."));
    }
    if (data.type === "scan" && Number.isInteger(data.scanId)) {
      const finish = (result: object) => {
        if (current === request) send({ type: "scan-result", scanId: data.scanId, ...result });
      };
      void transcribeDocumentPage(request, data).then(text => finish({ text }), error => finish({
        error: error instanceof Error ? error.message : "Could not read this page.",
      }));
    }
    if (data.type === "result" && request.localSize && request.resultPage!==undefined) {
      if(data.page!==request.resultPage || !Number.isInteger(data.totalPages) || data.totalPages<data.page ||
          typeof data.text!=="string" || data.text.length>45000 || typeof data.image!=="string" ||
          data.image.length>2500000 || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(data.image))
        throw Error("Invalid PDF page.");
      finishDocumentRead(request.id, data.text, undefined, {pages:[], skipped:0, scanned:0, resultImage:data.image});
      return;
    }
    if (data.type === "result") {
      if (request.review && (!Array.isArray(data.pages) || !data.pages.length ||
          !Number.isInteger(data.skipped) || data.skipped < 0 || data.skipped + data.pages.length > request.maxPages ||
          !Number.isInteger(data.scanned) || data.scanned < 0 || data.scanned > data.pages.length ||
          data.pages.some((entry: SourcePage, index: number) => !Number.isInteger(entry.page) ||
            entry.page < 1 || entry.page > data.skipped + data.pages.length || !Number.isInteger(entry.start) ||
            entry.start < 0 || entry.start >= data.text.length || (index === 0 ? entry.start !== 0 :
              entry.page <= data.pages[index - 1].page || entry.start <= data.pages[index - 1].start)))) {
        throw new Error("Invalid source pages.");
      }
      finishDocumentRead(request.id, data.text, undefined, request.review ? data : undefined);
    }
    if (data.type === "error") finishDocumentRead(request.id, undefined, data.message);
  } catch {
    finishDocumentRead(request.id, undefined, "The reader returned an invalid result. Retry your file.");
  }
}
