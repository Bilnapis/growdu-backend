import { inflateSync } from 'node:zlib';
import { getJpegDimensions } from '../tenants/tenant-logo-storage.service.js';

export const maxInvoiceLogoPixels = 4_194_304;

// PDFKit decodes transparent/interlaced PNGs asynchronously. Validate their
// compressed data and scanlines here so decoder errors cannot escape rendering.
export function invoiceLogoImage(buffer: Buffer | null): Buffer | null {
  if (!buffer) return null;
  if (
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer.at(-2) === 0xff &&
    buffer.at(-1) === 0xd9
  ) {
    const size = getJpegDimensions(buffer);
    return size &&
      size.width > 0 &&
      size.height > 0 &&
      size.width * size.height <= maxInvoiceLogoPixels
      ? buffer
      : null;
  }
  try {
    if (
      buffer.length < 45 ||
      buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      buffer.readUInt32BE(8) !== 13 ||
      buffer.toString('latin1', 12, 16) !== 'IHDR'
    )
      return null;
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    const bits = buffer[24];
    const color = buffer[25];
    const interlaced = buffer[28] === 1;
    const channels = new Map([
      [0, 1],
      [2, 3],
      [3, 1],
      [4, 2],
      [6, 4],
    ]).get(color);
    const validDepths =
      color === 0 ? [1, 2, 4, 8, 16] : color === 3 ? [1, 2, 4, 8] : [8, 16];
    if (
      !channels ||
      !validDepths.includes(bits) ||
      !width ||
      !height ||
      width * height > maxInvoiceLogoPixels ||
      buffer[26] !== 0 ||
      buffer[27] !== 0 ||
      buffer[28] > 1 ||
      (interlaced && (width < 8 || height < 8))
    )
      return null;

    const chunks: Buffer[] = [];
    let ended = false;
    let indexedAlpha = false;
    let paletteEntries = 0;
    for (let offset = 8; offset + 12 <= buffer.length;) {
      const length = buffer.readUInt32BE(offset);
      if (length > buffer.length - offset - 12) return null;
      const type = buffer.toString('latin1', offset + 4, offset + 8);
      if (type === 'IHDR' && offset !== 8) return null;
      if (type === 'PLTE') {
        if (length === 0 || length > 768 || length % 3 !== 0) return null;
        paletteEntries = length / 3;
      }
      if (type === 'IDAT')
        chunks.push(buffer.subarray(offset + 8, offset + 8 + length));
      if (type === 'tRNS') {
        if (
          (color === 0 && length !== 2) ||
          (color === 2 && length !== 6) ||
          (color === 3 && (length === 0 || length > paletteEntries)) ||
          color === 4 ||
          color === 6
        )
          return null;
        if (color === 3) indexedAlpha = true;
      }
      if (type === 'IEND') {
        ended = true;
        break;
      }
      offset += length + 12;
    }
    if (!ended || !chunks.length || (bits < 8 && (interlaced || indexedAlpha)))
      return null;
    const decoded = inflateSync(Buffer.concat(chunks), {
      maxOutputLength: 64 * 1024 * 1024,
    });
    const passes = interlaced
      ? [
          [0, 0, 8, 8],
          [4, 0, 8, 8],
          [0, 4, 4, 8],
          [2, 0, 4, 4],
          [0, 2, 2, 4],
          [1, 0, 2, 2],
          [0, 1, 1, 2],
        ]
      : [[0, 0, 1, 1]];
    let position = 0;
    for (const [x, y, dx, dy] of passes) {
      const columns = Math.ceil((width - x) / dx);
      const rows = Math.ceil((height - y) / dy);
      const rowBytes = Math.ceil((columns * channels * bits) / 8);
      for (let row = 0; row < rows; row++) {
        if (position + rowBytes + 1 > decoded.length || decoded[position] > 4)
          return null;
        position += rowBytes + 1;
      }
    }
    return position === decoded.length ? buffer : null;
  } catch {
    return null;
  }
}
