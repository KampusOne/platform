import { NativeModules, Platform } from "react-native";
import { getDeviceCacheRevision, onDeviceCacheReset } from "./device-cache";

type Reader = {
  read(token: string, image: string): Promise<unknown>;
  readRows?(token: string, image: string): Promise<unknown>;
  readClassRows?(token: string, image: string, serial: string): Promise<unknown>;
  cancel(token: string): void;
};

function getReader(): Reader | null {
  const reader = Platform.OS === "android" && NativeModules.KampusOcr;
  return typeof reader?.read === "function" && typeof reader.cancel === "function" ? reader : null;
}

export const deviceOcrAvailable = () => Boolean(getReader());

function imageSource(input: string) {
  if (!input || input.length > 11_184_850) return null;
  if (/^(?:file|content):\/\//.test(input)) return input.length <= 8192 ? input : null;
  const data = input.replace(/^data:image\/(?:jpeg|jpg|png|webp);base64,/i, "");
  if (!data || data.length > 11_184_812 || /[^A-Za-z0-9+/=]/.test(data)) return null;
  return data;
}

function cancelled() {
  const error = new Error("Reading stopped.");
  error.name = "AbortError";
  return error;
}

let sequence = 0;

/** Never uploads input. Unsupported builds and unreadable images return null. */
export async function readDeviceText(
  input: string,
  signal?: AbortSignal,
  rows = false,
  serial: number | null = null,
): Promise<string | null> {
  if (signal?.aborted) throw cancelled();
  const reader = getReader();
  if (!reader) return null;
  const source = imageSource(input);
  if (!source) return null;
  const revision = getDeviceCacheRevision();
  const token = Date.now() + "-" + ++sequence;
  return new Promise((resolve, reject) => {
    let settled = false;
    const stop = () => {
      try {
        reader.cancel(token);
      } catch {
        /* Native context was disposed. */
      }
    };
    const finish = (value: unknown, abort = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe();
      signal?.removeEventListener("abort", cancel);
      if (abort || signal?.aborted || revision !== getDeviceCacheRevision()) {
        stop();
        reject(cancelled());
        return;
      }
      if (rows && serial && typeof value === "string" && value.startsWith("[[")) {
        resolve(value.length <= 45000 ? alignedClassRow(value, serial) : null);
        return;
      }
      resolve(typeof value === "string" && value.length <= 45_000 ? value.trim() || null : null);
    };
    const cancel = () => finish(null, true);
    const unsubscribe = onDeviceCacheReset(cancel);
    const timer = setTimeout(
      () => {
        stop();
        finish(null);
      },
      rows && serial ? 32_000 : 21_000,
    );
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      void (
        rows && serial && reader.readClassRows
          ? reader.readClassRows(token, source, String(serial))
          : rows && reader.readRows
            ? reader.readRows(token, source)
            : reader.read(token, source)
      ).then(
        (value) => finish(value),
        () => finish(null),
      );
    } catch {
      finish(null);
    }
  });
}

// The rotated pass sends only potential course headings, the requested serial
// anchors and individual grade glyphs. Leave ambiguous or missing cells blank.
function alignedClassRow(input: string, serial: number): string | null {
  try {
    const [headings, anchors, marks] = JSON.parse(input) as [
      [number, string][],
      [number, number, number][],
      [number, number, number, string][],
    ];
    if (headings.length < 2 || headings.length > 40 || anchors.length > 32 || marks.length > 1800)
      return null;
    headings.sort((a, b) => a[0] - b[0]);
    const widths = headings.slice(1).map(([x], i) => x - headings[i]![0]);
    const width = Math.min(...widths);
    if (width < 3 || Math.max(...widths) > 1.65 * width) return null;
    const first = headings[0]![0];
    const ids = anchors.filter(([x]) => x < first - width * 0.5);
    if (ids.length !== 1) return null;
    const [, y, h] = ids[0]!;
    const aligned = marks.filter(([, cy, height]) => Math.abs(cy - y) <= Math.min(h, height) * 0.6);
    const cells = headings.map(([x]) => {
      const hits = aligned.filter(([cx]) => Math.abs(cx - x) < width * 0.43);
      return hits.length === 1 ? hits[0]![3] : "";
    });
    if (cells.filter(Boolean).length < Math.ceil(headings.length * 0.7)) return null;
    if (
      aligned.some(
        ([cx]) =>
          cx > first - width * 1.5 &&
          cx < headings.at(-1)![0] + width * 1.5 &&
          !headings.some(([x]) => Math.abs(cx - x) < width * 0.43),
      )
    )
      return null;
    return [
      ["S/N", ...headings.map(([, text]) => text)],
      [serial, ...cells],
    ]
      .map((r) => r.join("\t"))
      .join("\n");
  } catch {
    return null;
  }
}
