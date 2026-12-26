import type { ReactNode } from "react";
import {
  columnValueKind,
  filterOperators,
  isGroupableColumn,
  operatorNeedsValue,
} from "@skriuw/renderer-core/database/arrange";
import type { DatabaseColumn } from "@skriuw/renderer-core/database/columns";
import {
  MAX_DATABASE_FILTERS,
  MAX_DATABASE_SORTS,
  type DatabaseFilter,
  type DatabaseSort,
  type FilterOperator,
  type SortDirection,
} from "@skriuw/renderer-core/database/config";
import { PropertyPopover } from "@/features/note-chrome/property-editing";
import {
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  CloseIcon,
  FilterIcon,
  FolderIcon,
  LayoutDashboardIcon,
  ListIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  TableIcon,
} from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { Checkbox } from "@/shared/ui/checkbox";
import { Select } from "@/shared/ui/select";
import {
  chipClass,
  fieldSelectClass,
  ghostSelectClass,
  iconButtonClass,
  menuItemClass,
  outlineButtonClass,
  panelInputClass,
  quietActionClass,
  segmentButtonClass,
  segmentGroupClass,
  toolButtonClass,
} from "./styles";
import type { DatabaseModel } from "./use-database";
import { formatDateKey } from "./values";

type Props = {
  model: DatabaseModel;
  folderScoped: boolean;
  onNewNote: () => void;
  onLeaveSearch: () => void;
  onSuggest?: () => void;
};

type MenuProps = { model: DatabaseModel };

const OPERATOR_LABELS: Readonly<Record<FilterOperator, string>> = {
  get contains() {
    return t("database.opContains");
  },
  get "not-contains"() {
    return t("database.opNotContains");
  },
  get is() {
    return t("database.opIs");
  },
  get "is-not"() {
    return t("database.opIsNot");
  },
  get empty() {
    return t("database.opEmpty");
  },
  get "not-empty"() {
    return t("database.opNotEmpty");
  },
  get greater() {
    return t("database.opGreater");
  },
  get less() {
    return t("database.opLess");
  },
  get before() {
    return t("database.opBefore");
  },
  get after() {
    return t("database.opAfter");
  },
  get checked() {
    return t("database.opChecked");
  },
  get unchecked() {
    return t("database.opUnchecked");
  },
};

const DIRECTION_OPTIONS: readonly { value: SortDirection; label: string }[] = [
  {
    value: "asc",
    get label() {
      return t("database.ascending");
    },
  },
  {
    value: "desc",
    get label() {
      return t("database.descending");
    },
  },
];

function columnOptions(columns: readonly DatabaseColumn[]) {
  return columns.map((column) => ({ value: column.key, label: column.name }));
}

function Count({ value }: { value: number }) {
  if (value === 0) return null;
  return <span className="text-[10.5px] tabular-nums text-theme-dim">{value}</span>;
}

function MenuTrigger({
  icon,
  label,
  count,
  open,
  onToggle,
}: {
  icon: ReactNode;
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      className={cn(toolButtonClass, count > 0 && "text-foreground")}
      onClick={onToggle}
    >
      {icon}
      {label}
      <Count value={count} />
    </button>
  );
}

/**
 * The view's controls: layout, grouping, filters, sorts, column visibility,
 * subfolders, the quick title search and New. Every change except the search
 * is saved to this device's layout for the scope.
 */
