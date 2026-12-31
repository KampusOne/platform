import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pageStrips, type PageStrips, type Sideways } from '../../portal/lib/page-strips';

/** The picture library belongs to the dashboard, so it is taken from there. */
type Picture = { greyscale(): Picture; raw(): Picture; rotate(turn: number): Picture; jpeg(): Picture; toBuffer(): Promise<Buffer>; toBuffer(options: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number; channels: number } }> };
const sharp = createRequire(new URL('../../portal/package.json', import.meta.url))('sharp') as (input: unknown) => Picture, folder = new URL('../../scripts/fixtures/results/', import.meta.url);
const sheet = (name: string) => readFileSync(new URL(name + '.jpg', folder)), names = readdirSync(folder).filter((file) => file.endsWith('.jpg')).map((file) => file.slice(0, -4));
/** How many rows of print stand on a strip, counted by the white between them. A tilted strip has no white rows. */
async function rowsOf(strip: { data: string }) {
  const { data, info } = await sharp(Buffer.from(strip.data, 'base64')).greyscale().raw().toBuffer({ resolveWithObject: true });
  let rows = 0, inside = false;
  for (let y = 0; y < info.height; y++) {
    let ink = 0; for (let x = 0; x < info.width; x++) if (data[(y * info.width + x) * info.channels]! < 120) ink++;
    // The ruled lines of a table cross every row, so a few dark points are still white paper. A ruled line across is dark from side to side.
    const printed = ink > info.width * 0.02 && ink < info.width * 0.5;
    if (printed && !inside) rows++; inside = printed;
  }
  return rows;
}

describe('cutting a photographed result into strips', { timeout: 60_000 }, () => {
  it('covers every printed line, and shows the line at each cut twice', async () => {
    for (const name of names.filter((item) => item !== 'sideways')) {
      const { page, strips, lines } = await pageStrips(sheet(name)) as PageStrips;
      expect(lines).toBeGreaterThanOrEqual(name === 'transcript' ? 45 : 13);
      expect(strips.length).toBeGreaterThanOrEqual(2); expect(strips.length).toBeLessThanOrEqual(6);
      expect([strips[0]!.from, strips.at(-1)!.to]).toEqual([0, lines - 1]);
      strips.slice(1).forEach((strip, index) => expect(strip.from).toBeLessThan(strips[index]!.to));
      for (const { data, mimeType } of [page, ...strips]) { expect(mimeType).toBe('image/jpeg'); expect(data.length).toBeLessThan(900_000); }
    }
  });
  it('straightens a tilted photo so that white paper stands between the rows', async () => {
    for (const name of ['slip-photo', 'whatsapp', 'printout-scan']) {
      const { strips, slope } = await pageStrips(sheet(name)) as PageStrips;
      expect(Math.abs(slope)).toBeGreaterThan(0.01);
      for (const strip of strips) expect(await rowsOf(strip)).toBeGreaterThanOrEqual(strip.to - strip.from - 1);
    }
  });
  it('notices a page that lies on its side, and only that', async () => {
    for (const name of names) {
      const upright = name === 'sideways' ? await sharp(sheet(name)).rotate(90).jpeg().toBuffer() : sheet(name), lying = name === 'sideways' ? sheet(name) : await sharp(sheet(name)).rotate(90).jpeg().toBuffer();
      expect(await pageStrips(upright)).toHaveProperty('page');
      const found = await pageStrips(lying) as Sideways;
      expect(found.sideways).toEqual([90, 270]); expect(found.copies).toHaveLength(2);
    }
    expect(await pageStrips(sheet('sideways'), 90)).toMatchObject({ turn: 90 });
  });
  it('gives nothing for a picture without print', async () => {
    const blank = await sharp({ create: { width: 900, height: 1200, channels: 3, background: '#e9e4da' } }).jpeg().toBuffer();
    expect(await pageStrips(blank)).toEqual({});
  });
});
