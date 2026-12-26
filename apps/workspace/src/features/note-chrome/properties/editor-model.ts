import type {
  NoteProperty,
  NotePropertyColor,
  NotePropertyTemplate,
  NotePropertyValue,
  WorkspaceOperation,
} from "@skriuw/renderer-core/contracts/workspace";
import { createNoteProperty } from "@skriuw/renderer-core/properties/operations";
import { instantiatePropertyTemplate } from "@skriuw/renderer-core/properties/templates";
import type { PropertyIdFactory } from "@skriuw/renderer-core/properties/types";
import { t } from "@/shared/i18n/translate";

type NotePropertyType = NotePropertyValue["type"];

const DEFAULT_PROPERTY_NAMES: Readonly<Record<NotePropertyType, string>> = {
  text: "Text",
  number: "Number",
  date: "Date",
  select: "Select",
  "multi-select": "Multi-select",
  person: "Person",
  url: "URL",
  checkbox: "Checkbox",
  rating: "Rating",
  location: "Location",
  email: "Email",
  phone: "Phone",
};

export const PROPERTY_TYPE_LABELS: Readonly<Record<NotePropertyType, string>> = {
  get text() {
    return t("noteChrome.typeText");
  },
  get number() {
    return t("noteChrome.typeNumber");
  },
  get date() {
    return t("noteChrome.typeDate");
  },
  get select() {
    return t("noteChrome.typeSelect");
  },
  get "multi-select"() {
    return t("noteChrome.typeMultiSelect");
  },
  get person() {
    return t("noteChrome.typePerson");
  },
  get url() {
    return t("noteChrome.typeUrl");
  },
  get checkbox() {
    return t("noteChrome.typeCheckbox");
  },
  get rating() {
    return t("noteChrome.typeRating");
  },
  get location() {
    return t("noteChrome.typeLocation");
  },
  get email() {
    return t("noteChrome.typeEmail");
  },
  get phone() {
    return t("noteChrome.typePhone");
  },
};

export const PROPERTY_COLOR_LABELS: Readonly<Record<NotePropertyColor, string>> = {
  get gray() {
    return t("noteChrome.colorGray");
  },
  get stone() {
    return t("noteChrome.colorStone");
  },
  get amber() {
    return t("noteChrome.colorAmber");
  },
  get green() {
    return t("noteChrome.colorGreen");
  },
  get blue() {
    return t("noteChrome.colorBlue");
  },
  get teal() {
    return t("noteChrome.colorTeal");
  },
  get rose() {
    return t("noteChrome.colorRose");
  },
  get red() {
    return t("noteChrome.colorRed");
  },
};

export function createBrowserPropertyIdFactory(): PropertyIdFactory {
  return (kind) => `${kind}_${crypto.randomUUID()}`;
}

export function addPropertyOperations(
  noteId: string,
  properties: readonly NoteProperty[],
  type: NotePropertyType,
  name: string,
  at: number,
  createId: PropertyIdFactory,
): WorkspaceOperation[] {
  const property = createNoteProperty(
    noteId,
    type,
    createId,
    name.trim() || DEFAULT_PROPERTY_NAMES[type],
    properties.length,
  );
  return [{ type: "set_note_property", property, at }];
}

export function updatePropertyOperations(property: NoteProperty, at: number): WorkspaceOperation[] {
  return [{ type: "set_note_property", property, at }];
}

export function deletePropertyOperations(property: NoteProperty, at: number): WorkspaceOperation[] {
  return [
    {
      type: "remove_note_property",
      noteId: property.noteId,
      propertyId: property.id,
      at,
    },
  ];
}

export function reorderPropertyOperations(
  properties: readonly NoteProperty[],
  propertyId: string,
  offset: -1 | 1,
  at: number,
): WorkspaceOperation[] {
  const currentIndex = properties.findIndex((property) => property.id === propertyId);
  const nextIndex = currentIndex + offset;
  if (currentIndex < 0 || nextIndex < 0 || nextIndex >= properties.length) return [];
  const ids = properties.map((property) => property.id);
  const currentId = ids[currentIndex];
  const nextId = ids[nextIndex];
  if (!currentId || !nextId) return [];
  ids[currentIndex] = nextId;
  ids[nextIndex] = currentId;
  return [
    {
      type: "reorder_note_properties",
      noteId: properties[currentIndex]?.noteId ?? "",
      orderedPropertyIds: ids,
      at,
    },
  ];
}

export function applyTemplateOperations(
  noteId: string,
  properties: readonly NoteProperty[],
  template: NotePropertyTemplate,
  at: number,
  createId: PropertyIdFactory,
): WorkspaceOperation[] {
  const instantiated = instantiatePropertyTemplate(template, noteId, createId);
  return [
    ...properties.map((property): WorkspaceOperation => ({
      type: "remove_note_property",
      noteId,
      propertyId: property.id,
      at,
    })),
    ...instantiated.map((property): WorkspaceOperation => ({
      type: "set_note_property",
      property,
      at,
    })),
  ];
}

export function replaceStringValue(value: NotePropertyValue, nextValue: string): NotePropertyValue {
  if (
    value.type !== "text" &&
    value.type !== "date" &&
    value.type !== "url" &&
    value.type !== "location" &&
    value.type !== "email" &&
    value.type !== "phone"
  ) {
    return value;
  }
  return { ...value, value: nextValue };
}

export function parseOptionalNumber(value: string): number | null | undefined {
  if (value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function propertyErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return t("noteChrome.propertySaveFailed");
}
