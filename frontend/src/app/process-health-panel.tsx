"use client";

import { useEffect, useMemo, useState } from "react";
import { apiGet } from "@/lib/api";

export type ProcessHealth = {
  status: string;
  timestamp: string;
  ai: {
    providerConfigured: boolean;
    redisCacheEnabled: boolean;
    model: string;
    backupModel: string;
    request: {
      timeoutMs: number;
      minIntervalMs: number;
      retryMaxAttempts: number;
    };
    cache: {
      ttlMs: number;
      memoryEntries: number;
    };
    counters: {
      cacheHitMemory: number;
      cacheHitRedis: number;
      cacheMiss: number;
      retriesAttempted: number;
      retriesSucceeded: number;
      requestsSucceeded: number;
      requestsFailed: number;
    };
    lane: {
      nextRequestInMs: number;
    };
  };
};

const POLL_MS = 2500;

export default function ProcessHealthPanel({ initialHealth }: { initialHealth: ProcessHealth | null }) {
  const [health, setHealth] = useState<ProcessHealth | null>(initialHealth);
  const [available, setAvailable] = useState<boolean>(!!initialHealth);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      try {
        const next = await apiGet<ProcessHealth>("/health/process");
        if (cancelled) return;
        setHealth(next);
        setAvailable(true);
      } catch {
        if (cancelled) return;
        setAvailable(false);
      }
    }

    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void refresh();
    }, POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const lastUpdated = useMemo(() => {
    if (!mounted) return "--";
    if (!health?.timestamp) return "n/a";
    const d = new Date(health.timestamp);
    if (Number.isNaN(d.getTime())) return "n/a";
    return d.toLocaleTimeString();
  }, [health?.timestamp, mounted]);

  return (
    <section className="rounded-3xl border border-white/10 bg-[rgba(8,18,41,0.84)] p-5 shadow-[0_16px_50px_rgba(3,8,20,0.24)] sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-[0.26em] text-[var(--accent)]">
          Temporary process health
        </p>
        <p className="text-[11px] text-white/55">Live update every {POLL_MS / 1000}s · Last: {lastUpdated}</p>
      </div>

      {available && health ? (
        <div className="mt-3 grid gap-3 text-sm text-white/78 md:grid-cols-4">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
            <p className="text-xs text-white/50">Provider</p>
            <p className="mt-1 text-white">{health.ai.providerConfigured ? "configured" : "missing"}</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
            <p className="text-xs text-white/50">Redis cache</p>
            <p className="mt-1 text-white">{health.ai.redisCacheEnabled ? "enabled" : "disabled"}</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
            <p className="text-xs text-white/50">Spacing</p>
            <p className="mt-1 text-white">{health.ai.request.minIntervalMs}ms</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
            <p className="text-xs text-white/50">Lane wait</p>
            <p className="mt-1 text-white">{health.ai.lane.nextRequestInMs}ms</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
            <p className="text-xs text-white/50">Cache hits</p>
            <p className="mt-1 text-white">{health.ai.counters.cacheHitMemory + health.ai.counters.cacheHitRedis}</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
            <p className="text-xs text-white/50">Cache misses</p>
            <p className="mt-1 text-white">{health.ai.counters.cacheMiss}</p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
            <p className="text-xs text-white/50">Retries</p>
            <p className="mt-1 text-white">
              {health.ai.counters.retriesSucceeded}/{health.ai.counters.retriesAttempted}
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
            <p className="text-xs text-white/50">Request success/fail</p>
            <p className="mt-1 text-white">
              {health.ai.counters.requestsSucceeded}/{health.ai.counters.requestsFailed}
            </p>
          </div>
        </div>
      ) : (
        <p className="mt-3 text-sm text-rose-300">Process health is unavailable right now.</p>
      )}
    </section>
  );
}
