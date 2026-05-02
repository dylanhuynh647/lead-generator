"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type ProgressOverlayProps = {
  open: boolean;
  title: string;
  progress: number;
  statusLabel: string;
  rotatingMessages: string[];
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
}: ProgressOverlayProps) {
  const [messageIndex, setMessageIndex] = useState(0);
  const [displayedProgress, setDisplayedProgress] = useState(0);

  const safeProgress = clampProgress(progress);
  const safeMessages = useMemo(() => {
    const filtered = rotatingMessages.map((item) => item.trim()).filter(Boolean);
    return filtered.length > 0 ? filtered : ["Processing..."];
  }, [rotatingMessages]);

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

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-3xl border border-white/15 bg-[rgba(7,14,31,0.96)] p-5 shadow-[0_30px_120px_rgba(0,0,0,0.58)]">
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[var(--accent)]">Processing</p>
        <h3 className="mt-2 text-lg font-semibold text-white">{title}</h3>
        <p className="mt-1 text-sm text-white/75">{statusLabel}</p>

        <div className="mt-4 rounded-full border border-white/10 bg-slate-950/70 p-1">
          <div className="relative h-2 overflow-hidden rounded-full bg-white/10">
            <div className="absolute inset-0 animate-pulse bg-gradient-to-r from-cyan-300/15 via-emerald-300/10 to-amber-300/15" />
            <div
              className="relative h-2 rounded-full bg-gradient-to-r from-cyan-300 via-emerald-300 to-amber-300 transition-all duration-300"
              style={{ width: `${displayedProgress}%` }}
            />
          </div>
        </div>

        <div className="mt-3 flex items-center justify-between text-xs text-white/65">
          <span>{safeMessages[messageIndex]}</span>
          <span>{displayedProgress}%</span>
        </div>
      </div>
    </div>
  );
}
