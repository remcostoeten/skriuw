import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useCloudSession } from "@/features/auth/cloud-session";
import { updateSetting } from "@/features/settings/update-settings";
import {
  ArrowUpDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloudIcon,
  CloudOffIcon,
  DatabaseIcon,
  DownloadIcon,
  ImageIcon,
  InfoIcon,
  KeyboardIcon,
  LogOutIcon,
  PaletteIcon,
  RefreshIcon,
  SettingsIcon,
} from "@/shared/icons/static";
import { AppIcon } from "@/shared/icons/app-icon";
import { cn } from "@skriuw/shared/helpers/cn";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Tooltip } from "@skriuw/shared/ui/tooltip";
import { useMediaQuery } from "@/shared/viewport/use-media-query";
import {
  installOffered,
  promptInstall,
  subscribeInstallOffer,
} from "@/platform/browser/install-prompt";
import { useShortcutHints } from "@/commands/hints";
import { appRouteHash } from "@skriuw/renderer-core/route/app-route";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import {
  accountMenuPanelTitle,
  activeThemeLabel,
  themeMenuOptions,
  COMPACT_MENU_QUERY,
  type AccountMenuPanel,
} from "./menu-model";
import { AccountAvatar } from "@/features/auth/account-avatar";
import { accountDisplayName, accountInitials } from "@/features/auth/account-identity";
import { railActiveClass, railIconButtonClass, railInactiveClass } from "../rail";
import { selectFacehashAvatar, selectTheme } from "@/features/settings/selectors";
import type { SectionId } from "@/features/settings-dialog/sections";
import { syncSummary } from "@/features/sync/status";
import { syncTone } from "@skriuw/renderer-core/sync/status";
import { SYNC_POLL_AMBIENT_MS, useWorkspaceSync } from "@/features/sync/use-workspace-sync";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";

const TRANSFER_COMMANDS = [
  {
    id: "import-markdown-file",
    get label() {
      return t("navigation.importMarkdownFile");
    },
  },
  {
    id: "import-markdown",
    get label() {
      return t("navigation.importFolder");
    },
  },
  {
    id: "import-provider-export",
    get label() {
      return t("navigation.importProvider");
    },
  },
  {
    id: "export-note-markdown",
    get label() {
      return t("navigation.exportNote");
    },
  },
  {
    id: "export-workspace-markdown",
    get label() {
      return t("navigation.exportWorkspace");
    },
  },
] as const;

const MENU_SHORTCUT_IDS = ["openSettings", "showShortcutHelp"] as const;

const TONE_DOT_CLASS = {
  synced: "bg-success",
  syncing: "bg-foreground/70 motion-safe:animate-pulse",
  offline: "bg-muted-foreground",
  attention: "bg-warning",
} as const;

const avatarClass =
  "flex h-9 w-9 items-center justify-center rounded-lg border text-[11px] font-medium tracking-[0.02em] transition-colors duration-200 pointer-coarse:h-11 pointer-coarse:w-11 pointer-coarse:text-[13px]";

type ThemeOptionsProps = {
  store: RendererStore;
  theme: string;
};

function ThemeOptions({ store, theme }: ThemeOptionsProps) {
  return themeMenuOptions().map((option) => (
    <DropdownMenuCheckboxItem
      key={option.id}
      checked={theme === option.id}
      onSelect={() => updateSetting(store, "theme", option.id)}
    >
      {option.label}
    </DropdownMenuCheckboxItem>
  ));
}

type TransferItemsProps = {
  onRunCommand: (commandId: string) => void;
  isCommandEnabled: (commandId: string) => boolean;
};

function TransferItems({ onRunCommand, isCommandEnabled }: TransferItemsProps) {
  return TRANSFER_COMMANDS.map((command) => (
    <DropdownMenuItem
      key={command.id}
      disabled={!isCommandEnabled(command.id)}
      onSelect={() => onRunCommand(command.id)}
    >
      {command.label}
    </DropdownMenuItem>
  ));
}

type PanelBackRowProps = {
  panel: AccountMenuPanel;
  onBack: () => void;
};

function PanelBackRow({ panel, onBack }: PanelBackRowProps) {
  return (
    <>
      <DropdownMenuItem
        className="text-foreground"
        onSelect={(event) => {
          event.preventDefault();
          onBack();
        }}
      >
        <ChevronLeftIcon size={15} className="shrink-0" aria-hidden="true" />
        {accountMenuPanelTitle(panel)}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
    </>
  );
}

type PanelLinkRowProps = {
  panel: AccountMenuPanel;
  detail?: string;
  onOpen: (panel: AccountMenuPanel) => void;
  children: ReactNode;
};

