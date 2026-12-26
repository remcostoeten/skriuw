export type AiChatKind = "note" | "folder";

type Listener = (kind: AiChatKind) => void;

let listener: Listener | null = null;
let pending: AiChatKind | null = null;

export function registerAiChat(next: Listener): () => void {
  listener = next;
  if (pending !== null) {
    next(pending);
    pending = null;
  }
  return () => {
    if (listener === next) listener = null;
  };
}

/**
 * @name requestAiChat
 * @description Opens the chat over the open note or its folder, waiting for
 * the panel's chunk when it has not mounted yet.
 *
 * @example
 * requestAiChat("folder");
 */
export function requestAiChat(kind: AiChatKind): void {
  if (listener === null) pending = kind;
  else listener(kind);
}
