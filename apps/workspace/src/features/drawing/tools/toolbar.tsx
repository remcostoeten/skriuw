import { useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { Tooltip } from "@skriuw/shared/ui/tooltip";
import {
  CheckIcon,
  CircleIcon,
  DiagonalLineIcon,
  EraserIcon,
  HighlighterIcon,
  PaintBucketIcon,
  PencilIcon,
  PointerIcon,
  SquareIcon,
} from "@/shared/icons/static";
import type { DrawingShortcutId } from "@/features/drawing/shortcut-ids";
import {
  DRAWING_INKS,
  brushWidth,
  inkLabel,
  isInkingTool,
  isShapeTool,
  resolveInk,
  type DrawingBrush,
  type DrawingToolId,
} from "./brush";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";

type ToolEntry = {
  tool: DrawingToolId;
  label: string;
  shortcutId: DrawingShortcutId;
  icon: typeof PencilIcon;
};

const TOOLS: readonly ToolEntry[] = [
  {
    tool: "pen",
    get label() {
      return t("drawing.toolPen");
    },
    shortcutId: "drawPen",
    icon: PencilIcon,
  },
  {
    tool: "highlighter",
    get label() {
      return t("drawing.toolHighlighter");
    },
    shortcutId: "drawHighlighter",
    icon: HighlighterIcon,
  },
  {
    tool: "line",
    get label() {
      return t("drawing.toolLine");
    },
    shortcutId: "drawLine",
    icon: DiagonalLineIcon,
  },
  {
    tool: "rect",
    get label() {
      return t("drawing.toolRectangle");
    },
    shortcutId: "drawRectangle",
    icon: SquareIcon,
  },
  {
    tool: "ellipse",
    get label() {
      return t("drawing.toolEllipse");
    },
    shortcutId: "drawEllipse",
    icon: CircleIcon,
  },
  {
    tool: "eraser",
    get label() {
      return t("drawing.toolEraser");
    },
    shortcutId: "drawEraser",
    icon: EraserIcon,
  },
  {
    tool: "select",
    get label() {
      return t("drawing.toolSelect");
    },
    shortcutId: "drawSelect",
    icon: PointerIcon,
  },
];

const ITEM_CLASS =
  "drawing-toolbar-item flex size-7 items-center justify-center rounded-md text-muted-foreground transition-[background-color,color] duration-120 ease-[ease] aria-pressed:bg-[hsl(var(--foreground)/0.12)] aria-pressed:text-foreground aria-checked:bg-[hsl(var(--foreground)/0.12)] aria-checked:text-foreground disabled:cursor-default disabled:opacity-40 [@media(hover:hover)_and_(pointer:fine)]:enabled:hover:bg-[hsl(var(--foreground)/0.08)] [@media(hover:hover)_and_(pointer:fine)]:enabled:hover:text-foreground";

const SWATCH_CLASS =
  "drawing-swatch pointer-events-none size-3.5 rounded-full shadow-[inset_0_0_0_1px_hsl(var(--scrim)/0.2)] data-[selected=true]:shadow-[inset_0_0_0_2px_hsl(var(--foreground)/0.7)]";

export type DrawingHints = Partial<Record<DrawingShortcutId, string | undefined>>;

type Props = {
  brush: DrawingBrush;
  dark: boolean;
  hints: DrawingHints;
  onSelectTool: (tool: DrawingToolId) => void;
  onSelectInk: (colorId: string) => void;
  onToggleFill: () => void;
  onPickCustomInk: () => void;
  onDone: () => void;
};

/**
 * The only chrome annotate mode adds. Roving tabindex keeps the whole strip one
 * tab stop, and `shift+arrow` mirrors the arrow keys so the 60%-keyboard layout
 * reaches every control without Home or End.
 */
export function DrawingToolbar({
  brush,
  dark,
  hints,
  onSelectTool,
  onSelectInk,
  onToggleFill,
  onPickCustomInk,
  onDone,
}: Props) {
  const t = useT();
  const [rovingIndex, setRovingIndex] = useState(0);
  const stripRef = useRef<HTMLDivElement>(null);
  const inkable = isInkingTool(brush.tool);
  const fillable = isShapeTool(brush.tool) && brush.tool !== "line";
  let itemIndex = -1;

  function itemProps() {
    itemIndex += 1;
    const index = itemIndex;
    return {
      "data-toolbar-item": "",
      tabIndex: index === rovingIndex ? 0 : -1,
      onFocus: () => setRovingIndex(index),
    } as const;
  }

  function moveRovingFocus(event: KeyboardEvent<HTMLDivElement>) {
    const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
    const backward = event.key === "ArrowLeft" || event.key === "ArrowUp";
    const first = event.key === "Home";
    const last = event.key === "End";
    if (!forward && !backward && !first && !last) return;
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-toolbar-item]"),
    ).filter((item) => !item.disabled);
    if (items.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const current = items.findIndex((item) => item === document.activeElement);
    const from = current === -1 ? 0 : current;
    const next = first
      ? 0
      : last
        ? items.length - 1
        : (from + (forward ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }

  return (
    <div
      ref={stripRef}
      role="toolbar"
      aria-label={t("drawing.annotationTools")}
      aria-orientation="horizontal"
      className="drawing-toolbar absolute top-3 left-1/2 z-40 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border border-[hsl(var(--border)/0.6)] bg-[hsl(var(--popover)/0.92)] p-1 shadow-[0_4px_16px_hsl(var(--scrim)/0.28)] backdrop-blur-[8px]"
      onKeyDown={moveRovingFocus}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {TOOLS.map((entry) => (
        <Tooltip
          key={entry.tool}
          label={entry.label}
          shortcut={hints[entry.shortcutId]}
          side="bottom"
        >
          <button
            type="button"
            aria-label={entry.label}
            aria-pressed={brush.tool === entry.tool}
            className={ITEM_CLASS}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelectTool(entry.tool)}
            {...itemProps()}
          >
            <entry.icon size={15} aria-hidden="true" />
          </button>
        </Tooltip>
      ))}

      <ToolbarSeparator />

      <Tooltip label={t("drawing.fillFigures")} shortcut={hints.drawToggleFill} side="bottom">
        <button
          type="button"
          aria-label={t("drawing.fillFigures")}
          aria-pressed={brush.filled}
          disabled={!fillable}
          className={ITEM_CLASS}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onToggleFill}
          {...itemProps()}
        >
          <PaintBucketIcon size={15} aria-hidden="true" />
        </button>
      </Tooltip>

      <ToolbarSeparator />

      <div
        role="radiogroup"
        aria-label={t("drawing.inkColor")}
        className="drawing-toolbar-group flex items-center gap-0.5"
      >
        {DRAWING_INKS.map((entry) => (
          <Tooltip key={entry.id} label={entry.label} shortcut={entry.key} side="bottom">
            <button
              type="button"
              role="radio"
              aria-label={entry.label}
              aria-checked={brush.colorId === entry.id}
              disabled={!inkable}
              className={ITEM_CLASS}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onSelectInk(entry.id)}
              {...itemProps()}
            >
              <span
                className={SWATCH_CLASS}
                data-selected={brush.colorId === entry.id ? "true" : undefined}
                style={{
                  backgroundColor: resolveInk(entry.id, dark),
                  opacity: brush.tool === "highlighter" ? 0.55 : 1,
                }}
              />
            </button>
          </Tooltip>
        ))}
        <Tooltip label={t("drawing.customColor")} shortcut={t("drawing.rightClick")} side="bottom">
          <button
            type="button"
            aria-label={t("drawing.customColor")}
            disabled={!inkable}
            className={ITEM_CLASS}
            onMouseDown={(event) => event.preventDefault()}
            onClick={onPickCustomInk}
            {...itemProps()}
          >
            <span
              className={`${SWATCH_CLASS} drawing-swatch-custom`}
              data-selected={
                DRAWING_INKS.every((ink) => ink.id !== brush.colorId) ? "true" : undefined
              }
              style={{ backgroundColor: resolveInk(brush.colorId, dark) }}
            />
          </button>
        </Tooltip>
      </div>

      <ToolbarSeparator />

      <Tooltip
        label={t("drawing.strokeWidth")}
        shortcut={`${hints.drawWidthDecrease ?? ""} ${hints.drawWidthIncrease ?? ""}`.trim()}
        side="bottom"
      >
        <span
          className="drawing-width min-w-[22px] px-0.5 text-center text-[11px] text-muted-foreground tabular-nums"
          aria-hidden="true"
        >
          {Math.round(brushWidth(brush))}
        </span>
      </Tooltip>

      <ToolbarSeparator />

      <Tooltip label={t("drawing.done")} shortcut="Esc" side="bottom">
        <button
          type="button"
          aria-label={t("drawing.doneAnnotating")}
          className="drawing-toolbar-done flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-[background-color,color] duration-120 ease-[ease] [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[hsl(var(--foreground)/0.08)] [@media(hover:hover)_and_(pointer:fine)]:hover:text-foreground"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onDone}
          {...itemProps()}
        >
          <CheckIcon size={13} aria-hidden="true" />
          {t("drawing.done")}
        </button>
      </Tooltip>

      <span aria-live="polite" className="sr-only">
        {describeBrush(brush)}
      </span>
    </div>
  );
}

function ToolbarSeparator(): ReactNode {
  return (
    <span
      className="drawing-toolbar-separator mx-0.5 h-4 w-px bg-[hsl(var(--border)/0.7)]"
      aria-hidden="true"
    />
  );
}

/** What the live region announces whenever the brush changes. */
export function describeBrush(brush: DrawingBrush): string {
  const tool = TOOLS.find((entry) => entry.tool === brush.tool)?.label ?? brush.tool;
  if (!isInkingTool(brush.tool)) return tool;
  const filled = isShapeTool(brush.tool) && brush.tool !== "line" && brush.filled;
  return t(filled ? "drawing.brushStatusFilled" : "drawing.brushStatus", {
    tool,
    ink: inkLabel(brush.colorId),
    width: Math.round(brushWidth(brush)),
  });
}
