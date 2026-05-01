import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";

type FieldShellProps = {
  label: string;
  required?: boolean;
  error?: string | null;
  children: ReactNode;
  className?: string;
};

export function FieldShell({ label, required, error, children, className = "" }: FieldShellProps) {
  return (
    <label
      className={`group block rounded-2xl border border-white/10 bg-[linear-gradient(180deg,rgba(255,255,255,0.07),rgba(255,255,255,0.035))] p-4 text-xs text-white/72 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition focus-within:border-[rgba(245,184,0,0.42)] focus-within:bg-white/[0.075] ${className}`}
    >
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-white/48">
        {label}
        {required ? <span className="text-[var(--accent)]">*</span> : null}
      </span>
      {children}
      {error ? <span className="mt-2 block text-[11px] leading-4 text-rose-300">{error}</span> : null}
    </label>
  );
}

type ModernInputProps = InputHTMLAttributes<HTMLInputElement> & {
  invalid?: boolean;
};

export function ModernInput({ className = "", invalid, ...props }: ModernInputProps) {
  return (
    <input
      {...props}
      aria-invalid={invalid || undefined}
      className={`mt-2 w-full rounded-xl border px-3 py-2 text-sm text-white shadow-[0_1px_0_rgba(255,255,255,0.04),inset_0_1px_2px_rgba(0,0,0,0.26)] outline-none transition placeholder:text-white/32 focus:ring-2 disabled:cursor-not-allowed disabled:opacity-60 ${
        invalid
          ? "border-rose-300/45 bg-rose-950/20 focus:border-rose-300/65 focus:ring-rose-300/16"
          : "border-white/12 bg-[linear-gradient(180deg,rgba(5,12,28,0.78),rgba(3,8,22,0.92))] focus:border-[rgba(245,184,0,0.58)] focus:ring-[rgba(245,184,0,0.18)]"
      } ${className}`}
    />
  );
}

type ModernTextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  invalid?: boolean;
};

export function ModernTextarea({ className = "", invalid, ...props }: ModernTextareaProps) {
  return (
    <textarea
      {...props}
      aria-invalid={invalid || undefined}
      className={`mt-2 w-full rounded-xl border px-3 py-2 text-sm leading-6 text-white shadow-[0_1px_0_rgba(255,255,255,0.04),inset_0_1px_2px_rgba(0,0,0,0.26)] outline-none transition placeholder:text-white/32 focus:ring-2 disabled:cursor-not-allowed disabled:opacity-60 ${
        invalid
          ? "border-rose-300/45 bg-rose-950/20 focus:border-rose-300/65 focus:ring-rose-300/16"
          : "border-white/12 bg-[linear-gradient(180deg,rgba(5,12,28,0.78),rgba(3,8,22,0.92))] focus:border-[rgba(245,184,0,0.58)] focus:ring-[rgba(245,184,0,0.18)]"
      } ${className}`}
    />
  );
}
