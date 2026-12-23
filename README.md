# Trade You

A calm, minimal web trading terminal for **practicing** forex and gold (XAU/USD), connected to a
**MetaTrader 5** demo account (through a small local Python bridge) or an
[OANDA](https://www.oanda.com) practice account. Live prices, candlestick chart with indicators,
market orders with Stop Loss / Take Profit, open positions and history.

Built with Next.js 16, React 19, Tailwind CSS v4 and TradingView Lightweight Charts v5.

## Run it with MetaTrader 5 (Windows)

Works with a free demo account from any MT5 broker.

1. Install [MetaTrader 5](https://www.metatrader5.com), log in to a **demo** account
   (File › Login to Trade Account) and turn on **Algo Trading** in the toolbar.
2. Install the bridge's Python dependency (Python 3.9+, 64-bit):
   ```bash
   pip install -r bridge/requirements.txt
   ```
3. Put `TRADEYOU_BROKER=mt5` in `.env.local`.
4. Run the bridge and the app in two terminals:
   ```bash
   npm run bridge      # attaches to the running MT5 terminal, listens on 127.0.0.1:8765
   npm run dev
   ```

Open http://localhost:3000. The MT5 password stays in the terminal; the bridge uses whatever account MT5
is logged in to. Orders are **refused on real-money accounts** (override with `MT5_ALLOW_REAL=1`).

**Economic calendar (optional):** news ▲/▼ badges in the watchlist and the Calendar tab come from MT5's built-in
calendar. The Python package can't read it, so a small MQL5 service exports it: copy
`bridge/mql5/TradeYouCalendar.mq5` to `<MT5 data folder>\MQL5\Services`, compile it in MetaEditor, then in MT5
Navigator > Services right-click **TradeYouCalendar** > **Add service**. It writes
`Common\Files\tradeyou_calendar.json` every minute.

Broker symbol names (`EURUSD`, `EURUSDm`, `EURUSD.a`, `GOLD`, ...) are matched automatically; override with
`MT5_SYMBOLS='{"XAU_USD":"GOLD.pro"}'`. Server time is detected from live ticks; when the market is closed set
`MT5_SERVER_UTC_OFFSET=2` (or 3 in northern summer for most brokers). See the top of `bridge/mt5_bridge.py`
for all options.

## Run it with OANDA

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

- `src/app/api/*` — server routes; they go through the broker chosen by `TRADEYOU_BROKER` (credentials stay server-side)
- `src/lib/server/*` — broker interface (`broker.ts`), OANDA client, MT5 bridge client, credentials, mock provider
- `bridge/mt5_bridge.py` — local MT5 bridge (Python, `MetaTrader5` package)
- `src/components/chart/*`, `src/lib/indicators.ts` — chart, indicators (EMA, SMA, Bollinger, RSI, MACD, Stochastic, ATR)
- `src/components/*`, `src/hooks/*` — terminal UI and data hooks
- `docs/CONTRACT.md` — API contract between server and UI
- `docs/ROADMAP.md` — what's designed but not built yet, with implementation notes (start here when picking the project back up)
- `design/Trade You.pen` — pen.dev design file (desktop, mobile, and upcoming features)
