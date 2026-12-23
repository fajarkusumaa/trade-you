"use client";

import { useState } from "react";
import type { Tick, Trade } from "@/lib/types";
import { formatLots, formatUSD, plUSD, type Instrument } from "@/lib/instruments";

export type Side = "buy" | "sell";

export interface BulkEdit {
  side: Side;
  sl: number | null;
  tp: number | null;
}

const decimalsOf = (inst: Instrument) => (inst.name === "XAU_USD" ? 2 : inst.precision);
const roundTo = (inst: Instrument, p: number) => Number(p.toFixed(decimalsOf(inst)));

export const sideOf = (t: Trade): Side => (t.units > 0 ? "buy" : "sell");

/** Total P/L (USD) of the group if price reaches `level`. */
export function groupPLAt(inst: Instrument, group: Trade[], level: number): number {
  return group.reduce((sum, t) => sum + plUSD(inst, t.units, t.price, level), 0);
}

/** Start values: the group's shared SL/TP if they all have the same one, else a default distance from price. */
export function initialEdit(inst: Instrument, trades: Trade[], side: Side, tick: Tick | null): BulkEdit {
  const group = trades.filter((t) => sideOf(t) === side);
  const exit = tick ? (side === "buy" ? tick.bid : tick.ask) : (group[0]?.price ?? 0);
  const shared = (key: "stopLoss" | "takeProfit") => {
    const values = new Set(group.map((t) => t[key]));
    const [v] = values;
    return values.size === 1 && v !== undefined ? v : null;
  };
  const dist = exit * 0.003;
  const dir = side === "buy" ? 1 : -1;
  return {
    side,
    sl: shared("stopLoss") ?? roundTo(inst, exit - dir * dist),
    tp: shared("takeProfit") ?? roundTo(inst, exit + dir * 2 * dist),
  };
}

/** Why the levels cannot be applied right now (wrong side of the current price), or null. */
export function validate(edit: BulkEdit, tick: Tick | null): string | null {
  if (!tick) return null;
  const buy = edit.side === "buy";
  const exit = buy ? tick.bid : tick.ask;
  if (edit.sl !== null && (buy ? edit.sl >= exit : edit.sl <= exit)) {
    return `Stop loss must be ${buy ? "below" : "above"} the current price for ${buy ? "buy" : "sell"} positions`;
  }
  if (edit.tp !== null && (buy ? edit.tp <= exit : edit.tp >= exit)) {
    return `Take profit must be ${buy ? "above" : "below"} the current price for ${buy ? "buy" : "sell"} positions`;
  }
  return null;
}

interface Props {
  inst: Instrument;
  trades: Trade[]; // open trades of this instrument
  tick: Tick | null;
  edit: BulkEdit;
  onChange: (edit: BulkEdit) => void;
  onCancel: () => void;
  onApply: () => void;
  busy: boolean;
}

