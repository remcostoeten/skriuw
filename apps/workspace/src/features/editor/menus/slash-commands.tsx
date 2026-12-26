import type { ReactNode } from "react";
import { setBlockType, wrapIn } from "prosemirror-commands";
import { wrapInList } from "prosemirror-schema-list";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import { NodeSelection, TextSelection, type Command } from "prosemirror-state";
import { findWrapping } from "prosemirror-transform";
import type { EditorView } from "prosemirror-view";
import {
  ChevronRightIcon,
  CopyIcon,
  DatabaseIcon,
  HashIcon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  Heading4Icon,
  Heading5Icon,
  Heading6Icon,
  ImageIcon,
  InfoIcon,
  ListIcon,
  ListOrderedIcon,
  ListTodoIcon,
  MathFormulaIcon,
  MicIcon,
  MinusIcon,
  MusicIcon,
  PaperclipIcon,
  PencilIcon,
  SmileIcon,
  SquareCodeIcon,
  TableIcon,
  TextQuoteIcon,
  TypeIcon,
  VideoIcon,
  WarningIcon,
  WaypointsIcon,
} from "@/shared/icons/static";
import { createDefaultDiagram, diagramTemplates, type DiagramModel } from "../diagrams/model";
import { mermaidTemplates, type MermaidTemplate } from "../diagrams/mermaid-render";
import { emojiEntries } from "./emoji";
import { providedAssistant } from "../extensions";
import { insertCallout } from "../schema/callouts";
import { insertFootnote } from "../schema/footnotes";
import {
  productSchema,
  setLineBlockType,
  wrapLineInCheckList,
  type MediaKind,
  type SlashTrigger,
} from "../schema";
import { insertTask } from "../tasks/promotion";
import { insertInlineMath, insertMathBlock } from "../math/commands";
import { hasTauriRuntime } from "@/platform/runtime/runtime";
import { t } from "@/shared/i18n/translate";

export type SlashAction =
  | "pick-image"
  | "pick-video"
  | "open-emoji"
  | "import-excalidraw"
  | "dictate"
  | "record-audio"
  | "copy-block-reference";

export type SlashCommand = {
  id: string;
  label: string;
  subtext: string;
  group: string;
  aliases: readonly string[];
  icon: ReactNode;
  command: Command;
  action?: SlashAction;
};

const EMOJI_RESULT_LIMIT = 60;

function requiredNode(name: string) {
  const node = productSchema.nodes[name];
  if (!node) {
    throw new Error(`product schema is missing node ${name}`);
  }
  return node;
}

const HEADING_LEVELS = [1, 2, 3, 4, 5, 6] as const;

const headingIcons = [
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  Heading4Icon,
  Heading5Icon,
  Heading6Icon,
];

const headingSubtexts = [
  "editor.headingDescription1",
  "editor.headingDescription2",
  "editor.headingDescription3",
  "editor.headingDescription4",
  "editor.headingDescription5",
  "editor.headingDescription6",
] as const;

function headingCommands(): SlashCommand[] {
  return HEADING_LEVELS.map((level) => {
    const Icon = headingIcons[level - 1]!;
    return {
      id: `heading-${level}`,
      get label() {
        return t("editor.headingLevel", { level });
      },
      get subtext() {
        return t(headingSubtexts[level - 1]!);
      },
      get group() {
        return t("editor.groupBasic");
      },
      aliases: [
        `h${level}`,
        "#".repeat(level),
        ...(level === 1 ? ["title"] : []),
        ...(level === 2 ? ["subtitle"] : []),
      ],
      icon: <Icon size={16} />,
      command: setBlockType(requiredNode("heading"), { level }),
    };
  });
}

function toggleHeadingCommands(): SlashCommand[] {
  return ([1, 2, 3] as const).map((level) => {
    const Icon = headingIcons[level - 1]!;
    return {
      id: `toggle-heading-${level}`,
      get label() {
        return t("editor.toggleHeadingLevel", { level });
      },
      get subtext() {
        return t("editor.toggleHeadingDescription");
      },
      get group() {
        return t("editor.groupLists");
      },
      aliases: [`th${level}`, "collapse", "expand", "disclosure", "fold"],
      icon: <Icon size={16} />,
      command: wrapInToggleHeading(level),
    };
  });
}

