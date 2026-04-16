"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiPost } from "@/lib/api";

export default function DatabaseRefreshControls() {
  const router = useRouter();
  const [refreshingView, setRefreshingView] = useState(false);
  const [clearingDb, setClearingDb] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function onRefreshView() {
    setRefreshingView(true);
    setMessage(null);
    try {
      router.refresh();
      setMessage("View refreshed from database.");
    } finally {
      setRefreshingView(false);
    }
  }

  async function onClearDatabase() {
    const ok = window.confirm("This will delete all rows from the database. Continue?");
    if (!ok) return;

    setClearingDb(true);
    setMessage(null);
    try {
      await apiPost<{ cleared: boolean }>("/admin/clear-database", {});
      router.refresh();
      setMessage("Database rows deleted.");
    } catch (err) {
      const text = err instanceof Error ? err.message : "Failed to clear database.";
      setMessage(text);
    } finally {
      setClearingDb(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void onRefreshView()}
          disabled={refreshingView || clearingDb}
          className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white/78 transition hover:border-white/20 hover:bg-white/8 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {refreshingView ? "Refreshing..." : "Refresh DB view"}
        </button>
        <button
          type="button"
          onClick={() => void onClearDatabase()}
          disabled={refreshingView || clearingDb}
          className="rounded-full border border-[rgba(245,184,0,0.35)] bg-[rgba(245,184,0,0.12)] px-3 py-1.5 text-xs font-medium text-[var(--accent)] transition hover:bg-[rgba(245,184,0,0.2)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {clearingDb ? "Deleting..." : "Clear database"}
        </button>
      </div>
      {message ? <p className="text-xs text-white/55">{message}</p> : null}
    </div>
  );
}
