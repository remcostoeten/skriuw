import type { AppRoute } from "@skriuw/renderer-core/route/app-route";
import type { AppCommand } from "@/commands/registry";
import { CircleIcon, WaypointsIcon } from "@/shared/icons/static";
import { requestEntityCreate } from "./shell";
import { t } from "@/shared/i18n/translate";

export function referenceCommands(navigate: (route: AppRoute) => void): AppCommand[] {
  return [
    {
      id: "new-tag",
      get label() {
        return t("references.newTagCommand");
      },
      group: "Actions",
      keywords: ["create", "tag", "label"],
      icon: <WaypointsIcon size={15} />,
      shortcut: "createTag",
      run: () => {
        navigate("tags");
        requestEntityCreate("tag");
      },
    },
    {
      id: "open-graph-view",
      get label() {
        return t("references.openGraphView");
      },
      group: "Actions",
      keywords: ["graph", "links", "network", "map", "relationships"],
      icon: <WaypointsIcon size={15} />,
      run: () => navigate("graph"),
    },
    {
      id: "new-person",
      get label() {
        return t("references.newPersonCommand");
      },
      group: "Actions",
      keywords: ["create", "person", "people", "mention"],
      icon: <CircleIcon size={15} />,
      shortcut: "createPerson",
      run: () => {
        navigate("people");
        requestEntityCreate("person");
      },
    },
  ];
}
