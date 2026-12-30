import { deflateSync } from 'node:zlib';

/**
 * Build a solid-color RGBA PNG of any size in memory (Node only). Lets tests
 * exercise portrait vs. landscape handling without committing binary files.
 */
export function makePng(width: number, height: number, rgba: [number, number, number, number] = [255, 0, 0, 255]): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 4);
    raw[row] = 0; // filter: none
    for (let x = 0; x < width; x++) {
      const o = row + 1 + x * 4;
      raw[o] = rgba[0];
      raw[o + 1] = rgba[1];
      raw[o + 2] = rgba[2];
      raw[o + 3] = rgba[3];
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = new Uint8Array(deflateSync(raw));
  return concat([
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

/**
 * A two-frame animated PNG. `cut` leaves off the end of the second frame, as an
 * interrupted download does; browsers still show the first one.
 */
export function makeAnimatedPng(width: number, height: number, cut = false): Uint8Array {
  const still = makePng(width, height);
  const idatAt = 8 + 12 + 13;
  const idatLength = new DataView(still.buffer).getUint32(idatAt);
  const words = (...values: number[]) => {
    const out = new Uint8Array(values.length * 4);
    values.forEach((v, i) => new DataView(out.buffer).setUint32(i * 4, v));
    return out;
  };
  // sequence number, size, offset, delay 1/10 s, no dispose or blend operation
  const frame = (sequence: number) => concat([words(sequence, width, height, 0, 0), Uint8Array.from([0, 1, 0, 10, 0, 0])]);
  const whole = concat([
    still.subarray(0, idatAt),
    chunk('acTL', words(2, 0)),
    chunk('fcTL', frame(0)),
    still.subarray(idatAt, idatAt + 12 + idatLength),
    chunk('fcTL', frame(1)),
    chunk('fdAT', concat([words(2), still.subarray(idatAt + 8, idatAt + 8 + idatLength)])),
    chunk('IEND', new Uint8Array(0)),
  ]);
  return cut ? whole.subarray(0, whole.length - 12 - 4 - Math.floor(idatLength / 2)) : whole;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = Uint8Array.from(type, (c) => c.charCodeAt(0));
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, data.length);
  const crcInput = concat([typeBytes, data]);
  const crc = new Uint8Array(4);
  new DataView(crc.buffer).setUint32(0, crc32(crcInput));
  return concat([len, typeBytes, data, crc]);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

let table: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of bytes) crc = table[(crc ^ b) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
