import { apiGet, apiUrl } from "@/lib/api";
import DatabaseRefreshControls from "./database-refresh-controls";
import GenerateLeadsForm from "./generate-leads-form";
import LeadsTable from "./leads-table";

type Health = { status: string };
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

async function loadHealth(): Promise<Health | null> {
  try {
    return await apiGet<Health>("/health");
  } catch {
    return null;
  }
}

export default async function Home() {
  const [health, leads] = await Promise.all([loadHealth(), loadLeads()]);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="border-b border-zinc-800 px-6 py-4">
        <h1 className="text-xl font-semibold tracking-tight">
          Lead collection
        </h1>
        <p className="text-sm text-zinc-400 mt-1">
          Phase 1 — UI talks to Nest only; secrets stay on the server.
        </p>
      </header>

      <main className="p-6 max-w-5xl mx-auto space-y-8">
        <GenerateLeadsForm />

        <section className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-4">
          <h2 className="text-sm font-medium text-zinc-300">API</h2>
          <p className="text-xs text-zinc-500 mt-1 font-mono break-all">
            {apiUrl("/health")}
          </p>
          <p className="mt-2 text-sm">
            {health ? (
              <span className="text-emerald-400">Backend: {health.status}</span>
            ) : (
              <span className="text-amber-400">
                Backend unreachable — start Postgres, Redis, and the API (e.g.{" "}
                <code className="text-zinc-300">docker compose up</code>).
              </span>
            )}
          </p>
        </section>

        <div className="flex justify-end">
          <DatabaseRefreshControls />
        </div>

        <LeadsTable leads={leads} />
      </main>
    </div>
  );
}
