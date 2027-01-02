import { t } from "@/shared/i18n/translate";
import type { AppRoute } from "@skriuw/renderer-core/route/app-route";
import type { ShortcutActionId } from "@/commands/definitions";
import { onRoute, type AppCommand } from "@/commands/registry";
import { ImageIcon, UploadIcon } from "@/shared/icons/static";
import { requestMediaAdd, setMediaViewMode, type MediaViewMode } from "./view-mode";

const onMediaRoute = onRoute("media");

const VIEW_COMMANDS: readonly {
  mode: MediaViewMode;
  label: string;
  shortcut: ShortcutActionId;
}[] = [
  {
    mode: "wall",
    get label() {
      return t("media.mediaWall");
    },
    shortcut: "mediaViewWall",
  },
  {
    mode: "desk",
    get label() {
      return t("media.mediaDesk");
    },
    shortcut: "mediaViewDesk",
  },
  {
    mode: "context",
    get label() {
      return t("media.mediaByContext");
    },
    shortcut: "mediaViewContext",
  },
];

export function mediaCommands(navigate: (route: AppRoute) => void): AppCommand[] {
  return [
    {
      id: "go-to-media",
      label: t("media.goToMedia"),
      group: "Navigation",
      keywords: ["media", "library", "gallery", "images", "videos", "files"],
      icon: <ImageIcon size={15} />,
      visible: (_state, ui) => ui.route !== "media",
      run: () => navigate("media"),
    },
    ...VIEW_COMMANDS.map(({ mode, label, shortcut }): AppCommand => ({
      id: `media-view-${mode}`,
      label,
      group: "Media",
      keywords: ["media", "gallery", "images", "view"],
      icon: <ImageIcon size={15} />,
      shortcut,
      enabled: onMediaRoute,
      run: () => setMediaViewMode(mode),
    })),
    {
      id: "media-add",
      label: t("media.addMediaCommand"),
      group: "Media",
      keywords: ["media", "upload", "image", "video", "file"],
      icon: <UploadIcon size={15} />,
      shortcut: "mediaAdd",
      enabled: onMediaRoute,
      run: requestMediaAdd,
    },
  ];
}
