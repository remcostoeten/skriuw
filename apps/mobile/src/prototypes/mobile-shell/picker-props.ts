export type PickerProps = {
  names: readonly string[];
  current: number;
  onSelect: (index: number) => void;
  onReplay: () => void;
};
