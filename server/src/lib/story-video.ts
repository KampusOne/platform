// Inspect only movie box headers. Skip the large mdat payload even for phone
// exports with the movie header at the end. Keep a hard cap on R2 operations.
export async function movieDuration(
  size: number,
  read: (start: number, length: number) => Promise<ArrayBuffer>,
): Promise<number | null> {
  let cursor = 0,
    end = size,
    inMovie = false;
  for (let step = 0; step < 12 && cursor + 8 <= end; step++) {
    const length = Math.min(128, end - cursor);
    const data = new DataView(await read(cursor, length));
    if (data.byteLength !== length) return null;
    const type = data.getUint32(4);
    const extended = data.getUint32(0) === 1;
    if (extended && length < 16) return null;
    const header = extended ? 16 : 8;
    const bytes = extended ? Number(data.getBigUint64(8)) : data.getUint32(0) || end - cursor;
    if (bytes < header || cursor + bytes > end) return null;
    if (!inMovie && type === 0x6d6f6f76) {
      // moov
      end = cursor + bytes;
      cursor += header;
      inMovie = true;
      continue;
    }
    if (inMovie && type === 0x6d766864) {
      // mvhd
      if (bytes < header + 20) return null;
      const version = data.getUint8(header);
      if (version > 1 || (version === 1 && bytes < header + 32)) return null;
      const offset = header + (version === 1 ? 20 : 12);
      const unit = data.getUint32(offset);
      const ticks = version === 1 ? Number(data.getBigUint64(offset + 4)) : data.getUint32(offset + 4);
      const ms = Math.round((ticks * 1000) / unit);
      return unit > 0 && ms > 0 ? ms : null;
    }
    cursor += bytes;
  }
  return null;
}
