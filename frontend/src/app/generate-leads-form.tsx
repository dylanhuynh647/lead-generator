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
  const [expandedPersonaIds, setExpandedPersonaIds] = useState<string[]>([]);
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
    setExpandedPersonaIds(data.personas.slice(0, 1).map((persona) => persona.id));
    setDirty(false);
  }

  function togglePersonaExpanded(personaId: string) {
    setExpandedPersonaIds((prev) =>
      prev.includes(personaId) ? prev.filter((id) => id !== personaId) : [...prev, personaId],
    );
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
    setExpandedPersonaIds((prev) => [...prev, id]);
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
    <section className="rounded-3xl border border-white/10 bg-[rgba(8,18,41,0.88)] p-5 shadow-[0_24px_90px_rgba(3,8,20,0.22)] sm:p-6">
      <div className="flex flex-col gap-3 border-b border-white/10 pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.26em] text-[var(--accent)]">
            Lead generation
          </p>
          <h2 className="mt-2 text-xl font-semibold text-white sm:text-2xl">
            Build and edit your query plan.
          </h2>
          <p className="mt-2 text-sm text-white/65">
            Define product and region, then quickly review personas and queries.
          </p>
        </div>
      </div>

      <form onSubmit={onGenerate} className="mt-4 flex flex-col gap-3">
        <div className="grid gap-3 lg:grid-cols-4 lg:items-start">
          <label className="rounded-2xl border border-white/10 bg-white/5 p-4 text-xs text-white/72">
            <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-white/45">
              Product name
            </span>
            <input
              type="text"
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              className="mt-2 w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-3 py-2 text-sm text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[rgba(245,184,0,0.28)]"
              placeholder="Enter product name"
            />
          </label>

          <label className="rounded-2xl border border-white/10 bg-white/5 p-4 text-xs text-white/72">
            <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-white/45">
              Product category
            </span>
            <input
              type="text"
              value={productCategory}
              onChange={(e) => setProductCategory(e.target.value)}
              className="mt-2 w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-3 py-2 text-sm text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[rgba(245,184,0,0.28)]"
              placeholder="Enter product category"
            />
          </label>

          <label className="rounded-2xl border border-white/10 bg-white/5 p-4 text-xs text-white/72">
            <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-white/45">
              Region
            </span>
            <input
              type="text"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="mt-2 w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-3 py-2 text-sm text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[rgba(245,184,0,0.28)]"
              placeholder="Enter target region"
            />
          </label>

          <label className="rounded-2xl border border-white/10 bg-white/5 p-4 text-xs text-white/72">
            <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-white/45">
              Search intensity
            </span>
            <select
              value={generationMode}
              onChange={(e) => setGenerationMode(e.target.value as GenerationMode)}
              className="mt-2 w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-[rgba(245,184,0,0.28)]"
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
          className="rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.16)] px-5 py-2.5 text-sm font-semibold text-[var(--accent)] transition hover:bg-[rgba(245,184,0,0.24)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loadingGenerate ? "Generating search plan..." : "Generate search plan"}
        </button>
      </form>

      {error ? <p className="mt-4 text-xs text-rose-300">{error}</p> : null}
      {notice ? <p className="mt-4 text-xs text-[var(--accent)]">{notice}</p> : null}

      {loadingGenerate || aiStage === "done" ? (
        <div className="mt-4 rounded-2xl border border-white/10 bg-white/5 p-4 text-xs text-white/70">
          <p className="text-white">AI generation progress</p>
          <div className="mt-2 grid gap-1 text-white/55 sm:grid-cols-3">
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

          {personaPreview.length > 0 ? <p className="mt-2 text-white/55">{personaPreview.length} personas identified.</p> : null}
        </div>
      ) : null}

      {querySet ? (
        <div className="mt-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[rgba(3,8,22,0.7)] px-4 py-3 text-xs text-white/70">
            <div>
              <span className="text-white">{querySet.product}</span>
              <span className="mx-2 text-white/30">|</span>
              <span>{querySet.region}</span>
              <span className="mx-2 text-white/30">|</span>
              <span className="capitalize">{querySet.status}</span>
              {dirty ? <span className="ml-2 text-amber-400">unsaved changes</span> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void saveDraft()}
                disabled={saving || !dirty}
                className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-white/80 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving ? "Saving..." : "Save edits"}
              </button>
              <button
                type="button"
                onClick={() => void onRegenerate()}
                disabled={regenerating}
                className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-white/80 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {regenerating ? "Regenerating..." : "Regenerate"}
              </button>
              <button
                type="button"
                onClick={() => void onStartScraping()}
                disabled={starting}
                className="rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.16)] px-3 py-1.5 font-medium text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {starting ? "Queueing..." : "Start Scraping"}
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {draftPersonas.map((persona) => (
              <article key={persona.id} className="rounded-2xl border border-white/10 bg-[rgba(3,8,22,0.72)] p-4 text-xs text-white/70">
                {(() => {
                  const isExpanded = expandedPersonaIds.includes(persona.id);
                  const queryCount = flattenQueries(persona.queries).length;
                  const enabledQueryCount = flattenQueries(persona.queries).filter((query) => query.enabled).length;
                  return (
                    <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <label className="flex items-center gap-2 text-white">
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
                  <div className="flex items-center gap-2">
                    <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-white/70">
                      {persona.source === "user_defined" ? "manual" : "ai"}
                    </span>
                    <button
                      type="button"
                      onClick={() => togglePersonaExpanded(persona.id)}
                      className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] text-white/75 hover:bg-white/8"
                    >
                      {isExpanded ? "Hide" : "Edit"}
                    </button>
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-white/60">
                  <span className="font-semibold text-white/90">{persona.name}</span>
                  <span className="text-white/35">-</span>
                  <span>{persona.businessType}</span>
                  <span className="text-white/35">-</span>
                  <span>{enabledQueryCount}/{queryCount} queries enabled</span>
                </div>

                {isExpanded ? (
                  <>

                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <label className="text-white/60">
                    Persona name
                    <input
                      value={persona.name}
                      onChange={(e) =>
                        updatePersona(persona.id, (current) => ({
                          ...current,
                          name: e.target.value,
                        }))
                      }
                      className="mt-1 w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-2 py-1.5 text-white"
                    />
                  </label>
                  <label className="text-white/60">
                    Business type
                    <input
                      value={persona.businessType}
                      onChange={(e) =>
                        updatePersona(persona.id, (current) => ({
                          ...current,
                          businessType: e.target.value,
                        }))
                      }
                      className="mt-1 w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-2 py-1.5 text-white"
                    />
                  </label>
                </div>

                <label className="mt-2 block text-white/60">
                  Reasoning
                  <textarea
                    value={persona.reasoning}
                    onChange={(e) =>
                      updatePersona(persona.id, (current) => ({
                        ...current,
                        reasoning: e.target.value,
                      }))
                    }
                    className="mt-1 w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-2 py-1.5 text-white"
                    rows={2}
                  />
                </label>

                <div className="mt-3 grid gap-3 lg:grid-cols-3">
                  {SOURCE_ORDER.map((sourceType) => (
                    <div key={`${persona.id}-${sourceType}`} className="rounded-2xl border border-white/10 bg-white/5 p-3">
                      <p className="text-white/85">{SOURCE_LABELS[sourceType]}</p>
                      <div className="mt-2 space-y-2">
                        {persona.queries[sourceType].map((query) => {
                          const badge = qualityBadge(query);
                          return (
                            <div key={query.id} className="rounded-2xl border border-white/10 bg-[rgba(3,8,22,0.72)] p-2">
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
                                  className="w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-2 py-1 text-white"
                                />
                                <button
                                  type="button"
                                  onClick={() => removeQuery(persona.id, sourceType, query.id)}
                                  className="rounded-full border border-white/10 px-2 py-1 text-white/70 hover:bg-white/8"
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
                          className="w-full rounded-full border border-dashed border-white/20 px-2 py-1 text-white/75 hover:bg-white/6"
                        >
                          + Add query
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                  </>
                ) : null}
                    </>
                  );
                })()}
              </article>
            ))}
          </div>

          <button
            type="button"
            onClick={addManualPersona}
            className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-xs text-white/80 hover:bg-white/8"
          >
            + Add Persona Manually
          </button>

          <footer className="rounded-2xl border border-[rgba(245,184,0,0.2)] bg-[rgba(245,184,0,0.08)] px-4 py-3 text-xs text-white/75">
            {summary.enabledPersonas} personas enabled · {summary.totalQueries} total queries · ~
            {summary.estimatedCompanies} companies · ~{summary.estimatedTier2Calls} Tier 2 calls · ~
            {summary.estimatedOpenRouterTokens.toLocaleString()} tokens
          </footer>
        </div>
      ) : null}
    </section>
  );
}
