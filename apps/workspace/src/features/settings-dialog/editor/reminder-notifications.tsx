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
    return "This browser cannot show notifications. On an iPhone or iPad, add Skriuw to the Home Screen and open it from there.";
  }
  if (permission === "denied") {
    return "Notifications are blocked. Allow them for Skriuw in the browser's site settings.";
  }
  if (permission === "granted" && pushRemindersSupported()) {
    return "On. While you are signed in, reminders also arrive when Skriuw is closed.";
  }
  if (permission === "granted") return "On while Skriuw is open.";
  return "Get a notification before an event starts, also when Skriuw is closed.";
}

export function ReminderNotificationsSetting() {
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
    <SettingsRow label="Event reminders" detail={detailFor(permission)}>
      {permission === "default" ? (
        <Button onClick={() => void allow()} disabled={pending}>
          Allow notifications
        </Button>
      ) : permission === "granted" && needsSetup ? (
        <Button onClick={() => void allow()} disabled={pending}>
          Set up push
        </Button>
      ) : null}
    </SettingsRow>
  );
}
