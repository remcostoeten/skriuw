import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import type { PromptInputShape } from "@skriuw/renderer-core/contracts/workspace";
import {
  MAX_PROMPT_SYSTEM_BYTES,
  promptDraftError,
  type PromptDraft,
  type PromptLibraryEntry,
} from "@/features/ai/prompts";
import { cn } from "@skriuw/shared/helpers/cn";
import { Select } from "@/shared/ui/select";
import {
  settingsButton,
  settingsButtonDanger,
  settingsGroupHint,
  settingsTextInput,
} from "@/shared/ui/settings-controls";

type Props = {
  entries: readonly PromptLibraryEntry[];
  draft: PromptDraft | null;
  editingKey: string | null;
  onEdit: (entry: PromptLibraryEntry) => void;
  onDraftChange: (change: Partial<PromptDraft>) => void;
  onSave: () => void;
  onCancel: () => void;
  onDuplicate: (entry: PromptLibraryEntry) => void;
  onReset: (entry: PromptLibraryEntry) => void;
  onDelete: (entry: PromptLibraryEntry) => void;
  onCreate: () => void;
};

const INPUT_SHAPES: readonly { value: PromptInputShape; label: string }[] = [
  {
    value: "selection",
    get label() {
      return t("settingsAi.selectedText");
    },
  },
  {
    value: "note",
    get label() {
      return t("settingsAi.wholeNote");
    },
  },
  {
    value: "freeform",
    get label() {
      return t("settingsAi.anythingYouType");
    },
  },
];

const fieldLabelClass = "mb-1 block text-[11px] font-medium text-theme-secondary";
const textareaClass =
  "min-h-[96px] w-full resize-y rounded-lg border border-border bg-background px-2.5 py-[6px] font-mono text-[12px] leading-[1.5] text-foreground outline-none transition-[background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:border-theme-btn-outline focus-visible:border-ring";

function originLabel(origin: PromptLibraryEntry["origin"]): string | null {
  if (origin === "customised") {
    return t("settingsAi.modified");
  }
  return origin === "user" ? t("settingsAi.yours") : null;
}

export function PromptLibraryPanel({
  entries,
  draft,
  editingKey,
  onEdit,
  onDraftChange,
  onSave,
  onCancel,
  onDuplicate,
  onReset,
  onDelete,
  onCreate,
}: Props) {
  const t = useT();
  return (
    <div className="py-2">
      <p className={settingsGroupHint}>{t("settingsAi.theInstructionsBehindEachWritingAction")}</p>
      <ul className="flex list-none flex-col gap-1.5 p-0">
        {entries.map((entry) => (
          <li key={entry.key}>
            {editingKey === entry.key && draft !== null ? (
              <PromptEditor
                draft={draft}
                onDraftChange={onDraftChange}
                onSave={onSave}
                onCancel={onCancel}
              />
            ) : (
              <PromptRow
                entry={entry}
                onEdit={onEdit}
                onDuplicate={onDuplicate}
                onReset={onReset}
                onDelete={onDelete}
              />
            )}
          </li>
        ))}
      </ul>
      {editingKey === "new" && draft !== null ? (
        <div className="mt-1.5">
          <PromptEditor
            draft={draft}
            onDraftChange={onDraftChange}
            onSave={onSave}
            onCancel={onCancel}
          />
        </div>
      ) : (
        <button type="button" className={cn(settingsButton, "mt-3")} onClick={onCreate}>
          {t("settingsAi.newPrompt")}
        </button>
      )}
    </div>
  );
}

type RowProps = Pick<Props, "onEdit" | "onDuplicate" | "onReset" | "onDelete"> & {
  entry: PromptLibraryEntry;
};