/** Compact stand-in for a submenu trigger: opens the panel in place. */
function PanelLinkRow({ panel, detail, onOpen, children }: PanelLinkRowProps) {
  return (
    <DropdownMenuItem
      aria-haspopup="menu"
      onSelect={(event) => {
        event.preventDefault();
        onOpen(panel);
      }}
    >
      {children}
      <span className="ml-auto flex min-w-0 items-center gap-1.5 pl-2">
        {detail ? <span className="truncate text-[11px] text-foreground/45">{detail}</span> : null}
        <ChevronRightIcon size={13} className="shrink-0" aria-hidden="true" />
      </span>
    </DropdownMenuItem>
  );
}

type Props = {
  store: RendererStore;
  /** Opens the settings dialog on a specific section. */
  onOpenSettings: (section: SectionId) => void;
  onShowShortcutHelp: () => void;
  onRunCommand: (commandId: string) => void;
  isCommandEnabled: (commandId: string) => boolean;
  /** Opens the shell-level sign-in drawer when the cloud session has expired. */
  onRequestSignIn: () => void;
  settingsOpen: boolean;
  signedOutSettings?: boolean;
};

/**
 * Bottom slot of the navigation rail. Signed out it stays the plain settings
 * gear, so a local-only workspace keeps its one-click route into settings.
 * Signed in it becomes the account avatar: identity, live sync state, and the
 * workspace entries that would otherwise each need their own rail icon.
 *
 * Narrow viewports anchor the menu above the trigger and replace its fly-out
 * submenus with panels that take over the same surface.
 */
