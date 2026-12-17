"use client";

import type { Granularity } from "@/lib/types";
import { TIMEFRAMES } from "./model";

interface Props {
  value: Granularity;
  onChange: (g: Granularity) => void;
}

const LABELS: Record<Granularity, string> = {
  M1: "1 minute",
  M5: "5 minutes",
  M15: "15 minutes",
  H1: "1 hour",
  H4: "4 hours",
  D: "1 day",
};

export default function TimeframeControl({ value, onChange }: Props) {
  return (
    <div role="group" aria-label="Timeframe" className="flex gap-0.5 rounded-control bg-white/5 p-[3px]">
      {TIMEFRAMES.map((g) => {
        const active = g === value;
        return (
          <button
            key={g}
            type="button"
            aria-pressed={active}
            aria-label={LABELS[g]}
            title={LABELS[g]}
            onClick={() => onChange(g)}
            className={`h-7 w-10 rounded-md text-[13px] transition-colors ${
              active
                ? "border border-accent/40 bg-accent/15 font-semibold text-accent"
                : "border border-transparent font-medium text-muted hover:bg-white/5 hover:text-text"
            }`}
          >
            {g}
          </button>
        );
      })}
    </div>
  );
}
