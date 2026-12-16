import assert from "node:assert/strict";
import { test } from "vitest";
import type { MediaLibraryEntry, MediaUsage } from "@/features/media/media-library-model";
import {
  JOURNAL_GROUP_ID,
  filterMedia,
  groupMediaByNote,
  hashRange,
  isDeletableMedia,
  mediaFacts,
  mediaRatio,
  partitionUploads,
} from "@/features/media/views/model";

function usage(
  noteId: string,
  placement: MediaUsage["placement"] = "inline",
  surface: MediaUsage["surface"] = "note",
): MediaUsage {
  return { noteId, title: noteId, count: 1, placement, surface };
}

function entry(contentHash: string, usages: MediaUsage[] = []): MediaLibraryEntry {
  return {
    contentHash,
    name: "",
    alt: "",
    folder: "",
    mimeType: "image/png",
    byteSize: 2048,
    modifiedAt: 0,
    createdAt: null,
    width: 800,
    height: 400,
    usages,
    missingBlob: false,
  };
}

function hashes(entries: readonly MediaLibraryEntry[]): string[] {
  return entries.map((item) => item.contentHash);
}

test("filters match placement, surface and unused files", () => {
  const entries = [
    entry("inline", [usage("a")]),
    entry("cover", [usage("a", "cover")]),
    entry("journal", [usage("j", "inline", "journal")]),
    entry("unused"),
  ];
  assert.deepEqual(hashes(filterMedia(entries, "all")), hashes(entries));
  assert.deepEqual(hashes(filterMedia(entries, "inline")), ["inline", "journal"]);
  assert.deepEqual(hashes(filterMedia(entries, "cover")), ["cover"]);
  assert.deepEqual(hashes(filterMedia(entries, "journal")), ["journal"]);
  assert.deepEqual(hashes(filterMedia(entries, "unused")), ["unused"]);
});

test("a note's cover leads its group and is listed once when it is also inline", () => {
  const groups = groupMediaByNote([
    entry("first", [usage("a")]),
    entry("cover", [usage("a", "inline"), usage("a", "cover")]),
  ]);
  assert.deepEqual(
    groups.map((group) => hashes(group.entries)),
    [["cover", "first"]],
  );
});

test("journal days share a group and a shared file joins every note that uses it", () => {
  const groups = groupMediaByNote([
    entry("shared", [usage("a"), usage("b")]),
    entry("monday", [usage("mon", "inline", "journal")]),
    entry("tuesday", [usage("tue", "cover", "journal")]),
    entry("unused"),
  ]);
  assert.deepEqual(
    groups.map((group) => [group.id, hashes(group.entries)]),
    [
      ["note:a", ["shared"]],
      ["note:b", ["shared"]],
      [JOURNAL_GROUP_ID, ["monday", "tuesday"]],
    ],
  );
});

test("a note whose id is the journal group's name keeps its own group", () => {
  const groups = groupMediaByNote([
    entry("note", [usage("journal")]),
    entry("day", [usage("day", "inline", "journal")]),
  ]);
  assert.equal(groups.length, 2);
});

test("only unused files that are still on disk can be deleted", () => {
  assert.equal(isDeletableMedia(entry("unused")), true);
  assert.equal(isDeletableMedia(entry("used", [usage("a")])), false);
  assert.equal(isDeletableMedia({ ...entry("gone"), missingBlob: true }), false);
});

test("ratios use stored dimensions, then the measured ratio, within limits", () => {
  assert.equal(mediaRatio(entry("wide"), 1), 2);
  assert.equal(mediaRatio({ width: null, height: null }, 1.5), 1.5);
  assert.equal(mediaRatio({ width: null, height: null }), 4 / 3);
  assert.equal(mediaRatio({ width: 0, height: 0 }), 4 / 3);
  assert.equal(mediaRatio({ width: 9000, height: 100 }), 3);
  assert.equal(mediaRatio({ width: 100, height: 9000 }), 0.5);
});

test("facts leave out unknown dimensions and report a missing file", () => {
  assert.equal(mediaFacts(entry("known")), "PNG, 800 × 400, 2.0 KB");
  assert.equal(
    mediaFacts({ ...entry("gone"), width: null, height: null, missingBlob: true }),
    "PNG, 2.0 KB, file missing",
  );
});

test("a range runs both ways and falls back to the target without an anchor", () => {
  const entries = ["a", "b", "c", "d"].map((hash) => entry(hash));
  assert.deepEqual(hashRange(entries, "b", "d"), ["b", "c", "d"]);
  assert.deepEqual(hashRange(entries, "d", "b"), ["b", "c", "d"]);
  assert.deepEqual(hashRange(entries, null, "c"), ["c"]);
  assert.deepEqual(hashRange(entries, "gone", "c"), ["c"]);
});

test("a batch keeps its success count and the first failure", async () => {
  const results = await Promise.allSettled([
    Promise.resolve(),
    Promise.reject(new Error("still used")),
    Promise.reject(new Error("second")),
  ]);
  assert.deepEqual(partitionUploads(results), { stored: 1, firstError: "Error: still used" });
});