export function BulkSltpBar({ inst, trades, tick, edit, onChange, onCancel, onApply, busy }: Props) {
  const group = trades.filter((t) => sideOf(t) === edit.side);
  const sides = new Set(trades.map(sideOf));
  const lots = group.reduce((s, t) => s + Math.abs(t.units), 0) / inst.unitsPerLot;
  const error = validate(edit, tick);
  const fresh = (side: Side) => initialEdit(inst, trades, side, tick);

  return (
    <div
      className="pointer-events-auto flex flex-col gap-2.5 rounded-panel border border-border bg-surface/95 p-3 shadow-[0_8px_24px_rgba(0,0,0,0.4)] backdrop-blur"
      role="dialog"
      aria-label="Set SL/TP for all positions"
    >
      <div className="flex items-center gap-3">
        <span className="text-[13px] font-medium text-text">
          SL/TP for {group.length} {edit.side === "buy" ? "buy" : "sell"} position{group.length === 1 ? "" : "s"}
        </span>
        <span className="num text-xs text-muted">
          {inst.display} · {formatLots(lots)} lots
        </span>
        {sides.size > 1 && (
          <div className="ml-auto flex rounded-control bg-surface-2 p-0.5" role="group" aria-label="Which positions">
            {(["buy", "sell"] as const).map((side) => (
              <button
                key={side}
                type="button"
                aria-pressed={edit.side === side}
                onClick={() => edit.side !== side && onChange(fresh(side))}
                className={`h-6 rounded px-2.5 text-xs font-medium ${
                  edit.side === side ? (side === "buy" ? "bg-buy text-white" : "bg-sell text-white") : "text-muted hover:text-text"
                }`}
              >
                {side === "buy" ? "Buy" : "Sell"}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-end gap-3">
        <LevelField
          label="Stop loss"
          tone="text-sell"
          inst={inst}
          value={edit.sl}
          pl={edit.sl === null ? null : groupPLAt(inst, group, edit.sl)}
          onChange={(sl) => onChange({ ...edit, sl })}
          onAdd={() => onChange({ ...edit, sl: fresh(edit.side).sl })}
        />
        <LevelField
          label="Take profit"
          tone="text-buy"
          inst={inst}
          value={edit.tp}
          pl={edit.tp === null ? null : groupPLAt(inst, group, edit.tp)}
          onChange={(tp) => onChange({ ...edit, tp })}
          onAdd={() => onChange({ ...edit, tp: fresh(edit.side).tp })}
        />
        <div className="ml-auto flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-8 rounded-control bg-surface-2 px-3 text-[13px] font-medium text-text hover:bg-border"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onApply}
            disabled={busy || error !== null || group.length === 0}
            className="h-8 rounded-control bg-accent px-3 text-[13px] font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Applying…" : `Apply to ${group.length}`}
          </button>
        </div>
      </div>

      <p className={`text-xs ${error ? "text-sell" : "text-faint"}`} role={error ? "alert" : undefined}>
        {error ?? "Drag the SL and TP lines on the chart, or type a price. Removing a level removes it from every position."}
      </p>
    </div>
  );
}

function LevelField({
  label,
  tone,
  inst,
  value,
  pl,
  onChange,
  onAdd,
}: {
  label: string;
  tone: string;
  inst: Instrument;
  value: number | null;
  pl: number | null;
  onChange: (v: number | null) => void;
  onAdd: () => void;
}) {
  const decimals = decimalsOf(inst);
  const formatted = value === null ? "" : value.toFixed(decimals);
  // While typing, show the raw text; otherwise follow the value (which changes when the line is dragged).
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-1">
      <span className={`text-xs font-medium ${tone}`}>{label}</span>
      {value === null ? (
        <button
          type="button"
          onClick={onAdd}
          className="h-8 w-[168px] rounded-control border border-dashed border-border text-xs text-muted hover:text-text"
        >
          None · add {label.toLowerCase()}
        </button>
      ) : (
        <div className="flex h-8 w-[168px] items-center gap-1 rounded-control border border-white/[0.08] bg-white/5 pl-2">
          <input
            type="text"
            inputMode="decimal"
            aria-label={`${label} price`}
            value={draft ?? formatted}
            onFocus={() => setDraft(formatted)}
            onBlur={() => setDraft(null)}
            onChange={(e) => {
              setDraft(e.target.value);
              const v = Number(e.target.value);
              if (e.target.value.trim() && Number.isFinite(v) && v > 0) onChange(Number(v.toFixed(decimals)));
            }}
            className="num w-[76px] min-w-0 bg-transparent text-[13px] text-text outline-none"
          />
          <span className={`num flex-1 truncate text-right text-xs ${pl === null ? "text-faint" : pl >= 0 ? "text-buy" : "text-sell"}`}>
            {pl === null ? "" : formatUSD(pl, { sign: true })}
          </span>
          <button
            type="button"
            onClick={() => onChange(null)}
            aria-label={`Remove ${label.toLowerCase()}`}
            title={`Remove ${label.toLowerCase()}`}
            className="flex size-7 shrink-0 items-center justify-center text-muted hover:text-text"
          >
            ×
          </button>
        </div>
      )}
    </div>
  );
}
