import { router, useGlobalSearchParams, usePathname, type Href } from "expo-router";
import { useCallback, useEffect, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useGenericKeyboardHandler } from "react-native-keyboard-controller";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EditorHost } from "../editor/editor-host";
import { SealedNoteGate } from "../features/lock/lock-gate";
import { LockSettingsView } from "../features/lock/lock-settings-view";
import { AccountPanel } from "./account-panel";
import { useChrome } from "./chrome";
import { EdgeSwipeZones } from "./edge-swipe-zones";
import { TAB_BAR_HEIGHT } from "./metrics";
import { clamp } from "./motion";
import {
  FOLDER_PARAM,
  FOLDER_PATH,
  NOTE_PATH,
  SEARCH_PATH,
  backHref,
  firstParam,
  noteHref,
  originHref,
  tabForScreen,
} from "./navigation";
import { hasOpenNote } from "./route-views";
import { SideSheet } from "./sheet";
import { TabBar } from "./tab-bar";
import { useTheme } from "./theme";
import { ToastHost } from "./toast-host";
import { Toolbar } from "./toolbar";
import { createNote, setNodePinned } from "./tree-actions";
import { TreeView } from "./tree-view";
import { useTrashNode } from "./use-trash-node";
import { useWorkspace, useWorkspaceSelector } from "./workspace-provider";
import type { RendererState } from "@skriuw/renderer-core/store/types";

type Props = {
  children: ReactNode;
};

function activeNoteTitle(state: RendererState): string | null {
  if (state.activeNoteId === null) {
    return null;
  }
  return state.nodes.get(state.activeNoteId)?.title ?? null;
}

function activeNotePinned(state: RendererState): boolean {
  return state.activeNoteId !== null && state.sourceNodes.get(state.activeNoteId)?.pinnedAt != null;
}

function toolbarTitle(path: string, noteTitle: string | null): string | null {
  switch (path) {
    case NOTE_PATH:
      return noteTitle;
    case "/journal":
      return "Journal";
    case SEARCH_PATH:
      return "Search";
    default:
      return null;
  }
}

/**
 * The chrome the routes live inside: a 44 pt toolbar, the content column, the
 * tab bar, the side sheets and the toast. It is mounted once by the root
 * layout, so switching destinations swaps the content column alone
 * (`docs/specs/mobile-app.md`, R-P1). The editor host sits beside the route
 * slot rather than inside it, so leaving the open note hides the webview
 * instead of unmounting it (R-P2).
 *
 * The tab bar floats over the bottom of the content column, which keeps clear
 * of it and of the software keyboard through one inset measured from the
 * screen edge. Native routes follow the keyboard frame by frame; the editor
 * takes its inset once, as the keyboard starts to move, so the webview lays
 * out its document once per keyboard move instead of on every frame. While a
 * side sheet is open the inset holds still, so a keyboard raised inside the
 * sheet does not re-lay out the column hidden behind it.
 *
 * A note, a folder, tags, people and the trash sit one level below a tab. They
 * replace the current entry like a tab does and claim the back press, so back
 * goes up one level and then leaves the application (ADR-0074).
 */
