import { Platform } from "react-native";
import { api } from "./api";
import { privateMediaUri, privateVideoStream } from "./private-media-cache";
import { getDeviceCacheRevision } from "./device-cache";

const extensions: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
  "application/pdf": "pdf", "text/plain": "txt", "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
};

function guard(revision: number) {
  if (revision !== getDeviceCacheRevision()) throw new Error("Account changed. Open the attachment again.");
}
export function attachmentUri(mediaId: string, mime: string, name = "", preview = true) {
  if (!/^[0-9a-f-]{36}$/i.test(mediaId)) return Promise.reject(new Error("This attachment is unavailable."));
  const extension = extensions[mime.split(";")[0]!] ?? name.match(/\.([a-z0-9]{1,8})$/i)?.[1] ?? "";
  return privateMediaUri(mediaId, extension,
    async () => (await api<{ url: string }>(`/v1/media/${mediaId}/access`, { method: "POST", timeoutMs: 12000 })).url,
    preview);
}

export function attachmentPlaybackUri(mediaId: string, mime: string, bytes: number) {
  if (!mime.startsWith("video/") || !(bytes > 12 * 1024 * 1024)) return attachmentUri(mediaId,mime);
  if (!/^[0-9a-f-]{36}$/i.test(mediaId)) return Promise.reject(new Error("This video is unavailable."));
  return privateVideoStream(mediaId,
    async () => (await api<{ url: string }>(`/v1/media/${mediaId}/access`, { method:"POST",timeoutMs:12000 })).url);
}

async function shareFile(uri: string, name: string, mime: string, revision: number) {
  const filename = name.replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 150) || "document";
  if (Platform.OS === "web") {
    guard(revision);
    const a = document.createElement("a");
    a.href = uri;
    a.download = filename;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.click();
    return;
  }
  if (!uri.startsWith("file://")) throw new Error("Free up space on your phone and try again.");
  const sharing = await import("expo-sharing");
  if (!(await sharing.isAvailableAsync())) throw new Error("Install a compatible document viewer to open this file.");
  guard(revision);
  await sharing.shareAsync(uri, { mimeType: mime, dialogTitle: "Open or save " + filename });
}

/** Android opens the system viewer, including Drive or Docs. Never forward an access URL to a cloud viewer. */
export async function openAttachment(mediaId: string, name: string, mime: string) {
  const revision = getDeviceCacheRevision();
  const uri = await attachmentUri(mediaId, mime, name, false);
  guard(revision);
  if (Platform.OS === "android" && uri.startsWith("file://")) {
    try {
      const [intent, fs] = await Promise.all([import("expo-intent-launcher"), import("expo-file-system/legacy")]);
      const data = await fs.getContentUriAsync(uri);
      guard(revision);
      await intent.startActivityAsync("android.intent.action.VIEW", { data, type: mime, flags: 1 });
      return;
    } catch { guard(revision); }
  }
  return shareFile(uri, name, mime, revision);
}

export async function downloadPrivateFile(mediaId: string, name: string, mime: string, saveGallery = false) {
  const revision = getDeviceCacheRevision();
  const uri = await attachmentUri(mediaId, mime, name, false);
  guard(revision);
  if (!saveGallery || Platform.OS === "web") return shareFile(uri, name, mime, revision);
  if (!uri.startsWith("file://") || !/^(image|video)\//.test(mime)) throw new Error("This item cannot be saved to Photos.");
  const gallery = await import("expo-media-library");
  guard(revision);
  if (Platform.OS === "ios" || Number(Platform.Version) < 29) {
    const permission = await gallery.requestPermissionsAsync(true);
    guard(revision);
    if (!permission.granted) throw new Error("Allow photo access to save this file.");
  }
  try { await gallery.Asset.create(uri); }
  catch { throw new Error("Couldn’t save to your gallery. Check free space or use Share to save a copy."); }
}
