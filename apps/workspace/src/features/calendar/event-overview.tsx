import type { ReactNode } from "react";
import type { EventDraft } from "@skriuw/renderer-core/calendar/editing";
import type { GoogleSharing } from "@skriuw/renderer-core/calendar/google-sharing";
import type { MeetingLink } from "@skriuw/renderer-core/calendar/meeting-link";
import {
  CalendarIcon,
  ClockIcon,
  LinkIcon,
  MapPinIcon,
  RepeatIcon,
  TextQuoteIcon,
  UserIcon,
} from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { formatLocale } from "@/shared/i18n/format";
import type { EventMention } from "@skriuw/renderer-core/references/calendar-mentions";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { dotClass } from "./colors";
import { EventMentionedIn } from "./event-mentioned-in";
import { JoinCallButton } from "./event-panel-fields";
import { ReferenceText } from "./event-text-field";
import { useT } from "@/shared/i18n/use-t";
import { t } from "@/shared/i18n/translate";

type Props = {
  store: RendererStore;
  mention: EventMention | null;
  draft: EventDraft;
  call: MeetingLink | null;
  calendarName: string;
  calendarColor: string | undefined;
  repeatLabel: string | null;
  reminderLabel: string | null;
  linkLabel: string | null;
  sharing: GoogleSharing | null;
};

const RESPONSES: Record<string, string> = {
  get accepted() {
    return t("calendar.going");
  },
  get declined() {
    return t("calendar.notGoing");
  },
  get tentative() {
    return t("calendar.maybe");
  },
  get needsAction() {
    return t("calendar.invited");
  },
};

function dayLabel(day: string, withYear: boolean): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString(formatLocale(), {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(withYear ? { year: "numeric" } : {}),
  });
}

function whenLines(draft: EventDraft): [string, string | null] {
  const withYear = draft.startDay.slice(0, 4) !== String(new Date().getFullYear());
  const start = dayLabel(draft.startDay, withYear);
  if (draft.startDay === draft.endDay) {
    return [start, draft.allDay ? t("calendar.allDay") : `${draft.startTime} – ${draft.endTime}`];
  }
  const end = dayLabel(draft.endDay, withYear);
  if (draft.allDay) return [t("calendar.dateTo", { start }), end];
  return [
    t("calendar.dateTo", { start: `${start}, ${draft.startTime}` }),
    `${end}, ${draft.endTime}`,
  ];
}

function Line({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex gap-2.5 text-[13px] text-foreground">
      <span className="flex h-5 w-4 shrink-0 items-center justify-center text-theme-secondary">
        {icon}
      </span>
      <div className="min-w-0 flex-1 leading-5">{children}</div>
    </div>
  );
}

/**
 * @name EventOverview
 * @description Read view of an event in the calendar panel: when it is, its
 * calendar and the details that are set, with empty fields left out.
 * @example <EventOverview store={store} mention={null} draft={draft} call={null} calendarName="Gezin" calendarColor="blue" repeatLabel={null} reminderLabel={null} linkLabel={null} sharing={null} />
 */
export function EventOverview({
  store,
  mention,
  draft,
  call,
  calendarName,
  calendarColor,
  repeatLabel,
  reminderLabel,
  linkLabel,
  sharing,
}: Props) {
  const t = useT();
  const [first, second] = whenLines(draft);
  const extras = [
    draft.transparency === "free" ? t("calendar.shownAsFree") : null,
    draft.status === "tentative" ? t("calendar.tentative") : null,
  ].filter((value): value is string => value !== null);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-3.5">
      <div className="flex items-start gap-2.5">
        <span className={cn("mt-[7px] size-2.5 shrink-0 rounded-full", dotClass(calendarColor))} />
        <h2 className="m-0 min-w-0 flex-1 text-[17px] leading-6 font-[560] break-words text-foreground">
          {draft.title.trim() ? (
            <ReferenceText store={store} text={draft.title} />
          ) : (
            t("calendar.untitledEvent")
          )}
        </h2>
      </div>
      <div className="flex flex-col gap-2.5">
        <Line icon={<ClockIcon size={13} />}>
          <div>{first}</div>
          {second ? <div className="text-theme-secondary">{second}</div> : null}
          {reminderLabel ? (
            <div className="text-theme-secondary">
              {t("calendar.reminderSummary", { when: reminderLabel.toLowerCase() })}
            </div>
          ) : null}
        </Line>
        {call ? <JoinCallButton call={call} /> : null}
        {repeatLabel ? <Line icon={<RepeatIcon size={13} />}>{repeatLabel}</Line> : null}
        <Line icon={<CalendarIcon size={13} />}>
          {calendarName}
          {extras.length > 0 ? (
            <span className="text-theme-secondary"> · {extras.join(" · ")}</span>
          ) : null}
        </Line>
        {draft.location.trim() ? (
          <Line icon={<MapPinIcon size={13} />}>
            <span className="break-words">{draft.location}</span>
          </Line>
        ) : null}
        {linkLabel ? <Line icon={<LinkIcon size={13} />}>{linkLabel}</Line> : null}
        {draft.description.trim() ? (
          <Line icon={<TextQuoteIcon size={13} />}>
            <p className="m-0 break-words whitespace-pre-wrap">
              <ReferenceText store={store} text={draft.description} />
            </p>
          </Line>
        ) : null}
        {sharing && (sharing.organizer || sharing.attendees.length > 0) ? (
          <Line icon={<UserIcon size={13} />}>
            {sharing.organizer ? (
              <div className="text-theme-secondary">
                {t("calendar.organizedBy")}{" "}
                <span className="text-foreground">
                  {sharing.organizedByMe ? t("calendar.you") : sharing.organizer}
                </span>
              </div>
            ) : null}
            {sharing.attendees.length > 0 ? (
              <ul className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0">
                {sharing.attendees.map((attendee) => (
                  <li key={attendee.email} className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate" title={attendee.email}>
                      {attendee.displayName ?? attendee.email}
                    </span>
                    <span className="shrink-0 text-[11.5px] text-theme-secondary">
                      {RESPONSES[attendee.responseStatus ?? "needsAction"] ?? t("calendar.invited")}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </Line>
        ) : null}
        {mention ? <EventMentionedIn store={store} mention={mention} /> : null}
      </div>
    </div>
  );
}
