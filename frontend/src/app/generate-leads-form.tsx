"use client";

import { useMemo, useRef, useState } from "react";
import { apiPost, apiPut } from "@/lib/api";

type QuerySourceType = "googleMaps" | "openWeb" | "directories";
type PersonaSource = "ai_generated" | "user_defined";
type QuerySourceOrigin = "ai_generated" | "user_defined" | "user_edited";
type QueryQuality = "low" | "neutral" | "high";

type QueryPerformance = {
  avgLeadsFound: number;
  runCount: number;
  quality: QueryQuality;
};

type QueryItem = {
  id: string;
  text: string;
  sourceType: QuerySourceType;
  enabled: boolean;
  source: QuerySourceOrigin;
  scrapeJobId: string | null;
  performance: QueryPerformance | null;
};

type PersonaQueries = {
  googleMaps: QueryItem[];
  openWeb: QueryItem[];
  directories: QueryItem[];
};

type Persona = {
  id: string;
  modelPersonaId: string;
  name: string;
  businessType: string;
  reasoning: string;
  enabled: boolean;
  source: PersonaSource;
  queries: PersonaQueries;
};

type QuerySetResponse = {
  id: string;
  productProfileId: string;
  product: string;
  category: string | null;
  region: string;
  status: string;
  createdAt: string;
  approvedAt: string | null;
  totalPersonas: number;
  totalQueries: number;
  personas: Persona[];
  summary: {
    enabledPersonas: number;
    enabledQueries: number;
    totalQueries: number;
    estimatedCompanies: number;
    estimatedTier2Calls: number;
    estimatedOpenRouterTokens: number;
    historicalTier2EscalationRate: number;
  };
};

type StartScrapingResponse = {
  querySet: QuerySetResponse;
  jobs: Array<{ id: string }>;
  failures: Array<{ queryId: string; query: string; reason: string }>;
};

type GenerationMode = "standard" | "extended";

type PersonaPreview = {
  id: string;
  name: string;
  businessType: string;
  reasoning: string;
};

type ReasonPersonasResponse = {
  productName: string;
  productCategory: string;
  region: string;
  generationMode: GenerationMode;
  personas: PersonaPreview[];
};

type AiStage = "idle" | "reasoning" | "querying" | "saving" | "done";

const SOURCE_ORDER: QuerySourceType[] = ["googleMaps", "openWeb", "directories"];

const SOURCE_LABELS: Record<QuerySourceType, string> = {
  googleMaps: "Google Maps",
  openWeb: "Open Web",
  directories: "Directories",
};

const SOURCE_HINTS: Record<QuerySourceType, string> = {
  googleMaps: "3-5 words, business category + location",
  openWeb: "5-10 words, category + product + location",
  directories: "2-4 words, industry category only",
};

function cloneQueries(queries: PersonaQueries): PersonaQueries {
  return {
    googleMaps: queries.googleMaps.map((query) => ({ ...query })),
    openWeb: queries.openWeb.map((query) => ({ ...query })),
    directories: queries.directories.map((query) => ({ ...query })),
  };
}

function clonePersonas(personas: Persona[]): Persona[] {
  return personas.map((persona) => ({
    ...persona,
    queries: cloneQueries(persona.queries),
  }));
}

function flattenQueries(queries: PersonaQueries): QueryItem[] {
  return [...queries.googleMaps, ...queries.openWeb, ...queries.directories];
}

