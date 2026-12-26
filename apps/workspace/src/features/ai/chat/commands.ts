import { t } from "@/shared/i18n/translate";
import type { AppCommand } from "@/commands/registry";
import { guardAiRegistrations } from "@/features/ai/opt-in-gate";
import { requestAiChat, type AiChatKind } from "./controller";

function chatCommand(kind: AiChatKind): AppCommand {
  return {
    id: `ai-chat-${kind}`,
    label: t(kind === "note" ? "ai.commandChatNote" : "ai.commandChatFolder"),
    group: "AI",
    keywords: ["ai", "chat", "ask", "question", "answer", kind],
    enabled: (state, ui) => ui.route === "notes" && state.activeNoteId !== null,
    run: () => requestAiChat(kind),
  };
}

export function aiChatCommands(enabled: boolean): readonly AppCommand[] {
  return guardAiRegistrations(enabled, () => [chatCommand("note"), chatCommand("folder")]);
}
