export type ZipEntry = { name: string; data: Uint8Array };

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
const VERSION = 20;
const UTF8_FLAG = 0x0800;
// 1980-01-01, the earliest date the format can hold, keeps output reproducible.
const DOS_DATE = 0x0021;

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function header(length: number, fields: readonly [offset: number, size: 2 | 4, value: number][]) {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  for (const [offset, size, value] of fields) {
    if (size === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
  }
  return bytes;
}

/**
 * @name zipStore
 * @description A ZIP archive with every entry stored uncompressed, which is all
 * a DOCX container needs.
 *
 * @example
 * const bytes = zipStore([{ name: "word/document.xml", data }]);
 */
export function zipStore(entries: readonly ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;
    const local = header(30, [
      [0, 4, LOCAL_SIGNATURE],
      [4, 2, VERSION],
      [6, 2, UTF8_FLAG],
      [12, 2, DOS_DATE],
      [14, 4, crc],
      [18, 4, size],
      [22, 4, size],
      [26, 2, name.length],
    ]);
    const record = header(46, [
      [0, 4, CENTRAL_SIGNATURE],
      [4, 2, VERSION],
      [6, 2, VERSION],
      [8, 2, UTF8_FLAG],
      [14, 2, DOS_DATE],
      [16, 4, crc],
      [20, 4, size],
      [24, 4, size],
      [28, 2, name.length],
      [42, 4, offset],
    ]);
    locals.push(local, name, entry.data);
    central.push(record, name);
    offset += local.length + name.length + size;
  }
  const centralSize = central.reduce((total, chunk) => total + chunk.length, 0);
  const end = header(22, [
    [0, 4, END_SIGNATURE],
    [8, 2, entries.length],
    [10, 2, entries.length],
    [12, 4, centralSize],
    [16, 4, offset],
  ]);
  const chunks = [...locals, ...central, end];
  const output = new Uint8Array(offset + centralSize + end.length);
  let position = 0;
  for (const chunk of chunks) {
    output.set(chunk, position);
    position += chunk.length;
  }
  return output;
}
