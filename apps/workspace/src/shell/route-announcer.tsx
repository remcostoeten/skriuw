import type { AppRoute } from "@skriuw/renderer-core/route/app-route";

const ROUTE_NAMES: Record<AppRoute, string> = {
  notes: "Notes",
  trash: "Trash",
  tags: "Tags",
  people: "People",
  history: "Version history",
  journal: "Journal",
  calendar: "Calendar",
  tasks: "Tasks",
  database: "Database",
  media: "Media library",
  graph: "Graph",
  "prompt-playground": "Prompt playground",
};

/** Says which view opened, since switching views moves nothing a screen reader follows. */
export function RouteAnnouncer({ route }: { route: AppRoute }) {
  return (
    <p role="status" className="sr-only">
      {ROUTE_NAMES[route]}
    </p>
  );
}
