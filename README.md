# Trade You

A calm, minimal web trading terminal for **practicing** forex and gold (XAU/USD), connected to an
[OANDA](https://www.oanda.com) practice (demo) account. Live prices, candlestick chart with indicators,
market orders with Stop Loss / Take Profit, open positions and history.

Built with Next.js 16, React 19, Tailwind CSS v4 and TradingView Lightweight Charts v5.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000. On first run you'll see the **Connect your OANDA account** screen:

1. Create a free practice account at oanda.com.
2. In the practice portal open **Manage API Access** and generate a token.
3. Paste the token and your Account ID (e.g. `101-001-1234567-001`), then **Connect**.

Credentials are saved to `.data/oanda.json` on your machine (gitignored, file mode 600) and are never
sent to the browser. You can also set them via `.env.local` (see `.env.example`).

Only the **practice** environment is supported — no real money.

### Mock mode (no OANDA account needed)

```bash
TRADEYOU_MOCK=1 npm run dev
```

Serves realistic synthetic prices, candles and an in-memory account so you can try the UI any time
(including weekends, when the forex market is closed).

## Project layout

- `src/app/api/*` — server routes that talk to OANDA (token stays server-side)
- `src/lib/server/*` — OANDA client, credentials, mock provider
- `src/components/chart/*`, `src/lib/indicators.ts` — chart, indicators (EMA, SMA, Bollinger, RSI, MACD, Stochastic, ATR)
- `src/components/*`, `src/hooks/*` — terminal UI and data hooks
- `docs/CONTRACT.md` — API contract between server and UI
- `docs/ROADMAP.md` — what's designed but not built yet, with implementation notes (start here when picking the project back up)
- `design/Trade You.pen` — pen.dev design file (desktop, mobile, and upcoming features)
