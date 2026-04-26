"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { apiGet, apiPost, apiPut } from "@/lib/api";
import ProgressOverlay from "./progress-overlay";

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

type ScrapeJobStatus = "queued" | "running" | "completed" | "failed";

type ScrapeJobStatusSnapshot = {
  id: string;
  status: ScrapeJobStatus;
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
  supplierCompanyName?: string | null;
  generationMode: GenerationMode;
  personas: PersonaPreview[];
};

type AiStage = "idle" | "reasoning" | "querying" | "saving" | "done";
type LeadGenerationStage = "idle" | "preparing" | "enriching" | "queueing";
type RegenerationStage = "idle" | "saving" | "regenerating" | "syncing";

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
  const [supplierCompanyName, setSupplierCompanyName] = useState("");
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
  const [leadGenerationStage, setLeadGenerationStage] = useState<LeadGenerationStage>("idle");
  const [regenerationStage, setRegenerationStage] = useState<RegenerationStage>("idle");
  const [personaPreview, setPersonaPreview] = useState<PersonaPreview[]>([]);
  const [expandedPersonaIds, setExpandedPersonaIds] = useState<string[]>([]);
  const [activeScrapeJobIds, setActiveScrapeJobIds] = useState<string[]>([]);
  const [scrapeStatusByJobId, setScrapeStatusByJobId] = useState<Record<string, ScrapeJobStatus>>({});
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
    const supplierName = supplierCompanyName.trim();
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
          supplierCompanyName: supplierName || undefined,
          generationMode,
        },
      );
      setPersonaPreview(reasoned.personas);
      setAiStage("querying");

      const data = await apiPost<QuerySetResponse>("/product-profile/query-sets/generate-from-personas", {
        productName: name,
        productCategory: category,
        region: targetRegion,
        supplierCompanyName: supplierName || undefined,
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
    setRegenerationStage("saving");
    setError(null);
    setNotice(null);

    try {
      if (dirty) {
        const saved = await saveDraft({ silent: true });
        if (!saved) return;
      }

      setRegenerationStage("regenerating");

      const data = await apiPost<QuerySetResponse>(
        `/product-profile/query-sets/${querySet.id}/regenerate`,
        {
          preserveManualAdditions: true,
        },
      );
      setRegenerationStage("syncing");
      setFromQuerySet(data);
      setNotice("Query set regenerated.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to regenerate query set.";
      setError(message);
    } finally {
      setRegenerating(false);
      setRegenerationStage("idle");
    }
  }

  async function onStartScraping() {
    if (!querySet) return;

    setStarting(true);
    setLeadGenerationStage("preparing");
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
        setLeadGenerationStage("enriching");
        try {
          await apiPost("/settings/directory-tos", {});
        } catch {
          // Start scraping endpoint still returns explicit source errors when ToS cannot be acknowledged.
        }
      }

      setLeadGenerationStage("queueing");

      const data = await apiPost<StartScrapingResponse>(
        `/product-profile/query-sets/${querySet.id}/start-scraping`,
        {},
      );
      setFromQuerySet(data.querySet);
      setActiveScrapeJobIds(data.jobs.map((job) => job.id));
      setScrapeStatusByJobId(
        Object.fromEntries(data.jobs.map((job) => [job.id, "queued" as ScrapeJobStatus])),
      );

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
      setLeadGenerationStage("idle");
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

  const queryProgress =
    aiStage === "reasoning" ? 34 : aiStage === "querying" ? 67 : aiStage === "saving" ? 90 : 100;
  const queryStatusLabel =
    aiStage === "reasoning"
      ? "Reasoning buyer personas"
      : aiStage === "querying"
        ? "Generating source-specific search queries"
        : aiStage === "saving"
          ? "Persisting query set"
          : "Processing query generation";

  const regenerationProgress =
    regenerationStage === "saving"
      ? 32
      : regenerationStage === "regenerating"
        ? 68
        : regenerationStage === "syncing"
          ? 92
          : 18;
  const regenerationStatusLabel =
    regenerationStage === "saving"
      ? "Saving pending query edits"
      : regenerationStage === "regenerating"
        ? "Regenerating personas and source queries"
        : regenerationStage === "syncing"
          ? "Syncing refreshed query set"
          : "Preparing regeneration";

  const leadProgress =
    leadGenerationStage === "preparing"
      ? 34
      : leadGenerationStage === "enriching"
        ? 64
        : leadGenerationStage === "queueing"
          ? 90
          : 24;
  const leadStatusLabel =
    leadGenerationStage === "preparing"
      ? "Preparing scrape-ready lead workflow"
      : leadGenerationStage === "enriching"
        ? "Processing enrichment prerequisites"
        : leadGenerationStage === "queueing"
          ? "Queueing lead generation jobs"
          : "Processing lead generation";

  const scrapeProgressSummary = useMemo(() => {
    const total = activeScrapeJobIds.length;
    if (!total) {
      return {
        total: 0,
        queued: 0,
        running: 0,
        completed: 0,
        failed: 0,
        finished: false,
        progress: 0,
        label: "Waiting for scrape jobs",
      };
    }

    let queued = 0;
    let running = 0;
    let completed = 0;
    let failed = 0;

    for (const jobId of activeScrapeJobIds) {
      const status = scrapeStatusByJobId[jobId] ?? "queued";
      if (status === "completed") completed += 1;
      else if (status === "failed") failed += 1;
      else if (status === "running") running += 1;
      else queued += 1;
    }

    const finished = completed + failed >= total;
    const progress = Math.max(2, Math.round(((completed + failed) / total) * 100));

    let label = "Queued for scraping";
    if (running > 0) {
      label = `Scraping in progress (${running} running)`;
    } else if (queued > 0) {
      label = `Waiting in queue (${queued} queued)`;
    }
    if (finished) {
      label = failed > 0 ? `Completed with ${failed} failed job(s)` : "Scraping completed";
    }

    return {
      total,
      queued,
      running,
      completed,
      failed,
      finished,
      progress,
      label,
    };
  }, [activeScrapeJobIds, scrapeStatusByJobId]);

  useEffect(() => {
    if (!activeScrapeJobIds.length) {
      setScrapeStatusByJobId({});
      return;
    }

    let disposed = false;

    const poll = async () => {
      try {
        const snapshots = await Promise.all(
          activeScrapeJobIds.map((jobId) => apiGet<ScrapeJobStatusSnapshot | { error: string }>(`/scrape-jobs/${jobId}`)),
        );
        if (disposed) return;
        setScrapeStatusByJobId((previous) => {
          const next: Record<string, ScrapeJobStatus> = {};
          for (let i = 0; i < activeScrapeJobIds.length; i += 1) {
            const jobId = activeScrapeJobIds[i];
            const row = snapshots[i] as ScrapeJobStatusSnapshot | { error: string };
            if (typeof (row as { error?: string }).error === "string") {
              next[jobId] = previous[jobId] ?? "queued";
              continue;
            }
            const status = (row as ScrapeJobStatusSnapshot).status;
            next[jobId] =
              status === "completed" || status === "failed" || status === "running" || status === "queued"
                ? status
                : "queued";
          }
          return next;
        });
      } catch {
        // Ignore transient polling failures and keep previous statuses.
      }
    };

    void poll();
    const timer = setInterval(() => {
      void poll();
    }, 1400);

    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [activeScrapeJobIds]);

  useEffect(() => {
    if (!activeScrapeJobIds.length) return;
    if (!scrapeProgressSummary.finished) return;

    const timer = window.setTimeout(() => {
      setActiveScrapeJobIds([]);
      setScrapeStatusByJobId({});
    }, 1800);

    return () => {
      window.clearTimeout(timer);
    };
  }, [activeScrapeJobIds, scrapeProgressSummary.finished]);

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
        <div className="grid gap-3 lg:grid-cols-5 lg:items-start">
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
              Supplier company name
            </span>
            <input
              type="text"
              value={supplierCompanyName}
              onChange={(e) => setSupplierCompanyName(e.target.value)}
              className="mt-2 w-full rounded-xl border border-white/10 bg-[rgba(3,8,22,0.85)] px-3 py-2 text-sm text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-[rgba(245,184,0,0.28)]"
              placeholder="Optional supplier context"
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
          <div className="flex items-center justify-between gap-3">
            <p className="text-white">AI generation progress</p>
            <span className="rounded-full border border-white/10 bg-white/10 px-2.5 py-0.5 text-[10px] uppercase tracking-[0.18em] text-white/70">
              {aiStage === "done" ? "Completed" : "In progress"}
            </span>
          </div>

          <div className="mt-3 h-1.5 rounded-full bg-white/10">
            <div
              className="h-1.5 rounded-full bg-gradient-to-r from-cyan-300 via-emerald-300 to-amber-300 transition-all duration-500"
              style={{ width: `${queryProgress}%` }}
            />
          </div>

          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            {[
              { id: 1, key: "reasoning", label: "Buyer persona reasoning" },
              { id: 2, key: "querying", label: "Source query generation" },
              { id: 3, key: "saving", label: "Persisting query set" },
            ].map((step) => {
              const order = aiStage === "reasoning" ? 1 : aiStage === "querying" ? 2 : 3;
              const completed = aiStage === "done" || step.id < order;
              const inProgress = aiStage !== "done" && step.id === order;

              return (
                <div
                  key={step.key}
                  className={`rounded-xl border px-3 py-2 transition ${
                    completed
                      ? "border-emerald-300/35 bg-emerald-300/10 text-emerald-100"
                      : inProgress
                        ? "border-[rgba(245,184,0,0.4)] bg-[rgba(245,184,0,0.12)] text-[var(--accent)]"
                        : "border-white/10 bg-white/5 text-white/50"
                  }`}
                >
                  <p className="text-[10px] uppercase tracking-[0.18em]">Step {step.id}</p>
                  <p className="mt-1 text-[11px]">{step.label}</p>
                </div>
              );
            })}
          </div>

          {personaPreview.length > 0 ? (
            <p className="mt-2 text-white/55">{personaPreview.length} personas identified.</p>
          ) : null}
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
            {draftPersonas.map((persona, index) => (
              <article
                key={persona.id}
                className="rounded-2xl border border-white/10 bg-[rgba(3,8,22,0.72)] p-4 text-xs text-white/70"
                style={{
                  animation: `persona-enter 640ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.min(
                    index * 55,
                    330,
                  )}ms both`,
                }}
              >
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
                      className="h-4 w-4 accent-[var(--accent)]"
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

                <div
                  className={`mt-2 grid overflow-hidden transition-[grid-template-rows,opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isExpanded
                      ? "grid-rows-[1fr] opacity-100 translate-y-0"
                      : "grid-rows-[0fr] opacity-0 -translate-y-1 pointer-events-none"
                  }`}
                >
                <div className="overflow-hidden">
                <div className="grid gap-2 sm:grid-cols-2">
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
                                  className="h-4 w-4 accent-[var(--accent)]"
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
                </div>
                </div>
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

      <ProgressOverlay
        open={loadingGenerate}
        title="Generating Query Plan"
        progress={queryProgress}
        statusLabel={queryStatusLabel}
        rotatingMessages={[
          "Loading market context...",
          "Processing buyer signals...",
          "Building persona-driven queries...",
          "Validating generated query mix...",
        ]}
      />

      <ProgressOverlay
        open={starting}
        title="Generating Leads"
        progress={leadProgress}
        statusLabel={leadStatusLabel}
        rotatingMessages={[
          "Loading query set details...",
          "Processing lead discovery pipeline...",
          "Enriching leads and eligibility checks...",
          "Queueing jobs for collection...",
        ]}
      />

      <ProgressOverlay
        open={activeScrapeJobIds.length > 0}
        title="Scraping In Progress"
        progress={scrapeProgressSummary.progress}
        statusLabel={scrapeProgressSummary.label}
        rotatingMessages={[
          "Collecting pages and business contact signals...",
          "Validating company-level fit and lead quality...",
          "Saving qualified leads to the table...",
          "Finalizing scrape job states...",
        ]}
      />

      <ProgressOverlay
        open={regenerating}
        title="Regenerating Query Plan"
        progress={regenerationProgress}
        statusLabel={regenerationStatusLabel}
        rotatingMessages={[
          "Loading current personas and query edits...",
          "Processing product-aligned persona refresh...",
          "Rebuilding source-specific query mix...",
          "Finalizing regenerated query set...",
        ]}
      />

      <style jsx>{`
        @keyframes persona-enter {
          0% {
            opacity: 0;
            transform: translateY(8px) scale(0.992);
          }
          65% {
            opacity: 1;
            transform: translateY(-1px) scale(1.001);
          }
          100% {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
      `}</style>
    </section>
  );
}
