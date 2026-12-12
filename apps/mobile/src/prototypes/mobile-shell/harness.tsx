import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Modal, Platform, StyleSheet, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { LayoutAnimationConfig } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DatasetSwitch } from "../../shell/dataset-switch";
import { useTheme } from "../../shell/theme";
import { installDragClickGuard } from "./drag-click-guard";
import { Picker } from "./picker";
import { StageContext } from "./stage";
import { StoreProvider } from "./store";
import { DayVariant } from "./variant-day";
import { DrawerVariant } from "./variant-drawer";
import { IndexVariant } from "./variant-index";

const VARIANTS = [
  { name: "Index", Component: IndexVariant },
  { name: "Day", Component: DayVariant },
  { name: "Drawer", Component: DrawerVariant },
];
const NAMES = VARIANTS.map((variant) => variant.name);
const PICKER_SPACE = 72;
const PHONE_WIDTH = 430;
const PHONE_HEIGHT = 932;

function variantFromParam(value: string | string[] | undefined): number {
  const requested = Number.parseInt(String(value ?? ""), 10);
  return requested >= 1 && requested <= VARIANTS.length ? requested - 1 : 0;
}

export function Harness() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ v?: string }>();
  const current = variantFromParam(params.v);
  const [replay, setReplay] = useState(0);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const Variant = (VARIANTS[current] ?? VARIANTS[0]!).Component;

  useEffect(() => {
    if (Platform.OS !== "web") return;
    // The hidden app's editor iframe grabs focus and would swallow the picker keys.
    const timer = setInterval(() => {
      if (document.activeElement instanceof HTMLIFrameElement) document.activeElement.blur();
    }, 250);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => installDragClickGuard(), []);

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent>
      <GestureHandlerRootView style={StyleSheet.absoluteFill}>
        <View style={[styles.backdrop, { backgroundColor: theme.color("theme-bg-deep") }]}>
          <View
            onLayout={({ nativeEvent: { layout } }) =>
              setSize({ width: layout.width, height: layout.height })
            }
            style={[styles.stage, { marginTop: insets.top + PICKER_SPACE }]}
          >
            {size === null ? null : (
              <StoreProvider>
                <StageContext.Provider value={{ ...size, bottom: insets.bottom }}>
                  <LayoutAnimationConfig key={`${current}-${replay}`} skipEntering skipExiting>
                    <Variant />
                  </LayoutAnimationConfig>
                </StageContext.Provider>
              </StoreProvider>
            )}
          </View>
        </View>
        <DatasetSwitch />
        <Picker
          names={NAMES}
          current={current}
          onSelect={(index) => router.setParams({ v: String(index + 1) })}
          onReplay={() => setReplay(replay + 1)}
        />
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: "center" },
  stage: {
    flex: 1,
    width: "100%",
    maxWidth: PHONE_WIDTH,
    maxHeight: PHONE_HEIGHT,
    overflow: "hidden",
  },
});
