"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export interface SegmentedOption<T extends string> {
  value: T;
  label: React.ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Accessible name for the radio group. */
  ariaLabel: string;
  className?: string;
}

/**
 * SegmentedControl (§5.3) — a single-select mode switch with radio semantics.
 * Container 44px (mobile) / 36px (desktop), padding 4, radius 12; the active
 * segment gets the card surface + e1. Arrow keys move and select; roving
 * tabindex keeps one tab stop.
 */
function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
}: SegmentedControlProps<T>) {
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);

  const enabledIndexes = options
    .map((option, index) => ({ option, index }))
    .filter(({ option }) => !option.disabled);
  const activeIndex = options.findIndex((option) => option.value === value);

  function focusIndex(index: number) {
    const option = options[index];
    if (!option || option.disabled) return;
    refs.current[index]?.focus();
    if (option.value !== value) onChange(option.value);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (enabledIndexes.length === 0) return;
    const position = enabledIndexes.findIndex((entry) => entry.index === index);
    let nextPosition: number | null = null;

    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextPosition = (position + 1) % enabledIndexes.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextPosition = (position - 1 + enabledIndexes.length) % enabledIndexes.length;
    } else if (event.key === "Home") {
      nextPosition = 0;
    } else if (event.key === "End") {
      nextPosition = enabledIndexes.length - 1;
    }

    if (nextPosition === null) return;
    event.preventDefault();
    focusIndex(enabledIndexes[nextPosition].index);
  }

  const tabStop = activeIndex >= 0 && !options[activeIndex]?.disabled
    ? activeIndex
    : enabledIndexes[0]?.index ?? 0;

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex h-11 items-center gap-0.5 rounded-md bg-surface p-1 md:h-9",
        className
      )}
    >
      {options.map((option, index) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              refs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            disabled={option.disabled}
            tabIndex={index === tabStop ? 0 : -1}
            onClick={() => {
              if (!option.disabled && !checked) onChange(option.value);
            }}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "inline-flex h-full items-center justify-center whitespace-nowrap rounded-sm px-3 text-[13px] font-medium transition-colors duration-150 ease-[var(--ease-standard)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50",
              checked
                ? "bg-card text-foreground shadow-e1"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export { SegmentedControl };
