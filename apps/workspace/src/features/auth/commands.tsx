import type { AppCommand } from "@/commands/registry";
import { t } from "@/shared/i18n/translate";
import { UserIcon } from "@/shared/icons/static";
import { authConfiguration } from "./config";

export function authCommands(openSignIn: () => void): AppCommand[] {
  return [
    {
      id: "cloud-sign-in",
      get label() {
        return t("auth.signInCommand");
      },
      group: "General",
      keywords: ["account", "login", "log in", "cloud", "sync"],
      icon: <UserIcon size={15} />,
      visible: () => authConfiguration.available,
      run: openSignIn,
    },
  ];
}