export function DatabaseToolbar({
  model,
  folderScoped,
  onNewNote,
  onLeaveSearch,
  onSuggest,
}: Props) {
  const t = useT();
  const { view, columns } = model;
  const groupable = columns.filter(isGroupableColumn);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
        <div role="group" aria-label={t("database.layout")} className={segmentGroupClass}>
          <button
            type="button"
            aria-pressed={view.layout === "table"}
            className={segmentButtonClass}
            onClick={() => model.updateView({ layout: "table" })}
          >
            <TableIcon size={13} />
            {t("database.table")}
          </button>
          <button
            type="button"
            aria-pressed={view.layout === "board"}
            className={segmentButtonClass}
            onClick={() => model.updateView({ layout: "board" })}
          >
            <LayoutDashboardIcon size={13} />
            {t("database.board")}
          </button>
        </div>
        {view.layout === "board" && groupable.length > 0 && (
          <Select
            label={t("database.groupBy")}
            prefix={t("database.groupBy")}
            value={model.groupColumn?.key ?? ""}
            options={columnOptions(groupable)}
            onChange={(groupBy) => model.updateView({ groupBy })}
            align="start"
            className="ml-1"
            triggerClassName={ghostSelectClass}
            menuClassName="w-max min-w-44 max-w-72"
          />
        )}
        <span aria-hidden="true" className="mx-1.5 h-3.5 w-px bg-theme-divider" />
        <FilterMenu model={model} />
        <SortMenu model={model} />
        <PropertiesMenu model={model} />
        {folderScoped && (
          <button
            type="button"
            aria-pressed={view.subfolders}
            title={t("database.includeSubfolders")}
            className={cn(toolButtonClass, view.subfolders && "bg-theme-hover")}
            onClick={() => model.updateView({ subfolders: !view.subfolders })}
          >
            <FolderIcon size={13} />
            {t("database.subfolders")}
          </button>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <label className="group relative flex items-center">
            <span className="sr-only">{t("database.searchNamesLabel")}</span>
            <SearchIcon
              size={12}
              aria-hidden="true"
              className="pointer-events-none absolute left-2 text-theme-dim transition-colors duration-150 group-focus-within:text-foreground"
            />
            <input
              type="search"
              value={model.search}
              placeholder={t("database.searchNames")}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => model.setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && model.search !== "") {
                  event.stopPropagation();
                  model.setSearch("");
                } else if (event.key === "ArrowDown" || event.key === "Enter") {
                  event.preventDefault();
                  onLeaveSearch();
                }
              }}
              className={cn(panelInputClass, "w-44 pl-7 [&::-webkit-search-cancel-button]:hidden")}
            />
          </label>
          {onSuggest !== undefined && (
            <button type="button" className={quietActionClass} onClick={onSuggest}>
              <SparklesIcon size={12} />
              {t("database.suggestValues")}
            </button>
          )}
          <button
            type="button"
            className={outlineButtonClass}
            disabled={model.status !== "ready"}
            onClick={onNewNote}
          >
            <PlusIcon size={12} />
            {t("database.new")}
          </button>
        </div>
      </div>
      <ActiveRules model={model} />
    </div>
  );
}

function filterValueText(model: DatabaseModel, column: DatabaseColumn, value: string): string {
  const kind = columnValueKind(column);
  if (kind === "people") return model.people.get(value)?.name ?? "";
  if (kind === "date") return formatDateKey(value);
  return value;
}

function ActiveRules({ model }: MenuProps) {
  const t = useT();
  const { view, columns } = model;
  const { sorts, filters } = view;
  if (sorts.length === 0 && filters.length === 0) return null;
  return (
    <div
      role="group"
      aria-label={t("database.sortsAndFilters")}
      className="flex flex-wrap items-center gap-1.5"
    >
      {sorts.map((sort, index) => {
        const column = columns.find((entry) => entry.key === sort.column);
        const name = column?.name ?? t("database.missingProperty");
        return (
          <span key={`sort:${sort.column}`} className={chipClass}>
            <button
              type="button"
              title={t("database.reverseSort")}
              aria-label={t(
                sort.direction === "asc" ? "database.sortedAscending" : "database.sortedDescending",
                { name },
              )}
              className="inline-flex min-w-0 cursor-pointer items-center gap-1 outline-none hover:text-foreground focus-visible:text-foreground"
              onClick={() =>
                model.updateView({
                  sorts: sorts.map((entry, position) =>
                    position === index
                      ? { ...entry, direction: entry.direction === "asc" ? "desc" : "asc" }
                      : entry,
                  ),
                })
              }
            >
              {sort.direction === "asc" ? <ArrowUpIcon size={11} /> : <ArrowDownIcon size={11} />}
              <span className="truncate text-foreground">{name}</span>
            </button>
            <RemoveRule
              label={t("database.removeSortBy", { name })}
              onRemove={() =>
                model.updateView({ sorts: sorts.filter((_, position) => position !== index) })
              }
            />
          </span>
        );
      })}
      {filters.map((filter, index) => {
        const column = columns.find((entry) => entry.key === filter.column);
        const name = column?.name ?? t("database.missingProperty");
        const value =
          column && operatorNeedsValue(filter.operator)
            ? filterValueText(model, column, filter.value)
            : "";
        return (
          <span key={`filter:${index}`} className={chipClass}>
            <FilterIcon size={11} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">
              <span className="text-foreground">{name}</span> {OPERATOR_LABELS[filter.operator]}
              {value === "" ? null : <span className="text-foreground"> {value}</span>}
            </span>
            <RemoveRule
              label={t("database.removeFilterOn", { name })}
              onRemove={() =>
                model.updateView({ filters: filters.filter((_, position) => position !== index) })
              }
            />
          </span>
        );
      })}
      {sorts.length + filters.length > 1 && (
        <button
          type="button"
          className={cn(quietActionClass, "h-[22px] px-2 text-[11.5px]")}
          onClick={() => model.updateView({ sorts: [], filters: [] })}
        >
          {t("database.clearAll")}
        </button>
      )}
    </div>
  );
}

