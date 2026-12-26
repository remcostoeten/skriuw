import type { Node as ProseMirrorNode } from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";

const EXTENSIONS: ReadonlyMap<string, string> = new Map([
  ["audio/webm", "weba"],
  ["audio/ogg", "ogg"],
  ["audio/mp4", "m4a"],
  ["audio/mpeg", "mp3"],
  ["audio/wav", "wav"],
]);

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Names a recording after when it was made, so the note and gallery can tell them apart. */
export function recordingFileName(at: Date, mimeType: string): string {
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  const time = `${pad(at.getHours())}.${pad(at.getMinutes())}`;
  return `Recording ${day} ${time}.${EXTENSIONS.get(mimeType) ?? "weba"}`;
}

function paragraphs(state: EditorState, transcript: string): ProseMirrorNode[] {
  const { schema } = state;
  const paragraph = schema.nodes.paragraph;
  const hardBreak = schema.nodes.hard_break;
  if (!paragraph || !hardBreak) return [];
  return transcript
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .map((block) => {
      const inline = block
        .split("\n")
        .flatMap((line, index) => [
          ...(index > 0 ? [hardBreak.create()] : []),
          ...(line.trim() ? [schema.text(line.trim())] : []),
        ]);
      return paragraph.create(null, inline);
    });
}

/**
 * @name insertTranscript
 * @description Puts a reviewed transcript as paragraphs under the recording it
 * came from. Null when that recording is not in the rendered document.
 *
 * @example
 * const tr = insertTranscript(view.state, recording.refId, "What was said");
 */
export function insertTranscript(
  state: EditorState,
  refId: string,
  transcript: string,
): Transaction | null {
  let after: number | null = null;
  state.doc.descendants((node, position) => {
    if (after !== null) return false;
    if (node.type.name === "media" && node.attrs.refId === refId) {
      after = position + node.nodeSize;
      return false;
    }
    return true;
  });
  const blocks = paragraphs(state, transcript);
  if (after === null || blocks.length === 0) return null;
  return state.tr.insert(after, blocks).scrollIntoView();
}
