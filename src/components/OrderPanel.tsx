"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  formatLots,
  formatPrice,
  formatUSD,
  getInstrument,
  lotsForRisk,
  lotsToUnits,
  marginUSD,
  notionalUSD,
  plUSD,
  takeProfitFromR,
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

// ---- risk sizing ----
type SizingMode = "lot" | "risk";
type RiskPreset = "0.5" | "1" | "2" | "custom";

const MODE_KEY = "tradeyou.sizingMode";
const PCT_KEY = "tradeyou.riskPct";
const PRESET_KEY = "tradeyou.riskPreset";
const RISK_PRESETS: { value: Exclude<RiskPreset, "custom">; pct: number }[] = [
  { value: "0.5", pct: 0.5 },
  { value: "1", pct: 1 },
  { value: "2", pct: 2 },
];
const RISK_CHIPS: RiskPreset[] = [...RISK_PRESETS.map((r) => r.value), "custom"];
const R_MULTIPLES = [1, 2, 3] as const;
const MIN_RISK_PCT = 0.01;
const MAX_RISK_PCT = 100;
const HIGH_RISK_PCT = 2;
const DEFAULT_RISK_PCT = 1;

const validRiskPct = (n: number | null): n is number => n !== null && n >= MIN_RISK_PCT && n <= MAX_RISK_PCT;
const formatPct = (n: number) => `${Number(n.toFixed(2))}%`;

function readSizing(): { mode: SizingMode; pct: number; preset: RiskPreset } {
  let mode: SizingMode = "lot";
  let pct = DEFAULT_RISK_PCT;
  let preset: RiskPreset | null = null;
  try {
    if (window.localStorage.getItem(MODE_KEY) === "risk") mode = "risk";
    const raw = window.localStorage.getItem(PCT_KEY);
    const n = raw === null ? NaN : Number(raw);
    if (Number.isFinite(n) && validRiskPct(n)) pct = n;
    const p = window.localStorage.getItem(PRESET_KEY);
    if (p === "0.5" || p === "1" || p === "2" || p === "custom") preset = p;
  } catch {
    // storage unavailable
  }
  const match = RISK_PRESETS.find((r) => r.pct === pct);
  return { mode, pct, preset: preset !== "custom" && match ? match.value : "custom" };
}