function RemoveRule({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="inline-flex h-full w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-r-md text-theme-dim outline-none transition-colors duration-150 hover:bg-theme-active hover:text-foreground focus-visible:bg-theme-active focus-visible:text-foreground"
      onClick={onRemove}
    >
      <CloseIcon size={10} />
    </button>
  );
}

function FilterMenu({ model }: MenuProps) {
  const t = useT();
  const { view, columns } = model;
  const filters = view.filters;

  function setFilters(next: readonly DatabaseFilter[]): void {
    model.updateView({ filters: next });
  }

  function addFilter(): void {
    const column = columns.find((entry) => entry.kind === "property") ?? columns[0];
    if (!column) return;
    const operator = filterOperators(column)[0] ?? "contains";
    setFilters([...filters, { column: column.key, operator, value: "" }]);
  }

  return (
    <PropertyPopover
      panelClassName="overflow-visible"
      renderTrigger={({ toggle, open }) => (
        <MenuTrigger
          icon={<FilterIcon size={13} />}
          label={t("database.filter")}
          count={filters.length}
          open={open}
          onToggle={toggle}
        />
      )}
    >
      {() => (
        <div className="flex w-[min(92vw,540px)] flex-col gap-1.5 p-2">
          <p className="m-0 px-1 text-[11.5px] text-theme-dim">
            {filters.length === 0 ? t("database.noFilters") : t("database.matchEveryFilter")}
          </p>
          {filters.map((filter, index) => (
            <FilterRow
              key={index}
              filter={filter}
              columns={columns}
              model={model}
              onChange={(next) =>
                setFilters(filters.map((entry, position) => (position === index ? next : entry)))
              }
              onRemove={() => setFilters(filters.filter((_, position) => position !== index))}
            />
          ))}
          <button
            type="button"
            className={menuItemClass}
            disabled={filters.length >= MAX_DATABASE_FILTERS || columns.length === 0}
            onClick={addFilter}
          >
            <PlusIcon size={12} />
            {t("database.addFilter")}
          </button>
        </div>
      )}
    </PropertyPopover>
  );
}

