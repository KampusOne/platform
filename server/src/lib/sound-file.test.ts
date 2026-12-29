import { expect, it } from "vitest";
import { soundFile } from "./sound-file";

const text = (value: string) => [...value].map((letter) => letter.charCodeAt(0));
const box = (name: string, ...inner: number[][]) => { const body = inner.flat(), size = body.length + 8; return [size >>> 24, (size >>> 16) & 255, (size >>> 8) & 255, size & 255, ...text(name), ...body]; };
const track = (kind: string, codec: string) => box("trak", box("mdia", box("hdlr", [0, 0, 0, 0, 0, 0, 0, 0], text(kind), [0, 0, 0, 0]), box("minf", box("stbl", box("stsd", [0, 0, 0, 0, 0, 0, 0, 1], box(codec, [0, 0, 0, 0]))))));
const mp4 = (brand: string, ...found: number[][]) => new Uint8Array([...box("ftyp", text(brand), [0, 0, 0, 0]), ...box("mdat", Array.from({ length: 300 }, (_, index) => index % 256)), ...box("moov", box("mvhd", [0, 0, 0, 0]), ...found)]);
/** 128 kbit/s at 44.1 kHz: every frame is 417 bytes. */
const frames = (count: number) => Array.from({ length: count }, () => [0xff, 0xfb, 0x90, 0x00, ...Array.from({ length: 413 }, () => 0x11)]).flat();

it("knows a song by what is inside, not by its name", () => {
  expect(soundFile(new Uint8Array(frames(5))).mime).toBe("audio/mpeg");
  expect(soundFile(new Uint8Array([...text("ID3"), 3, 0, 0, 0, 0, 0, 20, ...Array.from({ length: 20 }, () => 0), ...frames(5)])).mime).toBe("audio/mpeg");
  expect(soundFile(new Uint8Array([...Array.from({ length: 2000 }, () => 0), ...frames(5)]), "Spirit.mp3").mime).toBe("audio/mpeg");
  expect(soundFile(new Uint8Array([...text("RIFF"), 0, 0, 0, 0, ...text("WAVEfmt ")])).mime).toBe("audio/wav");
  // Converters write all kinds of brands. The tracks inside decide.
  for (const brand of ["M4A ", "isom", "mp42", "dash", "iso6", "3gp4", "MSNV"]) expect(soundFile(mp4(brand, track("soun", "mp4a")), "Spirit.mp3").mime, brand).toBe("audio/mp4");
  expect(soundFile(mp4("M4A ", track("soun", "mp4a"), track("vide", "jpeg"))).mime).toBe("audio/mp4");
});

it("says what is wrong with the others", () => {
  expect(soundFile(mp4("isom", track("vide", "avc1"), track("soun", "mp4a")), "clip.mp4").problem).toMatch(/a video, not a song/);
  expect(soundFile(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]), "Spirit.mp3").problem).toBe("This file is really a WebM file, although its name ends in .mp3. iPhones cannot play it. Convert it to MP3, then add it again.");
  expect(soundFile(new Uint8Array([...text("OggS"), 0, 0, 0, 0, 0, 0, 0, 0]), "voice.ogg").problem).toMatch(/^This file is really an Ogg sound/);
  expect(soundFile(mp4("3gp4", track("soun", "samr"))).problem).toMatch(/phone recording/);
  expect(soundFile(mp4("isom")).problem).toMatch(/did not download completely/);
  expect(soundFile(new Uint8Array(text("<!doctype html><title>Download</title>")), "Spirit.mp3").problem).toMatch(/could not be read as sound/);
  expect(soundFile(new Uint8Array(0)).mime).toBeNull();
});

it("never reads past a broken file", () => {
  const file = mp4("isom", track("soun", "mp4a"));
  for (let end = 0; end < file.length; end += 7) expect(() => soundFile(file.slice(0, end))).not.toThrow();
  const noise = Uint8Array.from({ length: 300_000 }, (_, index) => (index * 7919 + (index >> 3)) & 255), started = Date.now();
  expect(soundFile(noise).mime === null || soundFile(noise).mime === "audio/mpeg").toBe(true);
  expect(Date.now() - started).toBeLessThan(1500);
});
