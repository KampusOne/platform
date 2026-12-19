import type { StagedAttachment } from "./uploads";
import { getDeviceCacheRevision } from "./device-cache";
import { deviceOcrAvailable, readDeviceText } from "./device-ocr";
import { withRequestDeadline } from "./request-deadline";
import { appendScan } from "./study-scan";

export function canReadPhoto(file?: StagedAttachment) {
  return !!file?.uri && file.type.startsWith("image/") && deviceOcrAvailable();
}
export async function extractTimetable(file: StagedAttachment, text: string, signal: AbortSignal) {
  const revision = file.ownerRevision ?? getDeviceCacheRevision();
  const check = () => {
    if (signal.aborted) throw Error("Reading stopped.");
    if (revision !== getDeviceCacheRevision()) throw Error("Your sign-in changed. Choose the image again.");
  };
  check();
  if (!file.uri || !canReadPhoto(file)) throw Error("Choose an image saved on this phone.");
  const uri = file.uri;
  try {
    const result = await withRequestDeadline((s) => readDeviceText(uri, s), 30000, signal);
    check();
    return appendScan(text, result);
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError")
      throw Error("Reading took too long. Try a smaller crop.");
    throw error;
  }
}
