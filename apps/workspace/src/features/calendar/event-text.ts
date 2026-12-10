export type NamedEntity = {
  id: string;
  name: string;
  color: string | null;
};

export type EventTextPiece =
  | { kind: "text"; text: string }
  | { kind: "tag" | "person"; id: string; text: string; color: string | null };

export type ReferenceTrigger = {
  trigger: "#" | "$";
  query: string;
  from: number;
};

// Matches one character that may continue a tag or person name.
const NAME_CHAR = /[\p{L}\p{N}_-]/u;
// Matches a # or $ at a word start and the name typed after it, at the end of the text.
const TRIGGER = /(?:^|[\s([{])([#$])([\p{L}\p{N}_-]{0,64})$/u;
// Matches one character after which a # or $ starts a reference.
const BOUNDARY = /[\s([{]/;

function longestFirst(entities: Iterable<NamedEntity>): NamedEntity[] {
  return [...entities]
    .filter((entity) => entity.name.length > 0)
    .sort((left, right) => right.name.length - left.name.length);
}

/**
 * @name eventTextPieces
 * @description Splits an event's title or notes into plain text and the
 * `#tag` and `$person` references that name an existing tag or person. The
 * longest matching name wins, so `$Jan Jansen` beats `$Jan`.
 * @example eventTextPieces("Call $Sanne about #work", tags, people)
 */
export function eventTextPieces(
  text: string,
  tags: Iterable<NamedEntity>,
  people: Iterable<NamedEntity>,
): EventTextPiece[] {
  const lists = { "#": longestFirst(tags), $: longestFirst(people) };
  const pieces: EventTextPiece[] = [];
  let plainFrom = 0;
  let index = 0;
  while (index < text.length) {
    const char = text.charAt(index);
    const atWordStart = index === 0 || BOUNDARY.test(text.charAt(index - 1));
    if ((char === "#" || char === "$") && atWordStart) {
      const rest = text.slice(index + 1).toLowerCase();
      const found = lists[char].find(
        (entity) =>
          rest.startsWith(entity.name.toLowerCase()) &&
          !NAME_CHAR.test(text.charAt(index + 1 + entity.name.length)),
      );
      if (found) {
        if (index > plainFrom) pieces.push({ kind: "text", text: text.slice(plainFrom, index) });
        const end = index + 1 + found.name.length;
        pieces.push({
          kind: char === "#" ? "tag" : "person",
          id: found.id,
          text: text.slice(index, end),
          color: found.color,
        });
        index = end;
        plainFrom = end;
        continue;
      }
    }
    index += 1;
  }
  if (plainFrom < text.length) pieces.push({ kind: "text", text: text.slice(plainFrom) });
  return pieces;
}

/**
 * @name referenceTrigger
 * @description The `#` or `$` reference being typed at the end of `before`,
 * the text up to the caret. Null when the caret is not in one.
 * @example referenceTrigger("Call $San")
 */
export function referenceTrigger(before: string): ReferenceTrigger | null {
  const match = TRIGGER.exec(before);
  if (!match) return null;
  const trigger = match[1] === "#" ? "#" : "$";
  const query = match[2] ?? "";
  return { trigger, query, from: before.length - query.length - 1 };
}
