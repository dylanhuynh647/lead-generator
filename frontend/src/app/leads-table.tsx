"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiGet, apiPost, apiUrl } from "@/lib/api";
import AddToListModal from "@/components/add-to-list-modal";
import ModernDropdown from "@/components/modern-dropdown";
import { ModernInput, ModernTextarea } from "@/components/ui/form-controls";
import { INPUT_LIMITS, isValidEmail, sanitizeEmailInput, sanitizeLongTextInput, sanitizeTextInput } from "@/lib/input-sanitizers";
import { deleteList, getList, getLists, type ListSummary } from "@/lib/lists-api";
import ProgressOverlay from "./progress-overlay";

export type Lead = {
  id: string;
  companyName: string;
  productName: string | null;
  domain: string | null;
  emails: string[];
  contactUrl: string | null;
  sourceUrl: string | null;
  status: string;
  score: number | null;
  summary: string | null;
  industry: string | null;
  location: string | null;
};

type LeadStatusKind = "approved" | "pending" | "denied";

const PRODUCT_FILTER_PREVIEW_LIMIT = 6;

function matchesScore(score: number | null, minimumScore: number): boolean {
  if (minimumScore <= 0) return true;
  if (score == null) return false;
  return score >= minimumScore;
}

function formatScore(score: number | null): string {
  return score == null ? "Unscored" : `${score}`;
}

function presentStatus(status: string): string {
  const normalized = status.toLowerCase();
  if (normalized.includes("reject") || normalized.includes("denied")) {
    return "Denied";
  }
  if (normalized.includes("approved")) {
    return "Approved";
  }
  if (normalized.includes("sent")) {
    return "Approved";
  }
  return "Waiting Approval";
}

function statusKind(status: string): LeadStatusKind {
  const normalized = status.toLowerCase();
  if (normalized.includes("reject") || normalized.includes("denied")) return "denied";
  if (normalized.includes("approved") || normalized.includes("sent")) return "approved";
  return "pending";
}

function statusStyle(kind: LeadStatusKind): string {
  if (kind === "approved") {
    return "border-emerald-300/35 bg-emerald-300/12 text-emerald-100";
  }
  if (kind === "denied") {
    return "border-rose-300/35 bg-rose-300/12 text-rose-100";
  }
  return "border-amber-300/35 bg-amber-300/12 text-amber-100";
}

function scoreStyle(score: number | null): string {
  if (score == null) {
    return "border-white/10 bg-white/5 text-white/65";
  }

  if (score >= 80) {
    return "border-[rgba(245,184,0,0.45)] bg-[rgba(245,184,0,0.12)] text-[var(--accent)]";
  }

  if (score >= 60) {
    return "border-cyan-400/30 bg-cyan-400/10 text-cyan-100";
  }

  return "border-white/10 bg-white/5 text-white/75";
}

function truncateWithEllipsis(value: string | null | undefined, maxLength: number): string {
  const normalized = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLength - 3)).trim()}...`;
}

function isApprovedStatus(status: string): boolean {
  return status.trim().toLowerCase() === "approved";
}

function canSendLead(lead: Lead): boolean {
  return isApprovedStatus(lead.status) && lead.emails.length > 0;
}

function hostFromUrlLike(value: string | null | undefined): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;

  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const host = new URL(withProtocol).hostname.toLowerCase().replace(/^www\./, "");
    return host || null;
  } catch {
    const host = raw
      .replace(/^https?:\/\//i, "")
      .split(/[/?#]/)[0]
      .trim()
      .toLowerCase()
      .replace(/^www\./, "");
    return host.includes(".") ? host : null;
  }
}

function resolveLeadDomain(lead: Lead): string | null {
  return (
    hostFromUrlLike(lead.domain) ??
    hostFromUrlLike(lead.contactUrl) ??
    hostFromUrlLike(lead.sourceUrl)
  );
}

function displayCompanyNameFromDomain(domain: string | null): string | null {
  if (!domain) return null;
  const labels = domain.replace(/^www\./i, "").split(".").filter(Boolean);
  if (!labels.length) return null;
  const genericSecondLevel = new Set(["co", "com", "net", "org"]);
  const stem =
    labels.length >= 3 && genericSecondLevel.has(labels[labels.length - 2])
      ? labels[labels.length - 3]
      : labels[labels.length - 2] ?? labels[0];
  const cleaned = stem.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length < 2) return null;
  return cleaned
    .split(" ")
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function companyIdentityTokens(value: string): string[] {
  const stopWords = new Set([
    "about",
    "and",
    "apparel",
    "buy",
    "canada",
    "canadian",
    "ca",
    "clothing",
    "co",
    "com",
    "company",
    "contact",
    "corp",
    "corporation",
    "for",
    "home",
    "inc",
    "ltd",
    "llc",
    "official",
    "online",
    "products",
    "shop",
    "store",
    "supplier",
    "the",
    "wholesale",
    "www",
  ]);
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3 && !stopWords.has(token));
}

function companyNameMatchesUrlIdentity(name: string, urlName: string): boolean {
  const nameTokens = companyIdentityTokens(name);
  const urlTokens = companyIdentityTokens(urlName);
  if (!nameTokens.length || !urlTokens.length) return true;
  return urlTokens.some((urlToken) =>
    nameTokens.some(
      (nameToken) =>
        nameToken === urlToken ||
        nameToken.includes(urlToken) ||
        urlToken.includes(nameToken),
    ),
  );
}

function looksLikePageTitleInsteadOfCompany(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return false;
  if (normalized.split(/\s+/).length >= 5) return true;
  return /\b(best|top|near me|reviews?|guide|buyers? guide|buying guide|sale|deals?|shop|collection|collections|category|categories|products?|suppliers?|wholesalers?|distributors?|retailers?|companies|stores?|shirts?|apparel|clothing)\b/i.test(
    normalized,
  );
}

function displayLeadCompanyName(lead: Lead): string {
  const domainCompanyName = displayCompanyNameFromDomain(resolveLeadDomain(lead));
  if (
    domainCompanyName &&
    !companyNameMatchesUrlIdentity(lead.companyName, domainCompanyName) &&
    looksLikePageTitleInsteadOfCompany(lead.companyName)
  ) {
    return domainCompanyName;
  }
  return lead.companyName;
}

function displayLeadLocation(lead: Lead): string {
  const location = String(lead.location ?? "").trim();
  if (location) return location;

  const domain = resolveLeadDomain(lead);
  if (domain?.endsWith(".ca")) return "Canada";

  return "Unknown";
}

function resolveCompanyLink(lead: Lead): string | null {
  const contact = String(lead.contactUrl ?? "").trim();
  if (contact) {
    return /^https?:\/\//i.test(contact) ? contact : `https://${contact}`;
  }

  const source = String(lead.sourceUrl ?? "").trim();
  if (source) {
    return /^https?:\/\//i.test(source) ? source : `https://${source}`;
  }

  const domain = resolveLeadDomain(lead);
  if (!domain) return null;
  return `https://${domain}`;
}

function looksLikeCompanyLabel(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return false;
  const blocked = new Set([
    "home",
    "about",
    "contact",
    "search results",
    "listing",
    "directory",
    "unknown",
  ]);
  if (blocked.has(normalized)) return false;
  if (/(best|top|near me|find .* near me)/i.test(normalized)) return false;
  return true;
}

type EmailDraft = {
  leadId: string;
  subject: string;
  body: string;
  recipients: string[];
};

type EmailDraftsResponse = {
  drafts: EmailDraft[];
};

type WorkingDraft = EmailDraft & {
  dirty: boolean;
};

type ApolloCsvUploadResponse = {
  fileName: string;
  processedFiles: number;
  importedRows: number;
  skippedRows: number;
  failedFiles: string[];
};

function normalizeEmail(value: string): string {
  return sanitizeEmailInput(value);
}

function uniqueEmails(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const normalized = normalizeEmail(value);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

function extractApiErrorMessage(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";

  try {
    const parsed = JSON.parse(trimmed) as { message?: unknown; error?: unknown };
    const message = parsed.message;
    if (Array.isArray(message)) return message.filter(Boolean).join(" ");
    if (typeof message === "string") return message;
    if (typeof parsed.error === "string") return parsed.error;
  } catch {
    // Fall through to the raw message for non-JSON errors.
  }

  return trimmed;
}

function formatEmailDraftError(error: unknown, lead: Lead | null): string {
  const raw = error instanceof Error ? error.message : "";
  const message = extractApiErrorMessage(raw).toLowerCase();
  const hasNoEmails = !lead || lead.emails.length === 0 || message.includes("no email");

  if (hasNoEmails) {
    return "No email addresses were captured for this company yet. Add a recipient manually, or revisit the source/contact page before drafting.";
  }

  if (message.includes("not found")) {
    return "This lead could not be found while preparing the email draft. Refresh the lead table and try again.";
  }

  return "We could not generate an email draft right now. Please try again in a moment.";
}

function EnvelopeIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M2.5 5.25A2.25 2.25 0 0 1 4.75 3h10.5a2.25 2.25 0 0 1 2.25 2.25v9.5A2.25 2.25 0 0 1 15.25 17H4.75a2.25 2.25 0 0 1-2.25-2.25v-9.5Zm2.1-.75 5.4 4.05 5.4-4.05H4.6Zm11.15 1.7-5.34 4.01a1.25 1.25 0 0 1-1.5 0L3.25 6.2v8.55c0 .41.34.75.75.75h10.5c.41 0 .75-.34.75-.75V6.2Z" />
    </svg>
  );
}

function LinkIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M12.78 5.53a3.2 3.2 0 0 1 4.52 4.52l-2.16 2.16a3.2 3.2 0 0 1-4.52 0 .75.75 0 1 1 1.06-1.06 1.7 1.7 0 0 0 2.4 0l2.16-2.16a1.7 1.7 0 1 0-2.4-2.4L11.9 8.54a.75.75 0 1 1-1.06-1.06l1.94-1.95Zm-3.4 3.32a.75.75 0 0 1 0 1.06 1.7 1.7 0 0 0 0 2.4.75.75 0 0 1-1.06 1.06 3.2 3.2 0 0 1 0-4.52.75.75 0 0 1 1.06 0Zm-2.21-.06a.75.75 0 0 1 0 1.06L5.23 11.8a1.7 1.7 0 1 0 2.4 2.4l2.16-2.16a1.7 1.7 0 0 0 0-2.4.75.75 0 1 1 1.06-1.06 3.2 3.2 0 0 1 0 4.52L8.69 15.3a3.2 3.2 0 0 1-4.52-4.52l1.94-1.95a.75.75 0 0 1 1.06 0Z" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="h-4 w-4 fill-none stroke-current"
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

function CheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M16.7 5.29a1 1 0 0 1 .01 1.42l-7.2 7.3a1 1 0 0 1-1.42 0L3.3 9.12a1 1 0 0 1 1.4-1.43l4.1 4.04 6.5-6.57a1 1 0 0 1 1.4-.01Z" />
    </svg>
  );
}

function DenyIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm5.67 8a5.64 5.64 0 0 1-1.03 3.23L6.77 5.36A5.67 5.67 0 0 1 15.67 10ZM4.33 10c0-1.2.38-2.3 1.03-3.23l7.87 7.87A5.67 5.67 0 0 1 4.33 10Z" />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M17.58 2.42a1 1 0 0 0-1.04-.24L2.96 7.53a1 1 0 0 0 .04 1.87l5.2 1.77 1.77 5.2a1 1 0 0 0 1.87.04l5.34-13.58a1 1 0 0 0-.24-1.04ZM9.41 10.6 4.62 8.97l10.72-4.22-5.93 5.85Zm1.62 4.78-1.63-4.79 5.86-5.92-4.23 10.71Z" />
    </svg>
  );
}

function PendingIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 3a.75.75 0 0 1 .75.75v3.94l2.37 1.36a.75.75 0 1 1-.74 1.3l-2.75-1.58a.75.75 0 0 1-.38-.65V5.75A.75.75 0 0 1 10 5Z" />
    </svg>
  );
}

function FilterIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M2.75 4.25A1.25 1.25 0 0 1 4 3h12a1.25 1.25 0 0 1 .96 2.05L12 10.86v4.39a.75.75 0 0 1-1.22.58l-2-1.6a.75.75 0 0 1-.28-.58v-2.8L3.04 5.05a1.25 1.25 0 0 1-.29-1.35Z" />
    </svg>
  );
}

function ListPlusIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M4.75 3A2.75 2.75 0 0 0 2 5.75v8.5A2.75 2.75 0 0 0 4.75 17h5.5a.75.75 0 0 0 0-1.5h-5.5c-.69 0-1.25-.56-1.25-1.25v-8.5c0-.69.56-1.25 1.25-1.25h10.5c.69 0 1.25.56 1.25 1.25v4.5a.75.75 0 0 0 1.5 0v-4.5A2.75 2.75 0 0 0 15.25 3H4.75Zm1.5 4a.75.75 0 0 0 0 1.5h7.5a.75.75 0 0 0 0-1.5h-7.5Zm0 3.25a.75.75 0 0 0 0 1.5h4a.75.75 0 0 0 0-1.5h-4Zm8.5 2a.75.75 0 0 1 .75.75v1.25h1.25a.75.75 0 0 1 0 1.5H15.5V17a.75.75 0 0 1-1.5 0v-1.25h-1.25a.75.75 0 0 1 0-1.5H14V13a.75.75 0 0 1 .75-.75Z" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M10 3.25a.75.75 0 0 1 .75.75v5.25H16a.75.75 0 0 1 0 1.5h-5.25V16a.75.75 0 0 1-1.5 0v-5.25H4a.75.75 0 0 1 0-1.5h5.25V4a.75.75 0 0 1 .75-.75Z" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M5.28 4.22a.75.75 0 0 0-1.06 1.06L8.94 10l-4.72 4.72a.75.75 0 1 0 1.06 1.06L10 11.06l4.72 4.72a.75.75 0 1 0 1.06-1.06L11.06 10l4.72-4.72a.75.75 0 0 0-1.06-1.06L10 8.94 5.28 4.22Z" />
    </svg>
  );
}

function SaveIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M4.75 3A1.75 1.75 0 0 0 3 4.75v10.5C3 16.22 3.78 17 4.75 17h10.5c.97 0 1.75-.78 1.75-1.75V6.87c0-.47-.18-.91-.51-1.24l-2.12-2.12A1.75 1.75 0 0 0 13.13 3H4.75Zm0 1.5h1.5v3.25c0 .41.34.75.75.75h5.5c.41 0 .75-.34.75-.75V4.5h.88c.07 0 .13.03.18.07l2.12 2.12c.04.05.07.11.07.18v8.38c0 .14-.11.25-.25.25h-1.5v-3.25A1.75 1.75 0 0 0 13 10.5H7a1.75 1.75 0 0 0-1.75 1.75v3.25h-.5a.25.25 0 0 1-.25-.25V4.75c0-.14.11-.25.25-.25Zm3 0h4v2.5h-4V4.5Zm-1 11v-3.25c0-.14.11-.25.25-.25h6c.14 0 .25.11.25.25v3.25h-6.5Z" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M15.56 6.06A6.5 6.5 0 0 0 4.04 8.7a.75.75 0 0 1-1.46-.34 8 8 0 0 1 13.73-3.41V3.75a.75.75 0 0 1 1.5 0v3.5A.75.75 0 0 1 17.06 8h-3.5a.75.75 0 0 1 0-1.5h1.67l.33-.44ZM4.44 13.94A6.5 6.5 0 0 0 15.96 11.3a.75.75 0 1 1 1.46.34 8 8 0 0 1-13.73 3.41v1.2a.75.75 0 0 1-1.5 0v-3.5c0-.41.34-.75.75-.75h3.5a.75.75 0 0 1 0 1.5H4.77l-.33.44Z" />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M10 2.25a.75.75 0 0 1 .53.22l3.25 3.25a.75.75 0 0 1-1.06 1.06l-1.97-1.97v7.44a.75.75 0 0 1-1.5 0V4.81L7.28 6.78a.75.75 0 0 1-1.06-1.06l3.25-3.25a.75.75 0 0 1 .53-.22ZM4.75 10a.75.75 0 0 1 .75.75v3.5c0 .69.56 1.25 1.25 1.25h6.5c.69 0 1.25-.56 1.25-1.25v-3.5a.75.75 0 0 1 1.5 0v3.5A2.75 2.75 0 0 1 13.25 17h-6.5A2.75 2.75 0 0 1 4 14.25v-3.5a.75.75 0 0 1 .75-.75Z" />
    </svg>
  );
}

function RefreshIconSmall() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M15.56 6.06A6.5 6.5 0 0 0 4.04 8.7a.75.75 0 0 1-1.46-.34 8 8 0 0 1 13.73-3.41V3.75a.75.75 0 0 1 1.5 0v3.5A.75.75 0 0 1 17.06 8h-3.5a.75.75 0 0 1 0-1.5h1.67l.33-.44ZM4.44 13.94A6.5 6.5 0 0 0 15.96 11.3a.75.75 0 1 1 1.46.34 8 8 0 0 1-13.73 3.41v1.2a.75.75 0 0 1-1.5 0v-3.5c0-.41.34-.75.75-.75h3.5a.75.75 0 0 1 0 1.5H4.77l-.33.44Z" />
    </svg>
  );
}

function WarningIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-5 w-5 fill-current">
      <path d="M8.62 3.2a1.6 1.6 0 0 1 2.76 0l6.36 10.9A1.6 1.6 0 0 1 16.36 16.5H3.64a1.6 1.6 0 0 1-1.38-2.4L8.62 3.2ZM10 6.25a.75.75 0 0 0-.75.75v3.25a.75.75 0 0 0 1.5 0V7A.75.75 0 0 0 10 6.25Zm0 7.25a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" />
    </svg>
  );
}

type LeadsTableProps = {
  leads: Lead[];
  lists: ListSummary[];
};