export function ShellFrame({ children }: Props) {
  const theme = useTheme();
  const chrome = useChrome();
  const session = useWorkspace();
  const insets = useSafeAreaInsets();
  const trash = useTrashNode();
  const path = usePathname();
  const params = useGlobalSearchParams();
  const folderId = path === FOLDER_PATH ? firstParam(params[FOLDER_PARAM]) : null;
  const selectParentId = useCallback(
    (state: RendererState) =>
      folderId === null ? null : (state.nodes.get(folderId)?.parentId ?? null),
    [folderId],
  );
  const back = backHref(path, params, useWorkspaceSelector(selectParentId));
  const origin = originHref(path, params);
  const noteTitle = useWorkspaceSelector(activeNoteTitle);
  const notePinned = useWorkspaceSelector(activeNotePinned);
  const editorVisible = useWorkspaceSelector(hasOpenNote) && path === NOTE_PATH;
  const { claimBack, closeSheet, openSheet } = chrome;
  const openTree = useCallback(() => openSheet("tree"), [openSheet]);
  const openAccount = useCallback(() => openSheet("account"), [openSheet]);
  const goBack = useCallback(() => {
    if (back !== null) {
      router.replace(back as Href);
    }
  }, [back]);

  useEffect(() => (back === null ? undefined : claimBack(goBack)), [back, claimBack, goBack]);

  const keyboard = useSharedValue(0);
  const keyboardHeight = useSharedValue(0);
  const keyboardTarget = useSharedValue(0);
  const barHeight = useSharedValue(TAB_BAR_HEIGHT + insets.bottom + StyleSheet.hairlineWidth);

  useGenericKeyboardHandler(
    {
      onStart: (event) => {
        "worklet";
        keyboardTarget.set(event.height);
      },
      onMove: (event) => {
        "worklet";
        keyboard.set(event.progress);
        keyboardHeight.set(event.height);
      },
      onInteractive: (event) => {
        "worklet";
        keyboard.set(event.progress);
        keyboardHeight.set(event.height);
      },
      onEnd: (event) => {
        "worklet";
        keyboardTarget.set(event.height);
        keyboard.set(event.progress);
        keyboardHeight.set(event.height);
      },
    },
    [],
  );

  const liveInset = useDerivedValue(() =>
    Math.max(barHeight.get() * (1 - clamp(keyboard.get(), 0, 1)), keyboardHeight.get()),
  );
  const sheetInset = useDerivedValue(() => Math.max(insets.bottom, keyboardHeight.get()));
  const sheetToast = <ToastHost inset={sheetInset} />;
  const sheetOpen = chrome.sheet !== null;
  const bottomInset = useAnimatedStyle(() => {
    if (sheetOpen) {
      return { paddingBottom: barHeight.get() };
    }
    if (editorVisible) {
      const target = keyboardTarget.get();
      return { paddingBottom: target > 0 ? target : barHeight.get() };
    }
    return { paddingBottom: liveInset.get() };
  });

  const showActiveNote = useCallback(() => {
    closeSheet();
    router.replace(noteHref(origin) as Href);
  }, [closeSheet, origin]);

  function createHere(): void {
    const parentId =
      folderId !== null && session.store.getState().nodes.has(folderId) ? folderId : null;
    createNote(session, parentId).catch(session.reportFailure);
    showActiveNote();
  }

  function togglePin(): void {
    const id = session.store.getState().activeNoteId;
    if (id !== null) {
      setNodePinned(session, id, !notePinned).catch(session.reportFailure);
    }
  }

  function deleteOpenNote(): void {
    const id = session.store.getState().activeNoteId;
    if (id !== null) {
      goBack();
      trash(id);
    }
  }

  return (
    <View style={[styles.root, { backgroundColor: theme.color("sidebar-background") }]}>
      <View style={{ height: insets.top }} />
      <Toolbar
        title={toolbarTitle(path, noteTitle)}
        onBack={back === null ? null : goBack}
        note={
          editorVisible
            ? { pinned: notePinned, onTogglePin: togglePin, onDelete: deleteOpenNote }
            : null
        }
        onOpenTree={openTree}
        onOpenAccount={openAccount}
      />
      <Animated.View
        style={[
          styles.content,
          {
            backgroundColor: theme.color(editorVisible ? "theme-bg-editor" : "background"),
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
          bottomInset,
        ]}
      >
        <View style={editorVisible ? styles.hidden : styles.slot}>{children}</View>
        <SealedNoteGate active={editorVisible}>
          <EditorHost visible={editorVisible} />
        </SealedNoteGate>
      </Animated.View>
      <TabBar
        tab={tabForScreen(path, params)}
        keyboard={keyboard}
        height={barHeight}
        onCreateNote={createHere}
      />
      <EdgeSwipeZones
        onOpen={(side) => {
          if (side === "right") openAccount();
          else if (back === null) openTree();
          else goBack();
        }}
      />
      <SideSheet
        side="left"
        open={chrome.sheet === "tree"}
        title="Notes"
        onClose={chrome.closeSheet}
        overlay={sheetToast}
      >
        <TreeView onOpenNote={showActiveNote} />
      </SideSheet>
      <SideSheet
        side="right"
        open={chrome.sheet === "account"}
        title="Account"
        onClose={chrome.closeSheet}
        overlay={sheetToast}
      >
        <AccountPanel />
      </SideSheet>
      <SideSheet
        side="right"
        open={chrome.sheet === "lock"}
        title="Locked notes"
        onClose={chrome.closeSheet}
        overlay={sheetToast}
      >
        <LockSettingsView />
      </SideSheet>
      {chrome.sheet === null ? <ToastHost inset={liveInset} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    flex: 1,
    minHeight: 0,
  },
  slot: {
    flex: 1,
    minHeight: 0,
  },
  hidden: {
    display: "none",
  },
});