function PromptRow({ entry, onEdit, onDuplicate, onReset, onDelete }: RowProps) {
  const t = useT();
  const badge = originLabel(entry.origin);
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-border/60 bg-theme-deep px-3 py-2">
      <span className="flex min-w-0 flex-col gap-[3px]">
        <span className="flex items-center gap-2 text-[13px] text-foreground">
          <span className="truncate">{entry.name}</span>
          {badge === null ? null : (
            <span className="shrink-0 rounded-full border border-border px-1.5 py-px text-[10px] text-theme-secondary">
              {badge}
            </span>
          )}
        </span>
        <span className="line-clamp-2 text-[11px] leading-[1.4] text-theme-secondary">
          {entry.systemPrompt}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <button type="button" className={settingsButton} onClick={() => onEdit(entry)}>
          {t("settingsAi.edit")}
        </button>
        <button type="button" className={settingsButton} onClick={() => onDuplicate(entry)}>
          {t("settingsAi.duplicate")}
        </button>
        {entry.origin === "customised" ? (
          <button
            type="button"
            className={cn(settingsButton, settingsButtonDanger)}
            onClick={() => onReset(entry)}
          >
            {t("settingsAi.reset")}
          </button>
        ) : null}
        {entry.origin === "user" ? (
          <button
            type="button"
            className={cn(settingsButton, settingsButtonDanger)}
            onClick={() => onDelete(entry)}
          >
            {t("settingsAi.delete")}
          </button>
        ) : null}
      </span>
    </div>
  );
}

type EditorProps = Pick<Props, "onDraftChange" | "onSave" | "onCancel"> & {
  draft: PromptDraft;
};

function PromptEditor({ draft, onDraftChange, onSave, onCancel }: EditorProps) {
  const t = useT();
  const error = promptDraftError(draft);
  return (
    <section
      aria-label={t("settingsAi.editNamed", {
        name: draft.name.trim().length === 0 ? t("settingsAi.promptFallback") : draft.name,
      })}
      className="rounded-lg border border-border bg-theme-deep px-3 py-2.5"
    >
      <label className="mb-2.5 block">
        <span className={fieldLabelClass}>{t("settingsAi.name")}</span>
        <input
          className={cn(settingsTextInput, "w-full")}
          value={draft.name}
          placeholder={t("settingsAi.namePlaceholder")}
          onChange={(event) => onDraftChange({ name: event.target.value })}
        />
      </label>
      <label className="mb-2.5 block">
        <span className={fieldLabelClass}>{t("settingsAi.systemPrompt")}</span>
        <textarea
          className={textareaClass}
          rows={5}
          value={draft.systemPrompt}
          maxLength={MAX_PROMPT_SYSTEM_BYTES}
          placeholder={t("settingsAi.tellTheModelWhatToDo")}
          onChange={(event) => onDraftChange({ systemPrompt: event.target.value })}
        />
      </label>
      <div className="mb-2.5 flex flex-wrap items-end gap-3">
        <div className="flex flex-col">
          <span className={fieldLabelClass}>{t("settingsAi.expects")}</span>
          <Select
            label={t("settingsAi.expects")}
            value={draft.inputShape}
            options={INPUT_SHAPES}
            onChange={(inputShape) => onDraftChange({ inputShape })}
            align="start"
          />
        </div>
        <label className="flex flex-col">
          <span className={fieldLabelClass}>{t("settingsAi.temperature")}</span>
          <input
            aria-label={t("settingsAi.temperature")}
            className={cn(settingsTextInput, "w-[110px]")}
            inputMode="decimal"
            placeholder={t("settingsAi.temperatureDefault")}
            value={draft.temperature}
            onChange={(event) => onDraftChange({ temperature: event.target.value })}
          />
        </label>
        <label className="flex flex-col">
          <span className={fieldLabelClass}>{t("settingsAi.maxOutputBytes")}</span>
          <input
            aria-label={t("settingsAi.maxOutputBytes")}
            className={cn(settingsTextInput, "w-[130px]")}
            inputMode="numeric"
            value={draft.maxOutputBytes}
            onChange={(event) => onDraftChange({ maxOutputBytes: event.target.value })}
          />
        </label>
      </div>
      {error === null ? null : (
        <p role="alert" className="mb-2 text-[11px] text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center gap-1.5">
        <button type="button" className={settingsButton} disabled={error !== null} onClick={onSave}>
          {t("settingsAi.save")}
        </button>
        <button type="button" className={settingsButton} onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </div>
    </section>
  );
}
