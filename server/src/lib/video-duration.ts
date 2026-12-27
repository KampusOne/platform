import { AppError } from "./errors";

/** Reads only container headers, so a five-minute limit does not need the whole file. */
export const MAX_POST_VIDEO_SECONDS = 300;
export type ByteReader = (offset: number, length: number) => Promise<Uint8Array>;

function invalid(): never {
  throw new AppError(400, "BAD_REQUEST", "Couldn’t read the video length. Export a standard MP4 or WebM and try again.");
}
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const ascii = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));

async function mp4Seconds(size: number, read: ByteReader) {
  let cache = await read(0, Math.min(size, 65536)), start = 0, reads = 0, boxes = 0;
  async function bytes(at: number, length: number) {
    if (at < 0 || length < 0 || at + length > size) invalid();
    if (at < start || at + length > start + cache.length) {
      if (++reads > 12) invalid();
      cache = await read(at, Math.min(size - at, Math.max(length, 32 * 1024)));
      start = at;
    }
    if (at + length > start + cache.length) invalid();
    return cache.subarray(at - start, at - start + length);
  }
  async function box(at: number, end: number) {
    if (++boxes > 4096 || at + 8 > end) invalid();
    const header = await bytes(at, 8), short = view(header).getUint32(0), large = short === 1;
    const length = large ? Number(view(await bytes(at + 8, 8)).getBigUint64(0)) : short || end - at;
    const body = at + (large ? 16 : 8);
    if (!Number.isSafeInteger(length) || at + length > end || at + length < body) invalid();
    return { type: ascii(header, 4), body, end: at + length };
  }
  async function duration(at: number, end: number) {
    const header = await bytes(at, Math.min(end - at, 32));
    if (header.length < 20 || (header[0] !== 0 && header[0] !== 1) || (header[0] === 1 && header.length < 32)) invalid();
    const data = view(header), scale = data.getUint32(header[0] === 1 ? 20 : 12);
    const value = header[0] === 1 ? Number(data.getBigUint64(24)) : data.getUint32(16);
    if (!scale || !Number.isSafeInteger(value) || value <= 0) invalid();
    return value / scale;
  }
  let movie = 0, track = 0, hasData = false;
  async function walk(at: number, end: number, parent: string) {
    let isVideo = false, media = 0;
    for (let next = at; next < end; ) {
      const child = await box(next, end);
      next = child.end;
      if (parent === "root" && child.type === "mdat" && child.end > child.body) hasData = true;
      if (parent === "moov" && child.type === "mvhd") movie = Math.max(movie, await duration(child.body, child.end));
      if (parent === "mdia" && child.type === "mdhd") media = await duration(child.body, child.end);
      if (parent === "mdia" && child.type === "hdlr" && child.end - child.body >= 12) isVideo = ascii(await bytes(child.body + 8, 4), 0) === "vide";
      if ((parent === "root" && child.type === "moov") || (parent === "moov" && child.type === "trak") || (parent === "trak" && child.type === "mdia"))
        await walk(child.body, child.end, child.type);
    }
    if (isVideo) track = Math.max(track, media);
  }
  await walk(0, size, "root");
  if (!hasData || !movie || !track) invalid();
  return Math.max(movie, track);
}

function webmSeconds(data: Uint8Array, size: number) {
  let ticks = 0, scale = 1e6, hasVideo = false, elements = 0;
  function vint(at: number, keepMarker: boolean) {
    const first = data[at];
    if (!first) invalid();
    const length = Math.clz32(first) - 23;
    if (length > (keepMarker ? 4 : 8) || at + length > data.length) invalid();
    const mask = 255 >> length;
    let value = keepMarker ? first : first & mask, unknown = !keepMarker && value === mask;
    for (let index = 1; index < length; ++index) {
      const byte = data[at + index]!;
      unknown &&= byte === 255;
      value = value * 256 + byte;
    }
    return { value, length, unknown };
  }
  function walk(at: number, end: number, parent: number) {
    for (; at < end && at < data.length; ) {
      if (++elements > 4096) invalid();
      const id = vint(at, true);
      at += id.length;
      const length = vint(at, false);
      at += length.length;
      const stop = length.unknown ? end : at + length.value;
      if (!Number.isSafeInteger(stop) || stop > end) invalid();
      if (parent === 0x18538067 && id.value === 0x1f43b675) return;
      if (
        (parent === 0 && id.value === 0x18538067) ||
        (parent === 0x18538067 && (id.value === 0x1549a966 || id.value === 0x1654ae6b)) ||
        (parent === 0x1654ae6b && id.value === 0xae)
      )
        walk(at, stop, id.value);
      if (parent === 0x1549a966 && id.value === 0x2ad7b1) {
        if (stop > data.length || stop - at > 6) invalid();
        scale = 0;
        for (let index = at; index < stop; index++) scale = scale * 256 + data[index]!;
      }
      if (parent === 0x1549a966 && id.value === 0x4489) {
        if (stop > data.length || ![4, 8].includes(stop - at)) invalid();
        ticks = stop - at === 4 ? view(data).getFloat32(at) : view(data).getFloat64(at);
      }
      if (parent === 0xae && id.value === 0x83 && stop === at + 1 && data[at] === 1) hasVideo = true;
      at = stop;
    }
  }
  walk(0, size, 0);
  if (!hasVideo) invalid();
  return (ticks * scale) / 1e9;
}

export async function verifyPostVideo(type: string, size: number, read: ByteReader) {
  const seconds =
    type === "video/mp4" ? await mp4Seconds(size, read)
    : type === "video/webm" ? webmSeconds(await read(0, Math.min(size, 262144)), size)
    : invalid();
  if (!Number.isFinite(seconds) || seconds <= 0) invalid();
  if (seconds > MAX_POST_VIDEO_SECONDS) throw new AppError(400, "BAD_REQUEST", "Video exceeds five minutes. Trim it to 5:00 or less.");
  return seconds;
}
