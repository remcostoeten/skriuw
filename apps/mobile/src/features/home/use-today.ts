import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { todayKey, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { untilNextDay } from "./home-model";

export function useToday(): DateKey {
  const [today, setToday] = useState(todayKey);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function refresh(): void {
      clearTimeout(timer);
      setToday(todayKey());
      timer = setTimeout(refresh, untilNextDay(new Date()));
    }
    timer = setTimeout(refresh, untilNextDay(new Date()));
    const subscription = AppState.addEventListener("change", refresh);
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, []);
  return today;
}