export function AccountMenu({
  store,
  onOpenSettings,
  onShowShortcutHelp,
  onRunCommand,
  isCommandEnabled,
  onRequestSignIn,
  settingsOpen,
  signedOutSettings = true,
}: Props) {
  const t = useT();
  const { user } = useCloudSession();
  const sync = useWorkspaceSync(SYNC_POLL_AMBIENT_MS);
  const theme = useRendererSelector(store, selectTheme);
  const facehash = useRendererSelector(store, selectFacehashAvatar);
  const hints = useShortcutHints(store, MENU_SHORTCUT_IDS);
  const compact = useMediaQuery(COMPACT_MENU_QUERY);
  const installable = useSyncExternalStore(subscribeInstallOffer, installOffered, () => false);
  const [panel, setPanel] = useState<AccountMenuPanel>("root");
  if (!user) {
    if (!signedOutSettings) {
      return null;
    }
    return (
      <Tooltip label={t("navigation.settings")} side="right" shortcut={hints.openSettings}>
        <button
          type="button"
          className={cn(railIconButtonClass, settingsOpen ? railActiveClass : railInactiveClass)}
          aria-label={t("navigation.settings")}
          aria-haspopup="dialog"
          aria-expanded={settingsOpen}
          onClick={() => onOpenSettings("appearance")}
        >
          <AppIcon name="settings" size={18} />
        </button>
      </Tooltip>
    );
  }

  const name = accountDisplayName(user.name, user.email);
  const initials = accountInitials(user.name, user.email);
  const tone = syncTone(sync.status);
  const StatusIcon =
    tone === "offline" ? CloudOffIcon : tone === "syncing" ? RefreshIcon : CloudIcon;
  const syncAction = sync.signInRequired
    ? onRequestSignIn
    : sync.status.state === "blocked"
      ? sync.retry
      : null;
  const syncActionLabel = sync.signInRequired ? t("navigation.signIn") : t("navigation.retrySync");
  const activePanel = compact ? panel : "root";

  return (
    <DropdownMenu onOpenChange={() => setPanel("root")}>
      <Tooltip label={name} side="right">
        <DropdownMenuTrigger
          className={cn(
            avatarClass,
            "relative border-sidebar-border bg-sidebar-accent/40 text-sidebar-foreground/92",
            "hover:border-foreground/35 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground",
            "data-[state=open]:border-foreground/35 data-[state=open]:bg-sidebar-accent/75 data-[state=open]:text-sidebar-accent-foreground",
          )}
          aria-label={t("navigation.accountNamed", { name })}
        >
          <AccountAvatar seed={user.id} initials={initials} facehash={facehash} />
          <span
            className={cn(
              "absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-sm border border-sidebar",
              TONE_DOT_CLASS[tone],
            )}
            aria-hidden="true"
          />
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent
        side={compact ? "top" : "right"}
        align={compact ? "start" : "end"}
        collisionPadding={12}
        className={cn(
          "w-[268px]",
          compact &&
            "max-h-[70dvh] w-[calc(100vw-24px)] max-w-[320px] overflow-y-auto overscroll-contain",
        )}
      >
        {activePanel === "appearance" ? (
          <>
            <PanelBackRow panel="appearance" onBack={() => setPanel("root")} />
            <ThemeOptions store={store} theme={theme} />
          </>
        ) : null}
        {activePanel === "transfer" ? (
          <>
            <PanelBackRow panel="transfer" onBack={() => setPanel("root")} />
            <TransferItems onRunCommand={onRunCommand} isCommandEnabled={isCommandEnabled} />
          </>
        ) : null}
        {activePanel === "root" ? (
          <>
            <div className="flex items-center gap-3 px-2 py-2.5">
              <span
                className={cn(avatarClass, "shrink-0 border-border bg-muted text-foreground")}
                aria-hidden="true"
              >
                <AccountAvatar seed={user.id} initials={initials} facehash={facehash} />
              </span>
              <span className="flex min-w-0 flex-col gap-[3px]">
                <span className="truncate text-[13px] leading-none text-foreground">{name}</span>
                <span className="truncate text-[11px] leading-none text-muted-foreground">
                  {user.email}
                </span>
              </span>
            </div>
            <button
              type="button"
              className="mb-1 flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-background/60 px-2.5 py-2 text-left text-[11px] text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground disabled:pointer-events-none disabled:opacity-60 pointer-coarse:min-h-11 pointer-coarse:text-xs"
              disabled={sync.pending || syncAction === null}
              onClick={syncAction ?? undefined}
            >
              <span className="flex min-w-0 items-start gap-2">
                <StatusIcon
                  size={13}
                  className={cn("mt-px shrink-0", tone === "syncing" && "motion-safe:animate-spin")}
                  aria-hidden="true"
                />
                <span className="min-w-0 break-words leading-snug">
                  {sync.error ?? syncSummary(sync.status)}
                </span>
              </span>
              {syncAction ? (
                <span className="shrink-0 text-foreground/45">{syncActionLabel}</span>
              ) : null}
            </button>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onOpenSettings("appearance")}>
              <SettingsIcon size={15} className="shrink-0" aria-hidden="true" />
              {t("navigation.settings")}
              {hints.openSettings ? <DropdownMenuShortcut keys={hints.openSettings} /> : null}
            </DropdownMenuItem>
            {compact ? (
              <PanelLinkRow panel="appearance" detail={activeThemeLabel(theme)} onOpen={setPanel}>
                <PaletteIcon size={15} className="shrink-0" aria-hidden="true" />
                {t("navigation.appearance")}
              </PanelLinkRow>
            ) : (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <PaletteIcon size={15} className="shrink-0" aria-hidden="true" />
                  {t("navigation.appearance")}
                  <span className="ml-auto truncate pl-2 text-[11px] text-foreground/45">
                    {activeThemeLabel(theme)}
                  </span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-[196px]">
                  <ThemeOptions store={store} theme={theme} />
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onShowShortcutHelp}>
              <KeyboardIcon size={15} className="shrink-0" aria-hidden="true" />
              {t("navigation.keyboardShortcuts")}
              {hints.showShortcutHelp ? (
                <DropdownMenuShortcut keys={hints.showShortcutHelp} />
              ) : null}
            </DropdownMenuItem>
            {compact ? (
              <PanelLinkRow panel="transfer" onOpen={setPanel}>
                <ArrowUpDownIcon size={15} className="shrink-0" aria-hidden="true" />
                {t("navigation.importAndExport")}
              </PanelLinkRow>
            ) : (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <ArrowUpDownIcon size={15} className="shrink-0" aria-hidden="true" />
                  {t("navigation.importAndExport")}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-[236px]">
                  <TransferItems onRunCommand={onRunCommand} isCommandEnabled={isCommandEnabled} />
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            <DropdownMenuItem
              onSelect={() => {
                window.location.hash = appRouteHash("media");
              }}
            >
              <ImageIcon size={15} className="shrink-0" aria-hidden="true" />
              {t("navigation.mediaLibrary")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpenSettings("data")}>
              <DatabaseIcon size={15} className="shrink-0" aria-hidden="true" />
              {t("navigation.dataAndRecovery")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpenSettings("about")}>
              <InfoIcon size={15} className="shrink-0" aria-hidden="true" />
              {t("navigation.helpAndFeedback")}
            </DropdownMenuItem>
            {installable ? (
              <DropdownMenuItem onSelect={() => void promptInstall()}>
                <DownloadIcon size={15} className="shrink-0" aria-hidden="true" />
                {t("navigation.install")}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem danger onSelect={sync.signOut}>
              <LogOutIcon size={15} className="shrink-0" aria-hidden="true" />
              {t("navigation.signOut")}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
