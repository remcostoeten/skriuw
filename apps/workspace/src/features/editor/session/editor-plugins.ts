import {
  dimsFocusParagraphs,
  showsEditorLineNumbers,
  usesTypewriterScrolling,
} from "@/features/settings/settings-model";
import type { Plugin } from "prosemirror-state";
import { providedPlugins } from "../extensions";
import { createFocusDimPlugin } from "../focus/dim";
import { createNativeCaretPlugin } from "../focus/native-caret";
import { createTypewriterPlugin } from "../focus/typewriter-scroll";
import { createLineNumbersPlugin } from "../line-numbers/gutter";
import { linesBefore } from "../line-numbers/model";
import { createProductPlugins } from "../schema";
import { type VimHost, createVimPlugin } from "../vim/plugin";
import type { EditorSession } from "./session";

export function assembleEditorPlugins(session: EditorSession, vimHost: VimHost): Plugin[] {
  const { store } = session;
  const extensionPlugins = providedPlugins(store);
  return [
    createVimPlugin(vimHost),
    ...extensionPlugins,
    ...createProductPlugins(),
    createTypewriterPlugin({
      enabled: () => usesTypewriterScrolling(store.getState().settings),
      scrollContainer: () => session.scrollHost,
    }),
    createFocusDimPlugin(() => dimsFocusParagraphs(store.getState().settings)),
    ...(navigator.vendor?.startsWith("Apple") ? [createNativeCaretPlugin()] : []),
    createLineNumbersPlugin({
      enabled: () => showsEditorLineNumbers(store.getState().settings),
      firstNumber: () => {
        const bounded = session.activeEntry()?.bounded;
        return bounded ? 1 + linesBefore(bounded.fullDocument(), bounded.windowStart()) : 1;
      },
    }),
  ];
}
