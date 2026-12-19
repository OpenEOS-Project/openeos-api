import { once } from 'events';
import type { Writable } from 'stream';
import { promisify } from 'util';
import { deflateRaw } from 'zlib';

import { crc32 } from '../dsfinvk/dsfinvk-zip';

const deflate = promisify(deflateRaw);

/** ZIP ohne ZIP64: je Datei und insgesamt hoechstens 4 GiB. */
const MAX_ZIP_BYTES = 0xffffffff;

/** MS-DOS-Datum/-Zeit (lokale Felder aus UTC, 2-Sekunden-Raster). */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getUTCFullYear());
  return {
    time:
      (date.getUTCHours() << 11) |
      (date.getUTCMinutes() << 5) |
      Math.floor(date.getUTCSeconds() / 2),
    date:
      ((year - 1980) << 9) |
      ((date.getUTCMonth() + 1) << 5) |
      date.getUTCDate(),
  };
}

export interface StreamedZipEntry {
  name: string;
  size: number;
  crc: number;
}

/**
 * ZIP-Schreiber, der Datei fuer Datei in einen Stream schreibt (fuer die
 * Nachschau-Mappe). Im Speicher liegt immer nur die gerade geschriebene
 * Datei, nie das ganze ZIP; Gegendruck des Ziels (`drain`) wird beachtet.
 * Format wie `createZip` (PKWARE APPNOTE 6.3, UTF-8-Namen, ohne ZIP64).
 */
export class ZipStreamWriter {
  private offset = 0;
  private readonly centrals: Buffer[] = [];
  private readonly written: StreamedZipEntry[] = [];
  private readonly stamp: { time: number; date: number };
  private closed = false;

  constructor(
    private readonly out: Writable,
    modified: Date,
  ) {
    this.stamp = dosDateTime(modified);
  }

  get entries(): readonly StreamedZipEntry[] {
    return this.written;
  }

  get bytesWritten(): number {
    return this.offset;
  }

  private async write(chunk: Buffer): Promise<void> {
    if (this.out.destroyed) throw new Error('ZIP target closed');
    if (!this.out.write(chunk)) {
      await Promise.race([once(this.out, 'drain'), once(this.out, 'close')]);
      if (this.out.destroyed) throw new Error('ZIP target closed');
    }
    this.offset += chunk.length;
  }

  /**
   * Haengt eine Datei an. `compress: false` fuer schon gepackte Inhalte
   * (ZIP); sonst Deflate, wenn es kleiner wird.
   */
  async add(
    name: string,
    data: Buffer,
    options: { compress?: boolean } = {},
  ): Promise<void> {
    if (this.closed) throw new Error('ZIP already finished');
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    let body = data;
    let method = 0;
    if (options.compress !== false && data.length > 0) {
      const deflated = await deflate(data, { level: 6 });
      if (deflated.length < data.length) {
        body = deflated;
        method = 8;
      }
    }
    if (this.offset + body.length + 30 + nameBytes.length > MAX_ZIP_BYTES) {
      throw new Error('ZIP would exceed 4 GiB (no ZIP64)');
    }
    const { time, date } = this.stamp;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(this.offset, 42);
    this.centrals.push(central, nameBytes);

    await this.write(Buffer.concat([local, nameBytes]));
    await this.write(body);
    this.written.push({ name, size: data.length, crc });
  }

  /** Schreibt das Inhaltsverzeichnis; der Aufrufer beendet den Stream. */
  async finish(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const start = this.offset;
    const central = Buffer.concat(this.centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(this.written.length, 8);
    end.writeUInt16LE(this.written.length, 10);
    end.writeUInt32LE(central.length, 12);
    end.writeUInt32LE(start, 16);
    end.writeUInt16LE(0, 20);
    await this.write(Buffer.concat([central, end]));
  }
}
