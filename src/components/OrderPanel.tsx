"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  formatLots,
  formatPrice,
  formatUSD,
  getInstrument,
  lotsToUnits,
  marginUSD,
  notionalUSD,
  plUSD,
  toPoints,
  type Instrument,
} from "@/lib/instruments";
import type { AccountSummary, InstrumentName, OrderRequest, OrderResult, Tick } from "@/lib/types";
import { errorMessage, postJSON } from "@/hooks/api";
import { CircleAlertIcon, ClockIcon, MinusIcon, PlusIcon } from "./icons";
import { FIELD, GLASS, signed } from "./ui";

export type Side = "buy" | "sell";

export interface FillInfo {
  instrument: InstrumentName;
  side: Side;
  lots: number;
  price: number;
  expectedPrice: number | null;
  tradeId: string;
}

interface OrderPanelProps {
  instrument: InstrumentName;
  tick: Tick | undefined;
  marginRate: number | null;
  account: AccountSummary | null;
  onFilled: (info: FillInfo) => void;
  onFailed: (message: string, side: Side, lots: number) => void;
}

const MIN_LOT = 0.01;
const LOT_STEP = 0.01;
const DEFAULT_LOT = 0.1;

const round2 = (n: number) => Math.round(n * 100) / 100;

function priceDecimals(inst: Instrument): number {
  return inst.name === "XAU_USD" ? 2 : inst.precision;
}

