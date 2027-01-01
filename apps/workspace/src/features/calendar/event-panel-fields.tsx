import { useEffect, useMemo, useState } from "react";
import type { CalendarEventLink } from "@skriuw/renderer-core/contracts/workspace";
import {
  sharingOf,
  withGuest,
  type GoogleSharing,
} from "@skriuw/renderer-core/calendar/google-sharing";
import type { GoogleVisibility } from "@skriuw/renderer-core/calendar/google-writes";
import type { MeetingLink, MeetingProvider } from "@skriuw/renderer-core/calendar/meeting-link";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { googleCalendarEvent } from "@/platform/runtime/commands";
import { openExternalUrl } from "@/platform/runtime/external-links";
import { CloseIcon, VideoIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { Button } from "@/shared/ui/button";
import { Select } from "@/shared/ui/select";
import { showToast } from "@/shared/ui/toast";
import { useT } from "@/shared/i18n/use-t";
import { t } from "@/shared/i18n/translate";

const field =
  "h-8 w-full min-w-0 rounded-md border border-border bg-transparent px-2 text-[13px] text-foreground outline-none focus-visible:border-foreground/50";

const VISIBILITY_OPTIONS: { value: GoogleVisibility; label: string }[] = [
  {
    value: "default",
    get label() {
      return t("calendar.reminderDefault");
    },
  },
  {
    value: "public",
    get label() {
      return t("calendar.visibilityPublic");
    },
  },
  {
    value: "private",
    get label() {
      return t("calendar.visibilityPrivate");
    },
  },
];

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

const JOIN_LABELS = {
  teams: "calendar.joinTeams",
  meet: "calendar.joinMeet",
  zoom: "calendar.joinZoom",
  webex: "calendar.joinWebex",
} as const satisfies Record<MeetingProvider, string>;

/**
 * @name JoinCallButton
 * @description Opens an event's video call in the system browser.
 * @example <JoinCallButton call={{ url: "https://meet.google.com/abc-defg-hij", provider: "meet" }} />
 */
export function JoinCallButton({ call }: { call: MeetingLink }) {
  const t = useT();
  return (
    <Button
      variant="primary"
      className="min-h-8 w-full text-[12.5px] pointer-coarse:min-h-10"
      onClick={() => {
        openExternalUrl(call.url).catch(() => showToast({ message: t("calendar.joinFailed") }));
      }}
    >
      <VideoIcon size={14} />
      {t(JOIN_LABELS[call.provider])}
    </Button>
  );
}

type SharingState = {
  shown: GoogleSharing | null;
  changed: boolean;
  error: string | null;
  update: (next: GoogleSharing) => void;
  reset: () => void;
};

/**
 * @name useGoogleSharing
 * @description Reads the organizer, guests, visibility and call of a Google
 * event live when the panel opens, and holds the edits until the panel saves.
 * @example const sharing = useGoogleSharing(google ? eventId : null)
 */
export function useGoogleSharing(eventId: string | null): SharingState {
  const [loaded, setLoaded] = useState<GoogleSharing | null>(null);
  const [edited, setEdited] = useState<GoogleSharing | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setLoaded(null);
    setEdited(null);
    setError(null);
    if (eventId === null) return;
    let live = true;
    googleCalendarEvent(eventId).then(
      (raw) => {
        if (live) setLoaded(sharingOf(raw));
      },
      (failure: unknown) => {
        if (live) setError(t("calendar.guestsFailed", { reason: String(failure) }));
      },
    );
    return () => {
      live = false;
    };
  }, [eventId]);
  return {
    shown: edited ?? loaded,
    changed: edited !== null && JSON.stringify(edited) !== JSON.stringify(loaded),
    error,
    update: setEdited,
    reset: () => setEdited(null),
  };
}

