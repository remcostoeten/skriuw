import { useT } from "@/shared/i18n/use-t";
import type { MouseEvent, ReactNode } from "react";
import { replaceRouteHash } from "@/shared/routing/app-route";
import { type AppRoute } from "@skriuw/renderer-core/route/app-route";
import { RAIL_ITEMS, railItemActive, railItemFor } from "@/commands/rail-items";
import { AppIcon } from "@/shared/icons/app-icon";
import { RAIL_ICONS } from "../rail";

type Props = {
  route: AppRoute;
  /** Whether the calendar preview turns the Journal tab into Calendar. */
  calendar: boolean;
  /** The account trigger, rendered as the last tab so settings stay one tap away on every route. */
  account: ReactNode;
};

function onTabClick(event: MouseEvent<HTMLAnchorElement>, hash: string): void {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  event.preventDefault();
  replaceRouteHash(hash);
}

/**
 * Compact replacement for the navigation rail: a bottom tab bar with the same
 * destinations, sized for thumbs and padded for the home indicator. A tab
 * replaces the current history entry instead of pushing one, so the back
 * gesture leaves the app instead of walking through every tab visited.
 */
export function TabBar({ route, calendar, account }: Props) {
  const t = useT();
  return (
    <nav
      aria-label={t("navigation.primary")}
      className="shell-tab-bar flex min-h-14 items-stretch border-t border-sidebar-border bg-sidebar pb-(--safe-bottom) text-sidebar-foreground keyboard-open:hidden"
    >
      {RAIL_ITEMS.map((railItem) => {
        const item = railItemFor(railItem, calendar);
        const active = railItemActive(item, route);
        const hash = `#/${item.route}`;
        return (
          <a
            key={item.actionId}
            href={hash}
            onClick={(event) => onTabClick(event, hash)}
            className="shell-tab flex min-h-14 min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 text-sidebar-foreground/55 no-underline select-none [-webkit-touch-callout:none] transition-[color,transform] duration-150 ease-out active:scale-[0.94] active:text-sidebar-foreground motion-reduce:active:scale-100 data-[active=true]:text-sidebar-foreground"
            aria-label={item.label}
            aria-current={active ? "page" : undefined}
            data-active={active ? "true" : undefined}
          >
            <span
              className={
                active
                  ? "inline-flex items-center justify-center rounded-full bg-theme-active/75 px-3 py-0.5 transition-colors duration-150"
                  : "inline-flex items-center justify-center rounded-full px-3 py-0.5 transition-colors duration-150"
              }
            >
              <AppIcon name={RAIL_ICONS[item.actionId]} size={19} />
            </span>
            <span
              className={
                active
                  ? "max-w-full truncate text-[10px] leading-none font-semibold"
                  : "max-w-full truncate text-[10px] leading-none font-medium"
              }
            >
              {item.label}
            </span>
          </a>
        );
      })}
      <div className="shell-tab flex min-h-14 min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 text-sidebar-foreground/55 no-underline select-none [-webkit-touch-callout:none] active:text-sidebar-foreground data-[active=true]:text-sidebar-foreground *:flex *:size-full *:items-center *:justify-center">
        {account}
      </div>
    </nav>
  );
}
