export type MhtPart = {
  /** Lowercased media type without its parameters. */
  contentType: string;
  charset: string | null;
  location: string | null;
  contentId: string | null;
  /** Decodes the part's body, or returns null when its encoding is broken. */
  bytes(): Uint8Array | null;
  text(): string;
};

const HEADER_END = /\r?\n\r?\n/;
const FOLDED_HEADER = /\r?\n[ \t]+/g;
const SOFT_LINE_BREAK = /=[ \t]*\r?\n/g;
const ENCODED_BYTE = /(=[0-9a-f]{2})/i;

type Entity = {
  headers: Map<string, string>;
  body: string;
};

function splitEntity(source: string): Entity {
  const end = HEADER_END.exec(source);
  const head = end ? source.slice(0, end.index) : source;
  const headers = new Map<string, string>();
  for (const line of head.replace(FOLDED_HEADER, " ").split(/\r?\n/)) {
    const cut = line.indexOf(":");
    if (cut > 0) {
      headers.set(line.slice(0, cut).trim().toLowerCase(), line.slice(cut + 1).trim());
    }
  }
  return { headers, body: end ? source.slice(end.index + end[0].length) : "" };
}

function parameter(header: string, name: string): string | null {
  const match = new RegExp(`;\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, "i").exec(header);
  return match ? (match[1] ?? match[2] ?? null) : null;
}

function decodeQuotedPrintable(body: string): Uint8Array {
  const encoder = new TextEncoder();
  const bytes: number[] = [];
  for (const piece of body.replace(SOFT_LINE_BREAK, "").split(ENCODED_BYTE)) {
    if (piece.length === 3 && ENCODED_BYTE.test(piece)) {
      bytes.push(Number.parseInt(piece.slice(1), 16));
      continue;
    }
    for (const byte of encoder.encode(piece)) {
      bytes.push(byte);
    }
  }
  return Uint8Array.from(bytes);
}

function decodeBody(body: string, encoding: string): Uint8Array | null {
  if (encoding === "quoted-printable") {
    return decodeQuotedPrintable(body);
  }
  if (encoding !== "base64") {
    return new TextEncoder().encode(body);
  }
  try {
    return Uint8Array.from(atob(body.replace(/\s+/g, "")), (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Word and OneNote label UTF-8 bytes `us-ascii`, so that label is only a hint. */
function decodeText(bytes: Uint8Array, charset: string | null): string {
  const label = charset?.toLowerCase() ?? "us-ascii";
  if (label === "us-ascii" || label === "ascii") {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return new TextDecoder("windows-1252").decode(bytes);
    }
  }
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

function toPart(entity: Entity): MhtPart {
  const type = entity.headers.get("content-type") ?? "text/plain";
  const encoding = entity.headers.get("content-transfer-encoding")?.toLowerCase() ?? "";
  const charset = parameter(type, "charset");
  function bytes() {
    return decodeBody(entity.body, encoding);
  }
  return {
    contentType: (type.split(";")[0] ?? "").trim().toLowerCase(),
    charset,
    location: entity.headers.get("content-location") ?? null,
    contentId: entity.headers.get("content-id")?.replace(/^<|>$/g, "") ?? null,
    bytes,
    text() {
      const decoded = bytes();
      return decoded ? decodeText(decoded, charset) : "";
    },
  };
}

/**
 * @name parseMht
 * @description Splits an MHT (single file web page) document into its parts.
 * Bodies are decoded only when asked for. Returns null for text that carries
 * no MIME content type.
 *
 * @example
 * const page = parseMht(content)?.find((part) => part.contentType === "text/html")?.text();
 */
export function parseMht(content: string): MhtPart[] | null {
  const root = splitEntity(content.replace(/^\uFEFF/, "").replace(/^\s+/, ""));
  const type = root.headers.get("content-type");
  if (!type) {
    return null;
  }
  if (!type.toLowerCase().startsWith("multipart/")) {
    return [toPart(root)];
  }
  const boundary = parameter(type, "boundary");
  if (!boundary) {
    return null;
  }
  const parts: MhtPart[] = [];
  for (const segment of root.body.split(`--${boundary}`).slice(1)) {
    if (segment.startsWith("--")) {
      break;
    }
    parts.push(toPart(splitEntity(segment.replace(/^[ \t]*\r?\n/, "").replace(/\r?\n$/, ""))));
  }
  return parts;
}
