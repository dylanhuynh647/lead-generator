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
          className="rounded-md border border-zinc-700 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {refreshingView ? "Refreshing..." : "Refresh DB view"}
        </button>
        <button
          type="button"
          onClick={() => void onClearDatabase()}
          disabled={refreshingView || clearingDb}
          className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {clearingDb ? "Deleting..." : "Clear database"}
        </button>
      </div>
      {message ? <p className="text-xs text-zinc-500">{message}</p> : null}
    </div>
  );
}