export default function LeadsTable({ leads, lists }: LeadsTableProps) {
  const router = useRouter();
  const [allLeads, setAllLeads] = useState<Lead[]>(leads);
  const [tableLeads, setTableLeads] = useState<Lead[]>(leads);
  const [listSummaries, setListSummaries] = useState<ListSummary[]>(lists);
  const [selectedListId, setSelectedListId] = useState("");
  const [listLeadsById, setListLeadsById] = useState<Record<string, Lead[]>>({});
  const [listLoadingId, setListLoadingId] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [showAddToListModal, setShowAddToListModal] = useState(false);
  const [showApolloUploadModal, setShowApolloUploadModal] = useState(false);
  const [apolloCsvFile, setApolloCsvFile] = useState<File | null>(null);
  const [apolloUploadLoading, setApolloUploadLoading] = useState(false);
  const [apolloUploadError, setApolloUploadError] = useState<string | null>(null);
  const [selectedProducts, setSelectedProducts] = useState<string[]>([]);
  const [productFiltersExpanded, setProductFiltersExpanded] = useState(false);
  const [minimumScore, setMinimumScore] = useState(0);
  const [companyQuery, setCompanyQuery] = useState("");
  const [refreshingInventory, setRefreshingInventory] = useState(false);
  const [clearingInventory, setClearingInventory] = useState(false);
  const [showClearInventoryConfirm, setShowClearInventoryConfirm] = useState(false);
  const [showDeleteListConfirm, setShowDeleteListConfirm] = useState(false);
  const [deletingListId, setDeletingListId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkActionInFlight, setBulkActionInFlight] = useState<
    "idle" | "approving" | "denying" | "deleting"
  >("idle");
  const [bulkActionNotice, setBulkActionNotice] = useState<string | null>(null);
  const [bulkActionError, setBulkActionError] = useState<string | null>(null);
  const [draftLead, setDraftLead] = useState<Lead | null>(null);
  const [draftsByLeadId, setDraftsByLeadId] = useState<Record<string, EmailDraft>>({});
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [draftsError, setDraftsError] = useState<string | null>(null);
  const [regeneratingDraft, setRegeneratingDraft] = useState(false);
  const [emailProgressStage, setEmailProgressStage] = useState<"idle" | "generating" | "regenerating">("idle");
  const [workingDraftsByLeadId, setWorkingDraftsByLeadId] = useState<Record<string, WorkingDraft>>({});
  const [recipientInput, setRecipientInput] = useState("");
  const [recipientError, setRecipientError] = useState<string | null>(null);
  const [draftSavedNotice, setDraftSavedNotice] = useState<string | null>(null);
  const apolloFileInputRef = useRef<HTMLInputElement | null>(null);
  const pageSize = 8;
  const selectedListIdRef = useRef(selectedListId);

  const refreshLeadsFromDatabase = useCallback(async () => {
    try {
      const [fresh, freshLists] = await Promise.all([apiGet<Lead[]>("/leads"), getLists()]);
      setAllLeads(fresh);
      setListSummaries(freshLists);
      if (!selectedListIdRef.current) {
        setTableLeads(fresh);
      } else {
        const activeListId = selectedListIdRef.current;
        const data = await getList(activeListId);
        const normalizedLeads = data.items.map((item) => item.lead as Lead);
        setListLeadsById((current) => ({
          ...current,
          [activeListId]: normalizedLeads,
        }));
        setTableLeads(normalizedLeads);
      }
    } catch {
      // Keep current table state if refresh fails.
    }
  }, []);

  useEffect(() => {
    selectedListIdRef.current = selectedListId;
  }, [selectedListId]);

  const listOptions = useMemo(() => {
    return [
      { value: "", label: `All leads (${allLeads.length})` },
      ...listSummaries.map((list) => ({
        value: list.id,
        label: `${list.name} (${list.itemCount} leads)`,
      })),
    ];
  }, [allLeads.length, listSummaries]);

  const productOptions = useMemo(() => {
    return Array.from(new Set(tableLeads.map((lead) => lead.productName ?? "Unassigned"))).sort((a, b) =>
      a.localeCompare(b),
    );
  }, [tableLeads]);
  const visibleProductOptions = useMemo(() => {
    if (productFiltersExpanded || productOptions.length <= PRODUCT_FILTER_PREVIEW_LIMIT) {
      return productOptions;
    }
    const selected = productOptions.filter((product) => selectedProducts.includes(product));
    const preview = productOptions
      .filter((product) => !selectedProducts.includes(product))
      .slice(0, Math.max(0, PRODUCT_FILTER_PREVIEW_LIMIT - selected.length));
    return Array.from(new Set([...selected, ...preview]));
  }, [productFiltersExpanded, productOptions, selectedProducts]);
  const hiddenProductCount = Math.max(0, productOptions.length - visibleProductOptions.length);
  const selectedList = useMemo(
    () => listSummaries.find((list) => list.id === selectedListId) ?? null,
    [listSummaries, selectedListId],
  );

  const filteredLeads = useMemo(() => {
    const normalizedQuery = companyQuery.trim().toLowerCase();

    return tableLeads.filter((lead) => {
      const qualityMatch = looksLikeCompanyLabel(lead.companyName);
      const productLabel = lead.productName ?? "Unassigned";
      const productMatch = !selectedProducts.length || selectedProducts.includes(productLabel);
      const companyMatch = !normalizedQuery || lead.companyName.toLowerCase().includes(normalizedQuery);
      return qualityMatch && companyMatch && productMatch && matchesScore(lead.score, minimumScore);
    });
  }, [companyQuery, minimumScore, tableLeads, selectedProducts]);

  const selectedLeadSet = useMemo(() => new Set(selectedLeadIds), [selectedLeadIds]);
  const selectedLeads = useMemo(
    () => tableLeads.filter((lead) => selectedLeadSet.has(lead.id)),
    [selectedLeadSet, tableLeads],
  );
  const filteredLeadIds = useMemo(() => filteredLeads.map((lead) => lead.id), [filteredLeads]);
  const allFilteredSelected =
    filteredLeadIds.length > 0 && filteredLeadIds.every((leadId) => selectedLeadSet.has(leadId));
  const canBulkSend =
    selectedLeads.length === 1 && selectedLeads.every((lead) => canSendLead(lead));
  const sendEligibilityMessage =
    selectedLeads.length === 0
      ? null
      : selectedLeads.length > 1
        ? "Only one email can be sent at a time, and the selected email must be approved before sending."
        : !isApprovedStatus(selectedLeads[0]?.status ?? "")
          ? "Selected email must be approved before sending."
          : selectedLeads[0]?.emails.length === 0
            ? "Selected lead has no sendable email recipients."
          : null;

  const totalPages = Math.max(1, Math.ceil(filteredLeads.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const pageLeads = filteredLeads.slice((safePage - 1) * pageSize, safePage * pageSize);

  const draftEmail = useMemo(() => {
    if (!draftLead) return null;
    return draftsByLeadId[draftLead.id] ?? null;
  }, [draftLead, draftsByLeadId]);

  const activeWorkingDraft = useMemo(() => {
    if (!draftLead) return null;
    return workingDraftsByLeadId[draftLead.id] ?? null;
  }, [draftLead, workingDraftsByLeadId]);
  const draftLeadHasCapturedEmails = (draftLead?.emails.length ?? 0) > 0;
  const activeRecipientCount = activeWorkingDraft?.recipients.length ?? 0;
  const showNoEmailDraftNotice =
    !!draftLead && !draftLeadHasCapturedEmails && activeRecipientCount === 0 && !draftEmail && !draftsLoading;

  const ensureDraftBatchLoaded = useCallback(async () => {
    if (!draftLead) return;
    if (draftsByLeadId[draftLead.id]) return;
    if (draftLead.emails.length === 0) {
      setDraftsError(null);
      setDraftsLoading(false);
      setEmailProgressStage("idle");
      return;
    }

    setDraftsLoading(true);
    setEmailProgressStage("generating");
    setDraftsError(null);

    try {
      const response = await apiPost<EmailDraftsResponse>("/leads/email-drafts", {
        leadIds: [draftLead.id],
      });
      setDraftsByLeadId((prev) => {
        const map: Record<string, EmailDraft> = { ...prev };
        for (const draft of response.drafts ?? []) {
          map[draft.leadId] = draft;
        }
        return map;
      });
    } catch (err) {
      setDraftsError(formatEmailDraftError(err, draftLead));
    } finally {
      setDraftsLoading(false);
      setEmailProgressStage("idle");
    }
  }, [draftLead, draftsByLeadId]);

  useEffect(() => {
    setAllLeads(leads);
    if (!selectedListIdRef.current) {
      setTableLeads(leads);
    }
  }, [leads]);

  useEffect(() => {
    setListSummaries(lists);
  }, [lists]);

  useEffect(() => {
    if (selectedListId) return;
    setTableLeads(allLeads);
  }, [allLeads, selectedListId]);

  useEffect(() => {
    setSelectedLeadIds((prev) => prev.filter((id) => tableLeads.some((lead) => lead.id === id)));
  }, [tableLeads]);

  useEffect(() => {
    setCurrentPage(1);
  }, [companyQuery, minimumScore, selectedProducts]);

  useEffect(() => {
    setCurrentPage((page) => Math.min(page, totalPages));
  }, [totalPages]);

  useEffect(() => {
    if (!draftLead) return;
    void ensureDraftBatchLoaded();
  }, [draftLead, ensureDraftBatchLoaded]);

  useEffect(() => {
    const onRefresh = () => {
      void refreshLeadsFromDatabase();
    };
    window.addEventListener("leads:refresh", onRefresh);
    return () => {
      window.removeEventListener("leads:refresh", onRefresh);
    };
  }, [refreshLeadsFromDatabase]);

  useEffect(() => {
    if (!draftLead) return;

    const leadId = draftLead.id;
    const source = draftsByLeadId[leadId] ?? {
      leadId,
      subject: "",
      body: "",
      recipients: uniqueEmails(draftLead.emails),
    };

    setWorkingDraftsByLeadId((prev) => {
      const current = prev[leadId];
      if (current?.dirty) return prev;

      const nextRecipients = uniqueEmails(source.recipients);
      const isUnchanged =
        !!current &&
        current.leadId === source.leadId &&
        current.subject === source.subject &&
        current.body === source.body &&
        current.dirty === false &&
        current.recipients.length === nextRecipients.length &&
        current.recipients.every((value, index) => value === nextRecipients[index]);

      if (isUnchanged) return prev;

      return {
        ...prev,
        [leadId]: {
          leadId: source.leadId,
          subject: source.subject,
          body: source.body,
          recipients: nextRecipients,
          dirty: false,
        },
      };
    });
  }, [draftLead, draftsByLeadId]);

  async function handleListChange(nextListId: string) {
    if (nextListId === selectedListId) return;

    const previousListId = selectedListId;
    setSelectedListId(nextListId);
    selectedListIdRef.current = nextListId;
    setSelectedLeadIds([]);
    setCurrentPage(1);
    setBulkActionError(null);
    setBulkActionNotice(null);
    setListError(null);

    if (!nextListId) {
      setListLoadingId(null);
      setTableLeads(allLeads);
      return;
    }

    const cached = listLeadsById[nextListId];
    if (cached) {
      setListLoadingId(null);
      setTableLeads(cached);
      return;
    }

    setListLoadingId(nextListId);

    try {
      const data = await getList(nextListId);
      const normalizedLeads = data.items.map((item) => item.lead as Lead);
      setListLeadsById((current) => ({
        ...current,
        [nextListId]: normalizedLeads,
      }));

      if (selectedListIdRef.current === nextListId) {
        setTableLeads(normalizedLeads);
      }
    } catch (err) {
      if (selectedListIdRef.current === nextListId) {
        setSelectedListId(previousListId);
        selectedListIdRef.current = previousListId;
        setTableLeads(previousListId ? listLeadsById[previousListId] ?? allLeads : allLeads);
        setListError(err instanceof Error ? err.message : "Failed to load list view");
      }
    } finally {
      if (selectedListIdRef.current === nextListId) {
        setListLoadingId(null);
      }
    }
  }

  function updateLeadCollections(mutator: (lead: Lead) => Lead | null) {
    setAllLeads((current) => current.map(mutator).filter((lead): lead is Lead => lead !== null));
    setTableLeads((current) => current.map(mutator).filter((lead): lead is Lead => lead !== null));
    setListLeadsById((current) => {
      const next: Record<string, Lead[]> = {};
      for (const [listId, leadsForList] of Object.entries(current)) {
        next[listId] = leadsForList.map(mutator).filter((lead): lead is Lead => lead !== null);
      }
      return next;
    });
  }

  function closeDraftModal() {
    setDraftLead(null);
    setRecipientInput("");
    setRecipientError(null);
    setDraftSavedNotice(null);
  }

  function updateWorkingDraft(updater: (current: WorkingDraft) => WorkingDraft) {
    if (!draftLead) return;
    const leadId = draftLead.id;
    setWorkingDraftsByLeadId((prev) => {
      const current =
        prev[leadId] ?? {
          leadId,
          subject: draftEmail?.subject ?? "",
          body: draftEmail?.body ?? "",
          recipients: uniqueEmails(draftEmail?.recipients ?? draftLead.emails),
          dirty: false,
        };
      return {
        ...prev,
        [leadId]: updater(current),
      };
    });
  }

  function addRecipient() {
    const normalized = normalizeEmail(recipientInput);
    if (!normalized) {
      setRecipientError("Enter an email address.");
      return;
    }
    if (!isValidEmail(normalized)) {
      setRecipientError("Enter a valid email address.");
      return;
    }

    updateWorkingDraft((current) => {
      if (current.recipients.includes(normalized)) {
        return current;
      }
      return {
        ...current,
        recipients: [...current.recipients, normalized],
        dirty: true,
      };
    });
    setRecipientInput("");
    setRecipientError(null);
    setDraftSavedNotice(null);
  }

  function removeRecipient(value: string) {
    updateWorkingDraft((current) => ({
      ...current,
      recipients: current.recipients.filter((item) => item !== value),
      dirty: true,
    }));
    setDraftSavedNotice(null);
  }

  function saveDraftEdits() {
    if (!draftLead) return;
    const leadId = draftLead.id;
    const working = workingDraftsByLeadId[leadId];
    if (!working) return;

    const saved: EmailDraft = {
      leadId,
      subject: working.subject.trim(),
      body: working.body,
      recipients: uniqueEmails(working.recipients),
    };

    setDraftsByLeadId((prev) => ({
      ...prev,
      [leadId]: saved,
    }));

    setWorkingDraftsByLeadId((prev) => ({
      ...prev,
      [leadId]: {
        ...saved,
        dirty: false,
      },
    }));

    setDraftSavedNotice("Draft edits saved.");
  }

  async function handleAddToListSuccess(result: {
    listId: string;
    createdList?: ListSummary;
    addedCount: number;
  }) {
    setBulkActionError(null);
    const attemptedCount = selectedLeadIds.length;
    const addedLabel =
      result.addedCount === 0
        ? "Those selected leads were already in the list."
        : `Added ${result.addedCount} selected lead${result.addedCount === 1 ? "" : "s"} to a list.`;
    setBulkActionNotice(addedLabel);

    setListSummaries((current) => {
      const exists = current.some((list) => list.id === result.listId);
      const seeded = result.createdList && !exists ? [result.createdList, ...current] : current;
      return seeded.map((list) =>
        list.id === result.listId
          ? {
              ...list,
              itemCount: Math.max(list.itemCount + result.addedCount, list.itemCount),
            }
          : list,
      );
    });

    setListLeadsById((current) => {
      const existing = current[result.listId];
      if (!existing) return current;
      const existingIds = new Set(existing.map((lead) => lead.id));
      const additions = selectedLeads.filter((lead) => !existingIds.has(lead.id));
      if (!additions.length) return current;
      return {
        ...current,
        [result.listId]: [...additions, ...existing],
      };
    });

    if (result.addedCount !== attemptedCount) {
      try {
        const freshLists = await getLists();
        setListSummaries(freshLists);
      } catch {
        // The optimistic count is good enough if the refresh fails.
      }
    }
  }

  async function regenerateEmailDraft() {
    if (!draftLead) return;
    if (draftLead.emails.length === 0) {
      setDraftsError(formatEmailDraftError(new Error("no emails"), draftLead));
      setDraftSavedNotice(null);
      return;
    }

    setRegeneratingDraft(true);
    setEmailProgressStage("regenerating");
    setDraftsError(null);
    setDraftSavedNotice(null);

    try {
      const response = await apiPost<EmailDraftsResponse>("/leads/email-drafts", {
        leadIds: [draftLead.id],
      });

      const fresh = response.drafts?.[0];
      if (!fresh) {
        throw new Error("No regenerated draft was returned.");
      }

      setDraftsByLeadId((prev) => ({
        ...prev,
        [draftLead.id]: fresh,
      }));

      setWorkingDraftsByLeadId((prev) => ({
        ...prev,
        [draftLead.id]: {
          ...fresh,
          recipients: uniqueEmails(fresh.recipients),
          dirty: false,
        },
      }));

      setDraftSavedNotice("Fresh draft generated.");
    } catch (err) {
      setDraftsError(formatEmailDraftError(err, draftLead));
    } finally {
      setRegeneratingDraft(false);
      setEmailProgressStage("idle");
    }
  }

  function toggleValue(value: string, values: string[], setValues: (next: string[]) => void) {
    setValues(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  }

  function clearFilters() {
    setSelectedProducts([]);
    setProductFiltersExpanded(false);
    setMinimumScore(0);
    setCompanyQuery("");
    setSelectedListId("");
    selectedListIdRef.current = "";
    setTableLeads(allLeads);
    setListError(null);
  }

  async function refreshInventoryView() {
    setRefreshingInventory(true);
    setBulkActionError(null);
    setBulkActionNotice(null);
    try {
      await refreshLeadsFromDatabase();
      router.refresh();
      setBulkActionNotice("Lead inventory refreshed.");
    } catch (err) {
      setBulkActionError(err instanceof Error ? err.message : "Failed to refresh lead inventory.");
    } finally {
      setRefreshingInventory(false);
    }
  }

  async function clearInventory() {
    setClearingInventory(true);
    setBulkActionError(null);
    setBulkActionNotice(null);
    try {
      await apiPost<{ cleared: boolean }>("/admin/clear-database", {});
      setAllLeads([]);
      setTableLeads([]);
      setListLeadsById({});
      setListSummaries([]);
      setSelectedLeadIds([]);
      setSelectedListId("");
      selectedListIdRef.current = "";
      setDraftLead(null);
      setDraftsByLeadId({});
      setWorkingDraftsByLeadId({});
      setShowClearInventoryConfirm(false);
      router.refresh();
      setBulkActionNotice("Lead inventory cleared.");
    } catch (err) {
      setBulkActionError(err instanceof Error ? err.message : "Failed to clear lead inventory.");
    } finally {
      setClearingInventory(false);
    }
  }

  async function deleteSelectedList() {
    if (!selectedList) return;

    setDeletingListId(selectedList.id);
    setListError(null);
    setBulkActionError(null);
    setBulkActionNotice(null);
    try {
      await deleteList(selectedList.id);
      setListSummaries((current) => current.filter((list) => list.id !== selectedList.id));
      setListLeadsById((current) => {
        const next = { ...current };
        delete next[selectedList.id];
        return next;
      });
      setSelectedListId("");
      selectedListIdRef.current = "";
      setTableLeads(allLeads);
      setSelectedLeadIds([]);
      setShowDeleteListConfirm(false);
      setBulkActionNotice(`Deleted list "${selectedList.name}".`);
    } catch (err) {
      setListError(err instanceof Error ? err.message : "Failed to delete list.");
    } finally {
      setDeletingListId(null);
    }
  }

  function toggleLeadSelection(leadId: string) {
    setSelectedLeadIds((current) =>
      current.includes(leadId) ? current.filter((id) => id !== leadId) : [...current, leadId],
    );
    setBulkActionError(null);
    setBulkActionNotice(null);
  }

  function toggleSelectAllFiltered() {
    if (allFilteredSelected) {
      setSelectedLeadIds((current) => current.filter((id) => !filteredLeadIds.includes(id)));
      return;
    }

    const next = new Set(selectedLeadIds);
    for (const id of filteredLeadIds) {
      next.add(id);
    }
    setSelectedLeadIds(Array.from(next));
  }

  async function applyBulkAction(action: "approve" | "reject" | "delete") {
    if (!selectedLeadIds.length) return;

    setBulkActionInFlight(
      action === "approve" ? "approving" : action === "reject" ? "denying" : "deleting",
    );
    setBulkActionError(null);
    setBulkActionNotice(null);

    try {
      await apiPost<{ updated: number }>("/leads/bulk", {
        ids: selectedLeadIds,
        action,
      });

      const selectedIds = new Set(selectedLeadIds);
      if (action === "delete") {
        updateLeadCollections((lead) => (selectedIds.has(lead.id) ? null : lead));
      } else if (action === "approve") {
        updateLeadCollections((lead) =>
          selectedIds.has(lead.id)
            ? {
                ...lead,
                status: "approved",
              }
            : lead,
        );
      } else {
        updateLeadCollections((lead) =>
          selectedIds.has(lead.id)
            ? {
                ...lead,
                status: "rejected",
              }
            : lead,
        );
      }

      if (action === "delete") {
        if (draftLead && selectedLeadSet.has(draftLead.id)) {
          closeDraftModal();
        }
        setBulkActionNotice(`Deleted ${selectedLeadIds.length} selected leads.`);
        try {
          const freshLists = await getLists();
          setListSummaries(freshLists);
        } catch {
          // Keep optimistic lead removal if list count refresh fails.
        }
      } else if (action === "approve") {
        setBulkActionNotice(`Approved ${selectedLeadIds.length} selected leads.`);
      } else {
        setBulkActionNotice(`Denied ${selectedLeadIds.length} selected leads.`);
      }

      if (action === "delete") {
        setDraftsByLeadId((current) => {
          const next: Record<string, EmailDraft> = { ...current };
          for (const id of selectedLeadIds) {
            delete next[id];
          }
          return next;
        });
        setWorkingDraftsByLeadId((current) => {
          const next: Record<string, WorkingDraft> = { ...current };
          for (const id of selectedLeadIds) {
            delete next[id];
          }
          return next;
        });
      }

      setSelectedLeadIds([]);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Bulk action failed.";
      setBulkActionError(message);
    } finally {
      setBulkActionInFlight("idle");
    }
  }

  async function uploadApolloCsv() {
    if (!apolloCsvFile || apolloUploadLoading) return;

    setApolloUploadLoading(true);
    setApolloUploadError(null);
    setBulkActionError(null);
    setBulkActionNotice(null);

    const formData = new FormData();
    formData.append("file", apolloCsvFile);

    try {
      const response = await fetch(apiUrl("/leads/apollo-csv"), {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        const text = await response.text();
        throw new Error(text || `Upload failed with ${response.status}`);
      }

      const result = (await response.json()) as ApolloCsvUploadResponse;
      setBulkActionNotice(
        `Imported ${result.importedRows} Apollo row${result.importedRows === 1 ? "" : "s"} from ${apolloCsvFile.name}.`,
      );
      setShowApolloUploadModal(false);
      setApolloCsvFile(null);
      if (apolloFileInputRef.current) {
        apolloFileInputRef.current.value = "";
      }
      await refreshLeadsFromDatabase();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Apollo CSV upload failed.";
      setApolloUploadError(message);
    } finally {
      setApolloUploadLoading(false);
    }
  }

  function triggerBulkSendNoop() {
    if (!canBulkSend) {
      setBulkActionNotice(null);
      setBulkActionError(
        sendEligibilityMessage ??
          "Selected email must be approved before sending.",
      );
      return;
    }
    setBulkActionError(null);
    setBulkActionNotice("Bulk send is intentionally disabled in this build.");
  }

  function triggerSingleSendNoop(lead: Lead) {
    if (!canSendLead(lead)) {
      setBulkActionNotice(null);
      setBulkActionError(
        lead.emails.length === 0
          ? "This lead has no sendable email recipients."
          : "Only approved leads can be sent.",
      );
      return;
    }
    setBulkActionError(null);
    setBulkActionNotice("Direct send is intentionally disabled in this build.");
  }

  const showingStart = filteredLeads.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const showingEnd = Math.min(safePage * pageSize, filteredLeads.length);
  const emptyLeadsMessage =
    tableLeads.length === 0
      ? selectedList
        ? `No leads are saved in ${selectedList.name} yet.`
        : "No leads have been saved yet. Run scraping, then refresh this table."
      : "No leads match the selected filters.";
  const emailProgress = emailProgressStage === "regenerating" ? 82 : 56;
  const emailStatusLabel =
    emailProgressStage === "regenerating"
      ? "Regenerating email draft"
      : "Generating email draft";
  const activeFilterCount =
    selectedProducts.length + (minimumScore > 0 ? 1 : 0) + (companyQuery.trim() ? 1 : 0) + (selectedListId ? 1 : 0);

  return (
    <section className="overflow-hidden rounded-3xl border border-white/10 bg-[rgba(8,18,41,0.88)] shadow-[0_24px_90px_rgba(3,8,20,0.32)]">
      <div className="border-b border-white/10 p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.26em] text-[var(--accent)]">
              Lead inventory
            </p>
            <h2 className="mt-2 text-xl font-semibold text-white">Filter and review collected leads</h2>
            <p className="mt-1 text-sm text-white/65">
              Click the email badge on a row to preview a draft. Nothing is sent from this screen.
            </p>
          </div>

          <div className="flex flex-col gap-2 sm:items-end">
            <span className="self-start rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-white/65 sm:self-end">
              {filteredLeads.length} of {tableLeads.length} leads
            </span>
            <div className="flex flex-wrap items-center justify-start gap-2 text-xs text-white/65 sm:justify-end">
              <div className="inline-flex rounded-full border border-white/10 bg-white/[0.04] p-1">
                <button
                  type="button"
                  onClick={() => setFiltersExpanded((current) => !current)}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-white/80 transition hover:bg-white/10"
                  aria-expanded={filtersExpanded}
                  aria-label="Toggle filters"
                >
                  <FilterIcon />
                  Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
                </button>
                <button
                  type="button"
                  onClick={clearFilters}
                  disabled={activeFilterCount === 0}
                  className="rounded-full px-3 py-1 text-white/55 transition hover:bg-white/10 hover:text-white/80 disabled:cursor-not-allowed disabled:opacity-35"
                >
                  Reset
                </button>
              </div>

              <div className="inline-flex rounded-full border border-white/10 bg-white/[0.04] p-1">
                <button
                  type="button"
                  onClick={() => void refreshInventoryView()}
                  disabled={refreshingInventory || clearingInventory}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-white/80 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-55"
                >
                  <RefreshIconSmall />
                  {refreshingInventory ? "Refreshing..." : "Refresh"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setApolloUploadError(null);
                    setShowApolloUploadModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-cyan-100 transition hover:bg-cyan-300/12"
                >
                  <UploadIcon />
                  Upload CSV
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowClearInventoryConfirm(true)}
                disabled={refreshingInventory || clearingInventory || allLeads.length === 0}
                className="inline-flex items-center gap-1.5 rounded-full border border-rose-300/35 bg-rose-300/10 px-3 py-1.5 text-rose-100 transition hover:bg-rose-300/20 disabled:cursor-not-allowed disabled:opacity-55"
              >
                <TrashIcon />
                {clearingInventory ? "Clearing..." : "Clear inventory"}
              </button>
            </div>
          </div>
        </div>

        {filtersExpanded ? (
          <>
            <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-stretch">
              <label className="block rounded-2xl border border-white/10 bg-white/[0.045] px-4 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
                <span className="text-xs font-medium uppercase tracking-[0.22em] text-white/55">
                  Inventory view
                </span>
                <div className="mt-2">
                  <ModernDropdown
                    value={selectedListId}
                    onChange={(value) => {
                      void handleListChange(value);
                    }}
                    options={listOptions}
                    ariaLabel="Select lead inventory view"
                  />
                </div>
              </label>

              <div className="rounded-2xl border border-white/10 bg-[rgba(3,8,22,0.58)] px-4 py-3 text-xs text-white/65">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="uppercase tracking-[0.22em] text-white/45">Current view</p>
                    <p className="mt-2 font-medium text-white/85">
                      {selectedList ? `${selectedList.name} (${selectedList.itemCount} leads)` : `All leads (${allLeads.length})`}
                    </p>
                  </div>
                  {selectedList ? (
                    <button
                      type="button"
                      onClick={() => setShowDeleteListConfirm(true)}
                      disabled={deletingListId === selectedList.id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-rose-300/30 bg-rose-300/10 px-2.5 py-1 text-rose-100 transition hover:bg-rose-300/18 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <TrashIcon />
                      {deletingListId === selectedList.id ? "Deleting..." : "Delete"}
                    </button>
                  ) : null}
                </div>
                <p className="mt-2 text-white/75">
                  {listLoadingId
                    ? "Loading selected list..."
                    : listError
                      ? listError
                      : selectedList
                        ? "This saved list can be reviewed, filtered, or deleted without removing inventory leads."
                        : "Switch between the full inventory and any saved list."}
                </p>
              </div>
            </div>

            <div className="mt-5 grid gap-4 xl:grid-cols-[minmax(240px,0.9fr)_minmax(0,1.4fr)_minmax(260px,0.8fr)]">
              <label className="block rounded-2xl border border-white/10 bg-white/[0.045] px-4 py-3">
                <span className="text-xs font-medium uppercase tracking-[0.22em] text-white/55">
                  Company search
                </span>
                <ModernInput
                  value={companyQuery}
                  onChange={(event) => setCompanyQuery(sanitizeTextInput(event.target.value, INPUT_LIMITS.shortText))}
                  maxLength={INPUT_LIMITS.shortText}
                  placeholder="Type a company name"
                  className="border-white/10 bg-[rgba(3,8,22,0.62)]"
                />
              </label>

              <div className="rounded-2xl border border-white/10 bg-white/[0.045] px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-medium uppercase tracking-[0.22em] text-white/55">
                    Product
                  </p>
                  {selectedProducts.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setSelectedProducts([])}
                      className="text-xs text-white/48 transition hover:text-white/75"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {visibleProductOptions.map((product) => {
                    const active = selectedProducts.includes(product);
                    return (
                      <button
                        key={product}
                        type="button"
                        onClick={() => toggleValue(product, selectedProducts, setSelectedProducts)}
                        className={`rounded-full border px-3 py-1.5 text-xs transition ${
                          active
                            ? "border-[rgba(245,184,0,0.4)] bg-[rgba(245,184,0,0.14)] text-[var(--accent)]"
                            : "border-white/10 bg-transparent text-white/72 hover:border-white/20 hover:bg-white/5"
                        }`}
                        aria-pressed={active}
                      >
                        {product}
                      </button>
                    );
                  })}
                  {hiddenProductCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => setProductFiltersExpanded(true)}
                      className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/72 transition hover:border-white/20 hover:bg-white/9"
                      aria-label={`Show ${hiddenProductCount} more product filters`}
                    >
                      ... +{hiddenProductCount}
                    </button>
                  ) : productFiltersExpanded && productOptions.length > PRODUCT_FILTER_PREVIEW_LIMIT ? (
                    <button
                      type="button"
                      onClick={() => setProductFiltersExpanded(false)}
                      className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/72 transition hover:border-white/20 hover:bg-white/9"
                    >
                      Show fewer
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/[0.045] px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-medium uppercase tracking-[0.22em] text-white/55">
                    Minimum AI score
                  </p>
                  <span className="rounded-full border border-[rgba(245,184,0,0.3)] bg-[rgba(245,184,0,0.1)] px-2.5 py-1 text-xs font-medium text-[var(--accent)]">
                    {minimumScore}+
                  </span>
                </div>
                <div className="mt-4">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={minimumScore}
                    onChange={(event) => setMinimumScore(Number(event.target.value))}
                    className="h-2 w-full cursor-pointer accent-[var(--accent)]"
                    aria-label="Minimum AI score"
                  />
                  <div className="mt-2 flex justify-between text-[10px] text-white/40">
                    <span>0</span>
                    <span>50</span>
                    <span>100</span>
                  </div>
                </div>
              </div>
            </div>
          </>
        ) : null}

        <div className="mt-4 rounded-2xl border border-white/10 bg-[rgba(3,8,22,0.58)] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-white/70">
            <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1">
              {selectedLeadIds.length} selected
            </span>
            <button
              type="button"
              onClick={toggleSelectAllFiltered}
              disabled={!filteredLeadIds.length}
              className="rounded-full border border-white/15 bg-white/6 px-3 py-1 text-white/80 transition hover:bg-white/12 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {allFilteredSelected ? "Clear selected filtered" : "Select all filtered"}
            </button>
            <button
              type="button"
              onClick={() => setShowAddToListModal(true)}
              disabled={!selectedLeadIds.length || bulkActionInFlight !== "idle"}
              className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/35 bg-cyan-300/10 px-3 py-1 text-cyan-100 transition hover:bg-cyan-300/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ListPlusIcon />
              Add to list
            </button>
            <button
              type="button"
              onClick={() => void applyBulkAction("delete")}
              disabled={!selectedLeadIds.length || bulkActionInFlight !== "idle"}
              className="inline-flex items-center gap-1.5 rounded-full border border-rose-300/35 bg-rose-300/10 px-3 py-1 text-rose-100 transition hover:bg-rose-300/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <TrashIcon />
              {bulkActionInFlight === "deleting" ? "Deleting..." : "Delete from table"}
            </button>
            <button
              type="button"
              onClick={() => void applyBulkAction("approve")}
              disabled={!selectedLeadIds.length || bulkActionInFlight !== "idle"}
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/35 bg-emerald-300/10 px-3 py-1 text-emerald-100 transition hover:bg-emerald-300/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckIcon />
              {bulkActionInFlight === "approving" ? "Approving..." : "Approve status"}
            </button>
            <button
              type="button"
              onClick={() => void applyBulkAction("reject")}
              disabled={!selectedLeadIds.length || bulkActionInFlight !== "idle"}
              className="inline-flex items-center gap-1.5 rounded-full border border-rose-300/35 bg-rose-300/10 px-3 py-1 text-rose-100 transition hover:bg-rose-300/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <DenyIcon />
              {bulkActionInFlight === "denying" ? "Denying..." : "Deny approval"}
            </button>
            <button
              type="button"
              onClick={triggerBulkSendNoop}
              disabled={!canBulkSend || bulkActionInFlight !== "idle"}
              className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.16)] px-3 py-1 text-[var(--accent)] transition hover:bg-[rgba(245,184,0,0.24)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <SendIcon />
              Send selected emails
            </button>
          </div>

          {!canBulkSend && selectedLeadIds.length > 0 ? (
            <p className="mt-2 text-xs text-white/55">
              {sendEligibilityMessage ?? "Selected email must be approved before sending."}
            </p>
          ) : null}
          {bulkActionError ? <p className="mt-2 text-xs text-rose-300">{bulkActionError}</p> : null}
          {bulkActionNotice ? <p className="mt-2 text-xs text-emerald-300">{bulkActionNotice}</p> : null}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="min-w-full table-fixed border-separate border-spacing-0 text-left text-sm">
          <thead className="bg-[rgba(8,18,41,0.98)] backdrop-blur">
            <tr className="text-xs uppercase tracking-[0.18em] text-white/45">
              <th className="w-[52px] border-b border-white/10 px-3 py-4 font-medium text-center">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={toggleSelectAllFiltered}
                  aria-label="Select all filtered leads"
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </th>
              <th className="w-[20%] border-b border-white/10 px-5 py-4 font-medium">Company</th>
              <th className="w-[13%] border-b border-white/10 px-5 py-4 font-medium">Based in</th>
              <th className="w-[15%] border-b border-white/10 px-5 py-4 font-medium">Product</th>
              <th className="w-[24%] border-b border-white/10 px-5 py-4 font-medium">Emails</th>
              <th className="w-[12%] border-b border-white/10 px-5 py-4 font-medium text-center">AI score</th>
              <th className="w-[12%] border-b border-white/10 px-5 py-4 font-medium text-center">Status</th>
              <th className="w-[12%] border-b border-white/10 px-5 py-4 font-medium text-center">Company link</th>
            </tr>
          </thead>
          <tbody>
            {pageLeads.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-5 py-16 text-center text-white/50">
                  {emptyLeadsMessage}
                </td>
              </tr>
            ) : (
              pageLeads.map((lead) => {
                const companyLink = resolveCompanyLink(lead);
                const leadDomain = resolveLeadDomain(lead);
                const leadLocation = displayLeadLocation(lead);
                const leadCompanyName = displayLeadCompanyName(lead);
                const leadStatusKind = statusKind(lead.status);
                const leadStatusLabel = presentStatus(lead.status);

                return (
                  <tr key={lead.id} className="border-b border-white/8 transition hover:bg-white/[0.03]">
                    <td className="px-3 py-4 align-top text-center">
                      <input
                        type="checkbox"
                        checked={selectedLeadSet.has(lead.id)}
                        onChange={() => toggleLeadSelection(lead.id)}
                        aria-label={`Select ${leadCompanyName}`}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                    </td>
                    <td className="px-5 py-4 align-top">
                      <div
                        className="max-w-[230px] truncate font-medium text-white"
                        title={leadCompanyName}
                      >
                        {truncateWithEllipsis(leadCompanyName, 36)}
                      </div>
                      <div
                        className="mt-1 max-w-[230px] truncate text-xs text-white/50"
                        title={leadDomain ?? "No domain captured"}
                      >
                        {truncateWithEllipsis(leadDomain ?? "No domain captured", 42)}
                      </div>
                    </td>
                    <td className="px-5 py-4 align-top text-xs text-white/62">
                      <span
                        className="inline-block max-w-[150px] truncate rounded-full border border-white/10 bg-white/[0.045] px-3 py-1"
                        title={leadLocation}
                      >
                        {truncateWithEllipsis(leadLocation, 22)}
                      </span>
                    </td>
                    <td className="px-5 py-4 align-top text-white/72">
                      <span
                        className="inline-block max-w-[170px] truncate rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs"
                        title={lead.productName ?? "Unassigned"}
                      >
                        {truncateWithEllipsis(lead.productName ?? "Unassigned", 20)}
                      </span>
                    </td>
                    <td className="px-5 py-4 align-top text-white/72">
                      <div className="grid min-w-[218px] max-w-[320px] grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                        <div className="min-w-0">
                          <span className="inline-flex max-w-full items-center truncate whitespace-nowrap rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-white/80">
                            {lead.emails.length ? `${lead.emails.length} captured` : "No emails"}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setDraftLead(lead)}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[rgba(245,184,0,0.38)] bg-[rgba(245,184,0,0.14)] text-[var(--accent)] transition hover:bg-[rgba(245,184,0,0.22)]"
                            aria-label={`Open draft email for ${lead.companyName}`}
                            title="Preview draft"
                          >
                            <EnvelopeIcon />
                          </button>
                          <button
                            type="button"
                            onClick={() => triggerSingleSendNoop(lead)}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-emerald-300/35 bg-emerald-300/10 text-emerald-100 transition hover:bg-emerald-300/20 disabled:cursor-not-allowed disabled:opacity-45"
                            disabled={!canSendLead(lead)}
                            aria-label={`Send email to ${lead.companyName}`}
                            title={
                              canSendLead(lead)
                                ? "Send"
                                : lead.emails.length === 0
                                  ? "No sendable recipients"
                                  : "Approve to enable send"
                            }
                          >
                            <SendIcon />
                          </button>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-4 align-middle text-center">
                      <span className={`inline-flex h-8 min-w-[96px] items-center justify-center rounded-full border px-3 text-xs ${scoreStyle(lead.score)}`}>
                        {formatScore(lead.score)}
                      </span>
                    </td>
                    <td className="px-5 py-4 align-middle text-center">
                      <span
                        className={`inline-flex h-9 w-9 items-center justify-center rounded-full border ${statusStyle(
                          leadStatusKind,
                        )}`}
                        title={leadStatusLabel}
                        aria-label={leadStatusLabel}
                      >
                        {leadStatusKind === "approved" ? (
                          <CheckIcon />
                        ) : leadStatusKind === "denied" ? (
                          <DenyIcon />
                        ) : (
                          <PendingIcon />
                        )}
                      </span>
                    </td>
                    <td className="px-5 py-4 align-middle text-center text-white/65">
                      {companyLink ? (
                        <a
                          href={companyLink}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/7 text-white/85 transition hover:border-white/25 hover:bg-white/14"
                          aria-label={`Open company link for ${lead.companyName}`}
                          title="Open company"
                        >
                          <LinkIcon />
                        </a>
                      ) : (
                        <span className="text-xs text-white/45">Unavailable</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-3 border-t border-white/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p className="text-xs text-white/55">
          Showing {showingStart} to {showingEnd} of {filteredLeads.length} results.
        </p>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
            disabled={safePage <= 1}
            className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/75 transition hover:border-white/20 hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Previous
          </button>
          <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/65">
            Page {safePage} of {totalPages}
          </span>
          <button
            type="button"
            onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
            disabled={safePage >= totalPages}
            className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/75 transition hover:border-white/20 hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>

      {showClearInventoryConfirm ? (
        <div
          className="animate-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!clearingInventory) setShowClearInventoryConfirm(false);
          }}
        >
          <div
            className="animate-modal-card w-full max-w-md overflow-hidden rounded-3xl border border-rose-300/20 bg-[rgba(7,14,31,0.98)] shadow-[0_30px_120px_rgba(0,0,0,0.55)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="border-b border-white/10 px-6 py-5">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-rose-300/25 bg-rose-300/10 text-rose-100">
                  <WarningIcon />
                </span>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.24em] text-rose-200">
                    Clear inventory
                  </p>
                  <h3 className="mt-2 text-xl font-semibold text-white">Delete all inventory rows?</h3>
                  <p className="mt-2 text-sm leading-6 text-white/65">
                    This clears the lead inventory, saved lists, generated query data, and related database rows. This action cannot be undone from the app.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 px-6 py-4">
              <button
                type="button"
                onClick={() => setShowClearInventoryConfirm(false)}
                disabled={clearingInventory}
                className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/75 transition hover:border-white/20 hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <CloseIcon />
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void clearInventory()}
                disabled={clearingInventory}
                className="inline-flex items-center gap-2 rounded-full border border-rose-300/40 bg-rose-300/12 px-4 py-2 text-sm font-medium text-rose-100 transition hover:bg-rose-300/22 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <TrashIcon />
                {clearingInventory ? "Clearing..." : "Clear inventory"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {showDeleteListConfirm && selectedList ? (
        <div
          className="animate-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!deletingListId) setShowDeleteListConfirm(false);
          }}
        >
          <div
            className="animate-modal-card w-full max-w-md overflow-hidden rounded-3xl border border-rose-300/20 bg-[rgba(7,14,31,0.98)] shadow-[0_30px_120px_rgba(0,0,0,0.55)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="border-b border-white/10 px-6 py-5">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-rose-300/25 bg-rose-300/10 text-rose-100">
                  <WarningIcon />
                </span>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.24em] text-rose-200">
                    Delete saved list
                  </p>
                  <h3 className="mt-2 text-xl font-semibold text-white">
                    Delete "{selectedList.name}"?
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-white/65">
                    This removes the saved list view only. The leads remain in the main inventory and can still be filtered or added to another list.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 px-6 py-4">
              <button
                type="button"
                onClick={() => setShowDeleteListConfirm(false)}
                disabled={!!deletingListId}
                className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/75 transition hover:border-white/20 hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <CloseIcon />
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void deleteSelectedList()}
                disabled={!!deletingListId}
                className="inline-flex items-center gap-2 rounded-full border border-rose-300/40 bg-rose-300/12 px-4 py-2 text-sm font-medium text-rose-100 transition hover:bg-rose-300/22 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <TrashIcon />
                {deletingListId === selectedList.id ? "Deleting..." : "Delete list"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {draftLead ? (
        <div
          className="animate-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
          onClick={closeDraftModal}
        >
          <div
            className="animate-modal-card flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/10 bg-[rgba(7,14,31,0.98)] shadow-[0_30px_120px_rgba(0,0,0,0.55)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="shrink-0 flex items-start justify-between gap-4 border-b border-white/10 px-6 py-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[var(--accent)]">
                  Draft email
                </p>
                <h3 className="mt-2 text-xl font-semibold text-white">{draftLead.companyName}</h3>
                <p className="mt-1 text-sm text-white/60">
                  Human review is required before any outreach is sent.
                </p>
              </div>

              <button
                type="button"
                onClick={closeDraftModal}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/70 transition hover:-translate-y-0.5 hover:border-white/20 hover:bg-white/10 hover:text-white"
                aria-label="Close draft email"
                title="Close"
              >
                <CloseIcon />
              </button>
            </div>

            <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto px-6 py-5 lg:grid-cols-[1fr_1.2fr]">
              <div className="space-y-4 text-sm text-white/72">
                <div className="rounded-2xl border border-white/10 bg-[linear-gradient(180deg,rgba(255,255,255,0.075),rgba(255,255,255,0.035))] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs uppercase tracking-[0.22em] text-white/45">Recipients</p>
                      <p className="mt-1 text-xs text-white/52">
                        {(activeWorkingDraft?.recipients ?? []).length} sendable contact{(activeWorkingDraft?.recipients ?? []).length === 1 ? "" : "s"}
                      </p>
                    </div>
                    <span className="rounded-full border border-emerald-300/25 bg-emerald-300/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-emerald-100">
                      Draft only
                    </span>
                  </div>
                  <div className="mt-3 max-h-28 overflow-y-auto rounded-2xl border border-white/10 bg-slate-950/45 p-2">
                    <div className="flex flex-wrap gap-2">
                    {(activeWorkingDraft?.recipients ?? []).length > 0 ? (
                      (activeWorkingDraft?.recipients ?? []).map((recipient) => (
                        <span
                          key={recipient}
                          className="inline-flex min-h-8 max-w-full min-w-0 items-center gap-2 rounded-full border border-cyan-200/20 bg-cyan-200/10 px-3 py-1 text-xs text-cyan-50 shadow-sm"
                          title={recipient}
                        >
                          <span className="min-w-0 max-w-[220px] truncate sm:max-w-[260px]">
                            {recipient}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeRecipient(recipient)}
                            className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-cyan-100/20 text-cyan-50/70 transition hover:bg-cyan-100/10 hover:text-white"
                            aria-label={`Remove ${recipient}`}
                          >
                            <CloseIcon />
                          </button>
                        </span>
                      ))
                    ) : (
                      <p className="px-2 py-1 text-sm text-white/60">No recipients yet.</p>
                    )}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end">
                    <ModernInput
                      value={recipientInput}
                      onChange={(event) => {
                        setRecipientInput(sanitizeEmailInput(event.target.value));
                        setRecipientError(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          addRecipient();
                        }
                      }}
                      maxLength={INPUT_LIMITS.email}
                      invalid={!!recipientError}
                      placeholder="Eg. purchasing@company.com"
                      className="mt-0 h-10 min-h-10 flex-1"
                    />
                    <button
                      type="button"
                      onClick={addRecipient}
                      className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl border border-cyan-300/30 bg-cyan-300/12 px-3 text-xs font-semibold text-cyan-100 transition hover:-translate-y-0.5 hover:bg-cyan-300/20"
                    >
                      <PlusIcon />
                      Add
                    </button>
                  </div>
                  {recipientError ? <p className="mt-2 text-xs text-rose-300">{recipientError}</p> : null}
                </div>

                <div className="rounded-2xl border border-[rgba(245,184,0,0.18)] bg-[rgba(245,184,0,0.08)] p-4 text-sm text-white/78">
                  <p className="text-xs uppercase tracking-[0.22em] text-[var(--accent)]">Review rule</p>
                  <p className="mt-2 leading-6">
                    The send button is intentionally inert for now. Use this view to
                    inspect and edit the draft before building any outbound workflow.
                  </p>
                </div>
                {draftsError ? (
                  <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
                    {draftsError}
                  </div>
                ) : null}
                {showNoEmailDraftNotice ? (
                  <div className="rounded-2xl border border-cyan-300/24 bg-cyan-300/10 p-4 text-sm text-cyan-50/84">
                    <p className="text-xs font-semibold uppercase tracking-[0.22em] text-cyan-100">
                      No email captured
                    </p>
                    <p className="mt-2 leading-6">
                      We did not find a sendable email for this company yet. You can add a recipient manually above, or use the company/contact link to look for one before drafting.
                    </p>
                  </div>
                ) : null}
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-950/60 p-4">
                <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.22em] text-white/45">Email draft</p>
                  <span className="rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.12)] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--accent)]">
                    Draft only
                  </span>
                </div>
                {showNoEmailDraftNotice ? (
                  <div className="mt-4 rounded-2xl border border-dashed border-white/14 bg-white/[0.035] p-5 text-sm text-white/62">
                    <p className="font-semibold text-white/82">Draft unavailable until a recipient is added.</p>
                    <p className="mt-2 leading-6">
                      Add an email address in the recipients panel to prepare this lead for outreach.
                    </p>
                  </div>
                ) : null}
                <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.04] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white/42">Subject</p>
                  <ModernInput
                    value={activeWorkingDraft?.subject ?? ""}
                    onChange={(event) => {
                      setDraftSavedNotice(null);
                      updateWorkingDraft((current) => ({
                        ...current,
                        subject: sanitizeTextInput(event.target.value, INPUT_LIMITS.mediumText),
                        dirty: true,
                      }));
                    }}
                    maxLength={INPUT_LIMITS.mediumText}
                    placeholder={draftsLoading && !draftEmail ? "Generating subject..." : "Enter email subject"}
                    className="mt-2 text-base font-semibold text-white"
                  />
                </div>
                <div className="mt-4">
                  <ModernTextarea
                    value={activeWorkingDraft?.body ?? ""}
                    onChange={(event) => {
                      setDraftSavedNotice(null);
                      updateWorkingDraft((current) => ({
                        ...current,
                        body: sanitizeLongTextInput(event.target.value, INPUT_LIMITS.longText),
                        dirty: true,
                      }));
                    }}
                    maxLength={INPUT_LIMITS.longText}
                    placeholder={
                      draftsLoading && !draftEmail
                        ? "Generating compliant draft email..."
                        : "Draft is not available yet."
                    }
                    className="mt-0 h-[34vh] min-h-[220px] max-h-[360px] w-full resize-none overflow-y-auto rounded-xl border border-white/15 bg-slate-950/70 p-3 text-sm leading-6 text-white placeholder:text-white/35 focus:border-[rgba(245,184,0,0.4)] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="shrink-0 flex flex-wrap items-center justify-end gap-3 border-t border-white/10 px-6 py-4">
              {draftSavedNotice ? <p className="mr-auto text-xs text-emerald-300">{draftSavedNotice}</p> : null}
              <button
                type="button"
                onClick={saveDraftEdits}
                disabled={!activeWorkingDraft?.dirty}
                className="inline-flex items-center gap-2 rounded-full border border-cyan-300/35 bg-cyan-300/10 px-4 py-2 text-sm font-medium text-cyan-100 transition hover:-translate-y-0.5 hover:bg-cyan-300/20 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:translate-y-0"
              >
                <SaveIcon />
                Save edits
              </button>
              <button
                type="button"
                onClick={() => void regenerateEmailDraft()}
                disabled={regeneratingDraft || !draftLeadHasCapturedEmails}
                className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-sm font-medium text-white/90 transition hover:-translate-y-0.5 hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:translate-y-0"
              >
                <RefreshIcon />
                {regeneratingDraft ? "Regenerating..." : "Regenerate email"}
              </button>
              <button
                type="button"
                onClick={() => undefined}
                className="inline-flex items-center gap-2 rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.16)] px-4 py-2 text-sm font-medium text-[var(--accent)] transition hover:-translate-y-0.5 hover:bg-[rgba(245,184,0,0.24)]"
              >
                <SendIcon />
                Send
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <AddToListModal
        isOpen={showAddToListModal}
        onClose={() => setShowAddToListModal(false)}
        leadIds={selectedLeadIds}
        onSuccess={(result) => {
          void handleAddToListSuccess(result);
        }}
      />

      {showApolloUploadModal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!apolloUploadLoading) setShowApolloUploadModal(false);
          }}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-3xl border border-white/10 bg-[rgba(7,14,31,0.98)] shadow-[0_30px_120px_rgba(0,0,0,0.55)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-white/10 px-6 py-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[var(--accent)]">
                  Apollo CSV
                </p>
                <h3 className="mt-2 text-xl font-semibold text-white">Upload company data</h3>
                <p className="mt-1 text-sm text-white/60">
                  The file is ingested into the Postgres Apollo inventory.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowApolloUploadModal(false)}
                disabled={apolloUploadLoading}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/70 transition hover:border-white/20 hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-45"
                aria-label="Close Apollo CSV upload"
                title="Close"
              >
                <CloseIcon />
              </button>
            </div>

            <div className="px-6 py-5">
              <label className="block rounded-2xl border border-dashed border-white/18 bg-white/[0.04] px-4 py-5">
                <span className="text-xs font-medium uppercase tracking-[0.22em] text-white/55">
                  CSV file
                </span>
                <input
                  ref={apolloFileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  disabled={apolloUploadLoading}
                  onChange={(event) => {
                    setApolloUploadError(null);
                    const file = event.target.files?.[0] ?? null;
                    setApolloCsvFile(file);
                  }}
                  className="mt-3 block w-full text-sm text-white/75 file:mr-3 file:rounded-full file:border-0 file:bg-[rgba(245,184,0,0.16)] file:px-4 file:py-2 file:text-sm file:font-medium file:text-[var(--accent)] hover:file:bg-[rgba(245,184,0,0.24)]"
                />
                {apolloCsvFile ? (
                  <p className="mt-3 text-xs text-white/55">
                    Selected {apolloCsvFile.name} ({Math.max(1, Math.round(apolloCsvFile.size / 1024))} KB)
                  </p>
                ) : null}
              </label>

              {apolloUploadError ? (
                <p className="mt-3 rounded-2xl border border-rose-400/25 bg-rose-400/10 px-4 py-3 text-xs text-rose-200">
                  {apolloUploadError}
                </p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-white/10 px-6 py-4">
              <button
                type="button"
                onClick={() => setShowApolloUploadModal(false)}
                disabled={apolloUploadLoading}
                className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/75 transition hover:border-white/20 hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <CloseIcon />
                Close
              </button>
              <button
                type="button"
                onClick={() => void uploadApolloCsv()}
                disabled={!apolloCsvFile || apolloUploadLoading}
                className="inline-flex items-center gap-2 rounded-full border border-cyan-300/35 bg-cyan-300/10 px-4 py-2 text-sm font-medium text-cyan-100 transition hover:bg-cyan-300/20 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <UploadIcon />
                {apolloUploadLoading ? "Uploading..." : "Ingest CSV"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <ProgressOverlay
        open={emailProgressStage !== "idle"}
        title="Preparing Email Draft"
        progress={emailProgress}
        statusLabel={emailStatusLabel}
        rotatingMessages={[
          "Loading selected lead context...",
          "Processing compliance and personalization...",
          "Enriching email content...",
          "Finalizing draft output...",
        ]}
      />
    </section>
  );
}