const CALLOUT_CHOICES = [
  {
    kind: "note",
    get label() {
      return t("editor.slashCallout");
    },
    get subtext() {
      return t("editor.slashCalloutDescription");
    },
    aliases: ["note", "admonition"],
    Icon: InfoIcon,
  },
  {
    kind: "tip",
    get label() {
      return t("editor.slashTipCallout");
    },
    get subtext() {
      return t("editor.slashTipCalloutDescription");
    },
    aliases: ["tip", "hint"],
    Icon: InfoIcon,
  },
  {
    kind: "warning",
    get label() {
      return t("editor.slashWarningCallout");
    },
    get subtext() {
      return t("editor.slashWarningCalloutDescription");
    },
    aliases: ["warning", "caution"],
    Icon: WarningIcon,
  },
  {
    kind: "danger",
    get label() {
      return t("editor.slashDangerCallout");
    },
    get subtext() {
      return t("editor.slashDangerCalloutDescription");
    },
    aliases: ["danger", "error"],
    Icon: WarningIcon,
  },
] as const;

function calloutCommands(): SlashCommand[] {
  return CALLOUT_CHOICES.map((choice) => {
    const { kind, aliases, Icon } = choice;
    return {
      id: kind === "note" ? "callout" : `callout-${kind}`,
      get label() {
        return choice.label;
      },
      get subtext() {
        return choice.subtext;
      },
      get group() {
        return t("editor.groupBlocks");
      },
      aliases,
      icon: <Icon size={16} />,
      command: insertCallout(kind),
    };
  });
}

function mediaCommands(): SlashCommand[] {
  return [
    {
      id: "video",
      get label() {
        return t("editor.slashVideo");
      },
      get subtext() {
        return t("editor.slashVideoDescription");
      },
      get group() {
        return t("editor.groupMedia");
      },
      aliases: ["movie", "mp4", "youtube", "embed", "clip"],
      icon: <VideoIcon size={16} />,
      command: () => true,
      action: "pick-video",
    },
    {
      id: "audio",
      get label() {
        return t("editor.slashAudio");
      },
      get subtext() {
        return t("editor.slashAudioDescription");
      },
      get group() {
        return t("editor.groupMedia");
      },
      aliases: ["sound", "mp3", "music", "podcast", "embed"],
      icon: <MusicIcon size={16} />,
      command: insertMedia("audio"),
    },
    {
      id: "record-audio",
      get label() {
        return t("editor.slashRecordAudio");
      },
      get subtext() {
        return t("editor.slashRecordAudioDescription");
      },
      get group() {
        return t("editor.groupMedia");
      },
      aliases: ["voice memo", "recording", "microphone"],
      icon: <MicIcon size={16} />,
      command: () => true,
      action: "record-audio",
    },
    {
      id: "file",
      get label() {
        return t("editor.slashFile");
      },
      get subtext() {
        return t("editor.slashFileDescription");
      },
      get group() {
        return t("editor.groupMedia");
      },
      aliases: ["attachment", "document", "download", "pdf"],
      icon: <PaperclipIcon size={16} />,
      command: insertMedia("file"),
    },
  ];
}

