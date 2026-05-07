"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type ProgressOverlayProps = {
  open: boolean;
  title: string;
  progress: number;
  statusLabel: string;
  rotatingMessages: string[];
  planSteps?: string[];
};

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.trunc(value)));
}

export default function ProgressOverlay({
  open,
  title,
  progress,
  statusLabel,
  rotatingMessages,
  planSteps,
}: ProgressOverlayProps) {
  const [messageIndex, setMessageIndex] = useState(0);
  const [displayedProgress, setDisplayedProgress] = useState(0);

  const safeProgress = clampProgress(progress);
  const safeMessages = useMemo(() => {
    const filtered = rotatingMessages.map((item) => item.trim()).filter(Boolean);
    return filtered.length > 0 ? filtered : ["Processing..."];
  }, [rotatingMessages]);
  const safePlanSteps = useMemo(() => {
    const filtered = (planSteps ?? rotatingMessages).map((item) => item.trim()).filter(Boolean);
    return filtered.length > 0 ? filtered : ["Preparing workflow", "Running discovery", "Saving results"];
  }, [planSteps, rotatingMessages]);

  const safeProgressRef = useRef(safeProgress);
  const safeMessagesLengthRef = useRef(safeMessages.length);

  useEffect(() => {
    safeProgressRef.current = safeProgress;
  }, [safeProgress]);

  useEffect(() => {
    safeMessagesLengthRef.current = safeMessages.length;
  }, [safeMessages.length]);

  useEffect(() => {
    if (!open) {
      setMessageIndex(0);
      setDisplayedProgress(0);
      return;
    }

    const messageTimer = setInterval(() => {
      setMessageIndex((prev) => {
        const nextLength = safeMessagesLengthRef.current;
        if (nextLength <= 1) return 0;
        return (prev + 1) % nextLength;
      });
    }, 1300);

    return () => {
      clearInterval(messageTimer);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const progressTimer = setInterval(() => {
      setDisplayedProgress((prev) => {
        const target = safeProgressRef.current;
        if (prev === target) return prev;
        if (prev > target) return target;
        const delta = Math.max(1, Math.trunc((target - prev) / 4));
        return Math.min(target, prev + delta);
      });
    }, 120);

    return () => {
      clearInterval(progressTimer);
    };
  }, [open]);

  if (!open) {
    return null;
  }

  const activeStepIndex = Math.min(
    safePlanSteps.length - 1,
    Math.max(0, Math.floor((safeProgress / 100) * safePlanSteps.length)),
  );
  const complete = displayedProgress >= 100;

  return (
    <div className="animate-modal-backdrop fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/72 p-4 backdrop-blur-md">
      <div className="animate-modal-card relative w-full max-w-lg overflow-hidden rounded-2xl border border-white/12 bg-[rgba(4,10,24,0.96)] shadow-[0_30px_120px_rgba(0,0,0,0.62)]">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-200/70 to-transparent" />
        <div className="pointer-events-none absolute -right-20 -top-24 h-48 w-48 rounded-full bg-cyan-300/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-0 h-48 w-48 rounded-full bg-emerald-300/10 blur-3xl" />

        <div className="relative p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-cyan-300/20 bg-cyan-300/8 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-cyan-100">
                <span
                  className={`h-1.5 w-1.5 rounded-full shadow-[0_0_14px_rgba(110,231,183,0.8)] ${
                    complete ? "bg-emerald-200" : "animate-pulse bg-emerald-300"
                  }`}
                />
                {complete ? "Plan Complete" : "Agent Plan"}
              </div>
              <h3 className="mt-3 text-lg font-semibold text-white">{title}</h3>
              <p className="mt-1 text-sm leading-5 text-white/68">{statusLabel}</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-right">
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/42">Progress</p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums text-white">{displayedProgress}%</p>
            </div>
          </div>

          <div className="mt-5 rounded-xl border border-white/10 bg-slate-950/55 p-3">
            <div className="relative h-2 overflow-hidden rounded-full bg-white/8">
              <div className="absolute inset-y-0 left-0 w-24 animate-[plan-scan_1.5s_ease-in-out_infinite] bg-gradient-to-r from-transparent via-white/25 to-transparent" />
              <div
                className="relative h-full rounded-full bg-gradient-to-r from-cyan-300 via-emerald-300 to-amber-200 transition-all duration-300"
                style={{ width: `${displayedProgress}%` }}
              />
            </div>

            <div className="mt-4 space-y-2.5">
              {safePlanSteps.map((step, index) => {
                const completed = index < activeStepIndex || complete;
                const active = index === activeStepIndex && !complete;
                return (
                  <div key={`${step}-${index}`} className="flex gap-3">
                    <div className="flex w-5 flex-col items-center">
                      <span
                        className={`mt-0.5 flex h-4 w-4 items-center justify-center rounded-full border text-[9px] ${
                          completed
                            ? "border-emerald-300/70 bg-emerald-300/18 text-emerald-100"
                            : active
                              ? "border-cyan-200/80 bg-cyan-300/14 text-cyan-50 shadow-[0_0_18px_rgba(103,232,249,0.26)]"
                              : "border-white/16 bg-white/[0.03] text-white/35"
                        }`}
                      >
                        {completed ? <span className="h-1.5 w-1.5 rounded-full bg-emerald-100" /> : active ? "" : index + 1}
                        {active ? <span className="h-1.5 w-1.5 rounded-full bg-cyan-100" /> : null}
                      </span>
                      {index < safePlanSteps.length - 1 ? <span className="mt-1 h-4 w-px bg-white/10" /> : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm leading-5 ${
                          completed ? "text-white/72" : active ? "text-white" : "text-white/42"
                        }`}
                      >
                        {step}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex items-center gap-2 rounded-xl border border-white/8 bg-white/[0.035] px-3 py-2 text-xs text-white/62">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full shadow-[0_0_12px_rgba(253,224,71,0.45)] ${
                complete ? "bg-emerald-200" : "bg-amber-200"
              }`}
            />
            <span className="truncate">
              {complete ? "Done. Updating the workspace..." : safeMessages[messageIndex]}
            </span>
          </div>
        </div>
      </div>

      <style jsx>{`
        @keyframes plan-scan {
          0% {
            transform: translateX(-7rem);
          }
          100% {
            transform: translateX(30rem);
          }
        }
      `}</style>
    </div>
  );
}
