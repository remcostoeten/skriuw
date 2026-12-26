import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { onRoute, type AppCommand } from "@/commands/registry";
import { targetNoteId } from "@/features/notes/target-note";
import { NewNoteIcon } from "@/shared/icons/static";
import { showToast } from "@/shared/ui/toast";
import { savePersonalTemplate } from "./personal";
import { requestTemplatePicker } from "./picker";
import { t } from "@/shared/i18n/translate";

const onNotesRoute = onRoute("notes");

export function templateCommands(store: RendererStore): AppCommand[] {
  return [
    {
      id: "save-note-as-template",
      get label() {
        return t("templates.saveCommand");
      },
      group: "Actions",
      keywords: ["personal", "template", "reuse"],
      enabled: (state, ui) => onNotesRoute(state, ui) && targetNoteId(state) !== null,
      run: () => {
        const id = targetNoteId(store.getState());
        if (!id) return;
        void savePersonalTemplate(store, id)
          .then(() =>
            showToast({
              message: t("templates.saved", { date: "{{date}}" }),
            }),
          )
          .catch((error: unknown) => showToast({ message: String(error) }));
      },
    },
    {
      id: "new-note-from-template",
      get label() {
        return t("templates.newFromTemplateEllipsis");
      },
      group: "Actions",
      keywords: ["create", "template", "daily", "meeting", "scaffold"],
      icon: <NewNoteIcon size={15} />,
      shortcut: "createNoteFromTemplate",
      enabled: onNotesRoute,
      run: () => requestTemplatePicker(null),
    },
  ];
}
