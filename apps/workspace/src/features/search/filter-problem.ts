import type { SearchFilterProblem } from "@skriuw/renderer-core/search/filter-resolution";
import { t } from "@/shared/i18n/translate";

/**
 * @name describeSearchFilterProblem
 * @description One line, in the active language, saying why a search filter
 * could not be applied.
 *
 * @example
 * plan.resolution.problems.map(describeSearchFilterProblem).join(" ");
 */
export function describeSearchFilterProblem(problem: SearchFilterProblem): string {
  const { kind, name, reason, candidates } = problem;
  if (reason === "invalid") {
    return t("search.notADate", { name });
  }
  if (reason === "unknown") {
    if (kind === "tag") return t("search.unknownTag", { name });
    if (kind === "person") return t("search.unknownPerson", { name });
    return t("search.unknownProperty", { name });
  }
  const values = {
    name,
    total: candidates.length,
    labels: candidates.map((candidate) => candidate.label).join(", "),
  };
  return kind === "tag" ? t("search.ambiguousTags", values) : t("search.ambiguousPeople", values);
}
