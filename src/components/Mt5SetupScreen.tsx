"use client";

import { useEffect, useState } from "react";
import type { ConfigStatus } from "@/lib/types";
import { LogoMark, PracticeBadge } from "./Logo";
import { CircleAlertIcon, ShieldCheckIcon } from "./icons";
import { APP_BACKGROUND, GLASS } from "./ui";

const STEPS = [
  "Open a free demo account with any MT5 broker",
  "Open MetaTrader 5 and log in to the demo account (File › Login to Trade Account)",
  "Turn on Algo Trading in the MT5 toolbar so orders are allowed",
  "In a terminal in this project, run: npm run bridge",
];

/** Shown in MT5 mode until the bridge reports a logged-in demo account. Re-checks every 5 s. */
export function Mt5SetupScreen({ config, onRetry }: { config: ConfigStatus; onRetry: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const id = setInterval(() => void onRetry(), 5000);
    return () => clearInterval(id);
  }, [onRetry]);

  const retry = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onRetry();
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex h-full items-center justify-center overflow-y-auto px-4 py-10" style={{ background: APP_BACKGROUND }}>
      <div className="flex w-full max-w-[480px] flex-col gap-6">
        <div className="flex items-center justify-center gap-2.5">
          <LogoMark />
          <span className="sr-only">Trade You</span>
          <PracticeBadge />
        </div>

        <section className={`flex flex-col gap-6 rounded-xl border p-8 ${GLASS}`}>
          <div className="flex flex-col gap-2">
            <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.4px] text-text">Connect MetaTrader 5</h1>
            <p className="text-[13px] leading-5 text-muted">
              Trade You reads prices and sends practice orders through the MT5 terminal on this computer, using a small
              local bridge.
            </p>
          </div>

          {config.error && (
            <p role="alert" className="flex items-start gap-1.5 text-xs leading-[18px] text-sell">
              <CircleAlertIcon size={14} className="mt-0.5 shrink-0" />
              {config.error}
            </p>
          )}

          <ol className="flex flex-col gap-2.5">
            {STEPS.map((text, i) => (
              <li key={text} className="flex items-start gap-2.5">
                <span className="mt-px flex size-[18px] shrink-0 items-center justify-center rounded-full border border-border text-[11px] text-muted">
                  {i + 1}
                </span>
                <span className="text-[13px] leading-5 text-muted">{text}</span>
              </li>
            ))}
          </ol>

          <button
            type="button"
            onClick={() => void retry()}
            disabled={busy}
            className="flex h-11 items-center justify-center rounded-lg bg-accent text-sm font-semibold text-white transition-[filter] hover:brightness-110 disabled:cursor-wait disabled:opacity-70"
          >
            {busy ? "Checking…" : "Check again"}
          </button>
        </section>

        <p className="flex items-center gap-2 border-t border-border px-2 pt-3 text-xs text-faint">
          <ShieldCheckIcon size={14} className="shrink-0" />
          Your MT5 password stays in the terminal. Only demo accounts can place orders.
        </p>
      </div>
    </main>
  );
}
