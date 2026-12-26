import { t } from "@/shared/i18n/translate";
import type { AppRoute } from "@skriuw/renderer-core/route/app-route";

const ROUTE_NAMES: Record<AppRoute, string> = {
  get notes() {
    return t("navigation.notes");
  },
  get trash() {
    return t("navigation.trash");
  },
  get tags() {
    return t("navigation.tags");
  },
  get people() {
    return t("navigation.people");
  },
  get history() {
    return t("navigation.versionHistory");
  },
  get journal() {
    return t("navigation.journal");
  },
  get calendar() {
    return t("navigation.calendar");
  },
  get tasks() {
    return t("navigation.tasks");
  },
  get database() {
    return t("navigation.database");
  },
  get media() {
    return t("navigation.mediaLibrary");
  },
  get graph() {
    return t("navigation.graph");
  },
  get "prompt-playground"() {
    return t("navigation.promptPlayground");
  },
};

/** Says which view opened, since switching views moves nothing a screen reader follows. */
export function RouteAnnouncer({ route }: { route: AppRoute }) {
  return (
    <p role="status" className="sr-only">
      {ROUTE_NAMES[route]}
    </p>
  );
}
