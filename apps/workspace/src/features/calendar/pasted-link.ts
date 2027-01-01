const LINKS = /(?:https?|webcals?):\/\/[^\s<>"]+/gi;

// A name or greeting on its own line, such as "Bob" or "Thanks,".
const SIGNATURE = /^\p{Lu}\p{Ll}+[.!]?$|,$/u;

/**
 * @name pastedLink
 * @description The calendar link inside pasted text, or null when it holds
 * none. Prefers a link to an .ics file, and puts a single link that a mail
 * wrapped over several lines back together.
 * @example pastedLink("Subscribe <https://example.com/calendar.ics>")
 */
export function pastedLink(text: string): string | null {
  const links = [...text.matchAll(LINKS)];
  const found = links.find(([link]) => /\.ics\b/i.test(link)) ?? links[0];
  if (!found) return null;
  let link = found[0];
  const opened = text[found.index - 1] === "<";
  let closed = text[found.index + link.length] === ">";
  if (links.length === 1) {
    const [rest = "", ...lines] = text.slice(found.index + link.length).split(/\r\n?|\n/);
    for (const line of rest.trim() === "" ? lines : []) {
      const token = line.trim();
      if (/\.ics$/i.test(link) || !/^\S+$/.test(token) || SIGNATURE.test(token)) break;
      const part = token.split(/[<>"]/, 1)[0] ?? "";
      link += part;
      if (part !== token) {
        closed = token[part.length] === ">";
        break;
      }
    }
  }
  return opened && closed ? link : link.replace(/[.,;:!?)\]}']+$/, "");
}
