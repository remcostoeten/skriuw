import { useEffect, useRef, useState } from "react";
import type { SearchHit } from "@skriuw/renderer-core/contracts/workspace";
import type { WorkspaceSearchPlan } from "@skriuw/renderer-core/search/search-plan";
import { semanticSearch } from "@/platform/runtime/commands";
import { isBrowserRuntime } from "@/platform/runtime/runtime";

const DEBOUNCE_MS = 350;
const MIN_QUERY_LENGTH = 3;
const LIMIT = 8;
const NO_HITS: readonly SearchHit[] = [];

/**
 * @name useSemanticHits
 * @description Notes close in meaning to the palette's free text, from the
 * local model on the desktop. Empty while semantic search is off, in the
 * browser, and until the model answers, so it never holds back other results.
 *
 * @example
 * const similar = useSemanticHits(plan);
 */
export function useSemanticHits(plan: WorkspaceSearchPlan): readonly SearchHit[] {
  const [answer, setAnswer] = useState<{ text: string; hits: readonly SearchHit[] }>({
    text: "",
    hits: NO_HITS,
  });
  const requestRef = useRef(0);
  const text = plan.requiresFullText ? plan.text.trim() : "";

  useEffect(() => {
    requestRef.current += 1;
    const requestId = requestRef.current;
    if (isBrowserRuntime() || text.length < MIN_QUERY_LENGTH) return;
    const timer = window.setTimeout(() => {
      semanticSearch(text, LIMIT)
        .then((hits) => {
          if (requestRef.current === requestId) setAnswer({ text, hits });
        })
        .catch((error) => console.warn("semantic search unavailable", error));
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [text]);

  return answer.text === text ? answer.hits : NO_HITS;
}
