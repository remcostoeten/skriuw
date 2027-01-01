import type { GoogleAttendee, GoogleVisibility } from "./google-writes";
import { meetingLink, type MeetingLink } from "./meeting-link";

export type GoogleSharing = {
  organizer: string | null;
  organizedByMe: boolean;
  visibility: GoogleVisibility;
  attendees: GoogleAttendee[];
  call: MeetingLink | null;
};

const VISIBILITIES: readonly GoogleVisibility[] = ["default", "public", "private", "confidential"];

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function attendeeOf(value: unknown): GoogleAttendee | null {
  const item = record(value);
  const email = text(item?.email);
  if (!item || !email) return null;
  const attendee: GoogleAttendee = { email };
  const displayName = text(item.displayName);
  const responseStatus = text(item.responseStatus);
  if (displayName) attendee.displayName = displayName;
  if (responseStatus) attendee.responseStatus = responseStatus;
  if (item.organizer === true) attendee.organizer = true;
  if (item.self === true) attendee.self = true;
  if (item.optional === true) attendee.optional = true;
  return attendee;
}

function callOf(raw: Record<string, unknown> | null): MeetingLink | null {
  const entryPoints = record(raw?.conferenceData)?.entryPoints;
  const videos = (Array.isArray(entryPoints) ? entryPoints : [])
    .map(record)
    .filter((entry) => entry?.entryPointType === "video")
    .map((entry) => text(entry?.uri) ?? "");
  return meetingLink(text(raw?.hangoutLink) ?? "", videos.join("\n"));
}

/**
 * @name sharingOf
 * @description Who organizes a Google event, who is invited, who can see it
 * and the call Google attached to it, read from the event as the Google API
 * returns it.
 * @example sharingOf(await googleCalendarEvent(eventId))
 */
export function sharingOf(raw: Record<string, unknown> | null): GoogleSharing {
  const organizer = record(raw?.organizer);
  const visibility = text(raw?.visibility) as GoogleVisibility | undefined;
  const attendees = Array.isArray(raw?.attendees)
    ? raw.attendees.map(attendeeOf).filter((item): item is GoogleAttendee => item !== null)
    : [];
  return {
    organizer: text(organizer?.displayName) ?? text(organizer?.email) ?? null,
    organizedByMe: organizer?.self === true,
    visibility: visibility && VISIBILITIES.includes(visibility) ? visibility : "default",
    attendees,
    call: callOf(raw),
  };
}

/**
 * @name withGuest
 * @description The guest list with one more email, or the same list when the
 * email is not an address or is already invited.
 * @example withGuest(attendees, "sam@example.com")
 */
export function withGuest(attendees: readonly GoogleAttendee[], email: string): GoogleAttendee[] {
  const address = email.trim().toLowerCase();
  // An address: text, @, a domain with a dot, no spaces.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return [...attendees];
  if (attendees.some((attendee) => attendee.email.toLowerCase() === address)) return [...attendees];
  return [...attendees, { email: address }];
}