export const slashCommands: SlashCommand[] = [
  {
    id: "text",
    get label() {
      return t("editor.slashText");
    },
    get subtext() {
      return t("editor.slashTextDescription");
    },
    get group() {
      return t("editor.groupBasic");
    },
    aliases: ["paragraph", "plain", "p"],
    icon: <TypeIcon size={16} />,
    command: setBlockType(requiredNode("paragraph")),
  },
  ...headingCommands(),
  {
    id: "bullet-list",
    get label() {
      return t("editor.slashBulletList");
    },
    get subtext() {
      return t("editor.slashBulletListDescription");
    },
    get group() {
      return t("editor.groupLists");
    },
    aliases: ["ul", "unordered", "bullets"],
    icon: <ListIcon size={16} />,
    command: wrapInList(requiredNode("bullet_list")),
  },
  {
    id: "ordered-list",
    get label() {
      return t("editor.slashOrderedList");
    },
    get subtext() {
      return t("editor.slashOrderedListDescription");
    },
    get group() {
      return t("editor.groupLists");
    },
    aliases: ["ol", "ordered", "numbers"],
    icon: <ListOrderedIcon size={16} />,
    command: wrapInList(requiredNode("ordered_list")),
  },
  {
    id: "check-list",
    get label() {
      return t("editor.slashCheckList");
    },
    get subtext() {
      return t("editor.slashCheckListDescription");
    },
    get group() {
      return t("editor.groupLists");
    },
    aliases: ["checkbox", "checklist"],
    icon: <ListTodoIcon size={16} />,
    command: wrapLineInCheckList,
  },
  {
    id: "task",
    get label() {
      return t("editor.slashTask");
    },
    get subtext() {
      return t("editor.slashTaskDescription");
    },
    get group() {
      return t("editor.groupLists");
    },
    aliases: ["todo", "task"],
    icon: <ListTodoIcon size={16} />,
    command: insertTask,
  },
  {
    id: "toggle-list",
    get label() {
      return t("editor.slashToggleList");
    },
    get subtext() {
      return t("editor.slashToggleListDescription");
    },
    get group() {
      return t("editor.groupLists");
    },
    aliases: ["collapse", "expand", "disclosure"],
    icon: <ChevronRightIcon size={16} />,
    command: wrapInList(requiredNode("toggle_list")),
  },
  ...toggleHeadingCommands(),
  {
    id: "quote",
    get label() {
      return t("editor.slashQuote");
    },
    get subtext() {
      return t("editor.slashQuoteDescription");
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["blockquote", "citation"],
    icon: <TextQuoteIcon size={16} />,
    command: wrapIn(requiredNode("blockquote")),
  },
  ...calloutCommands(),
  {
    id: "footnote",
    get label() {
      return t("editor.slashFootnote");
    },
    get subtext() {
      return t("editor.slashFootnoteDescription");
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["fn", "endnote"],
    icon: <HashIcon size={16} />,
    command: insertFootnote,
  },
  {
    id: "code",
    get label() {
      return t("editor.slashCodeBlock");
    },
    get subtext() {
      return t("editor.slashCodeBlockDescription");
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["codeblock", "fence", "pre", "snippet"],
    icon: <SquareCodeIcon size={16} />,
    command: setLineBlockType(requiredNode("code_block")),
  },
  {
    id: "diagram",
    get label() {
      return t("editor.slashDiagram");
    },
    get subtext() {
      return t("editor.slashDiagramDescription");
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["mermaid", "flowchart", "graph", "nodes", "workflow"],
    icon: <WaypointsIcon size={16} />,
    command: insertDiagram(createDefaultDiagram),
  },
  ...diagramTemplates.map((template) => ({
    id: template.id,
    get label() {
      return template.label;
    },
    get subtext() {
      return template.subtext;
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["diagram", ...template.aliases],
    icon: <WaypointsIcon size={16} />,
    command: insertDiagram(template.create),
  })),
  ...mermaidTemplates.map((template) => ({
    id: template.id,
    get label() {
      return template.label;
    },
    get subtext() {
      return template.subtext;
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["diagram", ...template.aliases],
    icon: <WaypointsIcon size={16} />,
    command: insertMermaidFence(template),
  })),
  {
    id: "excalidraw",
    get label() {
      return t("editor.slashExcalidraw");
    },
    get subtext() {
      return t("editor.slashExcalidrawDescription");
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["drawing", "draw", "sketch", "whiteboard", "canvas", "excalidraw"],
    icon: <PencilIcon size={16} />,
    command: insertBlockNode(() => requiredNode("excalidraw").create()),
  },
  {
    id: "excalidraw-import",
    get label() {
      return t("editor.slashExcalidrawImport");
    },
    get subtext() {
      return t("editor.slashExcalidrawImportDescription");
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["drawing", "excalidraw", "import", "open", "file"],
    icon: <PencilIcon size={16} />,
    command: () => true,
    action: "import-excalidraw",
  },
  {
    id: "database-board",
    get label() {
      return t("editor.slashDatabaseBoard");
    },
    get subtext() {
      return t("editor.slashDatabaseBoardDescription");
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["database", "board", "kanban", "folder", "properties"],
    icon: <DatabaseIcon size={16} />,
    command: insertBlockNode(() => requiredNode("database_view").create()),
  },
  {
    id: "block-reference",
    get label() {
      return t("editor.slashBlockReference");
    },
    get subtext() {
      return t("editor.slashBlockReferenceDescription");
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["embed", "transclude", "anchor", "link to block"],
    icon: <CopyIcon size={16} />,
    command: () => true,
    action: "copy-block-reference",
  },
  {
    id: "math-block",
    get label() {
      return t("editor.slashMathBlock");
    },
    get subtext() {
      return t("editor.slashMathBlockDescription");
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["math", "equation", "formula", "latex", "tex", "katex"],
    icon: <MathFormulaIcon size={16} />,
    command: insertMathBlock,
  },
  {
    id: "inline-math",
    get label() {
      return t("editor.slashInlineMath");
    },
    get subtext() {
      return t("editor.slashInlineMathDescription");
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["inlinemath", "math", "equation", "formula", "latex", "tex", "katex"],
    icon: <MathFormulaIcon size={16} />,
    command: insertInlineMath,
  },
  {
    id: "table",
    get label() {
      return t("editor.slashTable");
    },
    get subtext() {
      return t("editor.slashTableDescription");
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["grid", "spreadsheet", "rows", "columns"],
    icon: <TableIcon size={16} />,
    command: insertTable,
  },
  {
    id: "divider",
    get label() {
      return t("editor.slashDivider");
    },
    get subtext() {
      return t("editor.slashDividerDescription");
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["hr", "rule", "separator", "line"],
    icon: <MinusIcon size={16} />,
    command: insertHorizontalRule,
  },
  {
    id: "emoji",
    get label() {
      return t("editor.slashEmoji");
    },
    get subtext() {
      return t("editor.slashEmojiDescription");
    },
    get group() {
      return t("editor.groupBlocks");
    },
    aliases: ["emote", "emotion", "smiley", "face", "symbol"],
    icon: <SmileIcon size={16} />,
    command: () => true,
    action: "open-emoji",
  },
  {
    id: "image",
    get label() {
      return t("editor.slashImage");
    },
    get subtext() {
      return t("editor.slashImageDescription");
    },
    get group() {
      return t("editor.groupMedia");
    },
    aliases: ["img", "picture", "photo", "upload"],
    icon: <ImageIcon size={16} />,
    command: () => true,
    action: "pick-image",
  },
  ...mediaCommands(),
  ...dictationCommands(),
];

function dictationCommands(): SlashCommand[] {
  if (!hasTauriRuntime()) return [];
  return [
    {
      id: "dictate",
      get label() {
        return t("editor.slashDictate");
      },
      get subtext() {
        return t("editor.slashDictateDescription");
      },
      get group() {
        return t("editor.groupMedia");
      },
      aliases: [
        "voice",
        "audio",
        "speech",
        "speech to text",
        "stt",
        "talk",
        "speak",
        "dictation",
        "microphone",
        "mic",
        "record",
        "transcribe",
        "prompt",
      ],
      icon: <MicIcon size={16} />,
      command: () => true,
      action: "dictate",
    },
  ];
}

const EMOJI_GROUPS = {
  Smileys: "editor.emojiSmileys",
  Gestures: "editor.emojiGestures",
  People: "editor.emojiPeople",
  Animals: "editor.emojiAnimals",
  Food: "editor.emojiFood",
  Activity: "editor.emojiActivity",
  Travel: "editor.emojiTravel",
  Objects: "editor.emojiObjects",
  Symbols: "editor.emojiSymbols",
} as const;

export const emojiCommands: SlashCommand[] = emojiEntries.map((entry) => ({
  id: `emoji-${entry.shortcode}`,
  label: entry.name,
  subtext: `:${entry.shortcode}:`,
  get group() {
    return t(EMOJI_GROUPS[entry.group]);
  },
  aliases: [entry.shortcode, ...entry.keywords],
  icon: entry.char,
  command: insertText(entry.char),
}));

function insertText(text: string): Command {
  return (state, dispatch) => {
    if (dispatch) {
      dispatch(state.tr.insertText(text).scrollIntoView());
    }
    return true;
  };
}

/**
 * A toggle summary is a heading node rather than a styled paragraph so it keeps
 * feeding the note outline and heading navigation.
 */
function wrapInToggleHeading(level: number): Command {
  return (state, dispatch) => {
    const toggleItem = requiredNode("toggle_item");
    const heading = requiredNode("heading");
    const { $from } = state.selection;
    if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      if ($from.node(depth).type !== toggleItem) continue;
      return setBlockType(heading, { level })(state, dispatch);
    }
    const range = $from.blockRange();
    if (!range) return false;
    const wrapping = findWrapping(range, requiredNode("toggle_list"));
    if (!wrapping) return false;
    if (dispatch) {
      const transaction = state.tr.wrap(range, wrapping);
      const $summary = transaction.doc.resolve(transaction.mapping.map(state.selection.from));
      transaction.setNodeMarkup($summary.before($summary.depth), heading, { level });
      dispatch(transaction.scrollIntoView());
    }
    return true;
  };
}

export function insertMedia(kind: MediaKind): Command {
  return (state, dispatch) => {
    const media = requiredNode("media");
    const paragraph = requiredNode("paragraph");
    if (dispatch) {
      const node = media.create({ kind, src: "", title: "" });
      const transaction = state.tr.replaceSelectionWith(node);
      const insertedAt = findNodePosition(transaction.doc, node);
      if (insertedAt !== null) {
        const afterMedia = insertedAt + node.nodeSize;
        if (!transaction.doc.resolve(afterMedia).nodeAfter) {
          transaction.insert(afterMedia, paragraph.create());
        }
        transaction.setSelection(NodeSelection.create(transaction.doc, insertedAt));
      }
      dispatch(transaction.scrollIntoView());
    }
    return true;
  };
}

function insertHorizontalRule(
  state: Parameters<Command>[0],
  dispatch?: Parameters<Command>[1],
): boolean {
  const horizontalRule = requiredNode("horizontal_rule");
  const paragraph = requiredNode("paragraph");
  if (dispatch) {
    const transaction = state.tr.replaceSelectionWith(horizontalRule.create());
    const afterRule = transaction.selection.to;
    if (!transaction.doc.resolve(afterRule).nodeAfter) {
      transaction.insert(afterRule, paragraph.create());
    }
    transaction.setSelection(TextSelection.near(transaction.doc.resolve(afterRule), 1));
    dispatch(transaction.scrollIntoView());
  }
  return true;
}

function insertDiagram(createModel: () => DiagramModel): Command {
  return insertBlockNode(() => requiredNode("diagram").create({ model: createModel() }));
}

function insertBlockNode(createNode: () => ProseMirrorNode): Command {
  return function insertBlockNodeCommand(state, dispatch) {
    const paragraph = requiredNode("paragraph");
    if (dispatch) {
      const node = createNode();
      const transaction = state.tr.replaceSelectionWith(node);
      const insertedAt = findNodePosition(transaction.doc, node);
      if (insertedAt !== null) {
        const afterNode = insertedAt + node.nodeSize;
        if (!transaction.doc.resolve(afterNode).nodeAfter) {
          transaction.insert(afterNode, paragraph.create());
        }
        transaction.setSelection(NodeSelection.create(transaction.doc, insertedAt));
      }
      dispatch(transaction.scrollIntoView());
    }
    return true;
  };
}

/**
 * Inserts a `mermaid` code block from a family template and opens it in source
 * mode, with the caret on the first token the template expects to be replaced.
 */
function insertMermaidFence(template: MermaidTemplate): Command {
  return function insertMermaidFenceCommand(state, dispatch) {
    const codeBlock = requiredNode("code_block");
    const paragraph = requiredNode("paragraph");
    if (dispatch) {
      const node = codeBlock.create({ params: "mermaid" }, productSchema.text(template.source));
      const transaction = state.tr.replaceSelectionWith(node);
      const insertedAt = findNodePosition(transaction.doc, node);
      if (insertedAt !== null) {
        const afterBlock = insertedAt + node.nodeSize;
        if (!transaction.doc.resolve(afterBlock).nodeAfter) {
          transaction.insert(afterBlock, paragraph.create());
        }
        transaction.setSelection(
          TextSelection.create(transaction.doc, insertedAt + 1 + template.caret),
        );
      }
      dispatch(transaction.scrollIntoView());
    }
    return true;
  };
}

const TABLE_COLUMNS = 3;
const TABLE_BODY_ROWS = 2;

function tableRow(cellType: ReturnType<typeof requiredNode>) {
  const cells = Array.from({ length: TABLE_COLUMNS }, () => cellType.createAndFill());
  if (cells.some((cell) => cell === null)) return null;
  return requiredNode("table_row").createAndFill(
    null,
    cells as NonNullable<(typeof cells)[number]>[],
  );
}

function insertTable(state: Parameters<Command>[0], dispatch?: Parameters<Command>[1]): boolean {
  const header = tableRow(requiredNode("table_header"));
  if (!header) return false;
  const rows = [header];
  for (let index = 0; index < TABLE_BODY_ROWS; index += 1) {
    const row = tableRow(requiredNode("table_cell"));
    if (!row) return false;
    rows.push(row);
  }
  const table = requiredNode("table").createAndFill(null, rows);
  if (!table) return false;
  if (dispatch) {
    const paragraph = requiredNode("paragraph");
    const transaction = state.tr.replaceSelectionWith(table);
    const tableStart = findNodePosition(transaction.doc, table);
    if (tableStart !== null) {
      const afterTable = tableStart + table.nodeSize;
      if (!transaction.doc.resolve(afterTable).nodeAfter) {
        transaction.insert(afterTable, paragraph.create());
      }
      transaction.setSelection(TextSelection.near(transaction.doc.resolve(tableStart), 1));
    }
    dispatch(transaction.scrollIntoView());
  }
  return true;
}

/**
 * `replaceSelectionWith` leaves the selection after the inserted node whenever
 * a text position exists there, so the node's own position has to be recovered
 * by identity: the transaction inserts the very node instance handed to it.
 */
function findNodePosition(doc: ProseMirrorNode, target: ProseMirrorNode): number | null {
  let found: number | null = null;
  doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (node === target) {
      found = pos;
      return false;
    }
    return true;
  });
  return found;
}

function matchScore(command: SlashCommand, needle: string): number | null {
  if (needle.length === 0) return 0;
  const label = command.label.toLowerCase();
  if (label.startsWith(needle)) return 0;
  if (command.aliases.some((alias) => alias.startsWith(needle))) return 1;
  if (label.includes(needle) || command.id.includes(needle)) return 2;
  if (command.aliases.some((alias) => alias.includes(needle))) return 3;
  return null;
}

function rankCommands(commands: readonly SlashCommand[], query: string): SlashCommand[] {
  const needle = query.trim().toLowerCase();
  return commands
    .map((command, order) => ({ command, order, score: matchScore(command, needle) }))
    .filter((entry): entry is typeof entry & { score: number } => entry.score !== null)
    .sort((left, right) => left.score - right.score || left.order - right.order)
    .map((entry) => entry.command);
}

/**
 * Filters commands the way the v1 suggestion menu does: label and aliases both
 * match, prefix matches rank above substring matches, and the original
 * (grouped) order is kept as the tiebreak.
 */
export function filterSlashCommands(query: string): SlashCommand[] {
  // A host without a recorder, such as the mobile editor, must not offer one.
  const records = providedAssistant()?.recordAudio !== undefined;
  return rankCommands(
    records ? slashCommands : slashCommands.filter((command) => command.action !== "record-audio"),
    query,
  );
}

export function filterEmojiCommands(query: string): SlashCommand[] {
  return rankCommands(emojiCommands, query).slice(0, EMOJI_RESULT_LIMIT);
}

export function filterSlashItems(trigger: SlashTrigger, query: string): SlashCommand[] {
  return trigger === ":" ? filterEmojiCommands(query) : filterSlashCommands(query);
}

/**
 * Removes the typed trigger and runs the command, returning the command's
 * `action` when it needs host state the `Command` signature cannot reach (the
 * workspace store and active note id). The caller performs that follow-up.
 */
export function applySlashCommand(
  view: EditorView,
  command: SlashCommand,
  trigger: SlashTrigger = "/",
): SlashAction | null {
  const { $from } = view.state.selection;
  const start = $from.start();
  const before = $from.parent.textBetween(0, $from.parentOffset, "\0", "\0");
  const triggerIndex = before.lastIndexOf(trigger);
  const from = triggerIndex >= 0 ? start + triggerIndex : start;
  view.dispatch(view.state.tr.delete(from, $from.pos));
  if (!command.action) {
    command.command(view.state, view.dispatch, view);
  }
  view.focus();
  return command.action ?? null;
}
