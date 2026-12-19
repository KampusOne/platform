import { encodeBase64 } from "./encode-bytes";
import * as Picker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import { randomUUID } from "expo-crypto";
import * as Sharing from "expo-sharing";
import { NativeModules, Platform } from "react-native";
import { strFromU8, unzipSync } from "fflate";
import { api } from "./api";
import { getDeviceCacheRevision } from "./device-cache";
import { readLocalDocument } from "./document-read-session";
import { deviceOcrAvailable } from "./device-ocr";
import { maxReviewLength, readWordXml, type SourcePage } from "./writing-review";

const pdfMime = "application/pdf";
const wordMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export async function chooseReviewDocument(pdf: boolean, options: {
  upload?: boolean; signal?: AbortSignal; progress?: (label: string) => void;
} = {}) {
  const revision = getDeviceCacheRevision();
  function check() {
    if (options.signal?.aborted) throw new Error("Reading stopped.");
    if (revision !== getDeviceCacheRevision()) throw new Error("Sign-in changed. Choose the file again.");
  }
  check();
  const picked = await Picker.getDocumentAsync({
    type: pdf ? pdfMime : [wordMime, "text/plain", "text/markdown"], multiple: false, copyToCacheDirectory: true,
  });
  if (picked.canceled) return null;
  check();
  const file = picked.assets[0]!;
  const extension = file.name.toLowerCase().split(".").pop();
  if (pdf ? extension !== "pdf" : !["docx", "txt", "md"].includes(extension ?? "")) {
    throw new Error(pdf ? "Choose a PDF document." : "Choose a Word (.docx), Markdown or plain text file.");
  }
  if (pdf && !(options.upload ?? !deviceOcrAvailable())) {
    const result = await readLocalDocument(file.uri, "standard", options.signal, options.progress, true);
    check();
    if (result.text.includes("\u0000")) throw new Error("Choose a readable document with text.");
    return { ...result, name: file.name };
  }
  const limit = pdf ? 5 : extension === "docx" ? 12 : 1;
  const tooLarge = () => new Error("Choose a file under " + limit + " MB.");
  const source = Platform.OS === "web" ? file.file ?? await (await fetch(file.uri)).blob() : new File(file.uri);
  if (source.size > limit * 1024 * 1024) throw tooLarge();
  const buffer = await source.arrayBuffer();
  if (buffer.byteLength > limit * 1024 * 1024) throw tooLarge();
  check();
  let text: string;
  let skipped = 0;
  let pages: SourcePage[] = [];
  if (pdf) {
    const result = await api<{ text: string; skipped: number; pages?: SourcePage[] }>("/v1/writing-review/extract?consent=extract&ocr=1", {
      method: "POST", signal: options.signal ?? null, headers: { "Content-Type": pdfMime }, body: buffer, timeoutMs: 45_000,
    });
    text = result.text;
    skipped = result.skipped;
    pages = result.pages ?? [];
  } else if (extension === "docx") {
    try {
      const entries = unzipSync(new Uint8Array(buffer), {
        filter: entry => entry.name === "word/document.xml" && entry.originalSize <= 8 * 1024 * 1024,
      });
      const content = entries["word/document.xml"];
      if (!content || content.byteLength > 8 * 1024 * 1024) throw tooLarge();
      text = readWordXml(strFromU8(content));
    } catch {
      throw new Error("Could not read this Word file. Export an unlocked DOCX or a plain text copy.");
    }
  } else {
    text = strFromU8(new Uint8Array(buffer)).trim();
  }
  check();
  if (!text || text.includes("\u0000")) throw new Error("Choose a readable document with text.");
  if (text.length > maxReviewLength) throw new Error("Import a chapter under 160,000 characters.");
  return { text, name: file.name, skipped, pages, scanned: 0 };
}

export async function saveWritingReport(bytes: Uint8Array) {
  const name = "KampusOne-report-" + randomUUID().slice(0, 8) + ".pdf";
  if (Platform.OS === "web") {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: pdfMime }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return "PDF download started.";
  }
  if (Platform.OS === "android") {
    if (Number(Platform.Version) >= 29 && NativeModules.KampusMedia?.saveReport) {
      try {
        const displayName = await NativeModules.KampusMedia.saveReport(encodeBase64(bytes));
        if (typeof displayName === "string" && displayName) return "Saved " + displayName + " to Downloads.";
      } catch {
        // Devices with a custom Documents provider can still save via SAF.
      }
    }
    const folder = await Directory.pickDirectoryAsync();
    const file = folder.createFile(name, pdfMime);
    file.write(bytes);
    return "Saved " + name + " in your selected folder.";
  }
  if (!await Sharing.isAvailableAsync()) throw new Error("File sharing is unavailable on this device.");
  const file = new File(Paths.cache, name);
  try {
    file.create();
    file.write(bytes);
    await Sharing.shareAsync(file.uri, { dialogTitle: "Save writing review", mimeType: pdfMime, UTI: "com.adobe.pdf" });
    return "PDF ready. Choose Save to Files in the share sheet to keep a copy.";
  } finally { if (file.exists) file.delete(); }
}
