import { ChevronRightIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { useT } from "@/shared/i18n/use-t";

/**
 * The single type scale for every small uppercase label that names a group of
 * content — panel section headers, menu group labels, list group headers, and
 * labels sitting above a value. Compose it with the container's own spacing
 * rather than restating the size, weight, tracking, or colour.
 */
export const sectionLabelClass =
  "text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground";

/**
 * The clickable row of a collapsible section header. Pair it with
 * `SectionChevron` and `SectionLabel`; add `sticky top-0 z-[1] bg-background`
 * at the call site when the header pins to a scrolling container.
 */
export const sectionHeaderClass =
  "flex h-6 w-full cursor-pointer items-center gap-1.5 px-4 text-left";

type SectionLabelProps = {
  /** Section name. */
  title: string;
  /** Item count shown after the title; omitted when undefined. */
  count?: number;
  /** Overrides the weight and ink where the label must stay below nearby content. */
  className?: string;
};

/**
 * The label half of a section header: title plus an optional `(n)` badge.
 * Carries full ink and more weight than the rows below it, so the header
 * reads as structure without extra height or uppercase.
 */
export function SectionLabel({ title, count, className }: SectionLabelProps) {
  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground",
        className,
      )}
    >
      <span className="truncate">{title}</span>
      {count !== undefined && (
        <span className="font-normal tabular-nums text-muted-foreground/70">({count})</span>
      )}
    </span>
  );
}

type SectionToggleProps = {
  /** Section name. */
  title: string;
  /** Whether the section is expanded; drives the chevron and `aria-expanded`. */
  open: boolean;
  /** Called when the header is clicked or activated by keyboard. */
  onToggle: () => void;
  /** Id placed on the toggle button. */
  id?: string;
  /** Applied only when open, e.g. the surface background behind the floating chevron. */
  className?: string;
};

/**
 * The disclosure control for a section whose header disappears while open.
 * Closed it renders the quiet `› Title` row; open it floats a hover-revealed
 * collapse chevron in the section's top-right corner, taking no layout space.
 * The parent section must carry `group relative`; pass the surface's own
 * background (e.g. `bg-sidebar/90`) via `className` when it isn't
 * `bg-background`.
 */
export function SectionToggle({ title, open, onToggle, id, className }: SectionToggleProps) {
  const t = useT();
  return (
    <button
      type="button"
      id={id}
      onClick={onToggle}
      aria-expanded={open}
      aria-label={open ? t("shared.collapseSection", { title }) : undefined}
      className={cn(
        open
          ? "absolute right-1.5 top-1.5 z-[1] flex cursor-pointer items-center rounded-[var(--radius)] bg-background/90 p-1 opacity-0 transition-opacity duration-150 focus-visible:opacity-100 group-hover:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100 pointer-coarse:size-11 pointer-coarse:justify-center pointer-coarse:right-0 pointer-coarse:top-0"
          : sectionHeaderClass,
        open && className,
      )}
    >
      <SectionChevron open={open} />
      {!open && <SectionLabel title={title} />}
    </button>
  );
}

type SectionChevronProps = {
  open: boolean;
  size?: number;
};

/**
 * The leading disclosure chevron for a collapsible section: points right when
 * closed, rotates down when open.
 */
export function SectionChevron({ open, size = 10 }: SectionChevronProps) {
  return (
    <ChevronRightIcon
      size={size}
      className={cn(
        "shrink-0 text-muted-foreground/50 transition-transform duration-150 motion-reduce:transition-none",
        open && "rotate-90",
      )}
    />
  );
}
