"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiPost } from "@/lib/api";

type Lead = {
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
  if (normalized.includes("approved") || normalized.includes("sent")) {
    return "Sent Email";
  }
  return "Pending Review";
}

function statusStyle(status: string): string {
  const display = presentStatus(status).toLowerCase();

  if (display.includes("sent")) {
    return "border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.12)] text-[var(--accent)]";
  }

  return "border-white/10 bg-white/5 text-white/70";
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
  return value.trim().toLowerCase();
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

export default function LeadsTable({ leads }: { leads: Lead[] }) {
  const [selectedProducts, setSelectedProducts] = useState<string[]>([]);
  const [selectedBands, setSelectedBands] = useState<number[]>([]);
  const [companyQuery, setCompanyQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [draftLead, setDraftLead] = useState<Lead | null>(null);
  const [draftsByLeadId, setDraftsByLeadId] = useState<Record<string, EmailDraft>>({});
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [draftsError, setDraftsError] = useState<string | null>(null);
  const [regeneratingDraft, setRegeneratingDraft] = useState(false);
  const [workingDraftsByLeadId, setWorkingDraftsByLeadId] = useState<Record<string, WorkingDraft>>({});
  const [recipientInput, setRecipientInput] = useState("");
  const [draftSavedNotice, setDraftSavedNotice] = useState<string | null>(null);
  const pageSize = 8;

  const productOptions = useMemo(() => {
    return Array.from(new Set(leads.map((lead) => lead.productName ?? "Unassigned"))).sort((a, b) =>
      a.localeCompare(b),
    );
  }, [leads]);

  const filteredLeads = useMemo(() => {
    const normalizedQuery = companyQuery.trim().toLowerCase();

    return leads.filter((lead) => {
      const productLabel = lead.productName ?? "Unassigned";
      const productMatch = !selectedProducts.length || selectedProducts.includes(productLabel);
      const companyMatch = !normalizedQuery || lead.companyName.toLowerCase().includes(normalizedQuery);
      return companyMatch && productMatch && matchesScore(lead.score, selectedBands);
    });
  }, [companyQuery, leads, selectedBands, selectedProducts]);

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
    setDraftsError(null);

    try {
      const response = await apiPost<EmailDraftsResponse>("/leads/email-drafts", {
        leadIds: [draftLead.id],
      });
      const map: Record<string, EmailDraft> = { ...draftsByLeadId };
      for (const draft of response.drafts ?? []) {
        map[draft.leadId] = draft;
      }
      setDraftsByLeadId(map);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to generate email drafts.";
      setDraftsError(message);
    } finally {
      setDraftsLoading(false);
    }
  }, [draftLead, draftsByLeadId]);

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
    const current = workingDraftsByLeadId[leadId];
    if (current?.dirty) return;

    const source = draftsByLeadId[leadId] ?? {
      leadId,
      subject: "",
      body: "",
      recipients: uniqueEmails(draftLead.emails),
    };

    setWorkingDraftsByLeadId((prev) => ({
      ...prev,
      [leadId]: {
        leadId: source.leadId,
        subject: source.subject,
        body: source.body,
        recipients: uniqueEmails(source.recipients),
        dirty: false,
      },
    }));
  }, [draftLead, draftsByLeadId, workingDraftsByLeadId]);

  function closeDraftModal() {
    setDraftLead(null);
    setRecipientInput("");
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
    if (!normalized) return;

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

  async function regenerateEmailDraft() {
    if (!draftLead) return;

    setRegeneratingDraft(true);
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

  const showingStart = filteredLeads.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const showingEnd = Math.min(safePage * pageSize, filteredLeads.length);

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
              {filteredLeads.length} of {leads.length} leads
            </span>
            <button
              type="button"
              onClick={clearFilters}
              className="rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.1)] px-3 py-1 text-[var(--accent)] transition hover:bg-[rgba(245,184,0,0.18)]"
            >
              Clear filters
            </button>
          </div>
        </div>

        <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto]">
          <label className="block rounded-2xl border border-white/10 bg-white/5 px-4 py-3">
            <span className="text-xs font-medium uppercase tracking-[0.22em] text-white/55">
              Search by company name
            </span>
            <input
              value={companyQuery}
              onChange={(event) => setCompanyQuery(event.target.value)}
              placeholder="Type a company name"
              className="mt-2 w-full bg-transparent text-sm text-white placeholder:text-white/35 focus:outline-none"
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
      </div>

      <div className="overflow-x-auto">
        <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
          <thead className="bg-[rgba(8,18,41,0.98)] backdrop-blur">
            <tr className="text-xs uppercase tracking-[0.18em] text-white/45">
              <th className="border-b border-white/10 px-5 py-4 font-medium">Company</th>
              <th className="border-b border-white/10 px-5 py-4 font-medium">Product</th>
              <th className="border-b border-white/10 px-5 py-4 font-medium">Emails</th>
              <th className="border-b border-white/10 px-5 py-4 font-medium">AI score</th>
              <th className="border-b border-white/10 px-5 py-4 font-medium">Status</th>
              <th className="border-b border-white/10 px-5 py-4 font-medium">Draft</th>
            </tr>
          </thead>
          <tbody>
            {pageLeads.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-5 py-16 text-center text-white/50">
                  No leads match the selected filters.
                </td>
              </tr>
            ) : (
              pageLeads.map((lead) => (
                <tr key={lead.id} className="border-b border-white/8 transition hover:bg-white/[0.03]">
                  <td className="px-5 py-4 align-top">
                    <div className="font-medium text-white">{lead.companyName}</div>
                    <div className="mt-1 text-xs text-white/50">
                      {lead.domain ?? "No domain captured"}
                    </div>
                  </td>
                  <td className="px-5 py-4 align-top text-white/72">
                    <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs">
                      {lead.productName ?? "Unassigned"}
                    </span>
                  </td>
                  <td className="px-5 py-4 align-top text-white/72">
                    <div className="flex items-center gap-3">
                      <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-white/80">
                        {lead.emails.length ? `${lead.emails.length} captured` : "No emails"}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDraftLead(lead)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[rgba(245,184,0,0.38)] bg-[rgba(245,184,0,0.14)] text-[var(--accent)] transition hover:bg-[rgba(245,184,0,0.22)]"
                        aria-label={`Open draft email for ${lead.companyName}`}
                      >
                        <EnvelopeIcon />
                      </button>
                    </div>
                  </td>
                  <td className="px-5 py-4 align-top">
                    <span className={`rounded-full border px-3 py-1 text-xs ${scoreStyle(lead.score)}`}>
                      {formatScore(lead.score)}
                    </span>
                  </td>
                  <td className="px-5 py-4 align-top">
                    <span className={`rounded-full border px-3 py-1 text-xs ${statusStyle(lead.status)}`}>
                      {presentStatus(lead.status)}
                    </span>
                  </td>
                  <td className="px-5 py-4 align-top text-white/45">
                    <button
                      type="button"
                      onClick={() => setDraftLead(lead)}
                      className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-white/75 transition hover:border-white/20 hover:bg-white/8"
                    >
                      Preview draft
                    </button>
                  </td>
                </tr>
              ))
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
                    <input
                      value={recipientInput}
                      onChange={(event) => setRecipientInput(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          addRecipient();
                        }
                      }}
                      placeholder="Add recipient email"
                      className="w-full rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:border-[rgba(245,184,0,0.4)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={addRecipient}
                      className="rounded-xl border border-white/15 bg-white/8 px-3 py-2 text-xs font-medium text-white/85 transition hover:bg-white/14"
                    >
                      Add
                    </button>
                  </div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                  <p className="text-xs uppercase tracking-[0.22em] text-white/45">Subject</p>
                  <input
                    value={activeWorkingDraft?.subject ?? ""}
                    onChange={(event) => {
                      setDraftSavedNotice(null);
                      updateWorkingDraft((current) => ({
                        ...current,
                        subject: event.target.value,
                        dirty: true,
                      }));
                    }}
                    placeholder={draftsLoading && !draftEmail ? "Generating subject..." : "Enter email subject"}
                    className="mt-2 w-full rounded-xl border border-white/15 bg-slate-950/70 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:border-[rgba(245,184,0,0.4)] focus:outline-none"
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
                  <textarea
                    value={activeWorkingDraft?.body ?? ""}
                    onChange={(event) => {
                      setDraftSavedNotice(null);
                      updateWorkingDraft((current) => ({
                        ...current,
                        body: event.target.value,
                        dirty: true,
                      }));
                    }}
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
    </section>
  );
}