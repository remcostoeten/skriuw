import type { DatasetId } from "./dataset";

export function selectedDataset(): DatasetId {
  return "demo";
}

export function chooseDataset(_dataset: DatasetId): void {
  throw new Error("preview datasets exist only in the web preview");
}
