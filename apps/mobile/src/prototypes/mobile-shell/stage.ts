import { createContext, useContext } from "react";

type Props = { width: number; height: number; bottom: number };

export const StageContext = createContext<Props>({ width: 390, height: 772, bottom: 0 });

export function useStage(): Props {
  return useContext(StageContext);
}
