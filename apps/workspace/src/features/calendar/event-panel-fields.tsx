import { useEffect, useMemo, useState } from "react";
import type { CalendarEventLink } from "@skriuw/renderer-core/contracts/workspace";
import {
  sharingOf,
  withGuest,
  type GoogleSharing,
} from "@skriuw/renderer-core/calendar/google-sharing";
import type { GoogleVisibility } from "@skriuw/renderer-core/calendar/google-writes";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { googleCalendarEvent } from "@/platform/runtime/commands";
import { CloseIcon } from "@/shared/icons/static";
import { cn } from "@/shared/styling/class-names";
import { Select } from "@/shared/ui/select";

const field =
  "h-8 w-full min-w-0 rounded-md border border-border bg-transparent px-2 text-[13px] text-foreground outline-none focus-visible:border-foreground/50";

const VISIBILITY_OPTIONS: { value: GoogleVisibility; label: string }[] = [
  { value: "default", label: "Calendar default" },
  { value: "public", label: "Public" },
  { value: "private", label: "Private" },
];

const RESPONSES: Record<string, string> = {
  accepted: "Going",
  declined: "Not going",
  tentative: "Maybe",
  needsAction: "Invited",
};

type SharingState = {
  shown: GoogleSharing | null;
  changed: boolean;
  error: string | null;
  update: (next: GoogleSharing) => void;
  reset: () => void;
};

/**
 * @name useGoogleSharing
 * @description Reads the organizer, guests and visibility of a Google event
 * live when the panel opens, and holds the edits until the panel saves.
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
        if (live) setError(`Guests could not load: ${String(failure)}`);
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
  const [guest, setGuest] = useState("");
  const { shown } = sharing;
  if (sharing.error) {
    return <p className="m-0 text-[12px] text-theme-secondary">{sharing.error}</p>;
  }
  if (shown === null) {
    return <p className="m-0 text-[12px] text-theme-secondary">Loading guests…</p>;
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
          Organized by{" "}
          <span className="text-foreground">
            {current.organizedByMe ? "you" : current.organizer}
          </span>
        </p>
      ) : null}
      <label className="flex flex-col gap-1 text-[11.5px] text-theme-secondary">
        Visible to
        <Select
          label="Visible to"
          value={current.visibility === "confidential" ? "private" : current.visibility}
          options={VISIBILITY_OPTIONS}
          onChange={(visibility) => sharing.update({ ...current, visibility })}
          triggerClassName="w-full"
        />
      </label>
      <div className="flex flex-col gap-1 text-[11.5px] text-theme-secondary">
        Guests
        {current.attendees.length === 0 ? (
          <span className="text-[12.5px]">No guests</span>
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
                    <span className="text-theme-secondary"> · organizer</span>
                  ) : null}
                </span>
                <span className="shrink-0 text-[11.5px] text-theme-secondary">
                  {RESPONSES[attendee.responseStatus ?? "needsAction"] ?? "Invited"}
                </span>
                {canInvite && !attendee.organizer ? (
                  <button
                    type="button"
                    aria-label={`Remove ${attendee.email}`}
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
            aria-label="Add a guest"
            type="email"
            placeholder="Add a guest by email"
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
        <p className="m-0 text-[11.5px] text-theme-secondary">
          Saving emails the guests about the change.
        </p>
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
  const options = useMemo(() => {
    const state = store.getState();
    const notes = state.noteIds.map((id) => ({
      value: `note:${id}`,
      label: state.metadata.get(id)?.title || state.nodes.get(id)?.title || "Untitled",
      group: "Notes",
    }));
    const tasks = [...state.tasks.values()].map((task) => ({
      value: `task:${task.id}`,
      label: task.title || "Untitled task",
      group: "Tasks",
    }));
    return [{ value: "none", label: "Nothing" }, ...notes, ...tasks];
  }, [store]);
  const value = linkValue(link);
  const shown = options.some((option) => option.value === value)
    ? options
    : [...options, { value, label: "Missing item" }];
  return (
    <label className="flex flex-col gap-1 text-[11.5px] text-theme-secondary">
      Linked to
      <Select
        label="Linked to"
        value={value}
        options={shown}
        onChange={(next) => onChange(linkOf(next))}
        triggerClassName="w-full"
      />
    </label>
  );
}
