import { File } from "expo-file-system";
import { withRequestDeadline } from "./request-deadline";
import { compress, isValidFile, trim } from "react-native-video-trim";
import type { EditablePostVideo } from "./video-edit-session";
import type { VideoTrimRange } from "./video-trim-range";

function fileUri(path: string) {
  return path.startsWith("file://") ? path : path.startsWith("/") ? `file://${path}` : path;
}

export async function getPostVideoDurationMs(uri: string, reportedDurationMs?: number) {
  const info = await withRequestDeadline(() => isValidFile(uri), 15_000);
  if (!info.isValid || info.fileType !== "video")
    throw new Error("This video could not be read. Choose another video.");
  if (Number.isFinite(info.duration) && info.duration > 0) return info.duration;
  if (reportedDurationMs && reportedDurationMs > 0) return reportedDurationMs;
  throw new Error("The video duration could not be read. Choose another video.");
}

export async function trimPostVideo(source: EditablePostVideo, range: VideoTrimRange): Promise<EditablePostVideo> {
  const fullRange =
    range.startMs <= 40 && Math.abs(range.endMs - source.durationMs) <= 80 && source.type === "video/mp4";
  if (fullRange) return source;
  const result = await trim(source.uri, {
    startTime: Math.round(range.startMs),
    endTime: Math.round(range.endMs),
    enablePreciseTrimming: true,
    outputExt: "mp4",
    removeAudio: false,
    saveToPhoto: false,
  });
  if (!result.success || !result.outputPath) throw new Error("The video could not be trimmed. Try again.");
  return {
    uri: fileUri(result.outputPath),
    name: "post-trimmed.mp4",
    type: "video/mp4",
    durationMs: result.duration > 0 ? result.duration : range.endMs - range.startMs,
  };
}

type Source = {
  uri: string;
  durationMs?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
};
const postLimit = 50 * 1024 * 1024;
const preparedVideos = new WeakMap<Source, Promise<string>>();

// Share the prepared path on retry so a failed chunk resumes the very same
// bytes. Do not re-encode small clips, replace source files or change a trim.
export function compactPostVideo(file: Source, maxMs: number) {
  const existing = preparedVideos.get(file);
  if (existing) return existing;
  const pending = prepareClip(file, maxMs, postLimit);
  preparedVideos.set(file, pending);
  void pending.catch(() => preparedVideos.delete(file));
  return pending;
}
// Keep the full private attachment allowance. Extremely long recordings are
// sent directly to avoid delaying their first chunk on slower devices.
export async function compactChatVideo(file: Source) {
  if (!file.durationMs || file.durationMs > 180_000) return file.uri;
  return prepareClip(file, 180_000, 500 * 1024 * 1024);
}

async function prepareClip(file: Source, maxMs: number, maxUploadBytes: number) {
  const source = new File(file.uri);
  const size = source.size;
  if (!source.exists || !size) throw Error("This video is unavailable. Choose it again.");
  const duration = file.durationMs ?? (await getPostVideoDurationMs(file.uri));
  if (duration > maxMs) throw Error(`Trim the video to ${maxMs / 1000} seconds or less.`);
  if (!Number.isFinite(duration) || duration <= 0) throw Error("Choose a playable video.");
  const bitrate = (size * 8000) / duration;
  if (size <= maxUploadBytes && (size < 4 * 1024 * 1024 || bitrate < 2_800_000)) return file.uri;
  // Leave space for AAC and container overhead. A long Feed transcode targets
  // ~0.96 Mbps video. Never resize or recompress an already efficient original.
  const budget = Math.floor(maxUploadBytes * 8000 * 0.88 / duration) - 160_000;
  const ceiling = maxMs === 300_000 && duration >= 240_000 ? 960_000 : 2_100_000;
  try {
    const result = await withRequestDeadline(
      () =>
        compress(file.uri, {
          bitrate: Math.max(240_000, Math.min(ceiling, budget, Math.round(bitrate * 0.54))),
          ...(file.width && file.height && Math.max(file.width, file.height) > 1280
            ? file.width > file.height
              ? { width: 1280 }
              : { height: 1280 }
            : {}),
          removeAudio: false,
          outputExt: "mp4",
        }),
      Math.min(size > maxUploadBytes ? 300_000 : 90_000, Math.max(15_000, duration * 1.25)),
    );
    if (result.outputPath) {
      const uri = fileUri(result.outputPath);
      const output = new File(uri);
      if (output.exists && output.size > 0 && output.size < size && output.size <= maxUploadBytes) {
        const measured = await getPostVideoDurationMs(uri);
        if (measured <= maxMs && Math.abs(measured - duration) <= 250) return uri;
      }
    }
  } catch {
    // A busy or unsupported device codec must not block an eligible original.
  }
  if (size > maxUploadBytes) throw Error(`Choose a shorter clip. Your video must fit within ${maxUploadBytes / 1024 / 1024} MB.`);
  return file.uri;
}
