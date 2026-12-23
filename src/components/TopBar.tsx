"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { AccountSummary, ConfigStatus } from "@/lib/types";
import { formatUSD } from "@/lib/instruments";
import type { ConnectionStatus } from "@/hooks/usePrices";
import { LogoMark, PracticeBadge } from "./Logo";
import { SettingsIcon } from "./icons";
import { GLASS, plColor } from "./ui";

interface TopBarProps {
  config: ConfigStatus;
  account: AccountSummary | null;
  /** Live total unrealized P/L of open trades (falls back to the API value). */
  totalPL: number | null;
  status: ConnectionStatus;
  /** Panel show/hide toggles, rendered just before the settings button. */
  layoutControls?: ReactNode;
}

export function TopBar({ config, account, totalPL, status, layoutControls }: TopBarProps) {
  const pl = totalPL ?? account?.unrealizedPL ?? null;
  const equity = account ? (totalPL !== null ? account.balance + totalPL : account.nav) : null;
  const dash = "—";

  return (
    <header className={`relative z-20 flex h-14 shrink-0 items-center gap-6 border-b px-6 ${GLASS}`}>
      <div className="flex items-center gap-2.5">
        <LogoMark />
        <span className="sr-only">Trade You</span>
        <PracticeBadge />
        {config.mock && (
          <span className="rounded bg-accent/[0.14] px-2 py-[3px] text-[11px] leading-[13px] font-semibold tracking-[0.6px] text-accent">
            MOCK
          </span>
        )}
      </div>

      <div className="h-6 w-px bg-border" aria-hidden="true" />

      <dl className="flex min-w-0 items-center gap-4 min-[1400px]:gap-7">
        <Stat label="Balance" value={account ? formatUSD(account.balance) : dash} />
        <Stat label="Equity" value={equity !== null ? formatUSD(equity) : dash} />
        <Stat label="Margin" value={account ? formatUSD(account.marginUsed) : dash} />
        <Stat label="Free Margin" value={account ? formatUSD(account.marginAvailable) : dash} />
        <Stat
          label="P/L"
          value={pl !== null ? formatUSD(pl, { sign: true }) : dash}
          valueClass={pl !== null ? plColor(pl) : undefined}
        />
      </dl>

      <div className="flex-1" />

      <ConnectionPill status={status} brokerLabel={config.broker === "mt5" ? "MT5" : "OANDA"} />
      {layoutControls}
      <SettingsMenu config={config} />
    </header>
  );
}

function Stat({ label, value, valueClass = "text-text" }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex items-center gap-2 whitespace-nowrap">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`num text-[13px] font-medium ${valueClass}`}>{value}</dd>
    </div>
  );
}

function ConnectionPill({ status, brokerLabel }: { status: ConnectionStatus; brokerLabel: string }) {
  const map = {
    live: { dot: "bg-buy", label: `Connected to ${brokerLabel}` },
    connecting: { dot: "bg-practice animate-pulse", label: "Reconnecting…" },
    down: { dot: "bg-sell", label: "Connection lost · retrying" },
  } as const;
  const { dot, label } = map[status];
  return (
    <div
      className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-1.5 whitespace-nowrap"
      role="status"
      aria-live="polite"
    >
      <span className={`size-2 rounded-full ${dot}`} aria-hidden="true" />
      <span className="text-xs text-muted">{label}</span>
    </div>
  );
}

function SettingsMenu({ config }: { config: ConfigStatus }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        aria-label="Settings"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
        className="flex size-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-white/5 hover:text-text"
      >
        <SettingsIcon size={18} />
      </button>
      {open && (
        <div
          id={menuId}
          className="absolute top-10 right-0 w-60 rounded-xl border border-white/10 bg-[#111214f0] p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.4)] backdrop-blur-[24px]"
        >
          <div className="px-2.5 py-2">
            <div className="text-xs text-faint">{config.broker === "mt5" ? "MT5 demo account" : "OANDA practice account"}</div>
            <div className="num mt-0.5 truncate text-[13px] text-text">{config.accountId ?? "—"}</div>
            {config.serverName && <div className="mt-0.5 truncate text-xs text-faint">{config.serverName}</div>}
            {config.warning && <div className="mt-1.5 text-xs text-practice">{config.warning}</div>}
          </div>
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            disabled
            className="flex w-full flex-col items-start rounded-lg px-2.5 py-2 text-left text-[13px] text-faint disabled:cursor-not-allowed"
          >
            Disconnect
            <span className="text-xs text-faint">Not available yet</span>
          </button>
        </div>
      )}
    </div>
  );
}
