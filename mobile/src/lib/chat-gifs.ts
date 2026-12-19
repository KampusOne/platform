// A tiny original pixel-art reaction pack. Generated on first use so GIFs can
// be sent even when third-party sticker services aren't reachable.
export const gifNames = ["Heart beat", "Good vibes", "Good night"] as const;
export type ReactionGif = (typeof gifNames)[number];
const size = 48;
const colors = [0x291737, 0xf95471, 0xffe7d7, 0xffb432, 0x441f2a, 0xbd2549, 0xffed82, 0x443058];
const cache = new Map<ReactionGif, Uint8Array>();

function draw(name: ReactionGif, frame: number) {
  const pixels = new Uint8Array(size * size);
  const angle = frame * Math.PI / 6;
  const lift = Math.round(2 * Math.sin(angle));
  const set = (x: number, y: number, color: number) => { pixels[y * size + x] = color; };
  const dot = (cx: number, cy: number, r: number, color: number) => {
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++)
      if (x * x + y * y <= r * r) set(cx + x, cy + y, color);
  };
  if (name === "Heart beat") {
    const r = 7 + Math.round(1.5 * Math.cos(2 * angle));
    for (let y = 0; y <= r * 2; y++) {
      for (let x = y - r * 2; x <= r * 2 - y; x++)
        set(24 + x, 21 + y, x > r * 2 - y - 4 ? 5 : 1);
    }
    dot(24 + r, 21, r, 5);
    dot(24 + r - 2, 20, r - 1, 1);
    dot(24 - r, 21, r, 1);
    dot(24 - r - 2, 18, 2, 2);
  } else if (name === "Good vibes") {
    const y = 24 + lift;
    dot(24, y + 1, 16, 3);
    dot(24, y, 15, 6);
    for (const x of [18, 30]) {
      dot(x, y - 3, 1, 4);
      if (frame !== 4) dot(x, y - 5, 1, 4);
    }
    for (let x = -8; x <= 8; x++) dot(24 + x, y + 8 - Math.round(x * x / 13), 1, 4);
  } else {
    const y = 24 + lift;
    dot(24, y, 16, 3);
    dot(25, y - 1, 15, 6);
    dot(31, y - 6, 14, 0);
    dot(20, y + 6, 2, 1);
    for (let x = -3; x <= 3; x++) dot(15 + x, y + 2 - Math.round(x * x / 4), 1, 4);
  }
  for (const [x, y, shift] of [[6,8,0],[40,7,3],[8,39,6],[41,38,9],[32,16,5]] as const) {
    if (x === 32 && name !== "Good night") continue;
    const r = Math.round(1.5 * (1 + Math.sin(angle + shift)));
    for (let d = -r; d <= r; d++) {
      set(x + d, y, 2);
      set(x, y + d, 2);
    }
  }
  return pixels;
}

export function reactionGif(name: ReactionGif) {
  const cached = cache.get(name);
  if (cached) return cached;
  const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0));
  const bytes = [...ascii("GIF89a"), size, 0, size, 0, 0xf2, 0, 0];
  for (const color of colors) bytes.push(color >> 16, color >> 8 & 255, color & 255);
  bytes.push(0x21, 0xff, 11, ...ascii("NETSCAPE2.0"), 3, 1, 0, 0, 0);
  for (let frame = 0; frame < 12; frame++) {
    const pixels = draw(name, frame);
    bytes.push(0x21, 0xf9, 4, 4, 9, 0, 0, 0, 0x2c, 0, 0, 0, 0, size, 0, size, 0, 0, 3);
    // Reset every six literals to keep the GIF LZW code size at four bits.
    const codes: number[] = [];
    pixels.forEach((pixel, index) => {
      if (index % 6 === 0) codes.push(8);
      codes.push(pixel);
    });
    codes.push(9, 0);
    const data = [];
    for (let i = 0; i < codes.length; i += 2) data.push(codes[i]! | codes[i + 1]! << 4);
    for (let i = 0; i < data.length; i += 255) {
      const block = data.slice(i, i + 255);
      bytes.push(block.length, ...block);
    }
    bytes.push(0);
  }
  bytes.push(0x3b);
  const gif = Uint8Array.from(bytes);
  cache.set(name, gif);
  return gif;
}
