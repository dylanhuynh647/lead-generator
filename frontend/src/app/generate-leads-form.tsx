"use client";

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { apiGet, apiPost, apiPut } from "@/lib/api";
import ModernDropdown from "@/components/modern-dropdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FieldShell, ModernInput, ModernTextarea } from "@/components/ui/form-controls";
import { INPUT_LIMITS, getRequiredTextError, sanitizeLongTextInput, sanitizeTextInput } from "@/lib/input-sanitizers";
import ProgressOverlay from "./progress-overlay";
import ScrollGuide from "@/components/ScrollGuide";

type QuerySourceType = "googleSearch" | "openWeb" | "directories";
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
  googleSearch: QueryItem[];
  openWeb: QueryItem[];
  directories: QueryItem[];
};

type ApolloFilters = {
  industries_include: string[];
  industries_exclude: string[];
  employee_count_min: number;
  employee_count_max: number;
  keywords: string[];
  technologies: string[];
  keywords_exclude: string[];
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
  pricePerUnit: string | null;
  sourcedFrom: string | null;
  availableQuantity: string | null;
  minimumOrderQuantity: string | null;
  region: string;
  status: string;
  createdAt: string;
  approvedAt: string | null;
  totalPersonas: number;
  totalQueries: number;
  apollo_filters: ApolloFilters | null;
  icp_scoring_rubric: Array<{ criterion: string; weight: number }>;
  cold_email_template: string | null;
  cold_email_persona: string | null;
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
  pricePerUnit?: string | null;
  sourcedFrom?: string | null;
  availableQuantity?: string | null;
  minimumOrderQuantity?: string | null;
  generationMode: GenerationMode;
  personas: PersonaPreview[];
};

type AiStage = "idle" | "reasoning" | "querying" | "saving" | "done";
type LeadGenerationStage = "idle" | "preparing" | "enriching" | "queueing";
type RegenerationStage = "idle" | "saving" | "regenerating" | "syncing";

const SOURCE_ORDER: QuerySourceType[] = ["googleSearch", "openWeb", "directories"];
const fieldInputClass = "border-white/10 bg-[rgba(3,8,22,0.72)]";

const SOURCE_LABELS: Record<QuerySourceType, string> = {
  googleSearch: "Google",
  openWeb: "Open Web",
  directories: "Directories",
};

const SOURCE_ACCENTS: Record<QuerySourceType, string> = {
  googleSearch: "from-cyan-300/20 to-blue-300/5",
  openWeb: "from-emerald-300/20 to-teal-300/5",
  directories: "from-amber-300/22 to-orange-300/5",
};

const DEFAULT_PERSONA_LIMIT = 5;

function resolvePersonaLimit(): number {
  const raw = Number(process.env.NEXT_PUBLIC_MAX_PERSONAS ?? DEFAULT_PERSONA_LIMIT);
  if (!Number.isFinite(raw)) return DEFAULT_PERSONA_LIMIT;
  return Math.max(1, Math.min(100, Math.trunc(raw)));
}

const PERSONA_LIMIT = resolvePersonaLimit();

function SparkIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M10 1.75a.75.75 0 0 1 .7.48l1.32 3.42 3.42 1.32a.75.75 0 0 1 0 1.4l-3.42 1.32-1.32 3.42a.75.75 0 0 1-1.4 0L7.98 9.69 4.56 8.37a.75.75 0 0 1 0-1.4l3.42-1.32L9.3 2.23a.75.75 0 0 1 .7-.48ZM15.5 12a.5.5 0 0 1 .47.32l.5 1.31 1.31.5a.5.5 0 0 1 0 .94l-1.31.5-.5 1.31a.5.5 0 0 1-.94 0l-.5-1.31-1.31-.5a.5.5 0 0 1 0-.94l1.31-.5.5-1.31A.5.5 0 0 1 15.5 12Z" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="h-4 w-4 shrink-0 fill-none stroke-current"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4.5 5.25h11" />
      <path d="M8.25 5.25V3.9c0-.5.4-.9.9-.9h1.7c.5 0 .9.4.9.9v1.35" />
      <path d="m6.15 7.75.55 7.15c.07.9.82 1.6 1.73 1.6h3.14c.91 0 1.66-.7 1.73-1.6l.55-7.15" />
      <path d="M8.8 9.25v4.5" />
      <path d="M11.2 9.25v4.5" />
    </svg>
  );
}

function SaveMiniIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M3.5 2.5A1.5 1.5 0 0 1 5 1h8.38a1.5 1.5 0 0 1 1.06.44l2.12 2.12A1.5 1.5 0 0 1 17 4.62V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V2.5ZM6 2.5v4h7v-4H6ZM6 17h8v-5H6v5Z" />
    </svg>
  );
}

function RefreshMiniIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M16.8 4.25a.75.75 0 0 1 .75.75v4a.75.75 0 0 1-.75.75h-4a.75.75 0 0 1 0-1.5h2.1a5.5 5.5 0 1 0-1.34 5.96.75.75 0 0 1 1.06 1.06A7 7 0 1 1 16 6.86V5a.75.75 0 0 1 .8-.75Z" />
    </svg>
  );
}

function PlayMiniIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M5.5 3.9a1.25 1.25 0 0 1 1.9-1.06l8.1 5.1a1.25 1.25 0 0 1 0 2.12l-8.1 5.1a1.25 1.25 0 0 1-1.9-1.06V3.9Z" />
    </svg>
  );
}

function EditMiniIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M14.68 2.18a2.1 2.1 0 0 1 2.97 2.97L7.74 15.06a.75.75 0 0 1-.34.2l-3.72 1.05a.75.75 0 0 1-.93-.93l1.05-3.72a.75.75 0 0 1 .2-.34l10.68-9.14Z" />
    </svg>
  );
}

