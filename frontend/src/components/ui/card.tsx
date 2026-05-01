import type { ElementType, HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type CardProps = HTMLAttributes<HTMLElement> & {
  as?: ElementType;
};

export function Card({ as: Component = "div", className, ...props }: CardProps) {
  return (
    <Component
      {...props}
      className={cn(
        "rounded-lg border border-white/10 bg-[linear-gradient(180deg,rgba(255,255,255,0.075),rgba(255,255,255,0.035))] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]",
        className,
      )}
    />
  );
}
