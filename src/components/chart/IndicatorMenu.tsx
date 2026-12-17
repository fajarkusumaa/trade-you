"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { IndicatorConfig, IndicatorKind } from "@/lib/types";
import { ActivityIcon, CheckIcon, PlusIcon, SearchIcon, XIcon } from "./icons";
import { KIND_META, KIND_ORDER, clampParam, formatParams, newIndicator, type ParamMeta } from "./model";

interface Props {
  indicators: IndicatorConfig[];
  onChange: (next: IndicatorConfig[]) => void;
}

export default function IndicatorMenu({ indicators, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const q = query.trim().toLowerCase();
  const matches = (kind: IndicatorKind) =>
    !q || KIND_META[kind].name.toLowerCase().includes(q) || KIND_META[kind].short.toLowerCase().includes(q);
  const active = indicators.filter((c) => matches(c.kind));
  const available = KIND_ORDER.filter(matches);

  const update = (id: string, patch: Partial<IndicatorConfig>) =>
    onChange(indicators.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const remove = (id: string) => onChange(indicators.filter((c) => c.id !== id));
  const add = (kind: IndicatorKind) => onChange([...indicators, newIndicator(kind, indicators)]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen((o) => !o);
          setQuery("");
        }}
        className={`flex h-[34px] items-center gap-2 rounded-control border pl-3 pr-2.5 text-[13px] font-medium text-text transition-colors ${
          open ? "border-accent/40 bg-accent/10" : "border-transparent bg-surface-2 hover:bg-border"
        }`}
      >
        <ActivityIcon size={16} className="text-muted" />
        Indicators
        <span className="num flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-border px-1 text-[11px] font-semibold text-text">
          {indicators.length}
        </span>
      </button>

      {open && (
        <div
          id={menuId}
          role="dialog"
          aria-label="Indicators"
          className="absolute right-0 top-[calc(100%+8px)] z-30 flex max-h-[min(560px,calc(100vh-160px))] w-80 flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-[0_12px_32px_rgba(0,0,0,0.4)]"
        >
          <div className="p-3">
            <label className="flex h-9 items-center gap-2 rounded-control border border-border bg-surface-2 px-3 focus-within:border-accent/50">
              <SearchIcon size={15} className="shrink-0 text-faint" />
              <span className="sr-only">Search indicators</span>
              <input
                autoFocus
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search indicators"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-text placeholder:text-faint focus:outline-none"
              />
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <Section title="Active" count={indicators.length}>
              {active.length === 0 ? (
                <p className="px-2 py-2.5 text-xs text-faint">
                  {indicators.length === 0 ? "No indicators yet. Add one below." : "No active indicators match."}
                </p>
              ) : (
                active.map((cfg) => (
                  <ActiveRow
                    key={cfg.id}
                    cfg={cfg}
                    onParams={(params) => update(cfg.id, { params })}
                    onToggle={() => update(cfg.id, { visible: !cfg.visible })}
                    onRemove={() => remove(cfg.id)}
                  />
                ))
              )}
            </Section>

            <Section title="Available" count={available.length}>
              {available.length === 0 ? (
                <p className="px-2 py-2.5 text-xs text-faint">No indicators match “{query.trim()}”.</p>
              ) : (
                available.map((kind) => (
                  <div
                    key={kind}
                    className="group flex h-9 items-center gap-2.5 rounded-control pl-2 pr-1 hover:bg-surface-2"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="text-[13px] font-medium text-text">{KIND_META[kind].name}</span>
                      <span className="num truncate text-xs text-faint">{formatParams(KIND_META[kind].defaults)}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => add(kind)}
                      aria-label={`Add ${KIND_META[kind].name}`}
                      className="flex size-7 items-center justify-center rounded-md text-muted hover:bg-border hover:text-text group-hover:bg-border group-hover:text-text"
                    >
                      <PlusIcon size={15} />
                    </button>
                  </div>
                ))
              )}
            </Section>
          </div>

          <div className="flex items-center gap-1.5 border-t border-border bg-bg/40 px-4 py-2.5 text-xs text-faint">
            <CheckIcon size={13} />
            Settings are saved automatically
          </div>
        </div>
      )}
    </div>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-0.5 border-t border-border px-2 pb-2 pt-1">
      <div className="flex items-center justify-between px-2 pb-1 pt-2">
        <h3 className="text-xs font-semibold text-muted">{title}</h3>
        <span className="num text-xs text-faint">{count}</span>
      </div>
      {children}
    </section>
  );
}

function ActiveRow({
  cfg,
  onParams,
  onToggle,
  onRemove,
}: {
  cfg: IndicatorConfig;
  onParams: (params: number[]) => void;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const meta = KIND_META[cfg.kind];
  const multi = meta.params.length > 1;
  return (
    <div className="group flex h-10 items-center gap-2 rounded-control pl-2 pr-1 hover:bg-surface-2/60">
      <span className="size-2.5 shrink-0 rounded-full" style={{ background: cfg.color }} aria-hidden="true" />
      <span className={`min-w-0 flex-1 truncate text-[13px] font-medium ${cfg.visible ? "text-text" : "text-muted"}`}>
        {multi ? meta.short : meta.name}
      </span>
      <div className="flex gap-1">
        {meta.params.map((pm, i) => (
          <ParamField
            key={`${i}-${cfg.params[i]}`}
            meta={pm}
            value={cfg.params[i]}
            label={`${meta.name} ${pm.label.toLowerCase()}`}
            wide={!multi}
            onCommit={(v) => onParams(cfg.params.map((p, j) => (j === i ? v : p)))}
          />
        ))}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={cfg.visible}
        aria-label={`Show ${meta.name} ${formatParams(cfg.params)}`}
        onClick={onToggle}
        className={`ml-1 flex h-[18px] w-8 shrink-0 items-center rounded-full border p-0.5 transition-colors ${
          cfg.visible ? "border-accent bg-accent" : "border-border bg-surface-2"
        }`}
      >
        <span
          className={`size-3.5 rounded-full transition-transform ${
            cfg.visible ? "translate-x-[13px] bg-white" : "translate-x-0 bg-muted"
          }`}
        />
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${meta.name} ${formatParams(cfg.params)}`}
        className="flex size-6 shrink-0 items-center justify-center rounded-md text-faint hover:bg-border hover:text-text"
      >
        <XIcon size={13} />
      </button>
    </div>
  );
}

function ParamField({
  meta,
  value,
  label,
  wide,
  onCommit,
}: {
  meta: ParamMeta;
  value: number;
  label: string;
  wide: boolean;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const commit = () => {
    const n = Number(draft);
    if (draft.trim() === "" || !Number.isFinite(n)) {
      setDraft(String(value));
      return;
    }
    const v = clampParam(meta, n);
    setDraft(String(v));
    if (v !== value) onCommit(v);
  };
  return (
    <input
      type="text"
      inputMode={meta.step < 1 ? "decimal" : "numeric"}
      aria-label={label}
      title={`${meta.label} (${meta.min}–${meta.max})`}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
      className={`num h-7 rounded-md border border-border bg-surface-2 px-2 text-right text-xs text-text focus:border-accent/60 focus:outline-none ${
        wide ? "w-[52px]" : "w-10"
      }`}
    />
  );
}