function FilterRow({
  filter,
  columns,
  model,
  onChange,
  onRemove,
}: {
  filter: DatabaseFilter;
  columns: readonly DatabaseColumn[];
  model: DatabaseModel;
  onChange: (filter: DatabaseFilter) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const column = columns.find((entry) => entry.key === filter.column);
  const operators = column ? filterOperators(column) : [];
  const inactive = column === undefined || !operators.includes(filter.operator);
  return (
    <div className="flex items-center gap-1.5">
      <Select
        label={t("database.filterProperty")}
        value={column ? filter.column : ""}
        placeholder={t("database.missingProperty")}
        options={columnOptions(columns)}
        onChange={(key) => {
          const next = columns.find((entry) => entry.key === key);
          if (!next) return;
          const nextOperators = filterOperators(next);
          const operator = nextOperators.includes(filter.operator)
            ? filter.operator
            : (nextOperators[0] ?? "contains");
          onChange({ column: key, operator, value: "" });
        }}
        align="start"
        className="w-36 shrink-0"
        triggerClassName={cn(fieldSelectClass, "w-full")}
        menuClassName="w-max min-w-44 max-w-72"
      />
      <Select
        label={t("database.filterCondition")}
        value={inactive ? "" : filter.operator}
        placeholder={t("database.condition")}
        disabled={column === undefined}
        options={operators.map((operator) => ({
          value: operator,
          label: OPERATOR_LABELS[operator],
        }))}
        onChange={(operator) => onChange({ ...filter, operator })}
        align="start"
        className="w-36 shrink-0"
        triggerClassName={cn(fieldSelectClass, "w-full")}
        menuClassName="w-max min-w-40"
      />
      <div className="min-w-0 flex-1">
        {column && operatorNeedsValue(filter.operator) && (
          <FilterValue
            column={column}
            value={filter.value}
            model={model}
            onChange={(value) => onChange({ ...filter, value })}
          />
        )}
      </div>
      <button
        type="button"
        aria-label={t("database.removeFilter")}
        className={iconButtonClass}
        onClick={onRemove}
      >
        <CloseIcon size={12} />
      </button>
    </div>
  );
}

function FilterValue({
  column,
  value,
  model,
  onChange,
}: {
  column: DatabaseColumn;
  value: string;
  model: DatabaseModel;
  onChange: (value: string) => void;
}) {
  const t = useT();
  const kind = columnValueKind(column);
  if (kind === "options") {
    return (
      <Select
        label={t("database.filterValue")}
        value={column.options.find((option) => option.label === value)?.label ?? ""}
        placeholder={t("database.chooseOption")}
        options={column.options.map((option) => ({ value: option.label, label: option.label }))}
        onChange={onChange}
        align="start"
        className="w-full"
        triggerClassName={cn(fieldSelectClass, "w-full")}
        menuClassName="w-max min-w-40 max-w-72"
      />
    );
  }
  if (kind === "people") {
    return (
      <Select
        label={t("database.filterValue")}
        value={model.people.has(value) ? value : ""}
        placeholder={t("database.choosePerson")}
        options={[...model.people.values()]
          .sort((left, right) => left.name.localeCompare(right.name))
          .map((person) => ({ value: person.id, label: person.name }))}
        onChange={onChange}
        align="start"
        className="w-full"
        triggerClassName={cn(fieldSelectClass, "w-full")}
        menuClassName="w-max min-w-40 max-w-72"
      />
    );
  }
  return (
    <input
      key={column.key}
      type={kind === "date" ? "date" : "text"}
      inputMode={kind === "number" ? "decimal" : undefined}
      aria-label={t("database.filterValue")}
      placeholder={t("database.value")}
      defaultValue={value}
      maxLength={200}
      onBlur={(event) => {
        if (event.currentTarget.value !== value) onChange(event.currentTarget.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onChange(event.currentTarget.value);
        }
      }}
      className={panelInputClass}
    />
  );
}

function SortMenu({ model }: MenuProps) {
  const t = useT();
  const { view, columns } = model;
  const sorts = view.sorts;

  function setSorts(next: readonly DatabaseSort[]): void {
    model.updateView({ sorts: next });
  }

  function addSort(): void {
    const used = new Set(sorts.map((sort) => sort.column));
    const column = columns.find((entry) => !used.has(entry.key));
    if (column) setSorts([...sorts, { column: column.key, direction: "asc" }]);
  }

  return (
    <PropertyPopover
      panelClassName="overflow-visible"
      renderTrigger={({ toggle, open }) => (
        <MenuTrigger
          icon={<ArrowUpDownIcon size={13} />}
          label={t("database.sort")}
          count={sorts.length}
          open={open}
          onToggle={toggle}
        />
      )}
    >
      {() => (
        <div className="flex w-[min(92vw,380px)] flex-col gap-1.5 p-2">
          <p className="m-0 px-1 text-[11.5px] text-theme-dim">
            {sorts.length === 0 ? t("database.folderOrder") : t("database.tiedRows")}
          </p>
          {sorts.map((sort, index) => (
            <div key={index} className="flex items-center gap-1.5">
              <Select
                label={t("database.sortProperty")}
                value={columns.some((column) => column.key === sort.column) ? sort.column : ""}
                placeholder={t("database.missingProperty")}
                options={columnOptions(
                  columns.filter(
                    (column) =>
                      column.key === sort.column ||
                      !sorts.some((entry) => entry.column === column.key),
                  ),
                )}
                onChange={(column) =>
                  setSorts(
                    sorts.map((entry, position) =>
                      position === index ? { ...entry, column } : entry,
                    ),
                  )
                }
                align="start"
                className="min-w-0 flex-1"
                triggerClassName={cn(fieldSelectClass, "w-full")}
                menuClassName="w-max min-w-44 max-w-72"
              />
              <Select
                label={t("database.sortDirection")}
                value={sort.direction}
                options={DIRECTION_OPTIONS}
                onChange={(direction) =>
                  setSorts(
                    sorts.map((entry, position) =>
                      position === index ? { ...entry, direction } : entry,
                    ),
                  )
                }
                align="start"
                className="w-32 shrink-0"
                triggerClassName={cn(fieldSelectClass, "w-full")}
              />
              <button
                type="button"
                aria-label={t("database.removeSort")}
                className={iconButtonClass}
                onClick={() => setSorts(sorts.filter((_, position) => position !== index))}
              >
                <CloseIcon size={12} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className={menuItemClass}
            disabled={sorts.length >= MAX_DATABASE_SORTS || sorts.length >= columns.length}
            onClick={addSort}
          >
            <PlusIcon size={12} />
            {t("database.addSort")}
          </button>
        </div>
      )}
    </PropertyPopover>
  );
}

function PropertiesMenu({ model }: MenuProps) {
  const t = useT();
  const { view, columns } = model;
  const hidden = new Set(view.hidden);
  const hiddenCount = columns.filter(
    (column) => column.key !== "title" && hidden.has(column.key),
  ).length;

  function setVisible(key: string, visible: boolean): void {
    const next = view.hidden.filter((entry) => entry !== key);
    model.updateView({ hidden: visible ? next : [...next, key] });
  }

  function moveColumn(index: number, offset: -1 | 1): void {
    const keys = columns.map((column) => column.key);
    const target = index + offset;
    const current = keys[index];
    const swapped = keys[target];
    if (current === undefined || swapped === undefined || target === 0) return;
    keys[index] = swapped;
    keys[target] = current;
    model.updateView({ order: keys.filter((key) => key !== "title") });
  }

  return (
    <PropertyPopover
      renderTrigger={({ toggle, open }) => (
        <MenuTrigger
          icon={<ListIcon size={13} />}
          label={t("database.properties")}
          count={hiddenCount}
          open={open}
          onToggle={toggle}
        />
      )}
    >
      {() => (
        <div className="flex max-h-[min(70vh,420px)] w-64 flex-col overflow-y-auto p-1.5">
          <p className="m-0 px-1.5 pb-1 text-[11.5px] text-theme-dim">
            {t("database.propertiesFromNotes")}
          </p>
          {columns.map((column, index) => (
            <div
              key={column.key}
              className="group/property flex min-h-8 items-center gap-2 rounded-md px-1.5 transition-colors duration-150 hover:bg-theme-hover/55"
            >
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-xs text-foreground">
                <Checkbox
                  checked={column.key === "title" || !hidden.has(column.key)}
                  disabled={column.key === "title"}
                  onChange={(event) => setVisible(column.key, event.target.checked)}
                />
                <span className="truncate">{column.name}</span>
              </label>
              {column.key !== "title" && (
                <span className="flex pointer-fine:opacity-0 transition-opacity pointer-fine:focus-within:opacity-100 pointer-fine:group-hover/property:opacity-100">
                  <button
                    type="button"
                    aria-label={t("database.moveLeft", { name: column.name })}
                    disabled={index <= 1}
                    className={cn(iconButtonClass, "size-6")}
                    onClick={() => moveColumn(index, -1)}
                  >
                    <ArrowUpIcon size={11} />
                  </button>
                  <button
                    type="button"
                    aria-label={t("database.moveRight", { name: column.name })}
                    disabled={index >= columns.length - 1}
                    className={cn(iconButtonClass, "size-6")}
                    onClick={() => moveColumn(index, 1)}
                  >
                    <ArrowDownIcon size={11} />
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </PropertyPopover>
  );
}
