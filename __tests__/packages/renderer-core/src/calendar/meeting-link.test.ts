import { expect, test } from "vitest";
import { meetingLink } from "@skriuw/renderer-core/calendar/meeting-link";

const TEAMS =
  "https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%22Tid%22%3a%221%22%7d";

function safelink(target: string): string {
  return `https://eur01.safelinks.protection.outlook.com/?url=${encodeURIComponent(target)}&data=05%7C02&reserved=0`;
}

test.each([
  ["teams", TEAMS],
  ["teams", "https://teams.microsoft.com/meet/31234567890?p=AbCdEf"],
  ["teams", "https://teams.live.com/meet/9312345678901?p=AbCdEf"],
  ["teams", "https://teams.live.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0"],
  ["teams", "https://teams.cloud.microsoft/meet/31234567890?p=AbCdEf"],
  ["teams", "https://teams.cloud.microsoft/l/meetup-join/19%3ameeting_abc%40thread.v2/0"],
  ["teams", "https://gov.teams.microsoft.us/l/meetup-join/19%3ameeting_abc%40thread.v2/0"],
  ["teams", "https://dod.teams.microsoft.us/l/meetup-join/19%3ameeting_abc%40thread.v2/0"],
  ["meet", "https://meet.google.com/abc-defg-hij"],
  ["zoom", "https://zoom.us/j/123456789"],
  ["zoom", "https://us02web.zoom.us/j/123456789?pwd=abc_"],
  ["zoom", "https://example.zoom.us/my/someone"],
  ["zoom", "https://example.zoom.us/w/123456789"],
  ["zoom", "https://app.zoom.us/wc/join/123456789?pwd=abc"],
  ["zoom", "https://app.zoom.us/wc/123456789/join"],
  ["zoom", "https://example.zoomgov.com/j/123456789?pwd=abc"],
  ["webex", "https://example.webex.com/example/j.php?MTID=m123"],
  ["webex", "https://example.webex.com/example/onstage/g.php?MTID=e123"],
  ["webex", "https://example.webex.com/m/8d1f0c2a"],
  ["webex", "https://example.webex.com/webappng/sites/example/meeting/info/8d1f0c2a"],
  ["webex", "https://example.webex.com/wbxmjs/joinservice/sites/example/meeting/download/8d1f0c2a"],
  ["webex", "https://example.webex.com/meet/someone"],
])("finds a %s call at %s", (provider, url) => {
  expect(meetingLink(url, "")).toEqual({ provider, url });
  expect(meetingLink("Room 4", `Agenda\n\n${url}\n`)).toEqual({ provider, url });
});

test("the location wins, and an ordinary location leaves the notes", () => {
  const meet = "https://meet.google.com/abc-defg-hij";
  expect(meetingLink(meet, TEAMS)?.provider).toBe("meet");
  expect(meetingLink("https://example.com/room", TEAMS)?.provider).toBe("teams");
  expect(meetingLink("Microsoft Teams Meeting", "No link here")).toBeNull();
});

test.each([
  ["angle brackets", (url: string) => `Join the meeting now<${url}>`],
  ["a sentence", (url: string) => `Call in at ${url}.`],
  ["parentheses", (url: string) => `(see ${url}), thanks`],
  ["markdown", (url: string) => `[Join](${url})`],
  ["an HTML attribute", (url: string) => `<a href="${url}">Join</a>`],
  ["curly quotes", (url: string) => `Join “${url}” now`],
  ["low and single quotes", (url: string) => `„${url}‘ or ‚other’`],
  ["guillemets", (url: string) => `«${url}» ‹here›`],
  ["an ellipsis", (url: string) => `${url}… see you there`],
  ["escaped angle brackets", (url: string) => `Join&lt;${url}&gt; now`],
])("reads a link in %s", (_name, invitation) => {
  const url = "https://us02web.zoom.us/j/123456789?pwd=abc";
  expect(meetingLink("", invitation(url))?.url).toBe(url);
});

test.each(["\n", "\r\n", "\r\n  ", "  \n\n\t"])(
  "joins a bracketed link wrapped with %j",
  (wrap) => {
    const cut = TEAMS.length - 30;
    const wrapped = `Join<${TEAMS.slice(0, 60)}${wrap}${TEAMS.slice(60, cut)}${wrap}${TEAMS.slice(cut)}${wrap}>`;
    expect(meetingLink("", wrapped)?.url).toBe(TEAMS);
  },
);

