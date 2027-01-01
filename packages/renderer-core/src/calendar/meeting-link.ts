export type MeetingProvider = "teams" | "meet" | "zoom" | "webex";

export type MeetingLink = { url: string; provider: MeetingProvider };

const WEB_ADDRESS = /https?:\/\/[^\s<>"'`|\\^[\]{}“”„‟‘’‚‛«»‹›…]+/gi;
const BRACKETED_ADDRESS = /<\s*https?:\/\/[^<>]*>/gi;
const ESCAPED_DELIMITER = /&(?:lt|gt|quot|apos|nbsp|#39);/i;
const ESCAPED_AMPERSAND = /&(?:amp;)+/gi;
const TRAILING = ".,;:!?*()";
const SAFELINKS = /\.safelinks\.protection\.(?:outlook\.com|office365\.us)$/;
const MAX_UNWRAPS = 3;

const TEAMS_HOSTS: ReadonlySet<string> = new Set([
  "teams.microsoft.com",
  "teams.live.com",
  "teams.cloud.microsoft",
  "gov.teams.microsoft.us",
  "dod.teams.microsoft.us",
]);
const TEAMS_CALL = /^\/(?:l\/meetup-join|meet)\/[^/]/i;
const MEET_CALL = /^\/(?:[a-z]{3}-[a-z]{4}-[a-z]{3}|lookup\/[^/]+)\/?$/i;
const ZOOM_CALL = /^\/(?:(?:j|my|w)\/[^/]|wc\/(?:join\/\d+|\d+\/join)\/?$)/i;
const WEBEX_ROOM = /^\/(?:meet|join|m)\/[^/]+\/?$/i;
const WEBEX_INVITATION = /^\/[^/]+\/(?:(?:onstage|k2)\/)?[jg]\.php$/i;
const WEBEX_MEETING =
  /^\/(?:webappng|wbxmjs\/joinservice)\/sites\/[^/]+\/meeting\/(?:download|info)\/[^/]+\/?$/i;

function parsed(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

function unwrapped(bracketed: string): string {
  const joined = bracketed
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .join("");
  return /\s/.test(joined) ? bracketed : joined;
}

function written(match: string): string {
  const cut = match.search(ESCAPED_DELIMITER);
  const address = (cut === -1 ? match : match.slice(0, cut)).replace(ESCAPED_AMPERSAND, "&");
  let end = address.length;
  while (end > 0 && TRAILING.includes(address.charAt(end - 1))) end -= 1;
  return address.slice(0, end);
}

function providerOf({ hostname, pathname }: URL): MeetingProvider | null {
  if (TEAMS_HOSTS.has(hostname)) return TEAMS_CALL.test(pathname) ? "teams" : null;
  if (hostname === "meet.google.com") return MEET_CALL.test(pathname) ? "meet" : null;
  if (
    hostname === "zoom.us" ||
    hostname.endsWith(".zoom.us") ||
    hostname.endsWith(".zoomgov.com")
  ) {
    return ZOOM_CALL.test(pathname) ? "zoom" : null;
  }
  if (hostname.endsWith(".webex.com")) {
    return [WEBEX_ROOM, WEBEX_INVITATION, WEBEX_MEETING].some((call) => call.test(pathname))
      ? "webex"
      : null;
  }
  return null;
}

function callAt(address: string): MeetingLink | null {
  let url = parsed(address);
  for (let unwraps = 0; url !== null; unwraps += 1) {
    if (url.protocol !== "https:" || url.port !== "") return null;
    if (url.username !== "" || url.password !== "") return null;
    if (!SAFELINKS.test(url.hostname)) {
      const provider = providerOf(url);
      return provider === null ? null : { url: url.href, provider };
    }
    if (unwraps === MAX_UNWRAPS) return null;
    url = parsed(url.searchParams.get("url") ?? "");
  }
  return null;
}

function callIn(text: string): MeetingLink | null {
  for (const [match] of text.replace(BRACKETED_ADDRESS, unwrapped).matchAll(WEB_ADDRESS)) {
    const call = callAt(written(match));
    if (call !== null) return call;
  }
  return null;
}

/**
 * @name meetingLink
 * @description The Teams, Google Meet, Zoom or Webex call in an event's
 * location or notes, or null. The location wins, Outlook safelinks are
 * unwrapped, and only https links whose own host is the provider's count.
 * @example const link = meetingLink(occurrence.location, occurrence.description);
 */
export function meetingLink(location: string, description: string): MeetingLink | null {
  return callIn(location) ?? callIn(description);
}