export function GoogleSharingFields({ sharing }: { sharing: SharingState }) {
  const t = useT();
  const [guest, setGuest] = useState("");
  const { shown } = sharing;
  if (sharing.error) {
    return <p className="m-0 text-[12px] text-theme-secondary">{sharing.error}</p>;
  }
  if (shown === null) {
    return <p className="m-0 text-[12px] text-theme-secondary">{t("calendar.loadingGuests")}</p>;
  }
  const current = shown;
  const canInvite = current.organizedByMe;

  function addGuest(): void {
    const next = withGuest(current.attendees, guest);
    if (next.length === current.attendees.length) return;
    sharing.update({ ...current, attendees: next });
    setGuest("");
  }

  return (
    <>
      {current.organizer ? (
        <p className="m-0 text-[12px] text-theme-secondary">
          {t("calendar.organizedBy")}{" "}
          <span className="text-foreground">
            {current.organizedByMe ? t("calendar.you") : current.organizer}
          </span>
        </p>
      ) : null}
      <label className="flex flex-col gap-1 text-[11.5px] text-theme-secondary">
        {t("calendar.visibleTo")}
        <Select
          label={t("calendar.visibleTo")}
          value={current.visibility === "confidential" ? "private" : current.visibility}
          options={VISIBILITY_OPTIONS}
          onChange={(visibility) => sharing.update({ ...current, visibility })}
          triggerClassName="w-full"
        />
      </label>
      <div className="flex flex-col gap-1 text-[11.5px] text-theme-secondary">
        {t("calendar.guests")}
        {current.attendees.length === 0 ? (
          <span className="text-[12.5px]">{t("calendar.noGuests")}</span>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {current.attendees.map((attendee) => (
              <li
                key={attendee.email}
                className="flex min-h-7 items-center gap-2 text-[12.5px] text-foreground"
              >
                <span className="min-w-0 flex-1 truncate" title={attendee.email}>
                  {attendee.displayName ?? attendee.email}
                  {attendee.organizer ? (
                    <span className="text-theme-secondary"> · {t("calendar.organizer")}</span>
                  ) : null}
                </span>
                <span className="shrink-0 text-[11.5px] text-theme-secondary">
                  {RESPONSES[attendee.responseStatus ?? "needsAction"] ?? t("calendar.invited")}
                </span>
                {canInvite && !attendee.organizer ? (
                  <button
                    type="button"
                    aria-label={t("calendar.removeGuest", { email: attendee.email })}
                    onClick={() =>
                      sharing.update({
                        ...current,
                        attendees: current.attendees.filter(
                          (item) => item.email !== attendee.email,
                        ),
                      })
                    }
                    className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-theme-secondary hover:bg-theme-hover hover:text-foreground pointer-coarse:size-9"
                  >
                    <CloseIcon className="size-3" />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canInvite ? (
          <input
            aria-label={t("calendar.addGuest")}
            type="email"
            placeholder={t("calendar.addGuestByEmail")}
            value={guest}
            onChange={(event) => setGuest(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.metaKey || event.ctrlKey) return;
              event.preventDefault();
              event.stopPropagation();
              addGuest();
            }}
            onBlur={addGuest}
            className={cn(field, "pointer-coarse:h-10")}
          />
        ) : null}
      </div>
      {sharing.changed && current.attendees.length > 0 ? (
        <p className="m-0 text-[11.5px] text-theme-secondary">{t("calendar.emailsGuests")}</p>
      ) : null}
    </>
  );
}

function linkValue(link: CalendarEventLink | undefined): string {
  if (link?.noteId) return `note:${link.noteId}`;
  if (link?.taskId) return `task:${link.taskId}`;
  return "none";
}

function linkOf(value: string): CalendarEventLink {
  if (value.startsWith("note:")) return { noteId: value.slice(5), taskId: null };
  if (value.startsWith("task:")) return { noteId: null, taskId: value.slice(5) };
  return { noteId: null, taskId: null };
}

export function LinkField({
  store,
  link,
  onChange,
}: {
  store: RendererStore;
  link: CalendarEventLink | undefined;
  onChange: (link: CalendarEventLink) => void;
}) {
  const t = useT();
  const options = useMemo(() => {
    const state = store.getState();
    const notes = state.noteIds.map((id) => ({
      value: `note:${id}`,
      label: state.metadata.get(id)?.title || state.nodes.get(id)?.title || t("calendar.untitled"),
      group: t("calendar.notesGroup"),
    }));
    const tasks = [...state.tasks.values()].map((task) => ({
      value: `task:${task.id}`,
      label: task.title || t("calendar.untitledTask"),
      group: t("calendar.tasksGroup"),
    }));
    return [{ value: "none", label: t("calendar.nothing") }, ...notes, ...tasks];
  }, [store, t]);
  const value = linkValue(link);
  const shown = options.some((option) => option.value === value)
    ? options
    : [...options, { value, label: t("calendar.missingItem") }];
  return (
    <label className="flex flex-col gap-1 text-[11.5px] text-theme-secondary">
      {t("calendar.linkedTo")}
      <Select
        label={t("calendar.linkedTo")}
        value={value}
        options={shown}
        onChange={(next) => onChange(linkOf(next))}
        triggerClassName="w-full"
      />
    </label>
  );
}