function storeSizing(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

function priceDecimals(inst: Instrument): number {
  return inst.name === "XAU_USD" ? 2 : inst.precision;
}

/** Risk % input: a single comma is a decimal separator ("1,5" = 1.5), never a thousands separator. */
function parsePct(text: string): number | null {
  const cleaned = text.replace(/\s/g, "");
  if (!cleaned || (cleaned.match(/[,.]/g) ?? []).length > 1) return null;
  const n = Number(cleaned.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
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

  // Terminal only renders on the client (after the config loads), so reading storage here is safe.
  const [initial] = useState(readSizing);
  const [mode, setMode] = useState<SizingMode>(initial.mode);
  const [riskPreset, setRiskPreset] = useState<RiskPreset>(initial.preset);
  const [customText, setCustomText] = useState(initial.preset === "custom" ? String(initial.pct) : "");
  const [side, setSide] = useState<Side>("buy");
  const [lotText, setLotText] = useState(formatLots(DEFAULT_LOT));
  // Risk % mode needs a stop loss, so it starts on (and is seeded once the first tick arrives).
  const [slOn, setSlOn] = useState(initial.mode === "risk");
  const [needSlSeed, setNeedSlSeed] = useState(initial.mode === "risk");
  const [tpOn, setTpOn] = useState(false);
  const [slText, setSlText] = useState("");
  const [tpText, setTpText] = useState("");
  const [rChoice, setRChoice] = useState<number | null>(null);
  const [stage, setStage] = useState<"edit" | "confirm" | "submitting">("edit");

  const placeRef = useRef<HTMLButtonElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const ids = useId();

  // ---- derived numbers ----
  const isRisk = mode === "risk";
  const entry = tick ? (side === "buy" ? tick.ask : tick.bid) : null;
  const spreadPts = tick ? toPoints(inst, tick.ask - tick.bid) : null;
  const closed = tick ? !tick.tradeable : false;

  if (needSlSeed && entry !== null) {
    setNeedSlSeed(false);
    setSlText(defaultLevel(inst, "sl", side, entry));
  }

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
  const slReady = sl !== null && slError === null && entry !== null;

  // ---- risk sizing ----
  const balance = account?.balance ?? null;
  const customPct = parsePct(customText);
  const riskPct = riskPreset === "custom" ? (validRiskPct(customPct) ? customPct : null) : Number(riskPreset);
  const riskPctError = riskPreset === "custom" && riskPct === null ? "Enter a risk between 0.01% and 100%" : null;
  const riskTargetUSD = riskPct !== null && balance !== null ? (balance * riskPct) / 100 : null;
  const riskLots =
    isRisk && slReady && sl !== null && entry !== null && riskTargetUSD !== null
      ? lotsForRisk(inst, entry, sl, riskTargetUSD)
      : null;
  const highRisk = isRisk && riskPct !== null && riskPct > HIGH_RISK_PCT;

  const lots = parseNumber(isRisk ? (riskLots ? formatLots(riskLots) : "") : lotText);
  const lotsValid = lots !== null && lots >= MIN_LOT - 1e-9;
  const units = lotsValid ? lotsToUnits(inst, lots) : 0;
  const signedUnits = side === "buy" ? units : -units;

  const margin = entry !== null && marginRate !== null && lotsValid ? marginUSD(inst, units, entry, marginRate) : null;
  const notional = entry !== null && lotsValid ? notionalUSD(inst, units, entry) : null;
  const free = account?.marginAvailable ?? null;
  const marginPerLot =
    entry !== null && marginRate !== null ? marginUSD(inst, inst.unitsPerLot, entry, marginRate) : null;
  const maxLots = free !== null && marginPerLot ? Math.max(0, Math.floor((free / marginPerLot) * 100) / 100) : null;
  const insufficient = margin !== null && free !== null && margin > free;
  const freeAfter = free !== null && margin !== null ? free - margin : null;

  const insufficientMsg = `Insufficient margin — reduce lot (max ${formatLots(maxLots ?? 0)})`;
  let lotError: string | null = null;
  if (isRisk) {
    if (riskLots === 0) lotError = `Stop too wide for this risk — minimum lot is ${formatLots(MIN_LOT)}`;
    else if (insufficient) lotError = insufficientMsg;
  } else if (!lotsValid) lotError = `Minimum lot is ${formatLots(MIN_LOT)}`;
  else if (insufficient) lotError = insufficientMsg;

  const slPL = sl !== null && entry !== null && lotsValid ? plUSD(inst, signedUnits, entry, sl) : null;
  const tpPL = tp !== null && entry !== null && lotsValid ? plUSD(inst, signedUnits, entry, tp) : null;
  const rr = slPL !== null && tpPL !== null && slPL < 0 && tpPL > 0 ? tpPL / Math.abs(slPL) : null;
  // What is actually at stake if the stop is hit (≤ the target in Risk % mode, because lots round down).
  const riskUSD = slPL !== null && slPL < 0 ? -slPL : null;
  const riskOfBalance = riskUSD !== null && balance ? (riskUSD / balance) * 100 : null;

  const ready = !!tick && !closed && account !== null && marginRate !== null;
  const canSubmit = ready && lotsValid && !lotError && !slError && !tpError;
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

  /** TP text at `r` times the SL distance, rounded to the instrument's price decimals. */
  const tpTextFromR = (e: number, stop: number, r: number) =>
    formatPrice(inst, Number(takeProfitFromR(e, stop, r).toFixed(priceDecimals(inst))));

  const chooseSide = (s: Side) => {
    setSide(s);
    if (!tick) return;
    const e = s === "buy" ? tick.ask : tick.bid;
    const slDefault = slOn ? defaultLevel(inst, "sl", s, e) : null;
    if (slDefault !== null) setSlText(slDefault);
    if (tpOn) {
      const stop = slDefault !== null ? parseNumber(slDefault) : null;
      if (rChoice !== null && stop !== null) setTpText(tpTextFromR(e, stop, rChoice));
      else {
        setTpText(defaultLevel(inst, "tp", s, e));
        setRChoice(null);
      }
    }
  };

  const chooseMode = (m: SizingMode) => {
    if (m === mode) return;
    setMode(m);
    storeSizing(MODE_KEY, m);
    if (m === "risk") {
      if (!slOn) {
        setSlOn(true);
        setSlText(entry !== null ? defaultLevel(inst, "sl", side, entry) : "");
        setNeedSlSeed(entry === null);
      }
    } else if (riskLots) {
      // Keep the last computed size as an editable starting point.
      setLotText(formatLots(riskLots));
    }
  };

  /** Radio-group arrow keys: move the selection (and focus) to the other mode. */
  const onModeKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const next: SizingMode = mode === "lot" ? "risk" : "lot";
    chooseMode(next);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-mode="${next}"]`)?.focus();
  };

  const choosePreset = (p: RiskPreset) => {
    setRiskPreset(p);
    storeSizing(PRESET_KEY, p);
    if (p !== "custom") {
      storeSizing(PCT_KEY, p);
      return;
    }
    // Persist the percent Custom will actually use, so a remount/reload restores the same risk.
    const v = customText ? parsePct(customText) : (riskPct ?? DEFAULT_RISK_PCT);
    if (!customText) setCustomText(String(v));
    if (validRiskPct(v)) storeSizing(PCT_KEY, String(v));
  };

  const onCustomText = (t: string) => {
    setCustomText(t);
    const n = parsePct(t);
    if (validRiskPct(n)) storeSizing(PCT_KEY, String(n));
  };

  const toggle = (kind: "sl" | "tp") => {
    if (kind === "sl" && isRisk) return; // required while sizing by risk
    const on = kind === "sl" ? !slOn : !tpOn;
    const text = on && entry !== null ? defaultLevel(inst, kind, side, entry) : "";
    setRChoice(null);
    if (kind === "sl") {
      setSlOn(on);
      setSlText(text);
    } else {
      setTpOn(on);
      setTpText(text);
    }
  };

  const onSlText = (t: string) => {
    setSlText(t);
    // Keep an R-based take profit in step with the stop.
    const stop = parseNumber(t);
    if (rChoice !== null && tpOn && entry !== null && stop !== null && stop !== entry) {
      setTpText(tpTextFromR(entry, stop, rChoice));
    }
  };

  const onTpText = (t: string) => {
    setTpText(t);
    setRChoice(null);
  };

  const applyR = (r: number) => {
    if (!slReady || sl === null || entry === null) return;
    setTpOn(true);
    setTpText(tpTextFromR(entry, sl, r));
    setRChoice(r);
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
        setTpOn(false);
        setTpText("");
        setRChoice(null);
        if (isRisk) {
          // Stay ready for the next risk-sized order: re-seed the stop from the next price.
          setSlText("");
          setNeedSlSeed(true);
        } else {
          setSlOn(false);
          setSlText("");
        }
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
            {/* Sizing mode */}
            <div
              role="radiogroup"
              aria-label="Sizing mode"
              onKeyDown={onModeKey}
              className={`flex h-8 w-full gap-0.5 p-0.5 ${FIELD}`}
            >
              {(["lot", "risk"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  data-mode={m}
                  aria-checked={mode === m}
                  tabIndex={mode === m ? 0 : -1}
                  onClick={() => chooseMode(m)}
                  className={`flex-1 rounded-md text-xs font-medium transition-colors ${
                    mode === m ? "bg-white/[0.08] text-text shadow-[0_1px_2px_rgba(0,0,0,0.3)]" : "text-muted hover:text-text"
                  }`}
                >
                  {m === "lot" ? "Lot" : "Risk %"}
                </button>
              ))}
            </div>

            {/* Risk per trade */}
            {isRisk && (
              <div className="flex flex-col gap-2">
                <div className="flex justify-between">
                  <span id={`${ids}-risk-label`} className="text-[13px] font-medium text-text">
                    Risk per trade
                  </span>
                  <span className="num text-xs text-muted">
                    {riskTargetUSD !== null && balance !== null
                      ? `≈ ${formatUSD(riskTargetUSD)} of ${formatUSD(balance)}`
                      : ""}
                  </span>
                </div>
                <div className="flex gap-1.5" role="group" aria-labelledby={`${ids}-risk-label`}>
                  {RISK_CHIPS.map((c) => (
                    <Chip
                      key={c}
                      pressed={riskPreset === c}
                      onClick={() => choosePreset(c)}
                      className={`h-8 flex-1 ${c === "custom" ? "" : "num"}`}
                    >
                      {c === "custom" ? "Custom" : `${c}%`}
                    </Chip>
                  ))}
                </div>
                {riskPreset === "custom" && (
                  <div
                    className={`flex h-10 items-center justify-between px-3 ${FIELD} ${riskPctError ? "border-sell!" : ""} focus-within:outline-2 focus-within:outline-accent`}
                  >
                    <input
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={customText}
                      onChange={(e) => onCustomText(e.target.value)}
                      aria-label="Custom risk percent"
                      aria-invalid={!!riskPctError}
                      aria-describedby={`${ids}-risk-help`}
                      className="num min-w-0 flex-1 bg-transparent text-sm font-medium text-text outline-none focus-visible:outline-none"
                    />
                    <span className="text-xs text-faint">%</span>
                  </div>
                )}
                <div id={`${ids}-risk-help`} aria-live="polite" className="empty:-mt-2">
                  {riskPctError ? (
                    <ErrorLine>{riskPctError}</ErrorLine>
                  ) : highRisk ? (
                    <p className="flex items-start gap-1.5 rounded-lg border border-practice/25 bg-practice/10 px-2.5 py-2 text-xs text-practice">
                      <CircleAlertIcon size={14} className="mt-px shrink-0" />
                      High risk — more than 2% of your balance on one trade
                    </p>
                  ) : null}
                </div>
              </div>
            )}

            {/* Lot */}
            <div className="flex flex-col gap-2">
              <div className="flex justify-between">
                <label htmlFor={`${ids}-lot`} className="text-[13px] font-medium text-text">
                  Lot
                </label>
                {insufficient && maxLots !== null ? (
                  <span className="num text-xs text-sell">max {formatLots(maxLots)}</span>
                ) : isRisk ? (
                  <span className="text-xs text-faint">Auto from risk</span>
                ) : (
                  <span className="text-xs text-faint">{spreadPts !== null ? `Spread ${spreadPts} pts` : ""}</span>
                )}
              </div>
              {isRisk ? (
                <div
                  className={`flex h-10 items-center rounded-lg border border-dashed border-white/[0.08] bg-white/[0.02] focus-within:outline-2 focus-within:outline-accent ${lotError ? "border-sell!" : ""}`}
                >
                  <input
                    id={`${ids}-lot`}
                    type="text"
                    readOnly
                    aria-readonly="true"
                    value={lotsValid ? formatLots(lots) : "—"}
                    aria-invalid={!!lotError}
                    aria-describedby={`${ids}-lot-help`}
                    className={`num h-full w-full min-w-0 cursor-default bg-transparent text-center text-sm font-medium outline-none focus-visible:outline-none ${
                      lotsValid ? "text-text" : "text-faint"
                    }`}
                  />
                </div>
              ) : (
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
              )}
              <div id={`${ids}-lot-help`}>
                {/* Only errors/hints are announced; the numeric helper changes on every tick. */}
                <div aria-live="polite">
                  {lotError ? (
                    <ErrorLine>{lotError}</ErrorLine>
                  ) : isRisk && !slReady ? (
                    <p className="text-xs text-muted">Set a stop loss to size the position</p>
                  ) : isRisk && !lotsValid ? (
                    <p className="text-xs text-muted">{riskPctError ? "Choose a valid risk to size the position" : "Waiting for account balance…"}</p>
                  ) : null}
                </div>
                {!lotError && !(isRisk && (!slReady || !lotsValid)) && (
                  <p className="text-xs text-muted">
                    = {units.toLocaleString("en-US")} {inst.unitLabel}
                    {margin !== null && <> · margin ≈ ${Math.round(margin).toLocaleString("en-US")}</>}
                    {isRisk && riskUSD !== null && <> · risk ≈ {formatUSD(riskUSD)}</>}
                  </p>
                )}
              </div>
            </div>

            <div className="h-px shrink-0 bg-border" />

            <LevelField
              id={`${ids}-sl`}
              label="Stop Loss"
              on={slOn}
              locked={isRisk}
              onToggle={() => toggle("sl")}
              text={slText}
              onText={onSlText}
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
              onText={onTpText}
              onBlur={() => normalizePrice(tpText, setTpText)}
              unit={quoteCcy}
              error={tpError}
              distance={tp !== null && entry !== null ? toPoints(inst, tp - entry) : null}
              amount={tpPL}
              extra={
                <div className="ml-auto flex gap-1" role="group" aria-label="Take profit at R multiple">
                  {R_MULTIPLES.map((r) => (
                    <Chip
                      key={r}
                      pressed={
                        slReady &&
                        sl !== null &&
                        entry !== null &&
                        tp !== null &&
                        Math.abs(tp - takeProfitFromR(entry, sl, r)) <= 0.5 * 10 ** -priceDecimals(inst)
                      }
                      disabled={!slReady}
                      onClick={() => applyR(r)}
                      className="num h-6 min-w-8 px-2"
                      title={slReady ? `Take profit at ${r}× the stop distance` : "Set a stop loss first"}
                    >
                      {r}R
                    </Chip>
                  ))}
                </div>
              }
            />

            {/* Summary */}
            <dl className="flex flex-col gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5">
              <SummaryRow label="Risk : Reward" value={rr !== null ? `1 : ${rr.toFixed(2)}` : "—"} strong />
              <SummaryRow
                label="Risk"
                value={
                  riskUSD !== null
                    ? `${formatUSD(riskUSD)}${riskOfBalance !== null ? ` (${formatPct(riskOfBalance)})` : ""}`
                    : "—"
                }
                valueClass={riskOfBalance !== null && riskOfBalance > HIGH_RISK_PCT ? "text-practice" : undefined}
              />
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
              {isRisk && riskUSD !== null && (
                <SheetRow
                  label={riskPct !== null ? `Risk (target ${formatPct(riskPct)})` : "Risk"}
                  value={`${formatUSD(riskUSD)}${riskOfBalance !== null ? ` · ${formatPct(riskOfBalance)}` : ""}`}
                  valueClass={highRisk ? "text-practice" : "text-text"}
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

function Chip({
  pressed,
  onClick,
  disabled,
  className = "",
  title,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`rounded-md border text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        pressed
          ? "border-accent bg-accent/15 text-text"
          : "border-white/[0.08] bg-white/5 text-muted enabled:hover:bg-white/[0.08] enabled:hover:text-text"
      } ${className}`}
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
  /** Switch can't be turned off (e.g. stop loss while sizing by risk). */
  locked?: boolean;
  onToggle: () => void;
  text: string;
  onText: (t: string) => void;
  onBlur: () => void;
  unit: string;
  error: string | null;
  distance: number | null;
  amount: number | null;
  /** Extra controls at the right of the header row. */
  extra?: ReactNode;
}) {
  const { id, label, on, locked, onToggle, text, onText, onBlur, unit, error, distance, amount, extra } = props;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2.5">
        <button
          id={`${id}-switch`}
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={label}
          aria-disabled={locked || undefined}
          title={locked ? `${label} is required in Risk % mode` : undefined}
          onClick={locked ? undefined : onToggle}
          className={`flex h-[18px] w-8 shrink-0 items-center rounded-full p-0.5 transition-colors ${
            on ? "justify-end bg-accent" : "justify-start bg-border"
          } ${locked ? "cursor-not-allowed opacity-60" : ""}`}
        >
          <span className={`size-3.5 rounded-full transition-colors ${on ? "bg-white" : "bg-muted"}`} />
        </button>
        <label htmlFor={on ? `${id}-price` : `${id}-switch`} className={`text-[13px] font-medium ${on ? "text-text" : "text-muted"}`}>
          {label}
        </label>
        {extra}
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
