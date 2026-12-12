import { datasetFromSearch, type DatasetId } from "./dataset";

const STORAGE_KEY = "skriuw-preview-dataset";

export function selectedDataset(): DatasetId {
  if (!("window" in globalThis)) return "demo";
  const dataset = datasetFromSearch(
    window.location.search,
    window.sessionStorage.getItem(STORAGE_KEY),
  );
  window.sessionStorage.setItem(STORAGE_KEY, dataset);
  return dataset;
}

export function chooseDataset(dataset: DatasetId): void {
  const address = new URL(window.location.href);
  address.searchParams.set("data", dataset);
  window.location.assign(address);
}
