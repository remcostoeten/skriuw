import { t } from "@/shared/i18n/translate";

type AttachmentType = {
  mimeType: string;
  extension: string;
  label: string;
};

/** Must stay in sync with `DOCUMENT_TYPES` in `crates/skriuw-images/src/lib.rs`. */
export const DOCUMENT_TYPES: readonly AttachmentType[] = [
  { mimeType: "application/pdf", extension: "pdf", label: "PDF" },
  { mimeType: "application/msword", extension: "doc", label: "Word" },
  { mimeType: "application/vnd.ms-excel", extension: "xls", label: "Excel" },
  { mimeType: "application/vnd.ms-powerpoint", extension: "ppt", label: "PowerPoint" },
  {
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extension: "docx",
    label: "Word",
  },
  {
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    extension: "xlsx",
    label: "Excel",
  },
  {
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    extension: "pptx",
    label: "PowerPoint",
  },
  { mimeType: "application/vnd.oasis.opendocument.text", extension: "odt", label: "Writer" },
  { mimeType: "application/vnd.oasis.opendocument.spreadsheet", extension: "ods", label: "Calc" },
  {
    mimeType: "application/vnd.oasis.opendocument.presentation",
    extension: "odp",
    label: "Impress",
  },
];

export const AUDIO_TYPES: readonly AttachmentType[] = [
  {
    mimeType: "audio/webm",
    extension: "weba",
    get label() {
      return t("shared.webmAudio");
    },
  },
  {
    mimeType: "audio/ogg",
    extension: "ogg",
    get label() {
      return t("shared.oggAudio");
    },
  },
  { mimeType: "audio/mp4", extension: "m4a", label: "M4A" },
  { mimeType: "audio/mpeg", extension: "mp3", label: "MP3" },
  { mimeType: "audio/wav", extension: "wav", label: "WAV" },
];

const ATTACHMENT_TYPES = [...DOCUMENT_TYPES, ...AUDIO_TYPES];

export const DOCUMENT_ACCEPT = DOCUMENT_TYPES.map(({ extension }) => `.${extension}`).join(",");

export const AUDIO_ACCEPT = "audio/*,.m4a,.weba,.ogg,.mp3,.wav";

/**
 * @name attachmentType
 * @description The document or audio type behind a stored MIME type, or null
 * for images, video and anything the workspace does not store.
 *
 * @example
 * attachmentType("application/pdf")?.label;
 */
export function attachmentType(mimeType: string): AttachmentType | null {
  return ATTACHMENT_TYPES.find((type) => type.mimeType === mimeType) ?? null;
}

export function isDocumentMime(mimeType: string): boolean {
  return DOCUMENT_TYPES.some((type) => type.mimeType === mimeType);
}

/** Dropped files often arrive without a MIME type, so documents are told by name. */
export function isDocumentFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return DOCUMENT_TYPES.some((type) => lower.endsWith(`.${type.extension}`));
}
