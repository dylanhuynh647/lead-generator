import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type BadgeTone = "neutral" | "accent" | "success" | "warning";

const tones: Record<BadgeTone, string> = {
  neutral: "border-white/10 bg-white/[0.06] text-white/68",
  accent: "border-[rgba(245,184,0,0.28)] bg-[rgba(245,184,0,0.12)] text-[var(--accent)]",
  success: "border-emerald-300/28 bg-emerald-300/10 text-emerald-100",
  warning: "border-amber-300/28 bg-amber-300/10 text-amber-100",
};

export function Badge({
  className,
  tone = "neutral",
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }) {
  return (
    <span
      {...props}
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold",
        tones[tone],
        className,
      )}
    />
  );
}
