export const DATASETS = [
  { id: "demo", label: "Demo data" },
  { id: "worst", label: "Worst case" },
  { id: "empty", label: "Empty" },
  { id: "one", label: "One" },
  { id: "huge", label: "1,000" },
] as const;

export type DatasetId = (typeof DATASETS)[number]["id"];

function isDatasetId(value: string | null): value is DatasetId {
  return DATASETS.some((dataset) => dataset.id === value);
}

/**
 * @name datasetFromSearch
 * @description The preview dataset a page address names, or the one the tab
 * chose before when the address names none. Anything else is the demo data.
 *
 * @example
 * datasetFromSearch("?data=worst", null); // "worst"
 */
export function datasetFromSearch(search: string, remembered: string | null): DatasetId {
  const named = new URLSearchParams(search).get("data");
  if (isDatasetId(named)) return named;
  return isDatasetId(remembered) ? remembered : "demo";
}
