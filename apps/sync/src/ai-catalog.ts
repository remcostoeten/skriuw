export const AI_CATALOG_ROUTE = "/catalog/ai/v1";
export const AI_CATALOG_KEY = "catalog/ai/v1.json";

const SOURCE_URL = "https://models.dev/api.json";
const MAX_SOURCE_BYTES = 16 * 1024 * 1024;
const MAX_MODELS = 1_024;
const MAX_IDENTIFIER_BYTES = 128;
const MAX_LABEL_BYTES = 128;
const MAX_CONTEXT_TOKENS = 16 * 1024 * 1024;
const MAX_PRICE_MICROS = 1_000_000_000;
const REFRESH_MINUTE = 17;

const PROVIDER_SOURCES = {
  gemini: "google",
  groq: "groq",
  deepseek: "deepseek",
  moonshot: "moonshotai",
  zai: "zai",
  dashscope: "alibaba",
} as const;

const PATH_SAFE = /^[A-Za-z0-9_.:/-]+$/;
const CONTROL_CHARACTER = /\p{Cc}/u;

type SourceModel = {
  id?: string;
  name?: string;
  status?: string;
  cost?: { input?: number; output?: number };
  limit?: { context?: number };
  modalities?: { input?: string[]; output?: string[] };
};

export type ModelsDevSource = {
  [provider: string]: { models?: { [id: string]: SourceModel } } | undefined;
};

export type CatalogModel = {
  providerId: string;
  modelId: string;
  label: string;
  contextWindowTokens: number;
  inputPriceMicrosPerMtok: number;
  outputPriceMicrosPerMtok: number;
};

export type CatalogModelRef = { providerId: string; modelId: string };

export type ServedCatalog = {
  version: number;
  pricingAsOf: string;
  models: CatalogModel[];
  deprecated: CatalogModelRef[];
};

export type CatalogReport = {
  added: string[];
  repriced: string[];
  deprecated: string[];
  missing: string[];
};

export type CatalogBuild = { catalog: ServedCatalog; report: CatalogReport; changed: boolean };

type CatalogBucket = Pick<R2Bucket, "get" | "put">;

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function validIdentifier(value: string): boolean {
  return (
    PATH_SAFE.test(value) &&
    byteLength(value) <= MAX_IDENTIFIER_BYTES &&
    value.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..")
  );
}

function priceMicros(dollars: number | undefined): number | null {
  if (!Number.isFinite(dollars)) return null;
  const micros = Math.round(Number(dollars) * 1_000_000);
  return micros >= 0 && micros <= MAX_PRICE_MICROS ? micros : null;
}

function takesText(modalities: string[] | undefined): boolean {
  return Array.isArray(modalities) && modalities.includes("text");
}

function catalogEntry(
  providerId: string,
  modelId: string,
  model: SourceModel,
): CatalogModel | null {
  const label = String(model.name ?? modelId);
  const context = Number(model.limit?.context);
  const input = priceMicros(model.cost?.input);
  const output = priceMicros(model.cost?.output);
  if (
    !validIdentifier(modelId) ||
    label === "" ||
    byteLength(label) > MAX_LABEL_BYTES ||
    CONTROL_CHARACTER.test(label) ||
    !Number.isInteger(context) ||
    context <= 0 ||
    context > MAX_CONTEXT_TOKENS ||
    input === null ||
    output === null ||
    !takesText(model.modalities?.input) ||
    !takesText(model.modalities?.output)
  ) {
    return null;
  }
  return {
    providerId,
    modelId,
    label,
    contextWindowTokens: context,
    inputPriceMicrosPerMtok: input,
    outputPriceMicrosPerMtok: output,
  };
}

function keyOf(model: CatalogModelRef): string {
  return `${model.providerId}/${model.modelId}`;
}

function samePrice(left: CatalogModel, right: CatalogModel): boolean {
  return (
    left.inputPriceMicrosPerMtok === right.inputPriceMicrosPerMtok &&
    left.outputPriceMicrosPerMtok === right.outputPriceMicrosPerMtok &&
    left.contextWindowTokens === right.contextWindowTokens
  );
}

/**
 * @name buildCatalog
 * @description Maps a models.dev document onto the catalog the desktop reads,
 * under the same bounds as `RemoteAiCatalog::validate`. Entries the source
 * stopped listing are kept from the previous catalog because upstream renames
 * ids. Throws when the document yields nothing usable.
 *
 * @example
 * buildCatalog(source, previous, "2026-12-26");
 */
