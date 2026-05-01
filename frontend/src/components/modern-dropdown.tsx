"use client";

import { useRef, useState, useEffect } from "react";

type DropdownOption = {
  value: string;
  label: string;
};

type ModernDropdownProps = {
  value: string;
  onChange: (value: string) => void;
  options: DropdownOption[];
  ariaLabel?: string;
};

function ChevronDownIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4 fill-current">
      <path d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.12l3.71-3.9a.75.75 0 0 1 1.08 1.04l-4.25 4.47a.75.75 0 0 1-1.08 0L5.21 8.27a.75.75 0 0 1 .02-1.06Z" />
    </svg>
  );
}

export default function ModernDropdown({
  value,
  onChange,
  options,
  ariaLabel,
}: ModernDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const selectedOption = options.find((opt) => opt.value === value);
  const displayLabel = selectedOption?.label || "Select...";

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => {
        document.removeEventListener("mousedown", handleClickOutside);
      };
    }
  }, [isOpen]);

  function handleSelect(optionValue: string) {
    onChange(optionValue);
    setIsOpen(false);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      setIsOpen(false);
    } else if (e.key === "Enter" || e.key === " ") {
      setIsOpen(!isOpen);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setIsOpen(true);
    }
  }

  return (
    <div className="relative" ref={containerRef}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        onKeyDown={handleKeyDown}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        className="group w-full appearance-none rounded-[14px] border border-white/15 bg-[linear-gradient(180deg,rgba(12,25,55,0.8),rgba(6,14,32,0.88))] px-4 py-3 pr-11 text-left text-sm font-500 text-white shadow-[0_2px_8px_rgba(0,0,0,0.32),inset_0_1px_2px_rgba(255,255,255,0.06)] transition duration-200 hover:border-white/30 hover:shadow-[0_3px_12px_rgba(0,0,0,0.4)] focus:border-[rgba(245,184,0,0.6)] focus:outline-none focus:ring-2 focus:ring-[rgba(245,184,0,0.3)] focus:shadow-[0_4px_16px_rgba(245,184,0,0.16)]"
      >
        <span className="block truncate">{displayLabel}</span>
        <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-white/50 transition duration-200 group-focus-within:text-[var(--accent)] group-focus-within:scale-110 group-hover:text-white/70">
          <ChevronDownIcon />
        </span>
      </button>

      {isOpen && (
        <div className="absolute top-full left-0 right-0 z-50 mt-2 origin-top animate-in fade-in slide-in-from-top-2 duration-150">
          <div className="overflow-hidden rounded-[14px] border border-white/20 bg-[linear-gradient(180deg,rgba(12,25,55,0.95),rgba(6,14,32,0.94))] shadow-[0_8px_32px_rgba(0,0,0,0.48),inset_0_1px_2px_rgba(255,255,255,0.08)] backdrop-blur-sm">
            <ul role="listbox" className="py-0">
              {options.map((option) => {
                const isSelected = option.value === value;
                return (
                  <li key={option.value} role="option" aria-selected={isSelected} className="m-0 p-0">
                    <button
                      type="button"
                      onClick={() => handleSelect(option.value)}
                      className={`w-full px-4 py-2.5 text-left text-sm transition duration-150 ${
                        isSelected
                          ? "bg-[rgba(245,184,0,0.16)] text-[var(--accent)]"
                          : "text-white/80 hover:bg-white/8 hover:text-white"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span>{option.label}</span>
                        {isSelected && (
                          <svg
                            aria-hidden="true"
                            viewBox="0 0 20 20"
                            className="h-4 w-4 fill-current text-[var(--accent)]"
                          >
                            <path d="M16.7 5.29a1 1 0 0 1 .01 1.42l-7.2 7.3a1 1 0 0 1-1.42 0L3.3 9.12a1 1 0 0 1 1.4-1.43l4.1 4.04 6.5-6.57a1 1 0 0 1 1.4-.01Z" />
                          </svg>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
