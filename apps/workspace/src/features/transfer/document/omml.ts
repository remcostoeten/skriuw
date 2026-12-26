const TEXT = "#text";

type XmlElement = {
  tag: string;
  attrs: Map<string, string>;
  children: XmlElement[];
  text: string;
};

const ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);

function decode(text: string): string {
  // Named or numeric XML entities such as `&amp;` and `&#x27;`.
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body.startsWith("#x")) return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return String.fromCodePoint(Number.parseInt(body.slice(1), 10));
    return ENTITIES.get(body) ?? match;
  });
}

export function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function element(tag: string, text = ""): XmlElement {
  return { tag, attrs: new Map(), children: [], text };
}

/** Reads the well-formed MathML KaTeX writes; it is not a general XML parser. */
function parseXml(source: string): XmlElement {
  const root = element("root");
  const open: XmlElement[] = [root];
  // A closing tag, an opening or empty tag with its attributes, or a text run.
  const token = /<\/([\w:-]+)\s*>|<([\w:-]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g;
  for (const match of source.matchAll(token)) {
    const [, closing, opening, attributes, selfClosing, text] = match;
    const parent = open[open.length - 1]!;
    if (closing !== undefined) {
      if (open.length > 1) open.pop();
    } else if (opening !== undefined) {
      const child = element(opening);
      // One `name="value"` attribute.
      for (const pair of (attributes ?? "").matchAll(/([\w:-]+)="([^"]*)"/g)) {
        child.attrs.set(pair[1]!, decode(pair[2]!));
      }
      parent.children.push(child);
      if (!selfClosing) open.push(child);
    } else if (text !== undefined) {
      parent.children.push(element(TEXT, decode(text)));
    }
  }
  return root;
}

function elements(node: XmlElement): XmlElement[] {
  return node.children.filter((child) => child.tag !== TEXT);
}

function textOf(node: XmlElement): string {
  return node.tag === TEXT ? node.text : node.children.map(textOf).join("");
}

function run(text: string, plain: boolean): string {
  if (text === "") return "";
  const properties = plain ? '<m:rPr><m:sty m:val="p"/></m:rPr>' : "";
  return `<m:r>${properties}<m:t xml:space="preserve">${escapeXml(text)}</m:t></m:r>`;
}

function part(node: XmlElement | undefined): string {
  return node === undefined ? "" : convert(node);
}

function wrap(tag: string, body: string): string {
  return `<m:${tag}>${body}</m:${tag}>`;
}

function over(base: XmlElement | undefined, mark: XmlElement | undefined, accent: boolean): string {
  const character = mark === undefined ? "" : textOf(mark).trim();
  if (accent && character.length === 1) {
    return `<m:acc><m:accPr><m:chr m:val="${escapeXml(character)}"/></m:accPr>${wrap("e", part(base))}</m:acc>`;
  }
  return `<m:limUpp>${wrap("e", part(base))}${wrap("lim", part(mark))}</m:limUpp>`;
}

function under(base: string, mark: XmlElement | undefined): string {
  return `<m:limLow>${wrap("e", base)}${wrap("lim", part(mark))}</m:limLow>`;
}

function convert(node: XmlElement): string {
  const [first, second, third] = elements(node);
  switch (node.tag) {
    case "annotation":
    case "annotation-xml":
      return "";
    case "semantics":
      return part(first);
    case "mi":
      return run(
        textOf(node),
        node.attrs.get("mathvariant") === "normal" || textOf(node).length > 1,
      );
    case "mn":
    case "mo":
      return run(textOf(node), false);
    case "mtext":
    case "ms":
      return run(textOf(node), true);
    case "mspace":
      return run(" ", true);
    case "msup":
      return `<m:sSup>${wrap("e", part(first))}${wrap("sup", part(second))}</m:sSup>`;
    case "msub":
      return `<m:sSub>${wrap("e", part(first))}${wrap("sub", part(second))}</m:sSub>`;
    case "msubsup":
      return `<m:sSubSup>${wrap("e", part(first))}${wrap("sub", part(second))}${wrap("sup", part(third))}</m:sSubSup>`;
    case "mfrac":
      return `<m:f>${wrap("num", part(first))}${wrap("den", part(second))}</m:f>`;
    case "msqrt":
      return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/>${wrap("e", elements(node).map(convert).join(""))}</m:rad>`;
    case "mroot":
      return `<m:rad>${wrap("deg", part(second))}${wrap("e", part(first))}</m:rad>`;
    case "mover":
      return over(first, second, node.attrs.get("accent") === "true");
    case "munder":
      return under(part(first), second);
    case "munderover":
      return limits(first, second, third);
    case "mtable":
      return `<m:m>${elements(node).map(convert).join("")}</m:m>`;
    case "mtr":
      return wrap(
        "mr",
        elements(node)
          .map((cell) => wrap("e", convert(cell)))
          .join(""),
      );
    case "mphantom":
      return "";
    default: {
      const nested = elements(node);
      return nested.length === 0 ? run(textOf(node), false) : nested.map(convert).join("");
    }
  }
}

function limits(
  base: XmlElement | undefined,
  lower: XmlElement | undefined,
  upper: XmlElement | undefined,
): string {
  return `<m:limUpp>${wrap("e", under(part(base), lower))}${wrap("lim", part(upper))}</m:limUpp>`;
}

/**
 * @name mathmlToOmml
 * @description The MathML KaTeX renders as an editable Word equation.
 *
 * @example
 * const omml = mathmlToOmml("<math><msup><mi>x</mi><mn>2</mn></msup></math>");
 */
export function mathmlToOmml(mathml: string): string {
  return wrap("oMath", elements(parseXml(mathml)).map(convert).join(""));
}