export default function GenerateLeadsForm() {
  const [productName, setProductName] = useState("");
  const [productCategory, setProductCategory] = useState("");
  const [region, setRegion] = useState("Ontario, Canada");
  const [generationMode, setGenerationMode] = useState<GenerationMode>("standard");
  const [querySet, setQuerySet] = useState<QuerySetResponse | null>(null);
  const [draftPersonas, setDraftPersonas] = useState<Persona[]>([]);
  const [loadingGenerate, setLoadingGenerate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [starting, setStarting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aiStage, setAiStage] = useState<AiStage>("idle");
  const [personaPreview, setPersonaPreview] = useState<PersonaPreview[]>([]);
  const tempId = useRef(0);

  const nextTempId = (): string => {
    tempId.current += 1;
    return `tmp_${tempId.current}`;
  };

  const summary = useMemo(() => {
    const enabledPersonas = draftPersonas.filter((persona) => persona.enabled).length;
    const enabledPersonaIds = new Set(
      draftPersonas.filter((persona) => persona.enabled).map((persona) => persona.id),
    );
    const allQueries = draftPersonas.flatMap((persona) => flattenQueries(persona.queries));
    const enabledQueries = draftPersonas
      .flatMap((persona) =>
        flattenQueries(persona.queries).filter(
          (query) => query.enabled && enabledPersonaIds.has(persona.id),
        ),
      )
      .length;

    const escalationRate = querySet?.summary.historicalTier2EscalationRate ?? 0.3;
    const estimatedCompanies = enabledQueries * 10;
    const estimatedTier2Calls = Math.round(estimatedCompanies * escalationRate);
    const estimatedOpenRouterTokens = enabledQueries * 400 + estimatedTier2Calls * 100;

    return {
      enabledPersonas,
      totalPersonas: draftPersonas.length,
      enabledQueries,
      totalQueries: allQueries.length,
      estimatedCompanies,
      estimatedTier2Calls,
      estimatedOpenRouterTokens,
    };
  }, [draftPersonas, querySet?.summary.historicalTier2EscalationRate]);

  function setFromQuerySet(data: QuerySetResponse) {
    setQuerySet(data);
    setDraftPersonas(clonePersonas(data.personas));
    setDirty(false);
  }

  async function saveDraft(options?: { silent?: boolean }): Promise<QuerySetResponse | null> {
    if (!querySet) return null;

    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      const payload = {
        personas: draftPersonas.map((persona) => {
          const normalizedQueries = flattenQueries(persona.queries)
            .map((query) => {
              const text = query.text.trim();
              if (!text) return null;
              const isTemp = query.id.startsWith("tmp_");

              return {
                id: isTemp ? undefined : query.id,
                text,
                sourceType: query.sourceType,
                enabled: query.enabled,
                source: isTemp ? ("user_defined" as const) : undefined,
              };
            })
            .filter((query): query is NonNullable<typeof query> => !!query);

          const isTempPersona = persona.id.startsWith("tmp_");

          return {
            id: isTempPersona ? undefined : persona.id,
            modelPersonaId: persona.modelPersonaId,
            name: persona.name.trim() || "Manual Persona",
            businessType: persona.businessType.trim() || "custom business type",
            reasoning: persona.reasoning.trim() || "Manually defined persona.",
            enabled: persona.enabled,
            source: isTempPersona ? ("user_defined" as const) : persona.source,
            queries: normalizedQueries,
          };
        }),
      };

      const data = await apiPut<QuerySetResponse>(`/product-profile/query-sets/${querySet.id}`, payload);
      setFromQuerySet(data);
      if (!options?.silent) {
        setNotice("Query set saved.");
      }
      return data;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to save query edits.";
      setError(message);
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function onGenerate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = productName.trim();
    const category = productCategory.trim();
    const targetRegion = region.trim();
    if (!name || !category || !targetRegion) return;

    setLoadingGenerate(true);
    setError(null);
    setNotice(null);
    setAiStage("reasoning");
    setPersonaPreview([]);

    try {
      const reasoned = await apiPost<ReasonPersonasResponse>(
        "/product-profile/query-sets/reason-personas",
        {
          productName: name,
          productCategory: category,
          region: targetRegion,
          generationMode,
        },
      );
      setPersonaPreview(reasoned.personas);
      setAiStage("querying");

      const data = await apiPost<QuerySetResponse>("/product-profile/query-sets/generate-from-personas", {
        productName: name,
        productCategory: category,
        region: targetRegion,
        generationMode,
        personas: reasoned.personas,
      });
      setAiStage("saving");
      setFromQuerySet(data);
      setAiStage("done");
      setNotice("Personas and source-specific queries generated.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to generate query set.";
      setError(message);
      setAiStage("idle");
    } finally {
      setLoadingGenerate(false);
    }
  }

  async function onRegenerate() {
    if (!querySet) return;
    const confirm = window.confirm(
      "Regenerate AI personas and queries? Manual additions and edits will be preserved.",
    );
    if (!confirm) return;

    setRegenerating(true);
    setError(null);
    setNotice(null);

    try {
      if (dirty) {
        const saved = await saveDraft({ silent: true });
        if (!saved) return;
      }

      const data = await apiPost<QuerySetResponse>(
        `/product-profile/query-sets/${querySet.id}/regenerate`,
        {
          preserveManualAdditions: true,
        },
      );
      setFromQuerySet(data);
      setNotice("Query set regenerated.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to regenerate query set.";
      setError(message);
    } finally {
      setRegenerating(false);
    }
  }

  async function onStartScraping() {
    if (!querySet) return;

    setStarting(true);
    setError(null);
    setNotice(null);

    try {
      if (dirty) {
        const saved = await saveDraft({ silent: true });
        if (!saved) return;
      }

      const hasEnabledDirectoryQueries = draftPersonas.some(
        (persona) =>
          persona.enabled &&
          persona.queries.directories.some((query) => query.enabled && query.text.trim().length > 0),
      );

      if (hasEnabledDirectoryQueries) {
        try {
          await apiPost("/settings/directory-tos", {});
        } catch {
          // Start scraping endpoint still returns explicit source errors when ToS cannot be acknowledged.
        }
      }

      const data = await apiPost<StartScrapingResponse>(
        `/product-profile/query-sets/${querySet.id}/start-scraping`,
        {},
      );
      setFromQuerySet(data.querySet);

      if (data.failures.length > 0) {
        setNotice(
          `Queued ${data.jobs.length} jobs. ${data.failures.length} queries were skipped due to source restrictions.`,
        );
      } else {
        setNotice(`Queued ${data.jobs.length} scrape jobs.`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to start scraping.";
      setError(message);
    } finally {
      setStarting(false);
    }
  }

  function updatePersona(
    personaId: string,
    updater: (persona: Persona) => Persona,
  ) {
    setDraftPersonas((prev) => prev.map((persona) => (persona.id === personaId ? updater(persona) : persona)));
    setDirty(true);
  }

  function updateQuery(
    personaId: string,
    sourceType: QuerySourceType,
    queryId: string,
    updater: (query: QueryItem) => QueryItem,
  ) {
    updatePersona(personaId, (persona) => {
      const next = cloneQueries(persona.queries);
      next[sourceType] = next[sourceType].map((query) =>
        query.id === queryId ? updater(query) : query,
      );
      return { ...persona, queries: next };
    });
  }

  function addQuery(personaId: string, sourceType: QuerySourceType) {
    updatePersona(personaId, (persona) => {
      const next = cloneQueries(persona.queries);
      next[sourceType].push({
        id: nextTempId(),
        text: "",
        sourceType,
        enabled: true,
        source: "user_defined",
        scrapeJobId: null,
        performance: null,
      });
      return { ...persona, queries: next };
    });
  }

  function removeQuery(personaId: string, sourceType: QuerySourceType, queryId: string) {
    updatePersona(personaId, (persona) => {
      const next = cloneQueries(persona.queries);
      next[sourceType] = next[sourceType].filter((query) => query.id !== queryId);
      return { ...persona, queries: next };
    });
  }

  function addManualPersona() {
    const id = nextTempId();
    setDraftPersonas((prev) => [
      ...prev,
      {
        id,
        modelPersonaId: `persona_user_${prev.length + 1}`,
        name: "Manual Persona",
        businessType: "custom business type",
        reasoning: "Manually added buyer persona.",
        enabled: true,
        source: "user_defined",
        queries: {
          googleMaps: [],
          openWeb: [],
          directories: [],
        },
      },
    ]);
    setDirty(true);
  }

  function qualityBadge(query: QueryItem): string | null {
    if (!query.performance) return null;
    if (query.performance.quality === "high") {
      return `Top performer (${query.performance.avgLeadsFound.toFixed(1)} avg leads)`;
    }
    if (query.performance.quality === "low") {
      return `Low performer (${query.performance.avgLeadsFound.toFixed(1)} avg leads)`;
    }
    return null;
  }

  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
      <h2 className="text-sm font-medium text-zinc-300">Query Generation</h2>
      <p className="mt-1 text-xs text-zinc-500">
        Build source-specific persona query sets before scraping. Edit everything before queueing jobs.
      </p>

      <form onSubmit={onGenerate} className="mt-4 flex flex-col gap-3">
        <div className="grid gap-3 lg:grid-cols-4 lg:items-start">
          <label className="text-xs text-zinc-400">
            Product name
            <p className="mt-1 text-[11px] text-zinc-500">
              Enter the exact product name you are trying to sell in bulk.
            </p>
            <input
              type="text"
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              className="mt-1 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:ring-2 focus:ring-zinc-600"
              placeholder="Enter product name"
            />
          </label>

          <label className="text-xs text-zinc-400">
            Product category
            <p className="mt-1 text-[11px] text-zinc-500">
              Enter the product category or buying class used by B2B purchasers.
            </p>
            <input
              type="text"
              value={productCategory}
              onChange={(e) => setProductCategory(e.target.value)}
              className="mt-1 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:ring-2 focus:ring-zinc-600"
              placeholder="Enter product category"
            />
          </label>

          <label className="text-xs text-zinc-400">
            Region
            <p className="mt-1 text-[11px] text-zinc-500">
              Enter the target geography where leads should be discovered.
            </p>
            <input
              type="text"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="mt-1 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:ring-2 focus:ring-zinc-600"
              placeholder="Enter target region"
            />
          </label>

          <label className="text-xs text-zinc-400">
            Search intensity
            <p className="mt-1 text-[11px] text-zinc-500">
              Extended generates more targeted queries and runs scraping longer.
            </p>
            <select
              value={generationMode}
              onChange={(e) => setGenerationMode(e.target.value as GenerationMode)}
              className="mt-1 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:ring-2 focus:ring-zinc-600"
            >
              <option value="standard">Standard</option>
              <option value="extended">Extended</option>
            </select>
          </label>
        </div>

        <button
          type="submit"
          disabled={
            loadingGenerate ||
            productName.trim().length === 0 ||
            productCategory.trim().length === 0 ||
            region.trim().length === 0
          }
          className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loadingGenerate ? "Generating..." : "Generate Queries"}
        </button>
      </form>

      {error ? <p className="mt-3 text-xs text-rose-400">{error}</p> : null}
      {notice ? <p className="mt-3 text-xs text-emerald-400">{notice}</p> : null}

      {loadingGenerate || aiStage === "done" ? (
        <div className="mt-3 rounded border border-zinc-800 bg-zinc-950/70 p-3 text-xs text-zinc-300">
          <p className="text-zinc-100">AI generation progress</p>
          <div className="mt-2 grid gap-1 text-zinc-400 sm:grid-cols-3">
            <p className={aiStage === "reasoning" ? "text-emerald-400" : ""}>
              1. Buyer persona reasoning
            </p>
            <p className={aiStage === "querying" ? "text-emerald-400" : ""}>
              2. Source query generation
            </p>
            <p className={aiStage === "saving" || aiStage === "done" ? "text-emerald-400" : ""}>
              3. Persisting query set
            </p>
          </div>

          {personaPreview.length > 0 ? (
            <div className="mt-3 rounded border border-zinc-800 bg-zinc-900/50 p-2">
              <p className="text-zinc-200">Personas identified</p>
              <ul className="mt-1 space-y-1 text-zinc-400">
                {personaPreview.map((persona) => (
                  <li key={persona.id}>
                    <span className="text-zinc-200">{persona.name}</span>
                    <span className="mx-1 text-zinc-600">-</span>
                    {persona.businessType}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {querySet ? (
        <div className="mt-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs text-zinc-300">
            <div>
              <span className="text-zinc-100">{querySet.product}</span>
              <span className="mx-2 text-zinc-600">|</span>
              <span>{querySet.region}</span>
              <span className="mx-2 text-zinc-600">|</span>
              <span className="capitalize">{querySet.status}</span>
              {dirty ? <span className="ml-2 text-amber-400">unsaved changes</span> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void saveDraft()}
                disabled={saving || !dirty}
                className="rounded-md bg-zinc-700 px-3 py-1.5 text-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving ? "Saving..." : "Save edits"}
              </button>
              <button
                type="button"
                onClick={() => void onRegenerate()}
                disabled={regenerating}
                className="rounded-md bg-zinc-700 px-3 py-1.5 text-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {regenerating ? "Regenerating..." : "Regenerate"}
              </button>
              <button
                type="button"
                onClick={() => void onStartScraping()}
                disabled={starting}
                className="rounded-md bg-emerald-600 px-3 py-1.5 text-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                {starting ? "Queueing..." : "Start Scraping"}
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {draftPersonas.map((persona) => (
              <article
                key={persona.id}
                className="rounded border border-zinc-800 bg-zinc-950/50 p-3 text-xs text-zinc-300"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <label className="flex items-center gap-2 text-zinc-100">
                    <input
                      type="checkbox"
                      checked={persona.enabled}
                      onChange={(e) =>
                        updatePersona(persona.id, (current) => ({
                          ...current,
                          enabled: e.target.checked,
                        }))
                      }
                    />
                    Enabled
                  </label>
                  <span className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-300">
                    {persona.source === "user_defined" ? "manual" : "ai"}
                  </span>
                </div>

                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <label className="text-zinc-400">
                    Persona name
                    <input
                      value={persona.name}
                      onChange={(e) =>
                        updatePersona(persona.id, (current) => ({
                          ...current,
                          name: e.target.value,
                        }))
                      }
                      className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-zinc-100"
                    />
                  </label>
                  <label className="text-zinc-400">
                    Business type
                    <input
                      value={persona.businessType}
                      onChange={(e) =>
                        updatePersona(persona.id, (current) => ({
                          ...current,
                          businessType: e.target.value,
                        }))
                      }
                      className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-zinc-100"
                    />
                  </label>
                </div>

                <label className="mt-2 block text-zinc-400">
                  Reasoning
                  <input
                    value={persona.reasoning}
                    onChange={(e) =>
                      updatePersona(persona.id, (current) => ({
                        ...current,
                        reasoning: e.target.value,
                      }))
                    }
                    className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-zinc-100"
                  />
                </label>

                <div className="mt-3 grid gap-3 lg:grid-cols-3">
                  {SOURCE_ORDER.map((sourceType) => (
                    <div key={`${persona.id}-${sourceType}`} className="rounded border border-zinc-800 bg-zinc-950/80 p-2">
                      <p className="text-zinc-200">{SOURCE_LABELS[sourceType]}</p>
                      <p className="text-[11px] text-zinc-500">{SOURCE_HINTS[sourceType]}</p>
                      <div className="mt-2 space-y-2">
                        {persona.queries[sourceType].map((query) => {
                          const badge = qualityBadge(query);
                          return (
                            <div key={query.id} className="rounded border border-zinc-800 bg-zinc-900/80 p-2">
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={query.enabled}
                                  onChange={(e) =>
                                    updateQuery(persona.id, sourceType, query.id, (current) => ({
                                      ...current,
                                      enabled: e.target.checked,
                                    }))
                                  }
                                />
                                <input
                                  value={query.text}
                                  onChange={(e) =>
                                    updateQuery(persona.id, sourceType, query.id, (current) => ({
                                      ...current,
                                      text: e.target.value,
                                    }))
                                  }
                                  className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-zinc-100"
                                />
                                <button
                                  type="button"
                                  onClick={() => removeQuery(persona.id, sourceType, query.id)}
                                  className="rounded border border-zinc-700 px-2 py-1 text-zinc-300 hover:bg-zinc-800"
                                >
                                  Delete
                                </button>
                              </div>
                              {badge ? (
                                <p
                                  className={`mt-1 text-[11px] ${
                                    query.performance?.quality === "high"
                                      ? "text-emerald-400"
                                      : "text-amber-400"
                                  }`}
                                >
                                  {badge}
                                </p>
                              ) : null}
                            </div>
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => addQuery(persona.id, sourceType)}
                          className="w-full rounded border border-dashed border-zinc-700 px-2 py-1 text-zinc-300 hover:bg-zinc-800"
                        >
                          + Add query
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </div>

          <button
            type="button"
            onClick={addManualPersona}
            className="rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800"
          >
            + Add Persona Manually
          </button>

          <footer className="sticky bottom-3 rounded border border-zinc-700 bg-zinc-950/95 px-3 py-2 text-xs text-zinc-200">
            {summary.enabledPersonas} personas enabled · {summary.totalQueries} total queries · ~
            {summary.estimatedCompanies} companies · ~{summary.estimatedTier2Calls} Tier 2 calls · ~
            {summary.estimatedOpenRouterTokens.toLocaleString()} tokens
          </footer>
        </div>
      ) : null}
    </section>
  );
}
