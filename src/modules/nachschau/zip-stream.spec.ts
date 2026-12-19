import { PassThrough, Writable } from 'stream';

import { readZip } from '../dsfinvk/dsfinvk-zip';
import { ZipStreamWriter } from './zip-stream';

async function collect(
  write: (out: Writable) => Promise<void>,
  highWaterMark?: number,
): Promise<Buffer> {
  const out = new PassThrough(highWaterMark ? { highWaterMark } : {});
  const chunks: Buffer[] = [];
  const done = new Promise<void>((resolve) => out.on('end', resolve));
  // Langsamer Leser: erzwingt Gegendruck.
  out.on('data', (c: Buffer) => {
    chunks.push(c);
    if (highWaterMark) {
      out.pause();
      setImmediate(() => out.resume());
    }
  });
  await write(out);
  out.end();
  await done;
  return Buffer.concat(chunks);
}

describe('ZipStreamWriter', () => {
  it('writes a ZIP that the DSFinV-K reader reads back (deflate and store)', async () => {
    const text = Buffer.from('Hallo Prüferin\n'.repeat(200), 'utf8');
    const random = Buffer.from(
      Array.from({ length: 4096 }, (_, i) => (i * 7919) % 251),
    );
    const zip = await collect(async (out) => {
      const writer = new ZipStreamWriter(out, new Date('2026-12-19T10:00:00Z'));
      await writer.add('00_README.txt', text);
      await writer.add('03_DSFinV-K/export.zip', random, { compress: false });
      await writer.add('leer.txt', Buffer.alloc(0));
      await writer.finish();
      expect(writer.entries.map((e) => e.name)).toEqual([
        '00_README.txt',
        '03_DSFinV-K/export.zip',
        'leer.txt',
      ]);
      expect(writer.bytesWritten).toBeGreaterThan(random.length);
    });
    const entries = readZip(zip);
    expect(entries.map((e) => e.name)).toEqual([
      '00_README.txt',
      '03_DSFinV-K/export.zip',
      'leer.txt',
    ]);
    expect(entries[0].data.equals(text)).toBe(true);
    expect(entries[1].data.equals(random)).toBe(true);
    expect(entries[2].data.length).toBe(0);
    // Text wurde komprimiert.
    expect(zip.length).toBeLessThan(text.length + random.length);
  });

  it('respects backpressure of a slow target', async () => {
    const big = Buffer.alloc(512 * 1024, 7);
    const zip = await collect(async (out) => {
      const writer = new ZipStreamWriter(out, new Date());
      for (let i = 0; i < 4; i++) {
        await writer.add(`f${i}.bin`, big, { compress: false });
      }
      await writer.finish();
    }, 16 * 1024);
    const entries = readZip(zip);
    expect(entries).toHaveLength(4);
    expect(entries.every((e) => e.data.equals(big))).toBe(true);
  });

  it('fails when the target is closed', async () => {
    const out = new PassThrough();
    const writer = new ZipStreamWriter(out, new Date());
    out.destroy();
    await expect(writer.add('a.txt', Buffer.from('x'))).rejects.toThrow(
      'ZIP target closed',
    );
  });
});
