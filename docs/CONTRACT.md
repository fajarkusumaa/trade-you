# Trade You — build contract (desktop v1)

Shared files (already written, do NOT change their exported API without telling the lead):
- `src/lib/types.ts` — all shared types
- `src/lib/instruments.ts` — instrument list, lot/units/margin/P&L helpers, formatters
- `src/app/globals.css` — design tokens (Tailwind classes: `bg-bg`, `bg-surface`, `bg-surface-2`, `border-border`, `text-text`, `text-muted`, `text-faint`, `text-buy`, `bg-buy`, `text-sell`, `bg-sell`, `text-accent`, `text-practice`; `.num` class = JetBrains Mono tabular numbers)
- `src/app/layout.tsx` — fonts (Inter, JetBrains Mono)

UI language: **English** (the user switched the design to English). Design source: pen.dev document
`file:///Users/phicosdev/.pencil/documents/1e9293dd-6836-4aeb-9e10-e77c9001bb2d/Trade%20You.pen`, frames
`Terminal — Desktop` (fflLA), `Terminal — Desktop · Indikator` (Cnu7R), `Order Ticket — States` (JfauJ), `Connect OANDA — Setup` (k2gFF).
Some frames still contain Indonesian copy; translate it to English in code.

## API routes (owner: backend agent)

All JSON. Errors: non-2xx with `{ error: string }`. Routes call the broker from `getBroker()` in
`src/lib/server/broker.ts`: mock (`TRADEYOU_MOCK=1`), `mt5` (`TRADEYOU_BROKER=mt5`, via `bridge/mt5_bridge.py`,
which answers in these same shapes; `/api/config` POST is not used) or OANDA (default). Credentials come from `.data/oanda.json`
(`{ token, accountId }`, gitignored) or env `OANDA_API_TOKEN` / `OANDA_ACCOUNT_ID`. Practice environment only:
REST `https://api-fxpractice.oanda.com`, stream `https://stream-fxpractice.oanda.com`.
Mock mode: when env `TRADEYOU_MOCK=1`, every route serves synthetic but realistic data (random-walk prices around
the design's sample values, in-memory account/trades/orders) so the UI can be developed and screenshotted without OANDA.

| Route | Method | Request | Response |
|---|---|---|---|
| `/api/config` | GET | — | `ConfigStatus` |
| `/api/config` | POST | `{ token, accountId }` | `ConfigSaveResult` (validates by calling OANDA account summary; 401 → "Invalid or expired token (401)") |
| `/api/candles` | GET | `?instrument=XAU_USD&granularity=H1&count=500` | `Candle[]` (mid prices, ascending, last may be incomplete; aligned to UTC: `dailyAlignment=0&alignmentTimezone=UTC`) |
| `/api/stream` | GET | `?instruments=EUR_USD,XAU_USD` | `text/event-stream`; each event `data: <Tick JSON>\n\n`; heartbeat comment `: hb\n\n` |
| `/api/instruments` | GET | — | `InstrumentMetaResponse` (marginRate + previous daily close for all 8 instruments) |
| `/api/account` | GET | — | `AccountResponse` (summary + open trades with SL/TP prices) |
| `/api/orders` | POST | `OrderRequest` | `OrderResult` (market order, FOK; rejected/cancelled → ok:false with readable reason) |
| `/api/trades/[id]/close` | POST | — | `CloseResult` |
| `/api/trades/[id]/orders` | PUT | `ModifyTradeRequest` (`stopLoss`/`takeProfit`: number = set, `null` = remove, omitted = keep) | `ModifyResult` |
| `/api/history` | GET | — | `ClosedTrade[]` (last 50 closed trades, newest first) |

## Client modules

- **Chart agent** owns `src/components/chart/**` and `src/lib/indicators.ts`.
  Exports `ChartPanel` (default export from `src/components/chart/ChartPanel.tsx`, a `"use client"` component) with props:
  ```ts
  interface ChartPanelProps {
    instrument: InstrumentName;
    tick: Tick | null;              // latest tick for this instrument
    prevDailyClose: number | null;  // for header change / %
    trades: Trade[];                // open trades of this instrument (entry/SL/TP lines)
  }
  ```
  Owns: chart header (symbol, name, price, change, timeframe control M1 M5 M15 H1 H4 D, Indicators button + popover),
  candle loading from `/api/candles`, live candle building from ticks (mid price), price lines for trades,
  indicators (EMA, SMA, BB overlays; RSI, MACD, STOCH, ATR in lower panes), legend. Persists timeframe + indicator
  configs in localStorage (try/catch). Default indicators: EMA 20, EMA 50, RSI 14.
- **Shell agent** owns everything else under `src/app/page.tsx`, `src/components/**` (except `chart/`), `src/hooks/**`:
  top bar, watchlist, order panel (+ confirm/success/error states), positions panel (Positions / Orders / History tabs),
  setup screen, data hooks (`usePrices` via EventSource on `/api/stream`, `useAccount` polling `/api/account` every 2s).
  Mounts `ChartPanel` via `next/dynamic` with `ssr: false`.
