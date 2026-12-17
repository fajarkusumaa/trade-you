"use client";

import { useId, useState, type FormEvent } from "react";
import type { ConfigSaveResult } from "@/lib/types";
import { ApiError, errorMessage, postJSON } from "@/hooks/api";
import { LogoMark, PracticeBadge } from "./Logo";
import { CircleAlertIcon, EyeIcon, EyeOffIcon, LockIcon, ShieldCheckIcon } from "./icons";
import { APP_BACKGROUND, GLASS } from "./ui";

const TOKEN_HELP_URL = "https://www.oanda.com/demo-account/tpa/personal_token";

type ErrorTarget = "token" | "account" | "form";

function classify(message: string, status?: number): ErrorTarget {
  if (status === 401 || /token/i.test(message)) return "token";
  if (/account/i.test(message)) return "account";
  return "form";
}

export function SetupScreen({ onConnected }: { onConnected: () => void | Promise<void> }) {
  const ids = useId();
  const [token, setToken] = useState("");
  const [accountId, setAccountId] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ target: ErrorTarget; message: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!token.trim()) return setError({ target: "token", message: "Paste your API token" });
    if (!accountId.trim()) return setError({ target: "account", message: "Enter your account ID" });
    setBusy(true);
    setError(null);
    try {
      const res = await postJSON<ConfigSaveResult>("/api/config", { token: token.trim(), accountId: accountId.trim() });
      if (res.ok) {
        await onConnected();
        return;
      }
      setError({ target: classify(res.error, res.status), message: res.error });
    } catch (err) {
      const status = err instanceof ApiError ? err.status : undefined;
      const message = errorMessage(err);
      setError({ target: classify(message, status), message });
    } finally {
      setBusy(false);
    }
  };

  const tokenErr = error?.target === "token" ? error.message : null;
  const accountErr = error?.target === "account" ? error.message : null;
  const formErr = error?.target === "form" ? error.message : null;

  const inputBox =
    "flex h-10 items-center gap-2 rounded-lg border bg-white/5 px-3 focus-within:outline-2 focus-within:outline-accent";
  const inputText = "min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-faint focus-visible:outline-none";

  return (
    <main className="flex h-full items-center justify-center overflow-y-auto px-4 py-10" style={{ background: APP_BACKGROUND }}>
      <div className="flex w-full max-w-[480px] flex-col gap-6">
        <div className="flex items-center justify-center gap-2.5">
          <LogoMark />
          <span className="text-sm font-semibold text-text">Trade You</span>
          <PracticeBadge />
        </div>

        <form onSubmit={submit} noValidate className={`flex flex-col gap-6 rounded-xl border p-8 ${GLASS}`}>
          <div className="flex flex-col gap-2">
            <h1 className="text-[28px] leading-[34px] font-semibold tracking-[-0.4px] text-text">
              Connect your OANDA account
            </h1>
            <p className="text-[13px] leading-5 text-muted">
              Trade You uses an OANDA practice account for live prices and practice order execution.
            </p>
          </div>

          <div className="flex flex-col gap-4">
            {/* Token */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor={`${ids}-token`} className="text-xs font-medium text-muted">
                  API Token
                </label>
                <a href={TOKEN_HELP_URL} target="_blank" rel="noopener noreferrer" className="text-xs text-accent hover:underline">
                  How to get a token
                </a>
              </div>
              <div className={`${inputBox} ${tokenErr ? "border-sell" : "border-white/[0.08]"}`}>
                <input
                  id={`${ids}-token`}
                  type={showToken ? "text" : "password"}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Paste your token from OANDA Hub"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={!!tokenErr}
                  aria-describedby={tokenErr ? `${ids}-token-err` : undefined}
                  className={`${inputText} ${showToken || !token ? "" : "tracking-[1px]"}`}
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  aria-label={showToken ? "Hide token" : "Show token"}
                  aria-pressed={showToken}
                  className="-mr-1 flex size-7 items-center justify-center rounded text-muted hover:text-text"
                >
                  {showToken ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
                </button>
              </div>
              {tokenErr && <FieldError id={`${ids}-token-err`}>{tokenErr}</FieldError>}
            </div>

            {/* Account ID */}
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${ids}-account`} className="text-xs font-medium text-muted">
                Account ID
              </label>
              <div className={`${inputBox} ${accountErr ? "border-sell" : "border-white/[0.08]"}`}>
                <input
                  id={`${ids}-account`}
                  type="text"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  placeholder="101-011-12345678-001"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={!!accountErr}
                  aria-describedby={accountErr ? `${ids}-account-err` : undefined}
                  className={inputText}
                />
              </div>
              {accountErr && <FieldError id={`${ids}-account-err`}>{accountErr}</FieldError>}
            </div>

            {/* Environment */}
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-xs font-medium text-muted">Environment</legend>
              <div className="flex gap-[3px] rounded-lg border border-white/[0.08] bg-white/5 p-[3px]">
                <button
                  type="button"
                  aria-pressed="true"
                  className="flex h-[34px] flex-1 items-center justify-center gap-1.5 rounded-md bg-[#2a303b] text-sm font-medium text-text"
                >
                  <span className="size-1.5 rounded-full bg-practice" aria-hidden="true" />
                  Practice
                </button>
                <button
                  type="button"
                  disabled
                  aria-describedby={`${ids}-live-hint`}
                  className="flex h-[34px] flex-1 cursor-not-allowed items-center justify-center gap-1.5 rounded-md text-sm text-faint"
                >
                  <LockIcon size={12} />
                  Live
                </button>
              </div>
              <p id={`${ids}-live-hint`} className="text-xs text-faint">
                Unavailable: this app is for practice only
              </p>
            </fieldset>
          </div>

          {formErr && <FieldError id={`${ids}-form-err`}>{formErr}</FieldError>}

          <button
            type="submit"
            disabled={busy}
            className="flex h-11 items-center justify-center rounded-lg bg-accent text-sm font-semibold text-white transition-[filter] hover:brightness-110 disabled:cursor-wait disabled:opacity-70"
          >
            {busy ? "Connecting…" : "Connect"}
          </button>
        </form>

        <div className="flex flex-col gap-2.5 px-2">
          <h2 className="text-xs font-semibold text-muted">No token yet?</h2>
          <ol className="flex flex-col gap-2.5">
            {[
              "Create a practice account at oanda.com",
              "Open Manage API Access and generate a token",
              "Copy the Account ID from your account page",
            ].map((text, i) => (
              <li key={text} className="flex items-center gap-2.5">
                <span className="flex size-[18px] shrink-0 items-center justify-center rounded-full border border-border text-[11px] text-muted">
                  {i + 1}
                </span>
                <span className="text-[13px] text-muted">{text}</span>
              </li>
            ))}
          </ol>
        </div>

        <p className="flex items-center gap-2 border-t border-border px-2 pt-3 text-xs text-faint">
          <ShieldCheckIcon size={14} className="shrink-0" />
          Your token is stored on your local server (.data/oanda.json) and never sent to the browser.
        </p>
      </div>
    </main>
  );
}

function FieldError({ id, children }: { id: string; children: string }) {
  return (
    <p id={id} role="alert" className="flex items-center gap-1.5 text-xs text-sell">
      <CircleAlertIcon size={14} className="shrink-0" />
      {children}
    </p>
  );
}
