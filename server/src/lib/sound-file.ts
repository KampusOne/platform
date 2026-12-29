/**
 * What a sound file really is. A name is only a name: many files called .mp3 come out of converters and
 * file-sharing apps as MP4, WebM or Ogg inside. The whole file is read here, so nobody has to guess.
 */
export type SoundFile = { mime: "audio/mpeg" | "audio/wav" | "audio/mp4"; problem: null } | { mime: null; problem: string };
const advice = "Choose an MP3, M4A or WAV file.", bitrates: Record<number, number[]> = { 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
const word = (bytes: Uint8Array, at: number, length = 4) => String.fromCharCode(...bytes.subarray(at, at + length));
const number = (bytes: Uint8Array, at: number) => at + 4 <= bytes.length ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at) : 0;

/** The length of the MPEG layer 3 frame that starts here, or 0. */
function frame(bytes: Uint8Array, at: number) {
  const [first, second, third] = [bytes[at], bytes[at + 1], bytes[at + 2]];
  if (first !== 0xff || second === undefined || third === undefined || (second & 0xe6) !== 0xe2) return 0;
  const version = (second >> 3) & 3, rate = [44_100, 48_000, 32_000][(third >> 2) & 3], bitrate = bitrates[version === 3 ? 1 : 2]![third >> 4];
  if (version === 1 || !rate || !bitrate) return 0;
  return Math.floor((version === 3 ? 144_000 : 72_000) * bitrate / (version === 3 ? rate : version === 2 ? rate / 2 : rate / 4)) + ((third >> 1) & 1);
}
/** Three frames in a row, after a tag, empty space or a little rubbish, are music and no accident. */
function isMp3(bytes: Uint8Array) {
  const tag = word(bytes, 0, 3) === "ID3" ? 10 + (((bytes[6]! & 0x7f) << 21) | ((bytes[7]! & 0x7f) << 14) | ((bytes[8]! & 0x7f) << 7) | (bytes[9]! & 0x7f)) : 0;
  for (let at = tag, tries = 0; at < bytes.length - 4 && tries < 262_144; at++, tries++) {
    let next = at, good = 0;
    for (let length = frame(bytes, next); length && good < 3; length = frame(bytes, next)) { next += length; good++; if (next >= bytes.length - 4) break; }
    if (good === 3 || (good && next >= bytes.length - 4)) return true;
  }
  return false;
}
/** The boxes of an MP4 file, one level deep. */
function* boxes(bytes: Uint8Array, from: number, to: number): Generator<{ name: string; start: number; end: number }> {
  for (let at = from, seen = 0; at + 8 <= to && seen < 4000; seen++) {
    const short = number(bytes, at), long = short === 1, size = short === 0 ? to - at : long ? number(bytes, at + 8) * 4_294_967_296 + number(bytes, at + 12) : short;
    if (size < 8) return;
    yield { name: word(bytes, at + 4), start: at + (long ? 16 : 8), end: Math.min(to, at + size) };
    at += size;
  }
}
/** Which tracks an MP4 file holds. A cover picture is no video. */
function tracks(bytes: Uint8Array) {
  const inside = function* (range: { start: number; end: number }, name: string) { for (const box of boxes(bytes, range.start, range.end)) if (box.name === name) yield box; };
  let sound = "", video = false;
  for (const moov of inside({ start: 0, end: bytes.length }, "moov")) for (const trak of inside(moov, "trak")) for (const mdia of inside(trak, "mdia")) {
    const handler = [...inside(mdia, "hdlr")][0], kind = handler ? word(bytes, handler.start + 8) : "";
    let codec = "";
    for (const minf of inside(mdia, "minf")) for (const stbl of inside(minf, "stbl")) for (const stsd of inside(stbl, "stsd")) codec = word(bytes, stsd.start + 12);
    if (kind === "soun") sound ||= codec || "mp4a";
    if (kind === "vide" && !/^(?:jpeg|png |mjpa|mjpb)$/.test(codec)) video = true;
  }
  return { sound, video };
}
export function soundFile(bytes: Uint8Array, name = "This file"): SoundFile {
  const called = /\.mp3$/i.test(name.trim()), other = (what: string, why: string): SoundFile => ({ mime: null, problem: `This file is really ${what}${called ? ", although its name ends in .mp3" : ""}. ${why} Convert it to MP3, then add it again.` });
  const head = word(bytes, 0, 12);
  if (head.startsWith("RIFF") && head.slice(8) === "WAVE") return { mime: "audio/wav", problem: null };
  if (head.slice(4, 8) === "ftyp" || ["moov", "mdat", "free", "skip", "wide"].includes(head.slice(4, 8))) {
    const found = tracks(bytes);
    if (found.video) return { mime: null, problem: "This is a video, not a song. " + advice };
    if (!found.sound) return { mime: null, problem: "The sound in this file is damaged or did not download completely. Get the file again, or choose another MP3, M4A or WAV." };
    if (found.sound === "mp4a" || found.sound === "alac" || found.sound === ".mp3") return { mime: "audio/mp4", problem: null };
    return other(found.sound === "samr" || found.sound === "sawb" ? "a phone recording" : "a sound type that few phones know", "Many phones cannot play it.");
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return other("a WebM file", "iPhones cannot play it.");
  if (head.startsWith("OggS")) return other("an Ogg sound, like a WhatsApp voice note", "iPhones cannot play it.");
  if (head.startsWith("#!AMR")) return other("a phone recording (AMR)", "Many phones cannot play it.");
  if (head.startsWith("fLaC")) return other("a FLAC file", "It is very large for a story.");
  if (head.startsWith("0&²u")) return other("a Windows Media file", "Phones cannot play it.");
  if (isMp3(bytes)) return { mime: "audio/mpeg", problem: null };
  // Raw AAC plays wherever MP3 plays.
  if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xf6) === 0xf0) return { mime: "audio/mpeg", problem: null };
  return { mime: null, problem: "This file could not be read as sound. It may be damaged or not downloaded completely. " + advice };
}
