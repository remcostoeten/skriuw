import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { useEffect, useState } from "react";
import { enableReminderNotifications } from "@/features/calendar/reminders";
import {
  hasPushSubscription,
  preparePushReminders,
  pushRemindersSupported,
} from "@/features/calendar/push-schedule";
import { Button } from "@/shared/ui/button";
import { SettingsRow } from "@/shared/ui/settings-controls";

type Permission = NotificationPermission | "unsupported";

function currentPermission(): Permission {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

function detailFor(permission: Permission): string {
  if (permission === "unsupported") {
    return t("settingsEditor.notificationsUnsupported");
  }
  if (permission === "denied") {
    return t("settingsEditor.notificationsBlocked");
  }
  if (permission === "granted" && pushRemindersSupported()) {
    return t("settingsEditor.notificationsPush");
  }
  if (permission === "granted") return t("settingsEditor.notificationsOpen");
  return t("settingsEditor.notificationsOffer");
}

export function ReminderNotificationsSetting() {
  const t = useT();
  const [permission, setPermission] = useState<Permission>(currentPermission);
  const [pending, setPending] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);

  async function checkSetup(): Promise<void> {
    const offered = await preparePushReminders();
    setNeedsSetup(offered && !(await hasPushSubscription()));
  }

  useEffect(() => {
    checkSetup().catch((error: unknown) =>
      console.warn("push reminder setup could not be checked", error),
    );
  }, []);

  async function allow(): Promise<void> {
    setPending(true);
    try {
      setPermission(await enableReminderNotifications());
    } catch (error) {
      console.warn("reminder notifications could not be enabled", error);
      setPermission(currentPermission());
    } finally {
      setPending(false);
      await checkSetup().catch(() => setNeedsSetup(true));
    }
  }

  return (
    <SettingsRow label={t("settingsEditor.eventReminders")} detail={detailFor(permission)}>
      {permission === "default" ? (
        <Button onClick={() => void allow()} disabled={pending}>
          {t("settingsEditor.allowNotifications")}
        </Button>
      ) : permission === "granted" && needsSetup ? (
        <Button onClick={() => void allow()} disabled={pending}>
          {t("settingsEditor.setUpPush")}
        </Button>
      ) : null}
    </SettingsRow>
  );
}
