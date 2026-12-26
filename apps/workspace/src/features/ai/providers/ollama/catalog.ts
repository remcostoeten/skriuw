import { t } from "@/shared/i18n/translate";
type OllamaModelUseCase = "general" | "coding" | "reasoning" | "vision";

export type OllamaCatalogModel = {
  id: string;
  label: string;
  description: string;
  approxSize: string;
  useCase: OllamaModelUseCase;
};

const USE_CASE_LABELS: Record<OllamaModelUseCase, string> = {
  get general() {
    return t("ai.useCaseGeneral");
  },
  get coding() {
    return t("ai.useCaseCoding");
  },
  get reasoning() {
    return t("ai.useCaseReasoning");
  },
  get vision() {
    return t("ai.useCaseVision");
  },
};

export function ollamaUseCaseLabel(useCase: OllamaModelUseCase): string {
  return USE_CASE_LABELS[useCase];
}

/**
 * Curated picks from the Ollama library, not the full catalog. Sizes are
 * approximate download sizes for the default quantization at that tag.
 */
export const OLLAMA_MODEL_CATALOG = [
  {
    id: "llama3.2:1b",
    label: "Llama 3.2 1B",
    get description() {
      return t("ai.llama1bDescription");
    },
    approxSize: "~1.3 GB",
    useCase: "general",
  },
  {
    id: "llama3.2:3b",
    label: "Llama 3.2 3B",
    get description() {
      return t("ai.llama3bDescription");
    },
    approxSize: "~2.0 GB",
    useCase: "general",
  },
  {
    id: "llama3.1:8b",
    label: "Llama 3.1 8B",
    get description() {
      return t("ai.llama8bDescription");
    },
    approxSize: "~4.7 GB",
    useCase: "general",
  },
  {
    id: "gemma3:4b",
    label: "Gemma 3 4B",
    get description() {
      return t("ai.gemma4bDescription");
    },
    approxSize: "~3.3 GB",
    useCase: "vision",
  },
  {
    id: "gemma3:12b",
    label: "Gemma 3 12B",
    get description() {
      return t("ai.gemma12bDescription");
    },
    approxSize: "~8.1 GB",
    useCase: "reasoning",
  },
  {
    id: "qwen2.5:7b",
    label: "Qwen 2.5 7B",
    get description() {
      return t("ai.qwenDescription");
    },
    approxSize: "~4.7 GB",
    useCase: "general",
  },
  {
    id: "qwen2.5-coder:7b",
    label: "Qwen 2.5 Coder 7B",
    get description() {
      return t("ai.qwenCoderDescription");
    },
    approxSize: "~4.7 GB",
    useCase: "coding",
  },
  {
    id: "mistral:7b",
    label: "Mistral 7B",
    get description() {
      return t("ai.mistralDescription");
    },
    approxSize: "~4.1 GB",
    useCase: "general",
  },
  {
    id: "phi4:14b",
    label: "Phi-4 14B",
    get description() {
      return t("ai.phiDescription");
    },
    approxSize: "~9.1 GB",
    useCase: "reasoning",
  },
  {
    id: "deepseek-r1:7b",
    label: "DeepSeek R1 7B",
    get description() {
      return t("ai.deepseekDescription");
    },
    approxSize: "~4.7 GB",
    useCase: "reasoning",
  },
  {
    id: "llava:7b",
    label: "LLaVA 7B",
    get description() {
      return t("ai.llavaDescription");
    },
    approxSize: "~4.7 GB",
    useCase: "vision",
  },
] as const satisfies readonly OllamaCatalogModel[];

export type OllamaSuggestedModelId = (typeof OLLAMA_MODEL_CATALOG)[number]["id"];
