import assert from "node:assert/strict";
import { test } from "vitest";
import { discoverColumns } from "@skriuw/renderer-core/database/columns";
import { createDatabaseRowsSelector } from "@skriuw/renderer-core/database/rows";
import {
  buildSuggestRequest,
  parseSuggestions,
  planSuggestion,
  suggestableColumns,
} from "@/features/ai/suggest/properties";
import { createHarness } from "../../agents/harness";

async function board() {
  const harness = createHarness();
  const created = await harness.ok("create_database", {
    title: "Roadmap",
    columns: [
      { name: "Status", type: "select", options: ["Backlog", "Done"] },
      { name: "Points", type: "number" },
    ],
    rows: [{ title: "Login page", cells: { Status: "Backlog" } }],
  });
  const state = harness.store.getState();
  const rows = createDatabaseRowsSelector(created.folderId, false)(state);
  const columns = suggestableColumns(discoverColumns(rows, false));
  const built = buildSuggestRequest(state, rows, columns);
  assert.ok(built.ok);
  return { harness, rows, columns, request: built.request };
}

test("the request names each chosen note with its current values", async () => {
  const { request } = await board();
  assert.match(request.payload, /Status \(select\), options: Backlog \| Done/);
  assert.match(request.payload, /\[1\] Login page\nCurrent: Status=Backlog, Points=empty/);
});

test("a locked note is never part of the request", async () => {
  const { harness, rows, columns } = await board();
  const built = buildSuggestRequest(
    harness.store.getState(),
    rows.map((row) => ({ ...row, locked: true })),
    columns,
  );
  assert.equal(built.ok, false);
});

test("only existing options are proposed, and unchanged values are dropped", async () => {
  const { harness, request } = await board();
  const parsed = parseSuggestions(
    JSON.stringify({
      suggestions: [
        { note: 1, property: "Status", value: "done" },
        { note: 1, property: "Points", value: 3 },
        { note: 1, property: "Status", value: "Shipped" },
        { note: 9, property: "Points", value: 1 },
      ],
    }),
    request,
    harness.store.getState(),
  );
  assert.ok(parsed.ok);
  assert.deepEqual(
    parsed.suggestions.map((suggestion) => [suggestion.current, suggestion.proposed]),
    [
      ["Backlog", "Done"],
      ["", "3"],
    ],
  );
  assert.equal(parsed.skipped, 2);
});

test("a suggestion is refused once the value it was based on changed", async () => {
  const { harness, request } = await board();
  const parsed = parseSuggestions(
    JSON.stringify({ suggestions: [{ note: 1, property: "Status", value: "Done" }] }),
    request,
    harness.store.getState(),
  );
  assert.ok(parsed.ok);
  const [suggestion] = parsed.suggestions;
  assert.ok(suggestion);
  await harness.ok("set_properties", {
    noteId: suggestion.noteId,
    properties: { Status: "Done" },
  });
  const write = planSuggestion(harness.store.getState(), suggestion, 9, (kind) => `${kind}_x`);
  assert.equal(write.status, "refused");
});
