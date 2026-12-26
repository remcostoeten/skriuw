import { openExternalUrl, openLinkInApp } from "@/platform/runtime/external-links";
import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import { opensLinksInApp } from "@/features/settings/settings-model";
import { t } from "@/shared/i18n/translate";

export type LinkTarget = "app" | "system";

/** Where a plain activation (mod+click, the open shortcut, Enter) sends a link. */
export function defaultLinkTarget(settings: WorkspaceSettings): LinkTarget {
  return opensLinksInApp(settings) ? "app" : "system";
}

export function otherLinkTarget(target: LinkTarget): LinkTarget {
  return target === "app" ? "system" : "app";
}

export function linkTargetLabel(target: LinkTarget): string {
  return target === "app" ? t("editor.openInSkriuw") : t("editor.openInBrowser");
}

export function openLinkAt(target: LinkTarget, href: string): Promise<void> {
  return target === "app" ? openLinkInApp(href) : openExternalUrl(href);
}
