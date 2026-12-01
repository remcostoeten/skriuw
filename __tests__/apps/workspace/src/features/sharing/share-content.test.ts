import { describe, expect, it } from "vitest";
import { shareableNote } from "@/features/sharing/share-content";
import { sharingStore } from "./fixtures";

describe("shareableNote", () => {
  it("publishes the note title and Markdown", () => {
    expect(shareableNote(sharingStore().getState(), "open")).toEqual({
      ok: true,
      title: "open title",
      markdown: "open body",
      images: [],
    });
  });

  it("refuses locked notes even while they are unlocked", () => {
    const state = sharingStore().getState();
    expect(shareableNote(state, "locked")).toMatchObject({ ok: false });
    expect(shareableNote(state, "sealed")).toMatchObject({ ok: false });
  });

  it("refuses a note that does not exist", () => {
    expect(shareableNote(sharingStore().getState(), "missing")).toMatchObject({ ok: false });
  });

  it("carries no day or event id in a public link", () => {
    const store = sharingStore();
    const mentions = [
      { kind: "day", id: "2026-11-30", label: "Monday" },
      { kind: "event", id: "secret-event", label: "Dentist" },
      { kind: "event", id: "secret-event", label: "" },
    ];
    store.applyOperations([
      {
        type: "save_document",
        noteId: "open",
        documentJson: {
          type: "doc",
          content: mentions.map((attrs) => ({
            type: "paragraph",
            content: [{ type: "mention_ref", attrs }],
          })),
        },
        markdown: "stored",
        wordCount: 1,
        expectedRevision: 1,
        at: 2,
      },
    ]);
    expect(shareableNote(store.getState(), "open")).toMatchObject({
      markdown: "Monday\n\nDentist\n\nEvent",
    });
  });
});