function parseNumber(text: string): number | null {
  const cleaned = text.replace(/[,\s]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Default SL distance: 0.5% for gold, 20 pips for forex. TP defaults to twice that (1 : 2). */
function defaultDistance(inst: Instrument, price: number): number {
  if (inst.name === "XAU_USD") return price * 0.005;
  const pip = inst.name.endsWith("JPY") ? 0.01 : 0.0001;
  return pip * 20;
}

function defaultLevel(inst: Instrument, kind: "sl" | "tp", side: Side, entry: number): string {
  const d = defaultDistance(inst, entry) * (kind === "tp" ? 2 : 1);
  const dir = (kind === "tp" ? 1 : -1) * (side === "buy" ? 1 : -1);
  return formatPrice(inst, Number((entry + dir * d).toFixed(priceDecimals(inst))));
}

export function OrderPanel({ instrument, tick, marginRate, account, onFilled, onFailed }: OrderPanelProps) {
  const inst = getInstrument(instrument);
  const quoteCcy = instrument.split("_")[1];

  const [side, setSide] = useState<Side>("buy");
  const [lotText, setLotText] = useState(formatLots(DEFAULT_LOT));
  const [slOn, setSlOn] = useState(false);
  const [tpOn, setTpOn] = useState(false);
  const [slText, setSlText] = useState("");
  const [tpText, setTpText] = useState("");
  const [stage, setStage] = useState<"edit" | "confirm" | "submitting">("edit");

  const placeRef = useRef<HTMLButtonElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const ids = useId();

  // ---- derived numbers ----
  const lots = parseNumber(lotText);
  const lotsValid = lots !== null && lots >= MIN_LOT - 1e-9;
  const units = lotsValid ? lotsToUnits(inst, lots) : 0;
  const signedUnits = side === "buy" ? units : -units;
  const entry = tick ? (side === "buy" ? tick.ask : tick.bid) : null;
  const spreadPts = tick ? toPoints(inst, tick.ask - tick.bid) : null;
  const closed = tick ? !tick.tradeable : false;

  const margin = entry !== null && marginRate !== null && lotsValid ? marginUSD(inst, units, entry, marginRate) : null;
  const notional = entry !== null && lotsValid ? notionalUSD(inst, units, entry) : null;
  const free = account?.marginAvailable ?? null;
  const marginPerLot =
    entry !== null && marginRate !== null ? marginUSD(inst, inst.unitsPerLot, entry, marginRate) : null;
  const maxLots = free !== null && marginPerLot ? Math.max(0, Math.floor((free / marginPerLot) * 100) / 100) : null;
  const insufficient = margin !== null && free !== null && margin > free;
  const freeAfter = free !== null && margin !== null ? free - margin : null;

  const sl = slOn ? parseNumber(slText) : null;
  const tp = tpOn ? parseNumber(tpText) : null;

  let slError: string | null = null;
  if (slOn && tick) {
    if (sl === null) slError = "Enter a stop loss price";
    else if (side === "buy" && sl >= tick.bid) slError = "Stop loss must be below the current bid";
    else if (side === "sell" && sl <= tick.ask) slError = "Stop loss must be above the current ask";
  }
  let tpError: string | null = null;
  if (tpOn && tick) {
    if (tp === null) tpError = "Enter a take profit price";
    else if (side === "buy" && tp <= tick.ask) tpError = "Take profit must be above the current ask";
    else if (side === "sell" && tp >= tick.bid) tpError = "Take profit must be below the current bid";
  }

  const lotError = !lotsValid
    ? `Minimum lot is ${formatLots(MIN_LOT)}`
    : insufficient
      ? `Insufficient margin — reduce lot (max ${formatLots(maxLots ?? 0)})`
      : null;

  const slPL = sl !== null && entry !== null && lotsValid ? plUSD(inst, signedUnits, entry, sl) : null;
  const tpPL = tp !== null && entry !== null && lotsValid ? plUSD(inst, signedUnits, entry, tp) : null;
  const rr = slPL !== null && tpPL !== null && slPL < 0 && tpPL > 0 ? tpPL / Math.abs(slPL) : null;

  const ready = !!tick && !closed && account !== null && marginRate !== null;
  const canSubmit = ready && !lotError && !slError && !tpError;
  const sideWord = side === "buy" ? "Buy" : "Sell";
  const orderLabel = `${sideWord} ${lotsValid ? formatLots(lots) : "—"} ${inst.display}`;

  let buttonLabel = orderLabel;
  if (!tick) buttonLabel = "Waiting for prices…";
  else if (closed) buttonLabel = "Market closed";
  else if (!account || marginRate === null) buttonLabel = "Loading account…";

  // ---- focus management for the confirm sheet ----
  const prevStage = useRef(stage);
  useEffect(() => {
    if (stage === "confirm" && prevStage.current === "edit") placeRef.current?.focus();
    if (stage === "edit" && prevStage.current !== "edit") submitRef.current?.focus();
    prevStage.current = stage;
  }, [stage]);

  // If the order becomes invalid while confirming (market closed, margin gone), back out.
  if (stage === "confirm" && !canSubmit) setStage("edit");
  const showSheet = stage === "submitting" || (stage === "confirm" && canSubmit);

  // ---- handlers ----
  const setLots = (n: number) => setLotText(formatLots(Math.max(MIN_LOT, round2(n))));
  const step = (dir: 1 | -1) => setLots((lotsValid ? lots : DEFAULT_LOT) + dir * LOT_STEP);

  const chooseSide = (s: Side) => {
    setSide(s);
    if (!tick) return;
    const e = s === "buy" ? tick.ask : tick.bid;
    if (slOn) setSlText(defaultLevel(inst, "sl", s, e));
    if (tpOn) setTpText(defaultLevel(inst, "tp", s, e));
  };

  const toggle = (kind: "sl" | "tp") => {
    const on = kind === "sl" ? !slOn : !tpOn;
    const text = on && entry !== null ? defaultLevel(inst, kind, side, entry) : "";
    if (kind === "sl") {
      setSlOn(on);
      setSlText(text);
    } else {
      setTpOn(on);
      setTpText(text);
    }
  };

  const normalizePrice = (text: string, set: (t: string) => void) => {
    const n = parseNumber(text);
    if (n !== null) set(formatPrice(inst, n));
  };

  const place = async () => {
    if (!canSubmit || !lotsValid) return;
    setStage("submitting");
    const req: OrderRequest = {
      instrument,
      units: signedUnits,
      ...(sl !== null ? { stopLoss: sl } : {}),
      ...(tp !== null ? { takeProfit: tp } : {}),
    };
    try {
      const res = await postJSON<OrderResult>("/api/orders", req);
      if (res.ok) {
        onFilled({ instrument, side, lots, price: res.price, expectedPrice: entry, tradeId: res.tradeId });
        setSlOn(false);
        setTpOn(false);
        setSlText("");
        setTpText("");
      } else {
        onFailed(res.error, side, lots);
      }
    } catch (e) {
      onFailed(errorMessage(e), side, lots);
    } finally {
      setStage("edit");
    }
  };

  const onSheetKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && stage === "confirm") {
      e.stopPropagation();
      setStage("edit");
    }
  };

  return (
    <aside aria-label="New order" className={`relative flex w-[300px] shrink-0 flex-col border-l ${GLASS}`}>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5" inert={showSheet}>
        {/* Header */}
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-text">New order</h2>
          {closed ? (
            <span className="rounded-md border border-white/[0.08] bg-white/5 px-2 py-[3px] text-xs text-muted">Closed</span>
          ) : (
            <span className="text-xs text-muted">{inst.display} · Market</span>
          )}
        </div>

        {closed && (
          <div className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-2.5 text-xs text-text" role="status">
            <ClockIcon size={14} className="shrink-0 text-muted" />
            Market closed — orders resume when {inst.display} reopens
          </div>
        )}

        {/* Side buttons */}
        <div className="relative flex gap-2" role="group" aria-label="Side">
          <SideButton side="sell" active={side === "sell"} disabled={closed || !tick} price={tick ? formatPrice(inst, tick.bid) : "—"} onClick={() => chooseSide("sell")} />
          <SideButton side="buy" active={side === "buy"} disabled={closed || !tick} price={tick ? formatPrice(inst, tick.ask) : "—"} onClick={() => chooseSide("buy")} />
          <div
            className="num pointer-events-none absolute top-2 left-1/2 flex h-[22px] min-w-10 -translate-x-1/2 items-center justify-center rounded-md border border-white/[0.07] bg-[linear-gradient(180deg,rgba(0,0,0,0.2),rgba(0,0,0,0.4))] px-1.5 text-xs text-white shadow-[0_4px_16px_rgba(0,0,0,0.2)] backdrop-blur-[24px]"
            aria-label={spreadPts !== null && !closed ? `Spread ${spreadPts} points` : "Spread unavailable"}
          >
            {spreadPts !== null && !closed ? spreadPts : "—"}
          </div>
        </div>

        {!closed && (
          <>
            {/* Lot */}
            <div className="flex flex-col gap-2">
              <div className="flex justify-between">
                <label htmlFor={`${ids}-lot`} className="text-[13px] font-medium text-text">
                  Lot
                </label>
                {insufficient && maxLots !== null ? (
                  <span className="num text-xs text-sell">max {formatLots(maxLots)}</span>
                ) : (
                  <span className="text-xs text-faint">{spreadPts !== null ? `Spread ${spreadPts} pts` : ""}</span>
                )}
              </div>
              <div className={`flex h-10 items-center ${FIELD} ${lotError ? "border-sell!" : ""}`}>
                <StepButton label="Decrease lot" onClick={() => step(-1)} disabled={lotsValid && lots <= MIN_LOT + 1e-9}>
                  <MinusIcon size={16} />
                </StepButton>
                <input
                  id={`${ids}-lot`}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={lotText}
                  onChange={(e) => setLotText(e.target.value)}
                  onBlur={() => lotsValid && setLots(lots)}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                    e.preventDefault();
                    step(e.key === "ArrowUp" ? 1 : -1);
                  }}
                  aria-invalid={!!lotError}
                  aria-describedby={`${ids}-lot-help`}
                  className="num h-full min-w-0 flex-1 bg-transparent text-center text-sm font-medium text-text outline-none focus-visible:outline-none"
                />
                <StepButton label="Increase lot" onClick={() => step(1)}>
                  <PlusIcon size={16} />
                </StepButton>
              </div>
              <div id={`${ids}-lot-help`} aria-live="polite">
                {lotError ? (
                  <ErrorLine>{lotError}</ErrorLine>
                ) : (
                  <p className="text-xs text-muted">
                    = {units.toLocaleString("en-US")} {inst.unitLabel}
                    {margin !== null && <> · margin ≈ ${Math.round(margin).toLocaleString("en-US")}</>}
                  </p>
                )}
              </div>
            </div>

            <div className="h-px shrink-0 bg-border" />

            <LevelField
              id={`${ids}-sl`}
              label="Stop Loss"
              on={slOn}
              onToggle={() => toggle("sl")}
              text={slText}
              onText={setSlText}
              onBlur={() => normalizePrice(slText, setSlText)}
              unit={quoteCcy}
              error={slError}
              distance={sl !== null && entry !== null ? toPoints(inst, sl - entry) : null}
              amount={slPL}
            />
            <LevelField
              id={`${ids}-tp`}
              label="Take Profit"
              on={tpOn}
              onToggle={() => toggle("tp")}
              text={tpText}
              onText={setTpText}
              onBlur={() => normalizePrice(tpText, setTpText)}
              unit={quoteCcy}
              error={tpError}
              distance={tp !== null && entry !== null ? toPoints(inst, tp - entry) : null}
              amount={tpPL}
            />

            {/* Summary */}
            <dl className="flex flex-col gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5">
              <SummaryRow label="Risk : Reward" value={rr !== null ? `1 : ${rr.toFixed(2)}` : "—"} strong />
              <SummaryRow label="Position value" value={notional !== null ? formatUSD(notional) : "—"} />
              <SummaryRow label="Required margin" value={margin !== null ? formatUSD(margin) : "—"} />
              <SummaryRow
                label="Free margin after"
                value={freeAfter !== null ? formatUSD(freeAfter) : "—"}
                valueClass={freeAfter !== null && freeAfter < 0 ? "text-sell" : undefined}
              />
            </dl>
          </>
        )}

        <div className="flex-1" />

        {/* Submit */}
        <div className="flex flex-col items-center gap-2.5">
          <button
            ref={submitRef}
            type="button"
            disabled={!canSubmit}
            onClick={() => setStage("confirm")}
            className={`h-12 w-full rounded-lg text-sm font-semibold transition-[filter] ${
              canSubmit
                ? `${side === "buy" ? "bg-buy" : "bg-sell"} text-white hover:brightness-110`
                : "cursor-not-allowed border border-white/[0.08] bg-white/5 text-faint"
            }`}
          >
            {buttonLabel}
          </button>
          <p className="text-xs text-faint">Practice account · no real money</p>
        </div>
      </div>

      {/* Confirm sheet */}
      {showSheet && (
        <div className="absolute inset-0 z-10 flex flex-col justify-end" onKeyDown={onSheetKey}>
          <div className="absolute inset-0 bg-[#0e1014b3]" onClick={() => stage === "confirm" && setStage("edit")} aria-hidden="true" />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${ids}-confirm-title`}
            className="relative m-2 flex flex-col gap-3.5 rounded-[10px] border border-white/10 bg-[#111214f0] p-4 shadow-[0_8px_32px_rgba(0,0,0,0.45)] backdrop-blur-[24px]"
          >
            <div className="flex flex-col gap-1">
              <p className="text-xs text-muted">Confirm order</p>
              <h3 id={`${ids}-confirm-title`} className="text-sm font-semibold text-text">
                {orderLabel} @ market
              </h3>
            </div>
            <dl className="flex flex-col gap-2">
              <SheetRow label="Est. price" value={entry !== null ? formatPrice(inst, entry) : "—"} />
              {sl !== null && (
                <SheetRow
                  label="Stop Loss"
                  value={`${formatPrice(inst, sl)}${slPL !== null ? ` · ${formatUSD(slPL, { sign: true })}` : ""}`}
                  valueClass="text-sell"
                />
              )}
              {tp !== null && (
                <SheetRow
                  label="Take Profit"
                  value={`${formatPrice(inst, tp)}${tpPL !== null ? ` · ${formatUSD(tpPL, { sign: true })}` : ""}`}
                  valueClass="text-buy"
                />
              )}
              <SheetRow label="Margin" value={margin !== null ? `≈ ${formatUSD(margin)}` : "—"} />
              <SheetRow label="Free margin after" value={freeAfter !== null ? formatUSD(freeAfter) : "—"} />
            </dl>
            <p className="text-xs text-faint">The fill price may move slightly when the order executes.</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setStage("edit")}
                disabled={stage === "submitting"}
                className="h-10 flex-1 rounded-lg border border-border text-sm font-medium text-text hover:bg-white/5 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                ref={placeRef}
                type="button"
                onClick={place}
                disabled={stage === "submitting"}
                className={`h-10 flex-1 rounded-lg text-sm font-semibold text-white hover:brightness-110 disabled:opacity-70 ${
                  side === "buy" ? "bg-buy" : "bg-sell"
                }`}
              >
                {stage === "submitting" ? "Placing…" : "Place order"}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

function SideButton({
  side,
  active,
  disabled,
  price,
  onClick,
}: {
  side: Side;
  active: boolean;
  disabled: boolean;
  price: string;
  onClick: () => void;
}) {
  const isBuy = side === "buy";
  const solid = active && !disabled;
  const tone = disabled
    ? "border-white/[0.08] bg-white/5 text-faint"
    : solid
      ? isBuy
        ? "border-buy bg-buy text-white"
        : "border-sell bg-sell text-white"
      : "border-white/[0.08] bg-white/5 text-text hover:bg-white/[0.08]";
  const labelTone = disabled ? "text-faint" : solid ? "text-white" : isBuy ? "text-buy" : "text-sell";
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-[72px] min-w-0 flex-1 flex-col justify-center gap-1 rounded-lg border px-3 transition-colors disabled:cursor-not-allowed ${
        isBuy ? "items-end" : "items-start"
      } ${tone}`}
    >
      <span className={`text-xs font-semibold ${labelTone}`}>{isBuy ? "Buy" : "Sell"}</span>
      <span className="num text-xl leading-[26px] font-medium">{price}</span>
    </button>
  );
}

function StepButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex size-10 shrink-0 items-center justify-center rounded-lg text-muted hover:text-text disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-sell">
      <CircleAlertIcon size={14} className="shrink-0" />
      {children}
    </p>
  );
}

function LevelField(props: {
  id: string;
  label: string;
  on: boolean;
  onToggle: () => void;
  text: string;
  onText: (t: string) => void;
  onBlur: () => void;
  unit: string;
  error: string | null;
  distance: number | null;
  amount: number | null;
}) {
  const { id, label, on, onToggle, text, onText, onBlur, unit, error, distance, amount } = props;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2.5">
        <button
          id={`${id}-switch`}
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={label}
          onClick={onToggle}
          className={`flex h-[18px] w-8 shrink-0 items-center rounded-full p-0.5 transition-colors ${
            on ? "justify-end bg-accent" : "justify-start bg-border"
          }`}
        >
          <span className={`size-3.5 rounded-full transition-colors ${on ? "bg-white" : "bg-muted"}`} />
        </button>
        <label htmlFor={on ? `${id}-price` : `${id}-switch`} className={`text-[13px] font-medium ${on ? "text-text" : "text-muted"}`}>
          {label}
        </label>
      </div>
      {on && (
        <>
          <div className={`flex h-10 items-center justify-between px-3 ${FIELD} ${error ? "border-sell!" : ""} focus-within:outline-2 focus-within:outline-accent`}>
            <input
              id={`${id}-price`}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={text}
              onChange={(e) => onText(e.target.value)}
              onBlur={onBlur}
              aria-invalid={!!error}
              aria-describedby={`${id}-help`}
              className="num min-w-0 flex-1 bg-transparent text-sm font-medium text-text outline-none focus-visible:outline-none"
            />
            <span className="text-xs text-faint">{unit}</span>
          </div>
          <div id={`${id}-help`} aria-live="polite">
            {error ? (
              <ErrorLine>{error}</ErrorLine>
            ) : (
              <div className="num flex justify-between text-xs">
                <span className="text-muted">{distance !== null ? `${signed(distance)} pts` : "—"}</span>
                <span className={`font-semibold ${amount !== null && amount < 0 ? "text-sell" : "text-buy"}`}>
                  {amount !== null ? formatUSD(amount, { sign: true }) : ""}
                </span>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function SummaryRow({
  label,
  value,
  strong,
  valueClass,
}: {
  label: string;
  value: string;
  strong?: boolean;
  valueClass?: string;
}) {
  return (
    <div className="flex justify-between text-xs">
      <dt className="text-muted">{label}</dt>
      <dd className={`num ${valueClass ?? (strong ? "font-semibold text-text" : "text-muted")}`}>{value}</dd>
    </div>
  );
}

function SheetRow({ label, value, valueClass = "text-text" }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex justify-between text-xs">
      <dt className="text-muted">{label}</dt>
      <dd className={`num ${valueClass}`}>{value}</dd>
    </div>
  );
}