function ChevronMiniIcon({ up = false }: { up?: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d={up ? "M5.22 12.28a.75.75 0 0 0 1.06 0L10 8.56l3.72 3.72a.75.75 0 1 0 1.06-1.06l-4.25-4.25a.75.75 0 0 0-1.06 0l-4.25 4.25a.75.75 0 0 0 0 1.06Z" : "M5.22 7.72a.75.75 0 0 1 1.06 0L10 11.44l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 8.78a.75.75 0 0 1 0-1.06Z"} />
    </svg>
  );
}

function PlusMiniIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M10.75 4a.75.75 0 0 0-1.5 0v5.25H4a.75.75 0 0 0 0 1.5h5.25V16a.75.75 0 0 0 1.5 0v-5.25H16a.75.75 0 0 0 0-1.5h-5.25V4Z" />
    </svg>
  );
}

function CloseMiniIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M5.28 4.22a.75.75 0 0 0-1.06 1.06L8.94 10l-4.72 4.72a.75.75 0 1 0 1.06 1.06L10 11.06l4.72 4.72a.75.75 0 1 0 1.06-1.06L11.06 10l4.72-4.72a.75.75 0 1 0-1.06-1.06L10 8.94 5.28 4.22Z" />
    </svg>
  );
}

function ProductMiniIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M10 1.5 17 5v9.5L10 18l-7-3.5V5l7-3.5Zm0 1.68L5.2 5.58 10 7.98l4.8-2.4L10 3.18Zm-5.5 3.6v6.8l4.75 2.38v-6.8L4.5 6.78Zm6.25 9.18 4.75-2.38v-6.8l-4.75 2.38v6.8Z" />
    </svg>
  );
}

function TagMiniIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M2 4.5A2.5 2.5 0 0 1 4.5 2h4.38a2.5 2.5 0 0 1 1.77.73l6.62 6.62a2.5 2.5 0 0 1 0 3.54l-4.38 4.38a2.5 2.5 0 0 1-3.54 0L2.73 10.65A2.5 2.5 0 0 1 2 8.88V4.5Zm4 2.25A1.25 1.25 0 1 0 6 4.25a1.25 1.25 0 0 0 0 2.5Z" />
    </svg>
  );
}

function BuildingMiniIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M4 2.75A1.75 1.75 0 0 1 5.75 1h8.5A1.75 1.75 0 0 1 16 2.75V18h-3.5v-3h-5v3H4V2.75ZM7 4.5V6h2V4.5H7Zm4 0V6h2V4.5h-2ZM7 8v1.5h2V8H7Zm4 0v1.5h2V8h-2Z" />
    </svg>
  );
}

function MapMiniIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M10 1.5A6.25 6.25 0 0 0 3.75 7.75c0 4.73 5.45 9.9 5.68 10.12a.83.83 0 0 0 1.14 0c.23-.22 5.68-5.39 5.68-10.12A6.25 6.25 0 0 0 10 1.5Zm0 8.5a2.25 2.25 0 1 1 0-4.5 2.25 2.25 0 0 1 0 4.5Z" />
    </svg>
  );
}

function DollarMiniIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M10.75 2.75a.75.75 0 0 0-1.5 0v1.02C6.93 4.05 5.5 5.42 5.5 7.25c0 2.2 1.9 2.95 3.75 3.43v3.05a4.9 4.9 0 0 1-2.35-.96.75.75 0 1 0-.9 1.2 6.25 6.25 0 0 0 3.25 1.27v1.01a.75.75 0 0 0 1.5 0v-1.03c2.35-.29 3.75-1.71 3.75-3.5 0-2.24-1.92-2.99-3.75-3.47V5.28c.9.11 1.58.46 2.12.86a.75.75 0 0 0 .9-1.2 5.22 5.22 0 0 0-3.02-1.17V2.75Zm-1.5 5.1c-1.24-.38-2.25-.75-2.25-1.6 0-.74.71-1.36 2.25-1.5v3.1Zm1.5 3.24c1.27.39 2.25.77 2.25 1.63 0 .79-.68 1.48-2.25 1.64v-3.27Z" />
    </svg>
  );
}

function GlobeMiniIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm5.97 7.25h-2.72a11.1 11.1 0 0 0-1.06-4.22 6.52 6.52 0 0 1 3.78 4.22ZM10 3.55c.57.78 1.5 2.5 1.74 5.7H8.26c.24-3.2 1.17-4.92 1.74-5.7ZM3.53 10.75h3.21c.05 1.46.28 2.7.62 3.72a6.52 6.52 0 0 1-3.83-3.72Zm3.21-1.5H4.03a6.52 6.52 0 0 1 3.78-4.22 11.1 11.1 0 0 0-1.07 4.22ZM10 16.45c-.5-.69-1.3-2.1-1.64-4.7h3.28c-.34 2.6-1.14 4.01-1.64 4.7Zm1.95-6.2h-3.9v-.5h3.9v.5Zm.69 4.22c.34-1.02.57-2.26.62-3.72h3.21a6.52 6.52 0 0 1-3.83 3.72Z" />
    </svg>
  );
}

function BoxesMiniIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M10 1.9 14.25 4.25 10 6.6 5.75 4.25 10 1.9Z" />
      <path d="M5.25 5.05 9.25 7.25v4.25l-4-2.24V5.05Z" opacity="0.72" />
      <path d="M14.75 5.05v4.21l-4 2.24V7.25l4-2.2Z" opacity="0.9" />
      <path d="M5.25 9.2 9.5 11.55 5.25 13.9 1 11.55 5.25 9.2Z" />
      <path d="M1 12.35 5 14.55v3.55l-4-2.24v-3.51Z" opacity="0.72" />
      <path d="M9.5 12.35v3.51l-4 2.24v-3.55l4-2.2Z" opacity="0.9" />
      <path d="M14.75 9.2 19 11.55l-4.25 2.35-4.25-2.35 4.25-2.35Z" />
      <path d="M10.5 12.35 14.5 14.55v3.55l-4-2.24v-3.51Z" opacity="0.72" />
      <path d="M19 12.35v3.51l-4 2.24v-3.55l4-2.2Z" opacity="0.9" />
    </svg>
  );
}

