"use client";

import { useMemo, useState } from "react";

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

export default function LeadsTable({ leads }: { leads: Lead[] }) {
  const [selectedProducts, setSelectedProducts] = useState<string[]>([]);
  const [selectedBands, setSelectedBands] = useState<number[]>([]);

  const productOptions = useMemo(() => {
    return Array.from(new Set(leads.map((lead) => lead.productName ?? "Unassigned"))).sort((a, b) =>
      a.localeCompare(b),
    );
  }, [leads]);

  const filteredLeads = useMemo(() => {
    return leads.filter((lead) => {
      const productLabel = lead.productName ?? "Unassigned";
      const productMatch = !selectedProducts.length || selectedProducts.includes(productLabel);
      return productMatch && matchesScore(lead.score, selectedBands);
    });
  }, [leads, selectedBands, selectedProducts]);

  function toggleValue(value: string, values: string[], setValues: (next: string[]) => void) {
    setValues(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  }

  function toggleBand(value: number) {
    setSelectedBands((current) =>
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value],
    );
  }

  return (
    <section className="rounded-lg border border-zinc-800 overflow-hidden">
      <div className="border-b border-zinc-800 bg-zinc-900/50 p-4 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-zinc-300">Leads</h2>
          <span className="text-xs text-zinc-500">{filteredLeads.length} shown of {leads.length}</span>
        </div>

        <div className="space-y-3 text-xs text-zinc-400">
          <div>
            <p className="mb-2 text-zinc-500">Filter by product name</p>
            <div className="flex flex-wrap gap-2">
              {productOptions.map((product) => {
                const active = selectedProducts.includes(product);
                return (
                  <button
                    key={product}
                    type="button"
                    onClick={() => toggleValue(product, selectedProducts, setSelectedProducts)}
                    className={`rounded-full border px-3 py-1 text-xs transition ${
                      active
                        ? "border-emerald-500 bg-emerald-500/20 text-emerald-300"
                        : "border-zinc-700 bg-zinc-950 text-zinc-300 hover:bg-zinc-800"
                    }`}
                    aria-pressed={active}
                  >
                    {product}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="mb-2 text-zinc-500">Filter by lead score</p>
            <div className="flex flex-wrap gap-2">
              {scoreBands.map((band) => {
                const active = selectedBands.includes(band);
                return (
                  <button
                    key={band}
                    type="button"
                    onClick={() => toggleBand(band)}
                    className={`rounded-full border px-3 py-1 text-xs transition ${
                      active
                        ? "border-cyan-500 bg-cyan-500/20 text-cyan-300"
                        : "border-zinc-700 bg-zinc-950 text-zinc-300 hover:bg-zinc-800"
                    }`}
                    aria-pressed={active}
                  >
                    {band}+
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-md border border-zinc-800 bg-zinc-950/70 p-3 text-zinc-500">
            Status legend: pending_review means the lead is waiting for review, approved means it is ready for export, and rejected means it should stay out of the approved list.
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-zinc-800 text-zinc-500">
              <th className="p-3 font-medium">Company</th>
              <th className="p-3 font-medium">Product</th>
              <th className="p-3 font-medium">Domain</th>
              <th className="p-3 font-medium">Emails</th>
              <th className="p-3 font-medium">Contact</th>
              <th className="p-3 font-medium">Score</th>
              <th className="p-3 font-medium">AI Fit Summary</th>
              <th className="p-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {filteredLeads.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-8 text-center text-zinc-500">
                  No leads match the selected filters.
                </td>
              </tr>
            ) : (
              filteredLeads.map((lead) => (
                <tr key={lead.id} className="border-b border-zinc-800/80 hover:bg-zinc-900/40">
                  <td className="p-3 text-zinc-200">{lead.companyName}</td>
                  <td className="p-3 text-zinc-400">{lead.productName ?? "—"}</td>
                  <td className="p-3 text-zinc-400">{lead.domain ?? "—"}</td>
                  <td className="p-3 text-zinc-400 text-xs max-w-[200px] truncate">
                    {lead.emails?.length ? lead.emails.join(", ") : "—"}
                  </td>
                  <td className="p-3 text-zinc-400 text-xs max-w-[220px] truncate">
                    {lead.contactUrl ? (
                      <a
                        href={lead.contactUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-emerald-400 hover:text-emerald-300"
                      >
                        Contact page
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="p-3 text-zinc-300">{lead.score ?? "—"}</td>
                  <td className="p-3 text-zinc-400 text-xs max-w-[360px] truncate">{lead.summary ?? "—"}</td>
                  <td className="p-3">
                    <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300">
                      {lead.status}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}