import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useAnnouncement } from "../../shell/announce";
import { MINIMUM_TOUCH_TARGET } from "../../shell/metrics";
import { PressableScale } from "../../shell/pressable-scale";
import { useTheme } from "../../shell/theme";
import type { WorkspaceSyncStatus } from "./port";
import {
  createRecoverySurface,
  DISCARD_CONFIRMATION,
  type BlockedRow,
  type RecoverySurface,
  type RecoverySurfaceOptions,
  type RecoveryView,
} from "./recovery";

const DATE_FORMAT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

export type RecoveryActions = Pick<
  RecoverySurface,
  "refresh" | "retry" | "askToDiscard" | "cancelDiscard" | "confirmDiscard"
>;

type SectionProps = {
  port: RecoverySurfaceOptions["port"];
  sync: WorkspaceSyncStatus;
};

export function RecoverySection({ port, sync }: SectionProps) {
  const [view, setView] = useState<RecoveryView>({ kind: "loading" });
  const [surface] = useState(() =>
    createRecoverySurface({
      port,
      onChange: setView,
      reportError: (error) => console.error("sync recovery failed", error),
    }),
  );

  useEffect(() => {
    void surface.refresh();
  }, [surface, sync]);

  return <RecoveryList view={view} actions={surface} />;
}

type ListProps = {
  view: RecoveryView;
  actions: RecoveryActions;
};

export function RecoveryList({ view, actions }: ListProps) {
  const theme = useTheme();
  useAnnouncement(view.kind === "failed" ? view.message : null);
  useAnnouncement(
    view.kind === "loaded" && view.confirmingDiscardId !== null ? DISCARD_CONFIRMATION : null,
  );

  if (view.kind === "loading") {
    return null;
  }
  if (view.kind === "failed") {
    return (
      <View style={styles.group}>
        <Text
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          style={[styles.detail, { color: theme.color("destructive") }]}
        >
          {view.message}
        </Text>
        <View style={styles.actions}>
          <RowButton
            label="Try again"
            accessibilityLabel="Read the blocked changes again"
            onPress={() => void actions.refresh()}
          />
        </View>
      </View>
    );
  }
  if (view.blocked.length === 0 && view.discarded.length === 0) {
    return null;
  }

  return (
    <View style={styles.section}>
      {view.blocked.length > 0 ? (
        <View style={styles.group}>
          <Text
            accessibilityRole="header"
            style={[styles.heading, { color: theme.color("sidebar-foreground", 0.5) }]}
          >
            Blocked changes
          </Text>
          {view.blocked.map((row) => (
            <BlockedChange
              key={row.blockedId}
              row={row}
              busyId={view.busyId}
              confirming={view.confirmingDiscardId === row.blockedId}
              actions={actions}
            />
          ))}
        </View>
      ) : null}
      {view.discarded.length > 0 ? (
        <View style={styles.group}>
          <Text
            accessibilityRole="header"
            style={[styles.heading, { color: theme.color("sidebar-foreground", 0.5) }]}
          >
            Discarded changes
          </Text>
          {view.discarded.map((row) => (
            <View key={row.blockedId} accessible style={styles.copy}>
              <Text style={[styles.label, { color: theme.color("sidebar-foreground") }]}>
                {row.label}
              </Text>
              <Text style={[styles.detail, { color: theme.color("sidebar-foreground", 0.5) }]}>
                {`Discarded ${DATE_FORMAT.format(row.discardedAt)}. It never uploaded.`}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

type BlockedChangeProps = {
  row: BlockedRow;
  busyId: string | null;
  confirming: boolean;
  actions: RecoveryActions;
};

function BlockedChange({ row, busyId, confirming, actions }: BlockedChangeProps) {
  const theme = useTheme();
  const busy = busyId === row.blockedId;
  const disabled = busyId !== null;

  return (
    <View style={styles.row}>
      <View accessible style={styles.copy}>
        <Text style={[styles.label, { color: theme.color("sidebar-foreground") }]}>
          {row.label}
        </Text>
        <Text style={[styles.detail, { color: theme.color("sidebar-foreground", 0.5) }]}>
          {`${row.cause} Blocked ${DATE_FORMAT.format(row.blockedAt)}.`}
        </Text>
      </View>
      {confirming ? (
        <>
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.detail, { color: theme.color("destructive") }]}
          >
            {DISCARD_CONFIRMATION}
          </Text>
          <View style={styles.actions}>
            <RowButton
              label="Keep change"
              accessibilityLabel={`Keep ${row.label}`}
              disabled={disabled}
              onPress={actions.cancelDiscard}
            />
            <RowButton
              label={busy ? "Discarding…" : "Discard change"}
              accessibilityLabel={`Discard ${row.label} permanently`}
              destructive
              busy={busy}
              disabled={disabled}
              onPress={() => void actions.confirmDiscard(row.blockedId)}
            />
          </View>
        </>
      ) : (
        <View style={styles.actions}>
          {row.retryable ? (
            <RowButton
              label={busy ? "Retrying…" : "Retry"}
              accessibilityLabel={`Retry ${row.label}`}
              busy={busy}
              disabled={disabled}
              onPress={() => void actions.retry(row.blockedId)}
            />
          ) : null}
          <RowButton
            label="Discard…"
            accessibilityLabel={`Discard ${row.label}`}
            destructive
            disabled={disabled}
            onPress={() => actions.askToDiscard(row.blockedId)}
          />
        </View>
      )}
    </View>
  );
}

type RowButtonProps = {
  label: string;
  accessibilityLabel: string;
  destructive?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
};

function RowButton({
  label,
  accessibilityLabel,
  destructive = false,
  busy = false,
  disabled = false,
  onPress,
}: RowButtonProps) {
  const theme = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ busy, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.button,
        { borderColor: theme.color("sidebar-border"), opacity: disabled ? 0.5 : 1 },
      ]}
    >
      <Text
        style={[
          styles.buttonLabel,
          { color: theme.color(destructive ? "destructive" : "sidebar-foreground") },
        ]}
      >
        {label}
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: 16,
  },
  group: {
    gap: 10,
  },
  heading: {
    fontSize: 11,
    fontWeight: "600",
  },
  row: {
    gap: 8,
  },
  copy: {
    gap: 2,
  },
  label: {
    fontSize: 15,
  },
  detail: {
    fontSize: 12,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  button: {
    minHeight: MINIMUM_TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 16,
  },
  buttonLabel: {
    fontSize: 15,
    fontWeight: "600",
  },
});