function IconInput({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-[calc(50%+0.25rem)] z-10 -translate-y-1/2 text-white/38">
        {icon}
      </span>
      {children}
    </div>
  );
}

function cloneQueries(queries: any): PersonaQueries {
  return {
    googleSearch: (queries.googleSearch ?? []).map((query: QueryItem) => ({ ...query })),
    openWeb: (queries.openWeb ?? []).map((query: QueryItem) => ({ ...query })),
    directories: (queries.directories ?? []).map((query: QueryItem) => ({ ...query })),
  };
}

function clonePersonas(personas: Persona[]): Persona[] {
  return personas.map((persona) => ({
    ...persona,
    queries: cloneQueries(persona.queries),
  }));
}

function flattenQueries(queries: PersonaQueries): QueryItem[] {
  return [...(queries.openWeb ?? []), ...(queries.directories ?? [])];
}

export default function GenerateLeadsForm() {
  const [productName, setProductName] = useState("");
  const [productCategory, setProductCategory] = useState("");
  const [supplierCompanyName, setSupplierCompanyName] = useState("");
  const [region, setRegion] = useState("Ontario, Canada");
  const [pricePerUnit, setPricePerUnit] = useState("");
  const [sourcedFrom, setSourcedFrom] = useState("");
  const [availableQuantity, setAvailableQuantity] = useState("");
  const [minimumOrderQuantity, setMinimumOrderQuantity] = useState("");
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
  const [queryEditor, setQueryEditor] = useState<{ personaId: string; sourceType: QuerySourceType } | null>(null);
  const [personaDeleteTarget, setPersonaDeleteTarget] = useState<Persona | null>(null);
  const [activeScrapeJobIds, setActiveScrapeJobIds] = useState<string[]>([]);
  const [scrapeStatusByJobId, setScrapeStatusByJobId] = useState<Record<string, ScrapeJobStatus>>({});
  const [portalReady, setPortalReady] = useState(false);
  const tempId = useRef(0);

  const nextTempId = (): string => {
    tempId.current += 1;
    return `tmp_${tempId.current}`;
  };

  const setCleanProductName = (value: string) => setProductName(sanitizeTextInput(value, INPUT_LIMITS.shortText));
  const setCleanProductCategory = (value: string) =>
    setProductCategory(sanitizeTextInput(value, INPUT_LIMITS.shortText));
  const setCleanSupplierCompanyName = (value: string) =>
    setSupplierCompanyName(sanitizeTextInput(value, INPUT_LIMITS.shortText));
  const setCleanRegion = (value: string) => setRegion(sanitizeTextInput(value, INPUT_LIMITS.shortText));
  const setCleanPricePerUnit = (value: string) => setPricePerUnit(sanitizeTextInput(value, INPUT_LIMITS.shortText));
  const setCleanSourcedFrom = (value: string) => setSourcedFrom(sanitizeTextInput(value, INPUT_LIMITS.shortText));
  const setCleanAvailableQuantity = (value: string) =>
    setAvailableQuantity(sanitizeTextInput(value, INPUT_LIMITS.shortText));
  const setCleanMinimumOrderQuantity = (value: string) =>
    setMinimumOrderQuantity(sanitizeTextInput(value, INPUT_LIMITS.shortText));

  function setFromQuerySet(data: QuerySetResponse) {
    setQuerySet(data);
    setPricePerUnit(data.pricePerUnit ?? "");
    setSourcedFrom(data.sourcedFrom ?? "");
    setAvailableQuantity(data.availableQuantity ?? "");
    setMinimumOrderQuantity(data.minimumOrderQuantity ?? "");
    setDraftPersonas(clonePersonas(data.personas));
    setExpandedPersonaIds([]);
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
              const text = sanitizeTextInput(query.text, INPUT_LIMITS.mediumText).trim();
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
            name: sanitizeTextInput(persona.name, INPUT_LIMITS.shortText).trim() || "Manual Persona",
            businessType:
              sanitizeTextInput(persona.businessType, INPUT_LIMITS.shortText).trim() ||
              "custom business type",
            reasoning:
              sanitizeLongTextInput(persona.reasoning, INPUT_LIMITS.longText).trim() ||
              "Manually defined persona.",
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
    const name = sanitizeTextInput(productName, INPUT_LIMITS.shortText).trim();
    const category = sanitizeTextInput(productCategory, INPUT_LIMITS.shortText).trim();
    const supplierName = sanitizeTextInput(supplierCompanyName, INPUT_LIMITS.shortText).trim();
    const targetRegion = sanitizeTextInput(region, INPUT_LIMITS.shortText).trim();
    const commercialDetails = {
      pricePerUnit: sanitizeTextInput(pricePerUnit, INPUT_LIMITS.shortText).trim() || undefined,
      sourcedFrom: sanitizeTextInput(sourcedFrom, INPUT_LIMITS.shortText).trim() || undefined,
      availableQuantity: sanitizeTextInput(availableQuantity, INPUT_LIMITS.shortText).trim() || undefined,
      minimumOrderQuantity: sanitizeTextInput(minimumOrderQuantity, INPUT_LIMITS.shortText).trim() || undefined,
    };
    const validationError =
      getRequiredTextError(name, "Product name", 2) ??
      getRequiredTextError(category, "Product category", 2) ??
      getRequiredTextError(supplierName, "Brand name", 2) ??
      getRequiredTextError(targetRegion, "Region", 2);
    if (validationError) {
      setError(validationError);
      return;
    }

    setLoadingGenerate(true);
    setError(null);
    setNotice(null);
    setAiStage("reasoning");
    setPersonaPreview([]);
    setQueryEditor(null);
    setPersonaDeleteTarget(null);
    setQuerySet(null);
    setDraftPersonas([]);
    setExpandedPersonaIds([]);
    setDirty(false);

    try {
      const reasoned = await apiPost<ReasonPersonasResponse>(
        "/product-profile/query-sets/reason-personas",
        {
          productName: name,
          productCategory: category,
          region: targetRegion,
          supplierCompanyName: supplierName || undefined,
          generationMode,
          ...commercialDetails,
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
        ...commercialDetails,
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
    if (draftPersonas.length >= PERSONA_LIMIT) {
      setNotice(`Persona limit reached (${PERSONA_LIMIT}).`);
      return;
    }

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
          googleSearch: [],
          openWeb: [],
          directories: [],
        },
      },
    ]);
    setExpandedPersonaIds((prev) => [...prev, id]);
    setDirty(true);
  }

  function requestRemovePersona(personaId: string) {
    const target = draftPersonas.find((persona) => persona.id === personaId);
    if (!target) return;
    setPersonaDeleteTarget(target);
  }

  function confirmRemovePersona() {
    if (!personaDeleteTarget) return;

    setDraftPersonas((prev) => prev.filter((persona) => persona.id !== personaDeleteTarget.id));
    setExpandedPersonaIds((prev) => prev.filter((id) => id !== personaDeleteTarget.id));
    setQueryEditor((prev) => (prev?.personaId === personaDeleteTarget.id ? null : prev));
    setPersonaDeleteTarget(null);
    setDirty(true);
  }

  function qualityBadge(query: QueryItem): string | null {
    if (!query.performance) return null;
    if (query.performance.quality === "high") {
      return `Top performer (${query.performance.avgLeadsFound.toFixed(1)} avg leads)`;
    }
    if (query.performance.quality === "low") {
      return `Needs review: ${query.performance.avgLeadsFound.toFixed(1)} avg leads found`;
    }
    return null;
  }

  async function copyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`${label} copied.`);
    } catch {
      setError(`Unable to copy ${label.toLowerCase()}.`);
    }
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
  const enabledPersonaCount = Math.max(
    1,
    draftPersonas.filter((persona) => persona.enabled).length,
  );
  const leadStatusLabel =
    leadGenerationStage === "preparing"
      ? "Preparing scrape-ready lead workflow"
      : leadGenerationStage === "enriching"
        ? "Processing enrichment prerequisites"
        : leadGenerationStage === "queueing"
          ? `Queueing lead generation jobs for ${enabledPersonaCount} persona(s)`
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

    const personaLabel = `${enabledPersonaCount} active persona${enabledPersonaCount === 1 ? "" : "s"}`;
    let label = `Queued for scraping across ${personaLabel}`;
    if (running > 0) {
      label = `Scraping in progress for ${personaLabel}`;
    } else if (queued > 0) {
      label = `Waiting in queue for ${personaLabel}`;
    }
    if (finished) {
      label =
        failed > 0
          ? `Completed for ${personaLabel} with ${failed} failed job(s)`
          : `Scraping completed for ${personaLabel}`;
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
  }, [activeScrapeJobIds, enabledPersonaCount, scrapeStatusByJobId]);

  useEffect(() => {
    if (!activeScrapeJobIds.length) {
      setScrapeStatusByJobId({});
      return;
    }

    let disposed = false;

    const poll = async () => {
      try {
        const snapshots = await apiGet<ScrapeJobStatusSnapshot[]>("/scrape-jobs");
        if (disposed) return;
        setScrapeStatusByJobId((previous) => {
          const next: Record<string, ScrapeJobStatus> = {};
          const byId = new Map(snapshots.map((row) => [row.id, row] as const));
          let changed = false;
          for (const jobId of activeScrapeJobIds) {
            const row = byId.get(jobId);
            if (!row) {
              next[jobId] = previous[jobId] ?? "queued";
              if (next[jobId] !== previous[jobId]) changed = true;
              continue;
            }
            const status = row.status;
            next[jobId] =
              status === "completed" || status === "failed" || status === "running" || status === "queued"
                ? status
                : "queued";
            if (next[jobId] !== previous[jobId]) changed = true;
          }
          const previousKeys = Object.keys(previous);
          if (previousKeys.length !== activeScrapeJobIds.length) changed = true;
          return changed ? next : previous;
        });
      } catch {
        // Ignore transient polling failures and keep previous statuses.
      }
    };

    void poll();
    const timer = setInterval(() => {
      void poll();
    }, 5000);

    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [activeScrapeJobIds]);

  useEffect(() => {
    if (!activeScrapeJobIds.length) return;
    if (!scrapeProgressSummary.finished) return;

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("leads:refresh"));
    }

    const timer = window.setTimeout(() => {
      setActiveScrapeJobIds([]);
      setScrapeStatusByJobId({});
    }, 2400);

    return () => {
      window.clearTimeout(timer);
    };
  }, [activeScrapeJobIds, scrapeProgressSummary.finished]);

  useEffect(() => {
    setPortalReady(true);
  }, []);

  return (
    <section className="animate-panel-enter rounded-3xl border border-white/10 bg-[rgba(8,18,41,0.88)] p-5 shadow-[0_24px_90px_rgba(3,8,20,0.22)] sm:p-6">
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

      <form onSubmit={onGenerate} className="mt-5 rounded-3xl border border-white/10 bg-[rgba(3,8,22,0.55)] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
        <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_270px]">
          <div className="grid gap-3 md:grid-cols-2">
            <FieldShell label="Product name" required className="bg-white/[0.045]">
              <IconInput icon={<ProductMiniIcon />}>
                <ModernInput type="text" value={productName} onChange={(e) => setCleanProductName(e.target.value)} required minLength={2} maxLength={INPUT_LIMITS.shortText} className={`${fieldInputClass} pl-9`} placeholder="Eg. Button Down Dress Shirts" />
              </IconInput>
            </FieldShell>

            <FieldShell label="Product category" required className="bg-white/[0.045]">
              <IconInput icon={<TagMiniIcon />}>
                <ModernInput type="text" value={productCategory} onChange={(e) => setCleanProductCategory(e.target.value)} required minLength={2} maxLength={INPUT_LIMITS.shortText} className={`${fieldInputClass} pl-9`} placeholder="Eg. Professional Clothing, Electronics, Kitchen Appliances" />
              </IconInput>
            </FieldShell>

            <FieldShell label="Brand name" required className="bg-white/[0.045]">
              <IconInput icon={<BuildingMiniIcon />}>
                <ModernInput type="text" value={supplierCompanyName} onChange={(e) => setCleanSupplierCompanyName(e.target.value)} required minLength={2} maxLength={INPUT_LIMITS.shortText} className={`${fieldInputClass} pl-9`} placeholder="Eg. Northline Apparel Co." />
              </IconInput>
            </FieldShell>

            <FieldShell label="Region" required className="bg-white/[0.045]">
              <IconInput icon={<MapMiniIcon />}>
                <ModernInput type="text" value={region} onChange={(e) => setCleanRegion(e.target.value)} required minLength={2} maxLength={INPUT_LIMITS.shortText} className={`${fieldInputClass} pl-9`} placeholder="Eg. Ontario, Canada" />
              </IconInput>
            </FieldShell>
          </div>

          <label className="rounded-2xl border border-white/10 bg-white/[0.045] p-4 text-xs text-white/72 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
            <span className="inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.22em] text-white/45">
              <SparkIcon />
              Search intensity
            </span>
            <div className="mt-2">
              <ModernDropdown value={generationMode} onChange={(value) => setGenerationMode(value as GenerationMode)} options={[{ value: "standard", label: "Standard" }, { value: "extended", label: "Extended" }]} ariaLabel="Search intensity" />
            </div>
            <p className="mt-3 text-[11px] leading-4 text-white/45">Standard keeps searches focused. Extended broadens coverage for larger runs.</p>
          </label>
        </div>

        <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.035] p-3">
          <div className="flex flex-col gap-1 px-1 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white/45">Optional commercial details</p>
            <p className="text-xs text-white/45">Used in email reasons when available.</p>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <FieldShell label="Price/unit" className="bg-black/10 p-3">
              <IconInput icon={<DollarMiniIcon />}>
                <ModernInput type="text" value={pricePerUnit} onChange={(e) => setCleanPricePerUnit(e.target.value)} maxLength={INPUT_LIMITS.shortText} className={`${fieldInputClass} pl-9`} placeholder="Eg. $2.50" />
              </IconInput>
            </FieldShell>

            <FieldShell label="Sourced from" className="bg-black/10 p-3">
              <IconInput icon={<GlobeMiniIcon />}>
                <ModernInput type="text" value={sourcedFrom} onChange={(e) => setCleanSourcedFrom(e.target.value)} maxLength={INPUT_LIMITS.shortText} className={`${fieldInputClass} pl-9`} placeholder="Eg. Canada" />
              </IconInput>
            </FieldShell>

            <FieldShell label="Available" className="bg-black/10 p-3">
              <IconInput icon={<BoxesMiniIcon />}>
                <ModernInput type="text" value={availableQuantity} onChange={(e) => setCleanAvailableQuantity(e.target.value)} maxLength={INPUT_LIMITS.shortText} className={`${fieldInputClass} pl-9`} placeholder="Eg. 12500" />
              </IconInput>
            </FieldShell>

            <FieldShell label="Minimum order" className="bg-black/10 p-3">
              <IconInput icon={<BoxesMiniIcon />}>
                <ModernInput type="text" value={minimumOrderQuantity} onChange={(e) => setCleanMinimumOrderQuantity(e.target.value)} maxLength={INPUT_LIMITS.shortText} className={`${fieldInputClass} pl-9`} placeholder="Eg. 100 units / Take All" />
              </IconInput>
            </FieldShell>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs leading-5 text-white/50">
            More specific product/category inputs produce tighter personas, cleaner queries, and fewer off-target leads.
          </p>
          <button
            type="submit"
            disabled={
              loadingGenerate ||
              productName.trim().length === 0 ||
              productCategory.trim().length === 0 ||
              supplierCompanyName.trim().length === 0 ||
              region.trim().length === 0
            }
            className="inline-flex items-center justify-center rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.16)] px-5 py-2.5 text-sm font-semibold text-[var(--accent)] shadow-[0_10px_30px_rgba(245,184,0,0.08)] transition hover:-translate-y-0.5 hover:bg-[rgba(245,184,0,0.24)] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0"
          >
            {loadingGenerate ? "Generating search plan..." : "Generate search plan"}
          </button>
        </div>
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
          <div className="rounded-3xl border border-white/10 bg-[rgba(3,8,22,0.82)] px-4 py-4 shadow-[0_24px_80px_rgba(0,0,0,0.24)]">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-white/45">Personas</p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-white/80">
                  <span className="truncate font-semibold text-white">{querySet.product}</span>
                  <span className="text-white/20">•</span>
                  <span>{querySet.region}</span>
                  <span className="text-white/20">•</span>
                  <span className="capitalize">{querySet.status}</span>
                  {dirty ? <Badge tone="warning">Unsaved changes</Badge> : null}
                </div>
                <p className="mt-1 text-xs text-white/50">
                  Review personas and source queries, then save, regenerate, or start scraping.
                </p>
                <ScrollGuide />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void saveDraft()}
                  disabled={saving || !dirty}
                  className="inline-flex h-8 items-center gap-2 rounded-full border border-cyan-300/35 bg-cyan-300/10 px-4 text-xs font-medium text-cyan-100 transition hover:-translate-y-0.5 hover:bg-cyan-300/20 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:translate-y-0"
                >
                  <SaveMiniIcon />
                  {saving ? "Saving..." : "Save edits"}
                </button>
                <Button
                  type="button"
                  onClick={() => void onRegenerate()}
                  disabled={regenerating}
                  variant="secondary"
                  size="sm"
                  className="rounded-full border-white/10 bg-white/5 px-4 text-white/85 shadow-sm backdrop-blur-md transition hover:border-white/20 hover:bg-white/10"
                >
                  <RefreshMiniIcon />
                  {regenerating ? "Regenerating..." : "Regenerate"}
                </Button>
                <Button
                  type="button"
                  onClick={() => void onStartScraping()}
                  disabled={starting}
                  size="sm"
                  className="rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.16)] px-4 font-medium text-[var(--accent)] shadow-sm transition hover:border-[rgba(245,184,0,0.55)] hover:bg-[rgba(245,184,0,0.24)]"
                >
                  <PlayMiniIcon />
                  {starting ? "Queueing..." : "Start Scraping"}
                </Button>
                <Button
                  type="button"
                  onClick={addManualPersona}
                  variant="ghost"
                  size="sm"
                  disabled={draftPersonas.length >= PERSONA_LIMIT}
                  className="rounded-full border border-dashed border-white/15 bg-white/5 px-4 text-white/75 shadow-sm transition hover:border-white/25 hover:bg-white/10 hover:text-white"
                >
                  <SparkIcon />
                  {draftPersonas.length >= PERSONA_LIMIT
                    ? `Persona limit reached (${PERSONA_LIMIT})`
                    : `Add Persona Manually (${draftPersonas.length}/${PERSONA_LIMIT})`}
                </Button>
              </div>
            </div>
          </div>

          {(querySet.apollo_filters || querySet.cold_email_template) ? (
            <div className="grid gap-3 lg:grid-cols-2">
              {querySet.apollo_filters ? (
                <div className="rounded-xl border border-white/10 bg-[rgba(3,8,22,0.72)] p-4 text-xs text-white/70">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-semibold text-white">Apollo filters</p>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        void copyText(JSON.stringify(querySet.apollo_filters, null, 2), "Apollo filters")
                      }
                    >
                      Copy filters
                    </Button>
                  </div>
                  <pre className="mt-3 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-black/20 p-3 text-[11px] leading-5 text-white/70">
                    {JSON.stringify(querySet.apollo_filters, null, 2)}
                  </pre>
                </div>
              ) : null}

              {querySet.cold_email_template ? (
                <div className="rounded-xl border border-white/10 bg-[rgba(3,8,22,0.72)] p-4 text-xs text-white/70">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-white">Cold email template</p>
                      {querySet.cold_email_persona ? (
                        <p className="mt-1 text-white/50">For {querySet.cold_email_persona}</p>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void copyText(querySet.cold_email_template ?? "", "Email template")}
                    >
                      Copy email
                    </Button>
                  </div>
                  <pre className="mt-3 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-black/20 p-3 text-[11px] leading-5 text-white/75">
                    {querySet.cold_email_template}
                  </pre>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-start gap-3">
            {draftPersonas.map((persona, index) => (
              <Card
                as="article"
                key={persona.id}
                className="relative flex w-full flex-col overflow-hidden p-0 text-xs text-white/70 transition hover:border-[rgba(245,184,0,0.22)] hover:bg-white/[0.055] xl:w-[calc(50%-0.375rem)]"
                style={{
                  animation: `persona-enter 640ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.min(
                    index * 55,
                    330,
                  )}ms both`,
                }}
              >
                {(() => {
                  const isPinnedOpen = expandedPersonaIds.includes(persona.id);
                  const isExpanded = isPinnedOpen;
                  const queryCount = flattenQueries(persona.queries).length;
                  const enabledQueryCount = flattenQueries(persona.queries).filter((query) => query.enabled).length;
                  return (
                    <div className="flex h-full flex-col">
                <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-cyan-300 via-[var(--accent)] to-emerald-300 opacity-80" />
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 border-b border-white/10 bg-[radial-gradient(circle_at_top_left,rgba(245,184,0,0.12),transparent_34%),rgba(255,255,255,0.035)] px-4 py-4">
                  <div className="min-w-0 pr-2">
                    <div className="flex min-h-7 flex-wrap items-center gap-2 overflow-visible">
                      <Badge tone={persona.source === "ai_generated" ? "accent" : "neutral"}>
                        Persona {index + 1}
                      </Badge>
                      <Badge tone={persona.enabled ? "success" : "warning"}>
                        {persona.enabled ? "Active" : "Paused"}
                      </Badge>
                    </div>
                    <p className="mt-3 h-6 truncate text-base font-semibold leading-6 text-white" title={persona.name}>
                      {persona.name}
                    </p>
                    <p className="mt-1 h-10 line-clamp-2 text-sm leading-5 text-white/65" title={persona.businessType}>
                      {persona.businessType}
                    </p>
                  </div>

                  <div className="grid w-[202px] shrink-0 grid-cols-[84px_58px_44px] justify-end gap-2 sm:w-[306px] sm:grid-cols-[104px_92px_82px]">
                    <Button
                      onClick={() => togglePersonaExpanded(persona.id)}
                      variant={isPinnedOpen ? "secondary" : "default"}
                      size="sm"
                      className="w-[84px] sm:w-[104px]"
                    >
                      {isPinnedOpen ? <ChevronMiniIcon up /> : <EditMiniIcon />}
                      <span className="hidden sm:inline">{isPinnedOpen ? "Collapse" : "Edit details"}</span>
                      <span className="sm:hidden">{isPinnedOpen ? "Close" : "Edit"}</span>
                    </Button>
                    <label className="inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.07] px-2 text-[11px] font-semibold text-white/90 sm:w-[92px] sm:gap-2 sm:px-2.5">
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
                      <span className="hidden sm:inline">Enabled</span>
                      <span className="sm:hidden">On</span>
                    </label>
                    <Button
                      type="button"
                      onClick={() => requestRemovePersona(persona.id)}
                      variant="danger"
                      size="sm"
                      aria-label={`Delete persona ${persona.name}`}
                      className="w-[44px] rounded-xl sm:w-[82px]"
                    >
                      <TrashIcon />
                      <span className="hidden sm:inline">Delete</span>
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-3 border-b border-white/10 text-center">
                  <div className="px-3 py-3">
                    <p className="text-lg font-semibold text-white">{enabledQueryCount}</p>
                    <p className="mt-0.5 text-[10px] uppercase tracking-[0.16em] text-white/42">Enabled</p>
                  </div>
                  <div className="border-x border-white/10 px-3 py-3">
                    <p className="text-lg font-semibold text-white">{queryCount}</p>
                    <p className="mt-0.5 text-[10px] uppercase tracking-[0.16em] text-white/42">Queries</p>
                  </div>
                  <div className="px-3 py-3">
                    <p className="text-lg font-semibold text-white">{SOURCE_ORDER.filter((source) => persona.queries[source].length > 0).length}</p>
                    <p className="mt-0.5 text-[10px] uppercase tracking-[0.16em] text-white/42">Sources</p>
                  </div>
                </div>

                <div
                  className={`mt-2 grid overflow-hidden transition-[grid-template-rows,opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isExpanded
                      ? "grid-rows-[1fr] opacity-100 translate-y-0"
                      : "grid-rows-[0fr] opacity-0 -translate-y-1 pointer-events-none"
                  }`}
                >
                  <div className="overflow-hidden bg-[rgba(3,8,22,0.76)] px-4 pb-4 pt-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block rounded-2xl border border-white/10 bg-white/[0.045] p-3 text-white/65">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/45">Persona name</span>
                    <ModernInput
                      value={persona.name}
                      onChange={(e) =>
                        updatePersona(persona.id, (current) => ({
                          ...current,
                          name: sanitizeTextInput(e.target.value, INPUT_LIMITS.shortText),
                        }))
                      }
                      minLength={1}
                      maxLength={INPUT_LIMITS.shortText}
                      className="mt-2 py-1.5"
                    />
                  </label>
                  <label className="block rounded-2xl border border-white/10 bg-white/[0.045] p-3 text-white/65">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/45">Business type</span>
                    <ModernInput
                      value={persona.businessType}
                      onChange={(e) =>
                        updatePersona(persona.id, (current) => ({
                          ...current,
                          businessType: sanitizeTextInput(e.target.value, INPUT_LIMITS.shortText),
                        }))
                      }
                      minLength={1}
                      maxLength={INPUT_LIMITS.shortText}
                      className="mt-2 py-1.5"
                    />
                  </label>
                </div>

                <label className="mt-3 block rounded-2xl border border-white/10 bg-white/[0.045] p-3 text-white/65">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/45">Reasoning</span>
                  <ModernTextarea
                    value={persona.reasoning}
                    onChange={(e) =>
                      updatePersona(persona.id, (current) => ({
                        ...current,
                        reasoning: sanitizeLongTextInput(e.target.value, INPUT_LIMITS.longText),
                      }))
                    }
                    minLength={1}
                    maxLength={INPUT_LIMITS.longText}
                    className="mt-2 min-h-[112px] resize-none overflow-y-auto py-2 pr-4 [scrollbar-gutter:stable]"
                    rows={3}
                  />
                </label>

                <div className="mt-3 grid gap-3 xl:grid-cols-3">
                  {SOURCE_ORDER.map((sourceType) => (
                    <div
                      key={`${persona.id}-${sourceType}`}
                      className={`rounded-2xl border border-white/10 bg-gradient-to-br ${SOURCE_ACCENTS[sourceType]} p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-white/88">{SOURCE_LABELS[sourceType]}</p>
                          <p className="mt-1 text-[11px] text-white/50">
                            {persona.queries[sourceType].length} total, {persona.queries[sourceType].filter((query) => query.enabled).length} enabled
                          </p>
                        </div>
                        <Badge>{persona.queries[sourceType].filter((query) => query.enabled).length}</Badge>
                      </div>
                      <div className="mt-3 rounded-xl border border-white/10 bg-[rgba(3,8,22,0.58)] p-2 text-[11px] text-white/55">
                        <p className="line-clamp-2">
                          {persona.queries[sourceType][0]?.text || "No queries yet."}
                        </p>
                      </div>
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          onClick={() => setQueryEditor({ personaId: persona.id, sourceType })}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/8 px-2 py-1.5 text-white/80 transition hover:border-white/25 hover:bg-white/12"
                        >
                          <EditMiniIcon />
                          Edit queries
                        </button>
                        <button
                          type="button"
                          onClick={() => addQuery(persona.id, sourceType)}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/20 px-2 py-1.5 text-white/75 hover:bg-white/6"
                        >
                          <PlusMiniIcon />
                          Add
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                </div>
                </div>
                    </div>
                  );
                })()}
              </Card>
            ))}
          </div>
        </div>
      ) : null}

      {queryEditor && portalReady
        ? createPortal(
          (() => {
            const persona = draftPersonas.find((item) => item.id === queryEditor.personaId);
            if (!persona) return null;
            const sourceType = queryEditor.sourceType;
            const queries = persona.queries[sourceType];
            return (
              <div
                className="animate-modal-backdrop fixed inset-0 z-50 flex items-stretch justify-center bg-slate-950/80 p-3 backdrop-blur-sm sm:items-center sm:p-4"
                onClick={() => setQueryEditor(null)}
              >
                <div
                  className="animate-modal-card flex h-full max-h-[calc(100vh-1.5rem)] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-white/10 bg-[rgba(7,14,31,0.98)] shadow-[0_30px_120px_rgba(0,0,0,0.55)] sm:h-auto sm:max-h-[calc(100vh-2rem)]"
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="flex shrink-0 items-start justify-between gap-4 border-b border-white/10 px-6 py-5">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[var(--accent)]">
                        {SOURCE_LABELS[sourceType]} queries
                      </p>
                      <h3 className="mt-2 text-xl font-semibold text-white">{persona.name}</h3>
                      <p className="mt-1 text-sm text-white/60">
                        Edit, enable, or remove source-specific searches without crowding the persona card.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQueryEditor(null)}
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/70 transition hover:border-white/20 hover:bg-white/10 hover:text-white"
                      aria-label="Close query editor"
                    >
                      <CloseMiniIcon />
                    </button>
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                    <div className="space-y-3">
                      {queries.length ? (
                        queries.map((query, index) => {
                          const badge = qualityBadge(query);
                          return (
                            <div key={query.id} className="rounded-2xl border border-white/10 bg-white/[0.045] p-3">
                              <div className="grid gap-3 lg:grid-cols-[128px_minmax(0,1fr)_104px] lg:items-start">
                                <label className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.06] px-3 text-xs font-semibold text-white/85 lg:mt-5">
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
                                  Enabled
                                </label>
                                <div className="min-w-0 flex-1">
                                  <p className="mb-1 h-4 text-[10px] font-semibold uppercase tracking-[0.18em] text-white/42">
                                    Query {index + 1}
                                  </p>
                                  <ModernInput
                                    value={query.text}
                                    onChange={(e) =>
                                      updateQuery(persona.id, sourceType, query.id, (current) => ({
                                        ...current,
                                        text: sanitizeTextInput(e.target.value, INPUT_LIMITS.mediumText),
                                      }))
                                    }
                                    minLength={1}
                                    maxLength={INPUT_LIMITS.mediumText}
                                    className="mt-0 h-10"
                                  />
                                  {badge ? (
                                    <p className={`mt-2 text-[11px] ${query.performance?.quality === "high" ? "text-emerald-400" : "text-amber-400"}`}>
                                      {badge}
                                    </p>
                                  ) : null}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => removeQuery(persona.id, sourceType, query.id)}
                                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-rose-300/30 bg-rose-300/10 px-3 text-xs font-medium text-rose-100 transition hover:bg-rose-300/18 lg:mt-5"
                                >
                                  <TrashIcon />
                                  Delete
                                </button>
                              </div>
                            </div>
                          );
                        })
                      ) : (
                        <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.035] p-8 text-center text-sm text-white/55">
                          No queries for this source yet.
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 px-6 py-4">
                    <p className="text-xs text-white/50">{queries.filter((query) => query.enabled).length} of {queries.length} enabled</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => addQuery(persona.id, sourceType)}
                      >
                        <PlusMiniIcon />
                        Add query
                      </Button>
                      <Button type="button" size="sm" onClick={() => setQueryEditor(null)}>
                        Done
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })(),
          document.body,
        )
        : null}

      {personaDeleteTarget && portalReady
        ? createPortal(
            <div
              className="animate-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
              onClick={() => setPersonaDeleteTarget(null)}
            >
              <div
                className="animate-modal-card w-full max-w-md overflow-hidden rounded-3xl border border-rose-300/20 bg-[rgba(7,14,31,0.98)] shadow-[0_30px_120px_rgba(0,0,0,0.55)]"
                onClick={(event) => event.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-labelledby="delete-persona-title"
              >
                <div className="border-b border-white/10 px-6 py-5">
                  <p className="text-xs font-semibold uppercase tracking-[0.24em] text-rose-200/80">Delete persona</p>
                  <h3 id="delete-persona-title" className="mt-2 text-xl font-semibold text-white">
                    {personaDeleteTarget.name}
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-white/62">
                    This removes the persona and all of its saved queries from the current query set draft.
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 px-6 py-4">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setPersonaDeleteTarget(null)}
                  >
                    Cancel
                  </Button>
                  <Button type="button" variant="danger" size="sm" onClick={confirmRemovePersona}>
                    <TrashIcon />
                    Delete persona
                  </Button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      <ProgressOverlay
        open={loadingGenerate}
        title="Generating Query Plan"
        progress={queryProgress}
        statusLabel={queryStatusLabel}
        planSteps={[
          "Reason through buyer channels",
          "Select distinct personas",
          "Build source-specific queries",
          "Validate the query mix",
        ]}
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
        planSteps={[
          "Load approved personas and queries",
          "Expand source coverage",
          "Queue discovery jobs",
          "Prepare lead table refresh",
        ]}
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
        planSteps={[
          "Collect company candidates",
          "Crawl websites and contact pages",
          "Verify buyer fit",
          "Persist qualified leads",
        ]}
        rotatingMessages={[
          `Collecting pages and business contact signals for ${enabledPersonaCount} persona(s)...`,
          "Validating company-level fit and lead quality...",
          "Saving qualified leads to the table...",
          scrapeProgressSummary.finished ? "Done. Refreshing the lead table..." : "Finalizing scrape job states...",
        ]}
      />

      <ProgressOverlay
        open={regenerating}
        title="Regenerating Query Plan"
        progress={regenerationProgress}
        statusLabel={regenerationStatusLabel}
        planSteps={[
          "Preserve manual edits",
          "Refresh AI personas",
          "Rebuild query coverage",
          "Sync updated plan",
        ]}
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
