/**
 * A recording made by a screen recorder or a video downloader is often a
 * "fragmented" MP4: hundreds of small pieces and no list of where each moment
 * is. Phones then cannot tell how long the lesson is or jump inside it, so the
 * timeline, double taps and full screen controls have nothing to work with.
 * Others keep that list at the very end of the file, which delays the start.
 *
 * This writes the missing list. The original bytes are never changed or copied:
 * a small header goes in front of them and the two are read as one file.
 */
export type ReadBytes = (offset: number, length: number) => Promise<Uint8Array>;
/** The playable file is `header` followed by the original bytes from `from` up to `to`. */
export type SeekHeader = { header: Uint8Array; from: number; to: number; duration: number };
type Box = { type: string; at: number; head: number; size: number };

const text = (b: Uint8Array, at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** One box header. Null when more bytes are needed or the file is damaged there. */
function boxAt(b: Uint8Array, at: number, end = b.length, fileLeft = Infinity): Box | null {
  if (at + 8 > b.length) return null;
  const v = view(b);
  let size = v.getUint32(at), head = 8;
  if (size === 1) {
    if (at + 16 > b.length) return null;
    size = Number(v.getBigUint64(at + 8)); head = 16;
  } else if (size === 0) size = Number.isFinite(fileLeft) ? fileLeft : end - at;
  return size >= head && Number.isSafeInteger(size) ? { type: text(b, at + 4), at, head, size } : null;
}
function children(b: Uint8Array, parent: Box) {
  const out: Box[] = [];
  let at = parent.at + parent.head;
  const end = Math.min(b.length, parent.at + parent.size);
  while (at + 8 <= end) {
    const next = boxAt(b, at, end);
    if (!next || at + next.size > end) break;
    out.push(next); at += next.size;
  }
  return out;
}
const child = (b: Uint8Array, parent: Box | undefined, type: string) => parent && children(b, parent).find((x) => x.type === type);
const copy = (b: Uint8Array, box: Box) => b.slice(box.at, box.at + box.size);
function join(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
function box(type: string, ...parts: Uint8Array[]) {
  const size = 8 + parts.reduce((n, p) => n + p.length, 0), out = new Uint8Array(size);
  view(out).setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let at = 8;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
/** A box of 32-bit numbers after its version and flags. */
function table(type: string, versionAndFlags: number, numbers: ArrayLike<number>) {
  const body = new Uint8Array(4 + numbers.length * 4), v = view(body);
  v.setUint32(0, versionAndFlags);
  for (let i = 0; i < numbers.length; i++) v.setUint32(4 + i * 4, numbers[i]! >>> 0);
  return box(type, body);
}

export type Layout = "ready" | "last" | "fragmented" | "other";
/** What the first bytes say. "last": the list may be at the end and has to be looked for. */
export function mp4Layout(head: Uint8Array, size: number): Layout {
  const first = boxAt(head, 0);
  if (first?.type !== "ftyp") return "other";
  let at = 0;
  while (at + 8 <= head.length) {
    const next = boxAt(head, at, head.length, size - at);
    if (!next) return "other";
    if (next.type === "moov") {
      if (at + next.size > head.length) return "ready"; // A long list at the front is the good kind.
      return child(head, next, "mvex") ? "fragmented" : "ready";
    }
    if (next.type === "sidx") return "ready";
    if (next.type === "moof") return "fragmented";
    if (next.type === "mdat") return "last";
    at += next.size;
  }
  return "last";
}

/** Moves a list from the end of the file to the front. Null when the file is not of that kind. */
export async function listLast(read: ReadBytes, size: number): Promise<SeekHeader | null> {
  let at = 0, ftyp: Uint8Array | null = null, body = -1;
  for (let i = 0; i < 40 && at + 8 <= size; i++) {
    const head = await read(at, Math.min(16, size - at)), next = boxAt(head, 0, head.length, size - at);
    if (!next || at + next.size > size) return null;
    if (next.type === "moov") {
      if (!ftyp || body < 0 || next.size > 24 * 1024 * 1024) return null;
      const moov = await read(at, next.size), top = boxAt(moov, 0)!;
      if (child(moov, top, "mvex")) return null;
      const shift = ftyp.length + moov.length - body;
      let duration = 0;
      const mvhd = child(moov, top, "mvhd");
      if (mvhd) duration = clock(moov, mvhd, 8).seconds;
      for (const trak of children(moov, top).filter((x) => x.type === "trak")) {
        const stbl = child(moov, child(moov, child(moov, trak, "mdia"), "minf"), "stbl"), v = view(moov);
        for (const list of stbl ? children(moov, stbl) : []) {
          const count = list.type === "stco" || list.type === "co64" ? v.getUint32(list.at + 12) : 0, first = list.at + 16;
          if (list.type === "stco") for (let n = 0; n < count; n++) v.setUint32(first + n * 4, v.getUint32(first + n * 4) + shift);
          if (list.type === "co64") for (let n = 0; n < count; n++) v.setBigUint64(first + n * 8, v.getBigUint64(first + n * 8) + BigInt(shift));
        }
      }
      return { header: join([ftyp, moov]), from: body, to: at, duration };
    }
    if (next.type === "ftyp") ftyp = await read(at, next.size);
    else if (body < 0) body = at;
    at += next.size;
  }
  return null;
}

/** The pieces found so far, kept between runs: where to go on, and every description read. */
export type Scan = { next: number; pieces: Uint8Array; places: number[]; done: boolean };
export const newScan = (): Scan => ({ next: 0, pieces: new Uint8Array(0), places: [], done: false });
const chunk = 4 * 1024 * 1024;
/** Reads on through a fragmented file and keeps only the descriptions, never the pictures or sound. */
export async function scanFragments(scan: Scan, read: ReadBytes, size: number, reads: number): Promise<Scan> {
  let at = scan.next;
  const found: Uint8Array[] = [scan.pieces], places = [...scan.places];
  for (let i = 0; i < reads && at + 8 <= size; i++) {
    const start = at, bytes = await read(start, Math.min(chunk, size - start));
    while (at + 8 <= size) {
      const local = at - start, next = local + 16 <= bytes.length || start + bytes.length === size ? boxAt(bytes, local, bytes.length, size - at) : null;
      if (!next) { if (local + 16 <= bytes.length || start + bytes.length === size) return { next: size, pieces: join(found), places, done: true }; break; }
      if (next.type === "ftyp" || next.type === "moov" || next.type === "moof") {
        if (next.size > chunk) throw new Error("MP4_PIECE_TOO_LARGE");
        if (local + next.size > bytes.length) {
          // Cut off by the end of this read: start the next one here. A truncated last piece is left out.
          if (at + next.size > size) return { next: size, pieces: join(found), places, done: true };
          break;
        }
        found.push(bytes.slice(local, local + next.size)); places.push(at, next.size);
      }
      at += next.size;
      if (at - start > bytes.length) break;
    }
    if (at === start) throw new Error("MP4_UNREADABLE");
  }
  return { next: at, pieces: join(found), places, done: at + 8 > size };
}

function clock(b: Uint8Array, header: Box, skip: number) {
  // Creation and change times take 4 or 8 bytes each, depending on the version.
  const v = view(b), at = header.at + header.head, wide = b[at] === 1, scale = v.getUint32(at + (wide ? 12 + skip : 4 + skip));
  const length = wide ? Number(v.getBigUint64(at + 16 + skip)) : v.getUint32(at + 8 + skip);
  return { scale, seconds: scale ? length / scale : 0 };
}
function setLength(b: Uint8Array, wideAt: number, narrowAt: number, length: number) {
  const v = view(b);
  if (b[8] === 1) v.setBigUint64(wideAt, BigInt(Math.round(length))); else v.setUint32(narrowAt, Math.min(0xffffffff, Math.round(length)));
}
type Track = {
  id: number; scale: number; media: number; durations: number[]; sizes: number[]; offsets: number[]; shifted: boolean; back: boolean;
  keys: number[]; every: boolean; chunks: { at: number; samples: number }[]; start: number; clock: number; defaults: [number, number, number];
};
/** Builds the missing list from the descriptions. `size` is the length of the original file. */
export function headerFromScan(scan: Scan, size: number): SeekHeader | null {
  const b = scan.pieces, tops: { box: Box; place: number }[] = [];
  let at = 0;
  for (let i = 0; i < scan.places.length; i += 2) {
    const next = boxAt(b, at);
    if (!next) return null;
    tops.push({ box: next, place: scan.places[i]! }); at += next.size;
  }
  const moov = tops.find((x) => x.box.type === "moov")?.box, pieces = tops.filter((x) => x.box.type === "moof");
  if (!moov || !pieces.length) return null;
  const v = view(b), mvhd = child(b, moov, "mvhd"), from = pieces[0]!.place;
  if (!mvhd) return null;
  const movieScale = clock(b, mvhd, 8).scale || 1000, traks = children(b, moov).filter((x) => x.type === "trak"), tracks = new Map<number, Track>();
  for (const trak of traks) {
    const tkhd = child(b, trak, "tkhd"), mdhd = child(b, child(b, trak, "mdia"), "mdhd");
    if (!tkhd || !mdhd) return null;
    const id = v.getUint32(tkhd.at + tkhd.head + (b[tkhd.at + tkhd.head] === 1 ? 20 : 12)), elst = child(b, child(b, trak, "edts"), "elst");
    let media = 0;
    if (elst) {
      // The part of the sound that comes before the first moment, which players skip.
      const p = elst.at + elst.head, wide = b[p] === 1, count = v.getUint32(p + 4);
      for (let n = 0, q = p + 8; n < count; n++, q += wide ? 20 : 12) {
        const start = wide ? Number(v.getBigInt64(q + 8)) : v.getInt32(q + 4);
        if (start > 0) media = start;
      }
    }
    tracks.set(id, { id, scale: clock(b, mdhd, 8).scale || 1000, media, durations: [], sizes: [], offsets: [], shifted: false, back: false, keys: [], every: true, chunks: [], start: -1, clock: 0, defaults: [0, 0, 0] });
  }
  for (const trex of children(b, child(b, moov, "mvex") ?? { type: "", at: 0, head: 0, size: 0 }).filter((x) => x.type === "trex")) {
    const p = trex.at + trex.head, track = tracks.get(v.getUint32(p + 4));
    if (track) track.defaults = [v.getUint32(p + 12), v.getUint32(p + 16), v.getUint32(p + 20)];
  }
  for (const { box: moof, place } of pieces) {
    let previousEnd = place;
    for (const traf of children(b, moof).filter((x) => x.type === "traf")) {
      const parts = children(b, traf), tfhd = parts.find((x) => x.type === "tfhd");
      if (!tfhd) return null;
      let p = tfhd.at + tfhd.head;
      const flags = v.getUint32(p) & 0xffffff, track = tracks.get(v.getUint32(p + 4));
      p += 8;
      let base = flags & 0x20000 ? place : previousEnd;
      if (flags & 1) { base = Number(v.getBigUint64(p)); p += 8; }
      if (flags & 2) p += 4;
      let [duration, length, look] = track?.defaults ?? [0, 0, 0];
      if (flags & 8) { duration = v.getUint32(p); p += 4; }
      if (flags & 16) { length = v.getUint32(p); p += 4; }
      if (flags & 32) { look = v.getUint32(p); p += 4; }
      const tfdt = parts.find((x) => x.type === "tfdt");
      if (track && tfdt) {
        const q = tfdt.at + tfdt.head, time = b[q] === 1 ? Number(v.getBigUint64(q + 4)) : v.getUint32(q + 4);
        if (track.start < 0) { track.start = time; track.clock = time; }
        // A small gap between two pieces belongs to the last moment of the first one.
        const last = track.durations.length - 1, gap = time - track.clock;
        if (last >= 0 && gap !== 0 && track.durations[last]! + gap > 0) { track.durations[last] = track.durations[last]! + gap; track.clock = time; }
      }
      if (track && track.start < 0) track.start = 0;
      let data = base;
      for (const trun of parts.filter((x) => x.type === "trun")) {
        let q = trun.at + trun.head;
        const version = b[q]!, run = v.getUint32(q) & 0xffffff, samples = v.getUint32(q + 4);
        q += 8;
        if (run & 1) { data = base + v.getInt32(q); q += 4; }
        let firstLook = -1;
        if (run & 4) { firstLook = v.getUint32(q); q += 4; }
        const width = (run & 0x100 ? 4 : 0) + (run & 0x200 ? 4 : 0) + (run & 0x400 ? 4 : 0) + (run & 0x800 ? 4 : 0);
        if (q + width * samples > trun.at + trun.size || samples > 400_000) return null;
        if (track && samples) track.chunks.push({ at: data, samples });
        for (let n = 0; n < samples; n++) {
          let d = duration, s = length, f = n === 0 && firstLook >= 0 ? firstLook : look, shift = 0;
          if (run & 0x100) { d = v.getUint32(q); q += 4; }
          if (run & 0x200) { s = v.getUint32(q); q += 4; }
          if (run & 0x400) { f = v.getUint32(q); q += 4; }
          if (run & 0x800) { shift = version ? v.getInt32(q) : v.getUint32(q); q += 4; }
          data += s;
          if (!track) continue;
          track.durations.push(d); track.sizes.push(s); track.offsets.push(shift); track.clock += d;
          if (shift) track.shifted = true;
          if (shift < 0) track.back = true;
          if (f & 0x10000) track.every = false; else track.keys.push(track.durations.length);
        }
      }
      previousEnd = data;
    }
  }
  const used = [...tracks.values()].filter((t) => t.sizes.length);
  if (!used.length) return null;
  const begin = Math.min(...used.map((t) => t.start / t.scale)), seconds = (t: Track) => (t.clock - t.start) / t.scale;
  const duration = Math.max(...used.map((t) => seconds(t) + t.start / t.scale - begin - t.media / t.scale));
  if (!(duration > 0) || !Number.isFinite(duration)) return null;

  const ftyp = box("ftyp", new Uint8Array([105, 115, 111, 109, 0, 0, 2, 0, 105, 115, 111, 109, 105, 115, 111, 50, 97, 118, 99, 49, 109, 112, 52, 49]));
  /* `base` is where the first original byte ends up. Positions have a fixed width, so the length never depends on it. */
  const write = (base: number) => {
    const head = copy(b, mvhd);
    setLength(head, 8 + 4 + 8 + 8 + 4, 8 + 4 + 4 + 4 + 4, duration * movieScale);
    const out: Uint8Array[] = [head];
    for (const trak of traks) {
      const tkhd = child(b, trak, "tkhd")!, id = v.getUint32(tkhd.at + tkhd.head + (b[tkhd.at + tkhd.head] === 1 ? 20 : 12)), t = tracks.get(id)!;
      if (!t.sizes.length) continue;
      const mdia = child(b, trak, "mdia")!, minf = child(b, mdia, "minf"), stbl = child(b, minf, "stbl"), stsd = child(b, stbl, "stsd"), hdlr = child(b, mdia, "hdlr"), mdhd = child(b, mdia, "mdhd");
      if (!minf || !stsd || !hdlr || !mdhd) return null;
      const late = t.start / t.scale - begin, shown = seconds(t) - t.media / t.scale;
      const trackHead = copy(b, tkhd), mediaHead = copy(b, mdhd);
      setLength(trackHead, 8 + 4 + 8 + 8 + 4 + 4, 8 + 4 + 4 + 4 + 4 + 4, (shown + late) * movieScale);
      setLength(mediaHead, 8 + 4 + 8 + 8 + 4, 8 + 4 + 4 + 4 + 4, t.clock - t.start);
      const edits: number[] = [];
      if (late > 0.02) edits.push(Math.round(late * movieScale), 0xffffffff, 0x10000);
      if (t.media || edits.length) edits.push(Math.round(shown * movieScale), t.media, 0x10000);
      const times: number[] = [], shifts: number[] = [], groups: number[] = [];
      for (const d of t.durations) { const n = times.length; if (n && times[n - 1] === d) times[n - 2]!++; else times.push(1, d); }
      if (t.shifted) for (const s of t.offsets) { const n = shifts.length; if (n && shifts[n - 1] === s) shifts[n - 2]!++; else shifts.push(1, s); }
      t.chunks.forEach((c, i) => { if (!groups.length || groups[groups.length - 2] !== c.samples) groups.push(i + 1, c.samples, 1); });
      const lists = [copy(b, stsd), table("stts", 0, [times.length / 2, ...times])];
      if (t.shifted) lists.push(table("ctts", t.back ? 0x1000000 : 0, [shifts.length / 2, ...shifts]));
      if (!t.every) lists.push(table("stss", 0, [t.keys.length, ...t.keys]));
      const sizes = new Uint32Array(t.sizes.length + 2);
      sizes[1] = t.sizes.length; sizes.set(t.sizes, 2);
      const positions = new Uint32Array(t.chunks.length + 1);
      positions[0] = t.chunks.length; t.chunks.forEach((c, i) => { positions[i + 1] = c.at - from + base; });
      lists.push(table("stsc", 0, [groups.length / 3, ...groups]), table("stsz", 0, sizes), table("stco", 0, positions));
      const kept = children(b, minf).filter((x) => x.type !== "stbl").map((x) => copy(b, x));
      out.push(box("trak", trackHead, ...(edits.length ? [box("edts", table("elst", 0, [edits.length / 3, ...edits]))] : []),
        box("mdia", mediaHead, copy(b, hdlr), box("minf", ...kept, box("stbl", ...lists)))));
    }
    return box("moov", ...out);
  };
  const draft = write(0);
  if (!draft) return null;
  // The original pieces become the contents of one large box, so nothing in them is read as structure.
  const media = new Uint8Array(16), m = view(media);
  m.setUint32(0, 1); for (let i = 0; i < 4; i++) media[4 + i] = "mdat".charCodeAt(i);
  m.setBigUint64(8, BigInt(16 + size - from));
  const base = ftyp.length + draft.length + media.length;
  if (base + size - from > 0xffffffff) return null;
  return { header: join([ftyp, write(base)!, media]), from, to: size, duration };
}