export function buildCatalog(
  source: ModelsDevSource,
  previous: ServedCatalog | null,
  today: string,
): CatalogBuild {
  const fresh: CatalogModel[] = [];
  const deprecated: CatalogModelRef[] = [];
  for (const [providerId, sourceId] of Object.entries(PROVIDER_SOURCES)) {
    for (const [modelId, model] of Object.entries(source[sourceId]?.models ?? {})) {
      if (model.status === "deprecated") {
        if (validIdentifier(modelId)) deprecated.push({ providerId, modelId });
        continue;
      }
      const entry = catalogEntry(providerId, modelId, model);
      if (entry !== null) fresh.push(entry);
    }
  }
  if (fresh.length === 0 || fresh.length > MAX_MODELS || deprecated.length > MAX_MODELS) {
    throw new Error(`models.dev yielded ${fresh.length} usable models`);
  }

  const retired = new Set(deprecated.map(keyOf));
  const listed = new Set(fresh.map(keyOf));
  const before = new Map((previous?.models ?? []).map((model) => [keyOf(model), model]));
  const kept = [...before.values()].filter(
    (model) => !listed.has(keyOf(model)) && !retired.has(keyOf(model)),
  );
  const models = [...fresh, ...kept.slice(0, MAX_MODELS - fresh.length)];
  const report: CatalogReport = {
    added: fresh.filter((model) => !before.has(keyOf(model))).map(keyOf),
    repriced: fresh
      .filter((model) => {
        const old = before.get(keyOf(model));
        return old !== undefined && !samePrice(old, model);
      })
      .map(keyOf),
    deprecated: deprecated.map(keyOf).filter((key) => before.has(key)),
    missing: kept.map(keyOf),
  };
  if (
    previous !== null &&
    JSON.stringify([previous.models, previous.deprecated]) === JSON.stringify([models, deprecated])
  ) {
    return { catalog: previous, report, changed: false };
  }
  return {
    catalog: {
      version: (previous?.version ?? 0) + 1,
      pricingAsOf: today,
      models,
      deprecated,
    },
    report,
    changed: true,
  };
}

/**
 * @name catalogRefreshDue
 * @description Whether this scheduled minute is one that refreshes the catalog.
 *
 * @example
 * catalogRefreshDue(controller.scheduledTime);
 */
export function catalogRefreshDue(scheduledTime: number): boolean {
  return new Date(scheduledTime).getUTCMinutes() === REFRESH_MINUTE;
}

/**
 * @name refreshAiCatalog
 * @description Publishes a new catalog when the source changed. Any failure
 * keeps the last good one and is logged.
 *
 * @example
 * await refreshAiCatalog(env.SYNC_CONTENT, (url) => fetch(url), new Date());
 */
export async function refreshAiCatalog(
  bucket: CatalogBucket,
  load: (url: string) => Promise<Response>,
  now: Date,
): Promise<void> {
  try {
    const response = await load(SOURCE_URL);
    if (!response.ok) throw new Error(`models.dev answered ${response.status}`);
    const body = await response.text();
    if (body.length > MAX_SOURCE_BYTES) throw new Error("models.dev document is too large");
    const source: ModelsDevSource = JSON.parse(body);
    const stored = await bucket.get(AI_CATALOG_KEY);
    const previous: ServedCatalog | null = stored === null ? null : await stored.json();
    const build = buildCatalog(source, previous, now.toISOString().slice(0, 10));
    if (!build.changed) return;
    await bucket.put(AI_CATALOG_KEY, JSON.stringify(build.catalog), {
      httpMetadata: { contentType: "application/json" },
    });
    console.log(JSON.stringify({ event: "ai_catalog_published", ...build.report }));
  } catch (error) {
    console.error(JSON.stringify({ event: "ai_catalog_refresh_failed", message: String(error) }));
  }
}

/**
 * @name serveAiCatalog
 * @description The published catalog with its entity tag, or 404 before the
 * first publish.
 *
 * @example
 * return serveAiCatalog(request, env.SYNC_CONTENT);
 */
export async function serveAiCatalog(request: Request, bucket: CatalogBucket): Promise<Response> {
  const stored = await bucket.get(AI_CATALOG_KEY);
  if (stored === null) return Response.json({ error: "catalog_unavailable" }, { status: 404 });
  const headers = {
    ETag: stored.httpEtag,
    "Cache-Control": "public, max-age=3600",
    "Access-Control-Allow-Origin": "*",
    "Content-Type": "application/json",
  };
  if (request.headers.get("If-None-Match") === stored.httpEtag) {
    await stored.body.cancel();
    return new Response(null, { status: 304, headers });
  }
  return new Response(stored.body, { headers });
}
