import { useCallback } from "react";
import { useChrome } from "./chrome";
import { restoreNode, trashNode } from "./tree-actions";
import { useWorkspace } from "./workspace-provider";

/**
 * @name useTrashNode
 * @description Moves a node to the trash and offers the undo in a toast.
 *
 * @example
 * const trash = useTrashNode();
 * trash(noteId);
 */
export function useTrashNode(): (id: string) => void {
  const chrome = useChrome();
  const session = useWorkspace();
  return useCallback(
    (id) => {
      trashNode(session, id)
        .then((trashed) => {
          chrome.showToast({
            message: `Deleted ${trashed.title}`,
            action: {
              label: "Undo",
              run: () => {
                restoreNode(session, trashed).catch(session.reportFailure);
              },
            },
          });
        })
        .catch(session.reportFailure);
    },
    [chrome, session],
  );
}
