import { apiGet } from "@/lib/api";
import DatabaseRefreshControls from "./database-refresh-controls";
import GenerateLeadsForm from "./generate-leads-form";
import LeadsTable from "./leads-table";
import ProcessHealthPanel, { type ProcessHealth } from "./process-health-panel";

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

async function loadLeads(): Promise<Lead[]> {
  try {
    return await apiGet<Lead[]>("/leads");
  } catch {
    return [];
  }
}

async function loadProcessHealth(): Promise<ProcessHealth | null> {
  try {
    return await apiGet<ProcessHealth>("/health/process");
  } catch {
    return null;
  }
}

export default async function Home() {
  const leads = await loadLeads();
  const processHealth = await loadProcessHealth();

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 py-6 sm:px-6 lg:px-8">
      <section className="grid gap-4 lg:grid-cols-[1.4fr_0.8fr]">
        <div className="rounded-3xl border border-white/10 bg-[rgba(8,18,41,0.84)] p-6 shadow-[0_24px_80px_rgba(3,8,20,0.35)]">
          <p className="text-xs font-semibold uppercase tracking-[0.26em] text-[var(--accent)]">
            Lead review workspace
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
            Generate drafts, review them by hand, then decide what ships.
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-white/68 sm:text-base">
            Use the table to filter and review collected leads. The email button
            only opens a draft preview; it does not send anything.
          </p>
        </div>

        <div className="rounded-3xl border border-[rgba(245,184,0,0.22)] bg-[rgba(245,184,0,0.08)] p-6 text-sm text-white/82 shadow-[0_18px_60px_rgba(3,8,20,0.24)]">
          <p className="text-xs font-semibold uppercase tracking-[0.26em] text-[var(--accent)]">
            Review policy
          </p>
          <p className="mt-3 leading-6">
            Every outreach draft must be checked by a human before it leaves the
            workspace. The current send button is intentionally inert.
          </p>
        </div>
      </section>

      <GenerateLeadsForm />

      <ProcessHealthPanel initialHealth={processHealth} />

      <div className="flex justify-end">
        <DatabaseRefreshControls />
      </div>

      <LeadsTable leads={leads} />
    </main>
  );
}
