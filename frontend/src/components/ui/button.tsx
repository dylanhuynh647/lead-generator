import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type ButtonVariant = "default" | "secondary" | "ghost" | "danger";
type ButtonSize = "sm" | "md" | "icon";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

const variants: Record<ButtonVariant, string> = {
  default:
    "border-[rgba(245,184,0,0.42)] bg-[rgba(245,184,0,0.18)] text-[var(--accent)] shadow-[0_10px_28px_rgba(245,184,0,0.1)] hover:bg-[rgba(245,184,0,0.26)]",
  secondary: "border-white/12 bg-white/[0.07] text-white/86 hover:bg-white/[0.11]",
  ghost: "border-transparent bg-transparent text-white/68 hover:border-white/10 hover:bg-white/[0.07] hover:text-white",
  danger: "border-rose-300/28 bg-rose-400/10 text-rose-100 hover:bg-rose-400/16",
};

const sizes: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs",
  md: "h-10 px-4 text-sm",
  icon: "h-8 w-8 p-0",
};

export function Button({ className, variant = "default", size = "md", type = "button", ...props }: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border font-semibold transition disabled:cursor-not-allowed disabled:opacity-55",
        variants[variant],
        sizes[size],
        className,
      )}
    />
  );
}
