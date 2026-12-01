import assert from "node:assert/strict";
import { test } from "vitest";
import { routeHasSidebar } from "@skriuw/renderer-core/route/app-route";
import { FOCUS_GRID_TEMPLATE, panelGridTemplate, panelTracksWith } from "@/shell/panels/layout";

test("notes panels use bounded responsive tracks and collapse independently", () => {
  assert.equal(panelGridTemplate("notes", true, true), "56px 260px minmax(300px, 1fr) 240px");
  assert.equal(panelGridTemplate("notes", false, true), "56px 0px minmax(300px, 1fr) 240px");
  assert.equal(panelGridTemplate("notes", true, false), "56px 260px minmax(300px, 1fr) 0px");
  assert.equal(panelGridTemplate("trash", true, true), "56px 1fr");
});

test("a database shares the sidebar track and drops the metadata track", () => {
  assert.equal(panelGridTemplate("database", true, true, 320), "56px 320px minmax(300px, 1fr)");
  assert.equal(panelGridTemplate("database", false, true, 320), "56px 0px minmax(300px, 1fr)");
  assert.equal(panelGridTemplate("journal", true, true, 320), "56px 1fr");
  assert.ok(routeHasSidebar("notes"));
  assert.ok(!routeHasSidebar("journal"));
  assert.ok(routeHasSidebar("database"));
  assert.ok(!routeHasSidebar("trash"));
});

test("notes panel tracks follow the resized widths", () => {
  assert.equal(panelGridTemplate("notes", true, true, 320), "56px 320px minmax(300px, 1fr) 240px");
  assert.equal(
    panelGridTemplate("notes", true, true, 320, 300),
    "56px 320px minmax(300px, 1fr) 300px",
  );
  assert.equal(
    panelGridTemplate("notes", true, false, 320, 300),
    "56px 320px minmax(300px, 1fr) 0px",
  );
});

test("a dragged panel projects onto the settled tracks without disturbing the other", () => {
  const settled = {
    sidebarOpen: true,
    metadataOpen: true,
    sidebarWidth: 260,
    metadataWidth: 240,
  };
  assert.deepEqual(panelTracksWith(settled, "metadata", 320, false), {
    sidebarOpen: true,
    metadataOpen: true,
    sidebarWidth: 260,
    metadataWidth: 320,
  });
  assert.deepEqual(panelTracksWith(settled, "sidebar", 200, true), {
    sidebarOpen: false,
    metadataOpen: true,
    sidebarWidth: 200,
    metadataWidth: 240,
  });
});

test("focus mode collapses every side track of the notes grid so the change animates", () => {
  const notes = panelGridTemplate("notes", true, true).split(" ");
  const focus = FOCUS_GRID_TEMPLATE.split(" ");
  assert.equal(focus.length, notes.length);
  assert.equal(FOCUS_GRID_TEMPLATE, "0px 0px minmax(300px, 1fr) 0px");
});
