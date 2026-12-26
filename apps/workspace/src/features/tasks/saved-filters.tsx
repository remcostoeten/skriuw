import { savedTaskFilters, setTaskFilterSaved } from "@/features/search/saved-searches";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { cn } from "@skriuw/shared/helpers/cn";
import { showToast } from "@/shared/ui/toast";

type Props = {
  store: RendererStore;
  query: string;
  onApply: (query: string) => void;
};

function selectStored(state: RendererState) {
  return state.settings.savedTaskFilters;
}

const chip =
  "inline-flex cursor-pointer items-center rounded-md border-0 bg-transparent px-1.5 py-1 text-[11.5px] text-theme-secondary hover:bg-theme-hover hover:text-foreground";

export function SavedTaskFilters({ store, query, onApply }: Props) {
  useRendererSelector(store, selectStored);
  const filters = savedTaskFilters(store.getState().settings);
  const current = query.trim();

  function change(filter: string, saved: boolean) {
    setTaskFilterSaved(store, filter, saved).catch((error: unknown) =>
      showToast({ message: error instanceof Error ? error.message : String(error) }),
    );
  }

  if (filters.length === 0 && current === "") return null;
  return (
    <ul className="m-0 flex list-none flex-wrap items-center gap-1 p-0" aria-label="Saved filters">
      {filters.map((filter) => (
        <li key={filter} className="inline-flex items-center">
          <button
            type="button"
            className={cn(chip, filter === current && "bg-theme-active text-foreground")}
            aria-pressed={filter === current}
            onClick={() => onApply(filter === current ? "" : filter)}
          >
            {filter}
          </button>
          <button
            type="button"
            className={chip}
            aria-label={`Remove saved filter ${filter}`}
            onClick={() => change(filter, false)}
          >
            ✕
          </button>
        </li>
      ))}
      {current !== "" && !filters.includes(current) && (
        <li>
          <button type="button" className={chip} onClick={() => change(current, true)}>
            Save filter
          </button>
        </li>
      )}
    </ul>
  );
}
