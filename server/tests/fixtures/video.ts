/** Smallest files whose headers state a real length, for upload checks. */
const text = (value: string) => new TextEncoder().encode(value);
const joined = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0)); let at = 0; for (const part of parts) { out.set(part, at); at += part.length; } return out; };
const u32 = (...values: number[]) => { const out = new Uint8Array(values.length * 4); values.forEach((value, index) => new DataView(out.buffer).setUint32(index * 4, value)); return out; };
const box = (type: string, ...body: Uint8Array[]) => { const content = joined(...body); return joined(u32(content.length + 8), text(type), content); };

export function mp4(size: number, seconds = 12) {
  const times = u32(0, 0, 0, 1000, seconds * 1000);
  const head = joined(box("ftyp", text("isom"), u32(0)), box("moov", box("mvhd", times), box("trak", box("mdia", box("mdhd", times), box("hdlr", u32(0, 0), text("vide"))))));
  if (size < head.length + 9) throw new Error("Choose a larger sample size.");
  return joined(head, box("mdat", new Uint8Array(size - head.length - 8)));
}
const element = (id: number[], ...body: Uint8Array[]) => { const content = joined(...body); return joined(new Uint8Array([...id, 0x40 | (content.length >> 8), content.length & 255]), content); };
export function webm(seconds = 12) {
  const ticks = new Uint8Array(4);
  new DataView(ticks.buffer).setFloat32(0, seconds * 1000);
  return joined(
    element([0x1a, 0x45, 0xdf, 0xa3], element([0x42, 0x82], text("webm"))),
    element([0x18, 0x53, 0x80, 0x67], element([0x15, 0x49, 0xa9, 0x66], element([0x2a, 0xd7, 0xb1], new Uint8Array([0x0f, 0x42, 0x40])), element([0x44, 0x89], ticks)), element([0x16, 0x54, 0xae, 0x6b], element([0xae], element([0x83], new Uint8Array([1]))))),
  );
}
