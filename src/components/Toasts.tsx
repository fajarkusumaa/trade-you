"use client";

import { useEffect } from "react";
import { CircleAlertIcon, CircleCheckIcon, XIcon } from "./icons";

export interface ToastItem {
  id: number;
  kind: "success" | "error";
  title: string;
  detail?: string;
  meta?: string;
  action?: { label: string; onClick: () => void };
}

const DURATION = { success: 8000, error: 12000 };

export function Toasts({
  toasts,
  onDismiss,
  offset = { right: 316, bottom: 228 },
}: {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
  /** Distance from the viewport edges, so toasts sit in the chart's bottom-right corner. */
  offset?: { right: number; bottom: number };
}) {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed z-50 flex w-[300px] flex-col gap-2"
      style={{ right: offset.right, bottom: offset.bottom }}
    >
      {toasts.map((t) => (
        <Toast key={t.id} toast={t} onDismiss={onDismiss} />
      ))}
    </div>
  );
}

function Toast({ toast, onDismiss }: { toast: ToastItem; onDismiss: (id: number) => void }) {
  const { id, kind } = toast;
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(id), DURATION[kind]);
    return () => clearTimeout(timer);
  }, [id, kind, onDismiss]);

  const ok = kind === "success";
  return (
    <div
      role={ok ? "status" : "alert"}
      className={`pointer-events-auto flex flex-col gap-2.5 rounded-xl border bg-[#15171bf2] px-3.5 py-3 shadow-[0_8px_24px_rgba(0,0,0,0.4)] backdrop-blur-[24px] ${
        ok ? "border-buy/40" : "border-sell/40"
      }`}
    >
      <div className="flex items-center gap-2">
        {ok ? (
          <CircleCheckIcon size={16} className="shrink-0 text-buy" />
        ) : (
          <CircleAlertIcon size={16} className="shrink-0 text-sell" />
        )}
        <span className="flex-1 text-[13px] font-semibold text-text">{toast.title}</span>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => onDismiss(id)}
          className="-m-1 flex size-6 items-center justify-center rounded text-faint hover:text-text"
        >
          <XIcon size={14} />
        </button>
      </div>
      {toast.detail && <p className={`text-[13px] text-text ${ok ? "num" : ""}`}>{toast.detail}</p>}
      {(toast.meta || toast.action) && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted">{toast.meta}</span>
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                toast.action?.onClick();
                onDismiss(id);
              }}
              className="shrink-0 text-xs font-semibold text-accent hover:underline"
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
