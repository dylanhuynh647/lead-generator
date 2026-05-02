"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiPost } from "@/lib/api";
import AddToListModal from "@/components/add-to-list-modal";
import ModernDropdown from "@/components/modern-dropdown";
import { ModernInput, ModernTextarea } from "@/components/ui/form-controls";
import { INPUT_LIMITS, isValidEmail, sanitizeEmailInput, sanitizeLongTextInput, sanitizeTextInput } from "@/lib/input-sanitizers";
import { getList, getLists, type ListSummary } from "@/lib/lists-api";
import ProgressOverlay from "./progress-overlay";

export type Lead = {
  id: string;
  companyName: string;
  productName: string | null;
  domain: string | null;
  emails: string[];
  contactUrl: string | null;
  status: string;
  score: number | null;
  summary: string | null;
  industry: string | null;
  location: string | null;
};

type LeadStatusKind = "approved" | "pending" | "denied";

const scoreBands = [40, 50, 60, 70, 80];

function matchesScore(score: number | null, selectedBands: number[]): boolean {
  if (!selectedBands.length) return true;
  if (score == null) return false;
  return selectedBands.some((band) => score >= band);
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

function resolveCompanyLink(lead: Lead): string | null {
  const contact = String(lead.contactUrl ?? "").trim();
  if (contact) {
    return /^https?:\/\//i.test(contact) ? contact : `https://${contact}`;
  }

  const domain = String(lead.domain ?? "").trim().toLowerCase();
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

function hasContactSignals(lead: Lead): boolean {
  return lead.emails.length > 0 || String(lead.contactUrl ?? "").trim().length > 0;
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
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M7.75 2.75A1.75 1.75 0 0 1 9.5 1h1a1.75 1.75 0 0 1 1.75 1.75V3H16a.75.75 0 0 1 0 1.5h-.58l-.74 11.02A2.5 2.5 0 0 1 12.18 18H7.82a2.5 2.5 0 0 1-2.5-2.48L4.58 4.5H4a.75.75 0 1 1 0-1.5h3.75v-.25Zm1.5.25h1.5v-.25a.25.25 0 0 0-.25-.25h-1a.25.25 0 0 0-.25.25V3Zm-2.42 1.5.72 10.92c.02.53.46.95.99.95h4.36c.53 0 .97-.42.99-.95l.72-10.92H6.83ZM8.75 7a.75.75 0 0 1 .75.75v5a.75.75 0 0 1-1.5 0v-5A.75.75 0 0 1 8.75 7Zm2.5 0a.75.75 0 0 1 .75.75v5a.75.75 0 0 1-1.5 0v-5a.75.75 0 0 1 .75-.75Z" />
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

type LeadsTableProps = {
  leads: Lead[];
  lists: ListSummary[];
};

export default function LeadsTable({ leads, lists }: LeadsTableProps) {
  const [allLeads, setAllLeads] = useState<Lead[]>(leads);
  const [tableLeads, setTableLeads] = useState<Lead[]>(leads);
  const [listSummaries, setListSummaries] = useState<ListSummary[]>(lists);
  const [selectedListId, setSelectedListId] = useState("");
  const [listLeadsById, setListLeadsById] = useState<Record<string, Lead[]>>({});
  const [listLoadingId, setListLoadingId] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [showAddToListModal, setShowAddToListModal] = useState(false);
  const [selectedProducts, setSelectedProducts] = useState<string[]>([]);
  const [selectedBands, setSelectedBands] = useState<number[]>([]);
  const [companyQuery, setCompanyQuery] = useState("");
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
  const pageSize = 8;
  const selectedListIdRef = useRef(selectedListId);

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

  const filteredLeads = useMemo(() => {
    const normalizedQuery = companyQuery.trim().toLowerCase();

    return tableLeads.filter((lead) => {
      const qualityMatch = looksLikeCompanyLabel(lead.companyName) && hasContactSignals(lead);
      const productLabel = lead.productName ?? "Unassigned";
      const productMatch = !selectedProducts.length || selectedProducts.includes(productLabel);
      const companyMatch = !normalizedQuery || lead.companyName.toLowerCase().includes(normalizedQuery);
      return qualityMatch && companyMatch && productMatch && matchesScore(lead.score, selectedBands);
    });
  }, [companyQuery, tableLeads, selectedBands, selectedProducts]);

  const selectedLeadSet = useMemo(() => new Set(selectedLeadIds), [selectedLeadIds]);
  const selectedLeads = useMemo(
    () => tableLeads.filter((lead) => selectedLeadSet.has(lead.id)),
    [selectedLeadSet, tableLeads],
  );
  const filteredLeadIds = useMemo(() => filteredLeads.map((lead) => lead.id), [filteredLeads]);
  const allFilteredSelected =
    filteredLeadIds.length > 0 && filteredLeadIds.every((leadId) => selectedLeadSet.has(leadId));
  const canBulkSend =
    selectedLeads.length === 1 && selectedLeads.every((lead) => isApprovedStatus(lead.status));
  const sendEligibilityMessage =
    selectedLeads.length === 0
      ? null
      : selectedLeads.length > 1
        ? "Only one email can be sent at a time, and the selected email must be approved before sending."
        : !isApprovedStatus(selectedLeads[0]?.status ?? "")
          ? "Selected email must be approved before sending."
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

  const ensureDraftBatchLoaded = useCallback(async () => {
    if (!draftLead) return;
    if (draftsByLeadId[draftLead.id]) return;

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
      const message = err instanceof Error ? err.message : "Failed to generate email drafts.";
      setDraftsError(message);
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
  }, [companyQuery, selectedBands, selectedProducts]);

  useEffect(() => {
    setCurrentPage((page) => Math.min(page, totalPages));
  }, [totalPages]);

  useEffect(() => {
    if (!draftLead) return;
    void ensureDraftBatchLoaded();
  }, [draftLead, ensureDraftBatchLoaded]);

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
      const message = err instanceof Error ? err.message : "Failed to regenerate email draft.";
      setDraftsError(message);
    } finally {
      setRegeneratingDraft(false);
      setEmailProgressStage("idle");
    }
  }

  function toggleValue(value: string, values: string[], setValues: (next: string[]) => void) {
    setValues(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  }

  function toggleBand(value: number) {
    setSelectedBands((current) =>
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value],
    );
  }

  function clearFilters() {
    setSelectedProducts([]);
    setSelectedBands([]);
    setCompanyQuery("");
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
    if (!isApprovedStatus(lead.status)) {
      setBulkActionNotice(null);
      setBulkActionError("Only approved leads can be sent.");
      return;
    }
    setBulkActionError(null);
    setBulkActionNotice("Direct send is intentionally disabled in this build.");
  }

  const showingStart = filteredLeads.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const showingEnd = Math.min(safePage * pageSize, filteredLeads.length);
  const emailProgress = emailProgressStage === "regenerating" ? 82 : 56;
  const emailStatusLabel =
    emailProgressStage === "regenerating"
      ? "Regenerating email draft"
      : "Generating email draft";
  const activeFilterCount =
    selectedProducts.length + selectedBands.length + (companyQuery.trim() ? 1 : 0) + (selectedListId ? 1 : 0);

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

          <div className="flex flex-wrap items-center gap-2 text-xs text-white/65">
            <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1">
              {filteredLeads.length} of {tableLeads.length} leads
            </span>
            <button
              type="button"
              onClick={() => setFiltersExpanded((current) => !current)}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-white/80 transition hover:bg-white/10"
              aria-expanded={filtersExpanded}
              aria-label="Toggle filters"
            >
              <FilterIcon />
              Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
            </button>
            <button
              type="button"
              onClick={clearFilters}
              className="rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.1)] px-3 py-1 text-[var(--accent)] transition hover:bg-[rgba(245,184,0,0.18)]"
            >
              Clear filters
            </button>
          </div>
        </div>

        {filtersExpanded ? (
          <>
            <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px] lg:items-end">
              <label className="block rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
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
                <p className="uppercase tracking-[0.22em] text-white/45">View status</p>
                <p className="mt-2 text-white/75">
                  {listLoadingId
                    ? "Loading selected list..."
                    : listError
                      ? listError
                      : "Switch between the full inventory and any saved list."}
                </p>
              </div>
            </div>

            <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto]">
              <label className="block rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
                <span className="text-xs font-medium uppercase tracking-[0.22em] text-white/55">
                  Search by company name
                </span>
                <ModernInput
                  value={companyQuery}
                  onChange={(event) => setCompanyQuery(sanitizeTextInput(event.target.value, INPUT_LIMITS.shortText))}
                  maxLength={INPUT_LIMITS.shortText}
                  placeholder="Type a company name"
                  className="border-white/10 bg-[rgba(3,8,22,0.62)]"
                />
              </label>

              <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
                <p className="text-xs font-medium uppercase tracking-[0.22em] text-white/55">
                  Product
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {productOptions.map((product) => {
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
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
                <p className="text-xs font-medium uppercase tracking-[0.22em] text-white/55">
                  AI score
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {scoreBands.map((band) => {
                    const active = selectedBands.includes(band);
                    return (
                      <button
                        key={band}
                        type="button"
                        onClick={() => toggleBand(band)}
                        className={`rounded-full border px-3 py-1.5 text-xs transition ${
                          active
                            ? "border-[rgba(245,184,0,0.4)] bg-[rgba(245,184,0,0.14)] text-[var(--accent)]"
                            : "border-white/10 bg-transparent text-white/72 hover:border-white/20 hover:bg-white/5"
                        }`}
                        aria-pressed={active}
                      >
                        {band}+
                      </button>
                    );
                  })}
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
              <th className="w-[22%] border-b border-white/10 px-5 py-4 font-medium">Company</th>
              <th className="w-[16%] border-b border-white/10 px-5 py-4 font-medium">Product</th>
              <th className="w-[26%] border-b border-white/10 px-5 py-4 font-medium">Emails</th>
              <th className="w-[12%] border-b border-white/10 px-5 py-4 font-medium text-center">AI score</th>
              <th className="w-[12%] border-b border-white/10 px-5 py-4 font-medium text-center">Status</th>
              <th className="w-[12%] border-b border-white/10 px-5 py-4 font-medium text-center">Company link</th>
            </tr>
          </thead>
          <tbody>
            {pageLeads.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-5 py-16 text-center text-white/50">
                  No leads match the selected filters.
                </td>
              </tr>
            ) : (
              pageLeads.map((lead) => {
                const companyLink = resolveCompanyLink(lead);
                const leadStatusKind = statusKind(lead.status);
                const leadStatusLabel = presentStatus(lead.status);

                return (
                  <tr key={lead.id} className="border-b border-white/8 transition hover:bg-white/[0.03]">
                    <td className="px-3 py-4 align-top text-center">
                      <input
                        type="checkbox"
                        checked={selectedLeadSet.has(lead.id)}
                        onChange={() => toggleLeadSelection(lead.id)}
                        aria-label={`Select ${lead.companyName}`}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                    </td>
                    <td className="px-5 py-4 align-top">
                      <div
                        className="max-w-[230px] truncate font-medium text-white"
                        title={lead.companyName}
                      >
                        {truncateWithEllipsis(lead.companyName, 36)}
                      </div>
                      <div
                        className="mt-1 max-w-[230px] truncate text-xs text-white/50"
                        title={lead.domain ?? "No domain captured"}
                      >
                        {truncateWithEllipsis(lead.domain ?? "No domain captured", 42)}
                      </div>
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
                      <div className="flex max-w-[320px] items-start gap-3">
                        <div>
                          <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-white/80">
                            {lead.emails.length ? `${lead.emails.length} captured` : "No emails"}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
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
                            disabled={!isApprovedStatus(lead.status)}
                            aria-label={`Send email to ${lead.companyName}`}
                            title={isApprovedStatus(lead.status) ? "Send" : "Approve to enable send"}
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

      {draftLead ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
          onClick={closeDraftModal}
        >
          <div
            className="max-h-[90vh] w-full max-w-3xl overflow-hidden rounded-3xl border border-white/10 bg-[rgba(7,14,31,0.98)] shadow-[0_30px_120px_rgba(0,0,0,0.55)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-white/10 px-6 py-5">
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
                className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/70 transition hover:border-white/20 hover:bg-white/8"
              >
                Close
              </button>
            </div>

            <div className="grid gap-5 overflow-y-auto px-6 py-5 lg:grid-cols-[1fr_1.2fr]">
              <div className="space-y-4 text-sm text-white/72">
                <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                  <p className="text-xs uppercase tracking-[0.22em] text-white/45">Recipients</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(activeWorkingDraft?.recipients ?? []).length > 0 ? (
                      (activeWorkingDraft?.recipients ?? []).map((recipient) => (
                        <span
                          key={recipient}
                          className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs text-white"
                        >
                          {recipient}
                          <button
                            type="button"
                            onClick={() => removeRecipient(recipient)}
                            className="rounded-full border border-white/15 px-1.5 py-0.5 text-[10px] text-white/70 transition hover:bg-white/10 hover:text-white"
                            aria-label={`Remove ${recipient}`}
                          >
                            x
                          </button>
                        </span>
                      ))
                    ) : (
                      <p className="text-sm text-white/60">No recipients yet.</p>
                    )}
                  </div>
                  <div className="mt-3 flex gap-2">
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
                      placeholder="Add recipient email"
                      className="mt-0"
                    />
                    <button
                      type="button"
                      onClick={addRecipient}
                      className="rounded-xl border border-white/15 bg-white/8 px-3 py-2 text-xs font-medium text-white/85 transition hover:bg-white/14"
                    >
                      Add
                    </button>
                  </div>
                  {recipientError ? <p className="mt-2 text-xs text-rose-300">{recipientError}</p> : null}
                </div>

                <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                  <p className="text-xs uppercase tracking-[0.22em] text-white/45">Subject</p>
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
                  />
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
              </div>

              <div className="rounded-2xl border border-white/10 bg-slate-950/60 p-4">
                <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
                  <p className="text-xs font-semibold uppercase tracking-[0.22em] text-white/45">
                    Email body
                  </p>
                  <span className="rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.12)] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--accent)]">
                    Draft only
                  </span>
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
                    className="mt-4 h-[46vh] min-h-[260px] w-full resize-y overflow-y-auto rounded-xl border border-white/15 bg-slate-950/70 p-3 text-sm leading-6 text-white placeholder:text-white/35 focus:border-[rgba(245,184,0,0.4)] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-white/10 px-6 py-4">
              {draftSavedNotice ? <p className="mr-auto text-xs text-emerald-300">{draftSavedNotice}</p> : null}
              <button
                type="button"
                onClick={closeDraftModal}
                className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/75 transition hover:border-white/20 hover:bg-white/8"
              >
                Close
              </button>
              <button
                type="button"
                onClick={saveDraftEdits}
                disabled={!activeWorkingDraft?.dirty}
                className="rounded-full border border-cyan-300/35 bg-cyan-300/10 px-4 py-2 text-sm font-medium text-cyan-100 transition hover:bg-cyan-300/20 disabled:cursor-not-allowed disabled:opacity-45"
              >
                Save edits
              </button>
              <button
                type="button"
                onClick={() => void regenerateEmailDraft()}
                disabled={regeneratingDraft}
                className="rounded-full border border-white/20 bg-white/10 px-4 py-2 text-sm font-medium text-white/90 transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {regeneratingDraft ? "Regenerating..." : "Regenerate email"}
              </button>
              <button
                type="button"
                onClick={() => undefined}
                className="rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.16)] px-4 py-2 text-sm font-medium text-[var(--accent)] transition hover:bg-[rgba(245,184,0,0.24)]"
              >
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
