import { useMemo } from "react";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { cn } from "@/shared/styling/class-names";
import { spaceMark } from "./operations";

type Props = {
  store: RendererStore;
  spaceId: string;
  className?: string;
};

export function SpaceTile({ store, spaceId, className }: Props) {
  const selectMark = useMemo(() => (state: RendererState) => spaceMark(state, spaceId), [spaceId]);
  const mark = useRendererSelector(store, selectMark);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-[18px] shrink-0 place-items-center rounded-[5px] bg-foreground/[0.14] text-[10px] leading-none font-semibold tracking-[-0.02em] text-foreground/80",
        className,
      )}
    >
      {mark}
    </span>
  );
}
