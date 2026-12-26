/** How far into a recording the track headers are looked for. */
const TRACK_HEADER_BYTES = 64 * 1024;

function indexOfBytes(bytes: Uint8Array, needle: readonly number[]): number {
  const first = needle[0] ?? 0;
  const last = bytes.length - needle.length;
  for (let at = bytes.indexOf(first); at !== -1 && at <= last; at = bytes.indexOf(first, at + 1)) {
    let offset = 1;
    while (offset < needle.length && bytes[at + offset] === needle[offset]) offset += 1;
    if (offset === needle.length) return at;
  }
  return -1;
}

function ascii(text: string): number[] {
  return [...text].map((character) => character.charCodeAt(0));
}

function utf16(text: string): number[] {
  return ascii(text).flatMap((code) => [code, 0]);
}

function contains(bytes: Uint8Array, text: string): boolean {
  return indexOfBytes(bytes, ascii(text)) !== -1;
}

/**
 * A WebM recording names its codecs in the track headers; audio codec ids
 * start with `A_` and video ones with `V_`.
 */
export function isAudioOnlyWebm(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, TRACK_HEADER_BYTES);
  return (
    (contains(head, "A_OPUS") || contains(head, "A_VORBIS")) &&
    !contains(head, "V_VP") &&
    !contains(head, "V_AV1") &&
    !contains(head, "V_MPEG")
  );
}

/** An MP4 handler box names the kind of each track. */
export function isAudioOnlyMp4(bytes: Uint8Array): boolean {
  return (
    contains(bytes, "hdlr\0\0\0\0\0\0\0\0soun") && !contains(bytes, "hdlr\0\0\0\0\0\0\0\0vide")
  );
}

const OPEN_DOCUMENT_TYPES = [
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.presentation",
];

const OFFICE_OPEN_XML_ENTRIES = [
  ["word/document.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["xl/workbook", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["ppt/presentation", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
] as const;

const COMPOUND_STREAMS = [
  ["WordDocument", "application/msword"],
  ["Workbook", "application/vnd.ms-excel"],
  ["PowerPoint Document", "application/vnd.ms-powerpoint"],
] as const;

const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];
const COMPOUND_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function startsWithBytes(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((byte, index) => bytes[index] === byte);
}

/**
 * @name sniffDocumentMime
 * @description PDF, OpenDocument, Office Open XML and the legacy binary Office
 * formats by their bytes. A ZIP or compound file that is none of these is not
 * admitted. Must stay in sync with `sniff_document` in
 * `crates/skriuw-images/src/lib.rs`.
 *
 * @example
 * sniffDocumentMime(new TextEncoder().encode("%PDF-1.7"));
 */
export function sniffDocumentMime(bytes: Uint8Array): string | null {
  if (startsWithBytes(bytes, ascii("%PDF-"))) return "application/pdf";
  if (startsWithBytes(bytes, ZIP_SIGNATURE)) {
    const decoder = new TextDecoder();
    if (bytes.length >= 38 && decoder.decode(bytes.subarray(30, 38)) === "mimetype") {
      const declared = decoder.decode(bytes.subarray(38, 38 + 64));
      return OPEN_DOCUMENT_TYPES.find((mime) => declared.startsWith(mime)) ?? null;
    }
    if (!contains(bytes, "[Content_Types].xml")) return null;
    return OFFICE_OPEN_XML_ENTRIES.find(([entry]) => contains(bytes, entry))?.[1] ?? null;
  }
  if (startsWithBytes(bytes, COMPOUND_SIGNATURE)) {
    // Compound files name their streams in UTF-16LE.
    return (
      COMPOUND_STREAMS.find(([stream]) => indexOfBytes(bytes, utf16(stream)) !== -1)?.[1] ?? null
    );
  }
  return null;
}
