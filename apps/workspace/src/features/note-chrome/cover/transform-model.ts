import { clamp } from "@skriuw/shared/helpers/clamp";
import { t } from "@/shared/i18n/translate";
export type CoverTransform = {
  positionX: number;
  positionY: number;
  zoom: number;
};

export type CoverFocalPresetId =
  | "top-left"
  | "top"
  | "top-right"
  | "left"
  | "center"
  | "right"
  | "bottom-left"
  | "bottom"
  | "bottom-right";

export type CoverFocalPreset = {
  id: CoverFocalPresetId;
  label: string;
  positionX: number;
  positionY: number;
};

export const COVER_FOCAL_PRESETS = [
  {
    id: "top-left",
    get label() {
      return t("noteChrome.focalTopLeft");
    },
    positionX: 0,
    positionY: 0,
  },
  {
    id: "top",
    get label() {
      return t("noteChrome.focalTop");
    },
    positionX: 50,
    positionY: 0,
  },
  {
    id: "top-right",
    get label() {
      return t("noteChrome.focalTopRight");
    },
    positionX: 100,
    positionY: 0,
  },
  {
    id: "left",
    get label() {
      return t("noteChrome.focalLeft");
    },
    positionX: 0,
    positionY: 50,
  },
  {
    id: "center",
    get label() {
      return t("noteChrome.focalCenter");
    },
    positionX: 50,
    positionY: 50,
  },
  {
    id: "right",
    get label() {
      return t("noteChrome.focalRight");
    },
    positionX: 100,
    positionY: 50,
  },
  {
    id: "bottom-left",
    get label() {
      return t("noteChrome.focalBottomLeft");
    },
    positionX: 0,
    positionY: 100,
  },
  {
    id: "bottom",
    get label() {
      return t("noteChrome.focalBottom");
    },
    positionX: 50,
    positionY: 100,
  },
  {
    id: "bottom-right",
    get label() {
      return t("noteChrome.focalBottomRight");
    },
    positionX: 100,
    positionY: 100,
  },
] as const satisfies readonly CoverFocalPreset[];

export type CoverKeyboardTransformOptions = {
  shiftKey?: boolean;
  maxZoom?: number;
  panStep?: number;
  largePanStep?: number;
  zoomStep?: number;
  largeZoomStep?: number;
};

const RESET_TRANSFORM: CoverTransform = {
  positionX: 50,
  positionY: 50,
  zoom: 1,
};

function findFocalPreset(id: CoverFocalPresetId): CoverFocalPreset {
  return COVER_FOCAL_PRESETS.find((preset) => preset.id === id)!;
}

function sameTransform(left: CoverTransform, right: CoverTransform): boolean {
  return (
    left.positionX === right.positionX &&
    left.positionY === right.positionY &&
    left.zoom === right.zoom
  );
}

function changedTransform(current: CoverTransform, next: CoverTransform): CoverTransform {
  return sameTransform(current, next) ? current : next;
}

export function applyCoverFocalPreset(
  transform: CoverTransform,
  presetId: CoverFocalPresetId,
): CoverTransform {
  const preset = findFocalPreset(presetId);
  return changedTransform(transform, {
    ...transform,
    positionX: preset.positionX,
    positionY: preset.positionY,
  });
}

export function coverTransformForKey(
  transform: CoverTransform,
  key: string,
  options: CoverKeyboardTransformOptions = {},
): CoverTransform | null {
  const shifted = options.shiftKey ?? false;
  const panStep = shifted ? (options.largePanStep ?? 10) : (options.panStep ?? 2);
  const zoomStep = shifted ? (options.largeZoomStep ?? 0.25) : (options.zoomStep ?? 0.1);
  const maxZoom = Math.max(1, options.maxZoom ?? 3);

  let next: CoverTransform;
  switch (key) {
    case "ArrowLeft":
      next = { ...transform, positionX: clamp(transform.positionX - panStep, 0, 100) };
      break;
    case "ArrowRight":
      next = { ...transform, positionX: clamp(transform.positionX + panStep, 0, 100) };
      break;
    case "ArrowUp":
      next = { ...transform, positionY: clamp(transform.positionY - panStep, 0, 100) };
      break;
    case "ArrowDown":
      next = { ...transform, positionY: clamp(transform.positionY + panStep, 0, 100) };
      break;
    case "+":
    case "=":
      next = { ...transform, zoom: clamp(transform.zoom + zoomStep, 1, maxZoom) };
      break;
    case "-":
    case "_":
      next = { ...transform, zoom: clamp(transform.zoom - zoomStep, 1, maxZoom) };
      break;
    case "Home":
      next = RESET_TRANSFORM;
      break;
    default:
      return null;
  }

  return changedTransform(transform, next);
}