test("text after a link is not joined to it", () => {
  const url = "https://zoom.us/j/123456789";
  expect(meetingLink("", `<${url}\nPasscode: 123>`)?.url).toBe(url);
  expect(meetingLink("", `${url}\nPasscode`)?.url).toBe(url);
});

test("escaped ampersands are restored", () => {
  expect(meetingLink("", "https://zoom.us/j/1?pwd=a&amp;from=b&amp;amp;c=d")?.url).toBe(
    "https://zoom.us/j/1?pwd=a&from=b&c=d",
  );
});

test("an Outlook safelink is unwrapped and checked again", () => {
  expect(meetingLink("", `Join<${safelink(TEAMS)}>`)).toEqual({ provider: "teams", url: TEAMS });
  expect(meetingLink("", safelink(TEAMS).replaceAll("&", "&amp;"))?.url).toBe(TEAMS);
  expect(meetingLink("", safelink(safelink(TEAMS)))?.url).toBe(TEAMS);
  expect(meetingLink("", safelink(TEAMS).replace("outlook.com", "office365.us"))?.url).toBe(TEAMS);
  expect(meetingLink("", safelink("https://evil.example/j/1"))).toBeNull();
  expect(meetingLink("", safelink("https://zoom.us:8443/j/1"))).toBeNull();
  expect(meetingLink("", safelink("http://zoom.us/j/1"))).toBeNull();
  expect(meetingLink("", safelink("https://zoom.us@evil.example/j/1"))).toBeNull();
  expect(meetingLink("", safelink("javascript:alert(1)"))).toBeNull();
  expect(meetingLink("", "https://eur01.safelinks.protection.outlook.com/")).toBeNull();
});

test.each([
  "https://teams.microsoft.com.evil.example/l/meetup-join/1",
  "https://evil.example/?u=zoom.us/j/1",
  "https://evil.example/?u=https://zoom.us/j/1",
  "http://evil.example/?u=https://zoom.us/j/1",
  "https://notzoom.us/j/1",
  "https://evilwebex.com/meet/someone",
  "https://zoom.us@evil.example/j/1",
  "https://someone:secret@zoom.us/j/1",
  "https://safelinks.protection.outlook.com.evil.example/?url=https%3A%2F%2Fzoom.us%2Fj%2F1",
  "http://zoom.us/j/1",
  "https://zoom.us:8443/j/1",
  "https://evilzoomgov.com/j/1",
  "https://evil.teams.microsoft.us/meet/1",
  "zoommtg://zoom.us/j/1",
  "https://",
])("refuses %s", (address) => {
  expect(meetingLink(address, address)).toBeNull();
});

test("options, help and dial-in links are passed over for the call", () => {
  const extras = [
    "https://teams.microsoft.com/meetingOptions/?organizerId=1&threadId=2",
    "https://aka.ms/JoinTeamsMeeting?omkt=en-US",
    "https://dialin.teams.microsoft.com/1234?id=5",
    "https://us02web.zoom.us/u/kabc",
    "https://meet.google.com/",
    "https://help.webex.com/en-us/article/abc",
    "https://example.webex.com/example/globalcallin.php?MTID=m123",
    "https://example.webex.com/example/ldr.php?RCID=123",
    "https://example.webex.com/webappng/sites/example/recording/8d1f0c2a/playback",
    "https://example.webex.com/recordingservice/sites/example/recording/meeting/8d1f0c2a",
    "https://example.webex.com/webappng/sites/example/meeting/home",
    "https://example.webex.com/redirect/to/j.php?url=https%3A%2F%2Fevil.example",
  ].join("\n");
  expect(meetingLink("", extras)).toBeNull();
  expect(meetingLink("", `${extras}\n${TEAMS}`)?.url).toBe(TEAMS);
});

test.each([
  ["one endless address", `https://${".".repeat(1_000_000)}x`],
  ["many addresses", "https://example.com/a&amp;b ".repeat(50_000)],
  ["many broken starts", "https:/".repeat(200_000)],
  ["many wrapped starts", "&lt;https://".repeat(100_000)],
  ["many open brackets", "<https://".repeat(100_000)],
  ["an open bracket over many lines", `<https://${"a \n".repeat(300_000)}`],
  ["a bracket full of spaces", `<https://${" ".repeat(1_000_000)}x>`],
  ["open brackets before spaces", `<${" ".repeat(1_000_000)}`.repeat(2)],
])("stays fast on %s", (_name, notes) => {
  const started = performance.now();
  expect(meetingLink("", notes)).toBeNull();
  expect(performance.now() - started).toBeLessThan(1_000);
});
