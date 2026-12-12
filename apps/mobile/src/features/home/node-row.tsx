import { router, type Href } from "expo-router";
import { memo, useMemo } from "react";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import { formatCount } from "../../shell/format";
import { folderHref } from "../../shell/navigation";
import { openNote } from "../../shell/open-note";
import { useWorkspace, useWorkspaceSelector } from "../../shell/workspace-provider";
import { nodeSummariesEqual, nodeSummarySelector, updatedLabel } from "./home-model";
import { ListRow } from "./list-row";

type Props = {
  id: string;
  from: string;
  today: DateKey;
  first: boolean;
  last: boolean;
};

export const NodeRow = memo(function NodeRow({ id, from, today, first, last }: Props) {
  const session = useWorkspace();
  const select = useMemo(() => nodeSummarySelector(id), [id]);
  const node = useWorkspaceSelector(select, nodeSummariesEqual);
  if (node === null) return null;
  if (node.kind === "folder") {
    return (
      <ListRow
        icon="folder"
        title={node.title}
        trailing={formatCount(node.childCount)}
        first={first}
        last={last}
        opensList
        onPress={() => router.replace(folderHref(id) as Href)}
      />
    );
  }
  return (
    <ListRow
      icon={node.locked ? "lock" : undefined}
      title={node.title}
      detail={node.locked ? "Locked" : node.excerpt}
      trailing={updatedLabel(node.updatedAt, today)}
      first={first}
      last={last}
      onPress={() => openNote(session.store, id, from)}
    />
  );
});
