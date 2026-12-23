"""
Trade You <-> MetaTrader 5 bridge.

A small local HTTP service that attaches to a running MT5 terminal (Windows) through the
official `MetaTrader5` Python package and answers in the same JSON shapes the Next.js app
uses (see src/lib/types.ts). The Next.js server calls it; the browser never does.

Run:   python bridge/mt5_bridge.py
Needs: pip install -r bridge/requirements.txt, and MT5 open and logged in to a demo account.

Environment (all optional):
  MT5_BRIDGE_PORT        port to listen on, default 8765 (always bound to 127.0.0.1)
  MT5_PATH               path to terminal64.exe if MT5 is not found automatically
  MT5_LOGIN / MT5_PASSWORD / MT5_SERVER
                         log the terminal in to this account on start (otherwise use the
                         account the terminal is already logged in to)
  MT5_SERVER_UTC_OFFSET  broker server time offset from UTC in hours (e.g. 2 or 3).
                         Detected from live ticks when not set.
  MT5_SYMBOLS            JSON map to override symbol names, e.g. {"XAU_USD": "GOLD.pro"}
  MT5_ALLOW_REAL         set to 1 to allow orders on a real-money account (off by default:
                         the app is for practice)
"""

from __future__ import annotations

import json
import math
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

try:
    import MetaTrader5 as mt5
except ImportError:  # pragma: no cover
    raise SystemExit("MetaTrader5 package missing. Run: pip install -r bridge/requirements.txt")

PORT = int(os.environ.get("MT5_BRIDGE_PORT", "8765"))
ALLOW_REAL = os.environ.get("MT5_ALLOW_REAL") == "1"
MAGIC = 260_520  # marks orders sent by Trade You
DEVIATION_POINTS = 20

INSTRUMENTS = ["EUR_USD", "GBP_USD", "USD_JPY", "AUD_USD", "USD_CAD", "USD_CHF", "NZD_USD", "XAU_USD"]

TIMEFRAMES = {
    "M1": (mt5.TIMEFRAME_M1, 60),
    "M5": (mt5.TIMEFRAME_M5, 300),
    "M15": (mt5.TIMEFRAME_M15, 900),
    "H1": (mt5.TIMEFRAME_H1, 3600),
    "H4": (mt5.TIMEFRAME_H4, 14400),
    "D": (mt5.TIMEFRAME_D1, 86400),
}

# MQL5 enum values (hard-coded: not every build of the Python package exports them).
ACCOUNT_TRADE_MODE_REAL = 2
SYMBOL_TRADE_MODE_FULL = 4
SYMBOL_FILLING_FOK = 1
SYMBOL_FILLING_IOC = 2
DEAL_TYPE_BUY, DEAL_TYPE_SELL = 0, 1
DEAL_ENTRY_IN, DEAL_ENTRY_OUT, DEAL_ENTRY_INOUT, DEAL_ENTRY_OUT_BY = 0, 1, 2, 3

RETCODE_TEXT = {
    10004: "Requote, try again",
    10006: "Order was rejected",
    10007: "Order was cancelled",
    10011: "Request processing error",
    10012: "Request timed out",
    10013: "Invalid request",
    10014: "Invalid order size",
    10015: "Invalid price",
    10016: "Invalid stop loss or take profit (too close to the price, or on the wrong side)",
    10017: "Trading is disabled for this symbol",
    10018: "The market is closed",
    10019: "Insufficient margin for this order",
    10020: "Prices changed, try again",
    10021: "No quotes to process the request",
    10024: "Too many requests",
    10026: "Autotrading is disabled by the server",
    10027: "AutoTrading is off in the MT5 terminal: click the Algo Trading button in the toolbar",
    10030: "This filling mode is not supported by the broker",
    10031: "No connection to the trade server",
    10033: "Too many pending orders",
    10034: "Volume limit for this symbol reached",
    10036: "Position already closed",
    10040: "Too many open positions",
    10044: "Only closing is allowed for this symbol",
}
OK_RETCODES = {10008, 10009, 10010}  # placed, done, done partial

lock = threading.RLock()  # the MetaTrader5 package is not thread-safe
state = {"initialized": False, "symbols": {}, "offset": None, "offset_at": 0.0}


class BridgeError(Exception):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- terminal connection


def last_error_text() -> str:
    code, msg = mt5.last_error()
    return f"{msg} ({code})"


def ensure_terminal():
    """Initializes (or re-initializes after the terminal was closed) the MT5 connection."""
    if state["initialized"] and mt5.terminal_info() is not None:
        return
    kwargs = {}
    if os.environ.get("MT5_PATH"):
        kwargs["path"] = os.environ["MT5_PATH"]
    if os.environ.get("MT5_LOGIN"):
        kwargs.update(
            login=int(os.environ["MT5_LOGIN"]),
            password=os.environ.get("MT5_PASSWORD", ""),
            server=os.environ.get("MT5_SERVER", ""),
        )
    mt5.shutdown()
    state["initialized"] = False
    state["symbols"] = {}
    if not mt5.initialize(**kwargs):
        raise BridgeError(f"Could not attach to the MT5 terminal: {last_error_text()}", 503)
    state["initialized"] = True


def require_account():
    ensure_terminal()
    info = mt5.account_info()
    if info is None:
        raise BridgeError("MT5 is not logged in to an account", 503)
    return info


def is_demo(info) -> bool:
    return info.trade_mode != ACCOUNT_TRADE_MODE_REAL


# ---------------------------------------------------------------- symbols


def resolve_symbol(instrument: str) -> str:
    """Maps EUR_USD -> the broker's symbol name (EURUSD, EURUSDm, EURUSD.a, GOLD, ...)."""
    cached = state["symbols"].get(instrument)
    if cached:
        return cached
    overrides = json.loads(os.environ.get("MT5_SYMBOLS", "{}") or "{}")
    if instrument in overrides:
        name = overrides[instrument]
    else:
        base = instrument.replace("_", "")
        bases = [base] + (["GOLD"] if instrument == "XAU_USD" else [])
        all_symbols = mt5.symbols_get() or ()
        candidates = []
        for s in all_symbols:
            for rank, b in enumerate(bases):
                # exact, or base + a short broker suffix such as "m", ".a", "-ECN", "_i", "+"
                if s.name == b or re.fullmatch(re.escape(b) + r"[._\-+#!]?[A-Za-z0-9]{0,4}", s.name):
                    candidates.append((rank, s.name != b, not s.visible, len(s.name), s.name))
        if not candidates:
            raise BridgeError(
                f"No MT5 symbol found for {instrument}. Set MT5_SYMBOLS, e.g. {{\"{instrument}\": \"{base}\"}}", 404
            )
        name = sorted(candidates)[0][-1]
    if not mt5.symbol_select(name, True):
        raise BridgeError(f"Could not enable symbol {name} in Market Watch: {last_error_text()}", 502)
    state["symbols"][instrument] = name
    return name


def instrument_for_symbol(symbol: str):
    for inst in INSTRUMENTS:
        try:
            if resolve_symbol(inst) == symbol:
                return inst
        except BridgeError:
            continue
    return None


def symbol_info(instrument: str):
    info = mt5.symbol_info(resolve_symbol(instrument))
    if info is None:
        raise BridgeError(f"No symbol info for {instrument}: {last_error_text()}")
    return info


# ---------------------------------------------------------------- server time
# MT5 reports times in the broker's server time zone as if it were UTC. The app wants real UTC.


OFFSET_TTL = 3600  # re-detect hourly so a DST switch is picked up


def server_offset() -> int:
    """Seconds to subtract from MT5 timestamps to get UTC."""
    env = os.environ.get("MT5_SERVER_UTC_OFFSET")
    if env:
        return int(round(float(env) * 3600))
    now = time.time()
    if state["offset"] is not None and now - state["offset_at"] < OFFSET_TTL:
        return state["offset"]
    votes = {}
    for inst in INSTRUMENTS:
        try:
            tick = mt5.symbol_info_tick(resolve_symbol(inst))
        except BridgeError:
            continue
        if not tick or not tick.time:
            continue
        diff = tick.time - now
        hours = round(diff / 1800) * 1800  # brokers use whole or half hours
        if abs(diff - hours) < 90 and abs(hours) <= 14 * 3600:  # tick is fresh: market is open
            votes[hours] = votes.get(hours, 0) + 1
    if votes:
        best, count = max(votes.items(), key=lambda kv: kv[1])
        if count >= 2:
            state["offset"], state["offset_at"] = best, now
            return best
    # Market closed: keep the last detected value, else assume UTC until ticks arrive.
    return state["offset"] if state["offset"] is not None else 0


def offset_known() -> bool:
    return bool(os.environ.get("MT5_SERVER_UTC_OFFSET")) or state["offset"] is not None


# ---------------------------------------------------------------- conversions


def units_from_volume(info, volume: float, is_buy: bool) -> float:
    units = volume * info.trade_contract_size
    return round(units if is_buy else -units, 4)


def volume_from_units(info, units: int) -> float:
    lots = abs(units) / info.trade_contract_size
    step = info.volume_step or 0.01
    volume = round(round(lots / step) * step, 8)
    if volume < info.volume_min - 1e-9:
        raise BridgeError(f"Order size is below the broker minimum of {info.volume_min} lots", 400)
    if volume > info.volume_max + 1e-9:
        raise BridgeError(f"Order size is above the broker maximum of {info.volume_max} lots", 400)
    return volume


def filling_mode(info) -> int:
    if info.filling_mode & SYMBOL_FILLING_FOK:
        return mt5.ORDER_FILLING_FOK
    if info.filling_mode & SYMBOL_FILLING_IOC:
        return mt5.ORDER_FILLING_IOC
    return mt5.ORDER_FILLING_RETURN


def retcode_text(result) -> str:
    if result is None:
        return f"Order was not sent: {last_error_text()}"
    text = RETCODE_TEXT.get(result.retcode)
    if text:
        return text
    return f"{result.comment or 'Order was rejected'} ({result.retcode})"


def deal_pl(d) -> float:
    return d.profit + d.commission + d.swap + getattr(d, "fee", 0.0)


# ---------------------------------------------------------------- endpoints


def get_health():
    try:
        ensure_terminal()
    except BridgeError as e:
        return {"ok": False, "error": str(e)}
    term = mt5.terminal_info()
    info = mt5.account_info()
    if info is None:
        return {"ok": False, "error": "MT5 is not logged in to an account. Log in via File > Login to Trade Account."}
    out = {
        "ok": True,
        "login": str(info.login),
        "server": info.server,
        "company": info.company,
        "currency": info.currency,
        "demo": is_demo(info),
        "connected": bool(term and term.connected),
        "tradeAllowed": bool(term and term.trade_allowed),
        "serverUtcOffsetHours": server_offset() / 3600,
        "offsetKnown": offset_known(),
    }
    if not out["connected"]:
        out["warning"] = "MT5 terminal is not connected to the broker"
    elif not out["tradeAllowed"]:
        out["warning"] = "AutoTrading is off: click Algo Trading in the MT5 toolbar to allow orders"
    return out


def get_account():
    info = require_account()
    positions = mt5.positions_get() or ()
    offset = server_offset()
    trades = []
    for p in positions:
        inst = instrument_for_symbol(p.symbol)
        if inst is None:
            continue
        si = symbol_info(inst)
        is_buy = p.type == mt5.POSITION_TYPE_BUY
        trade = {
            "id": str(p.ticket),
            "instrument": inst,
            "units": units_from_volume(si, p.volume, is_buy),
            "price": p.price_open,
            "openTime": p.time - offset,
            "unrealizedPL": round(p.profit + p.swap, 2),
        }
        if p.sl:
            trade["stopLoss"] = p.sl
        if p.tp:
            trade["takeProfit"] = p.tp
        trades.append(trade)
    account = {
        "id": str(info.login),
        "currency": info.currency,
        "balance": info.balance,
        "nav": info.equity,
        "unrealizedPL": info.profit,
        "marginUsed": info.margin,
        "marginAvailable": info.margin_free,
        "openTradeCount": len(positions),
    }
    return {"account": account, "trades": trades}


def _bars(rates, offset):
    return [
        {
            "time": int(r["time"]) - offset,
            "open": float(r["open"]),
            "high": float(r["high"]),
            "low": float(r["low"]),
            "close": float(r["close"]),
        }
        for r in rates
    ]


def _rates(symbol: str, tf: int, secs: int, count: int):
    """copy_rates_from_pos, but waits for the terminal to finish syncing history.

    Right after attaching, MT5 returns whatever bars it has cached locally, which can be days or months
    old. Both bar and tick times are in server time, so the last bar must cover the latest tick.
    """
    tick = mt5.symbol_info_tick(symbol)
    for _ in range(12):
        rates = mt5.copy_rates_from_pos(symbol, tf, 0, count)
        if rates is None:
            raise BridgeError(f"Could not load candles: {last_error_text()}")
        if not tick or not tick.time or (len(rates) and int(rates[-1]["time"]) + secs > tick.time - 60):
            return rates
        time.sleep(0.25)
    raise BridgeError(f"MT5 is still downloading price history for {symbol}. Try again in a moment.", 503)


def get_candles(instrument: str, granularity: str, count: int):
    """Mid-ish (bid) candles with UTC bucket starts, like OANDA's dailyAlignment=0 / UTC.

    MT5 aligns H4 and D1 to the broker's server clock (often UTC+2/+3), which would not line up with
    the chart's UTC buckets for live ticks, so those two are rebuilt from H1 bars.
    """
    require_account()
    if granularity not in TIMEFRAMES:
        raise BridgeError("Invalid granularity", 400)
    symbol = resolve_symbol(instrument)
    offset = server_offset()
    _, secs = TIMEFRAMES[granularity]
    if granularity in ("H4", "D"):
        per = secs // 3600
        h1 = _rates(symbol, mt5.TIMEFRAME_H1, 3600, min((count + 1) * per, 99_000))
        bars = []
        for b in _bars(h1, offset):
            start = b["time"] // secs * secs
            if bars and bars[-1]["time"] == start:
                cur = bars[-1]
                cur["high"] = max(cur["high"], b["high"])
                cur["low"] = min(cur["low"], b["low"])
                cur["close"] = b["close"]
            else:
                bars.append({**b, "time": start})
        bars = bars[-count:]
    else:
        tf, _ = TIMEFRAMES[granularity]
        bars = _bars(_rates(symbol, tf, secs, count), offset)
    now = time.time()
    for i, b in enumerate(bars):
        b["complete"] = i < len(bars) - 1 or (offset_known() and b["time"] + secs <= now)
    return bars


def get_ticks(instruments):
    require_account()
    offset = server_offset()
    now = time.time()
    out = []
    for inst in instruments:
        si = symbol_info(inst)
        tick = mt5.symbol_info_tick(si.name)
        if not tick or not tick.bid or not tick.ask:
            continue
        t = (tick.time_msc / 1000 if tick.time_msc else tick.time) - offset
        fresh = not offset_known() or now - t < 15 * 60
        out.append(
            {
                "instrument": inst,
                "time": t,
                "bid": tick.bid,
                "ask": tick.ask,
                "tradeable": si.trade_mode == SYMBOL_TRADE_MODE_FULL and fresh,
            }
        )
    return out


def get_instruments():
    require_account()
    out = {}
    for inst in INSTRUMENTS:
        try:
            si = symbol_info(inst)
        except BridgeError:
            out[inst] = {"marginRate": 0.05 if inst == "XAU_USD" else 0.0333, "prevDailyClose": None}
            continue
        tick = mt5.symbol_info_tick(si.name)
        price = (tick.ask if tick and tick.ask else si.ask) or 0
        margin_rate = None
        if price:
            margin = mt5.order_calc_margin(mt5.ORDER_TYPE_BUY, si.name, 1.0, price)
            notional = si.trade_contract_size * (price if inst.endswith("_USD") else 1)
            if margin and notional:
                margin_rate = margin / notional
        try:
            dailies = get_candles(inst, "D", 3)
        except BridgeError:
            dailies = []
        done = [c for c in dailies if c["complete"]]
        prev_close = done[-1]["close"] if done else (dailies[-2]["close"] if len(dailies) >= 2 else None)
        out[inst] = {
            "marginRate": margin_rate if margin_rate else (0.05 if inst == "XAU_USD" else 0.0333),
            "prevDailyClose": prev_close,
        }
    return out


def get_history(limit: int = 50):
    require_account()
    offset = server_offset()
    now = datetime.now(timezone.utc)
    deals = mt5.history_deals_get(now - timedelta(days=120), now + timedelta(days=2)) or ()
    by_position = {}
    for d in deals:
        if d.type not in (DEAL_TYPE_BUY, DEAL_TYPE_SELL) or not d.symbol:
            continue  # balance, credit, commission rows
        by_position.setdefault(d.position_id, []).append(d)
    open_ids = {p.ticket for p in (mt5.positions_get() or ())}
    out = []
    for pos_id, ds in by_position.items():
        if pos_id in open_ids:
            continue
        ins = [d for d in ds if d.entry == DEAL_ENTRY_IN]
        outs = [d for d in ds if d.entry in (DEAL_ENTRY_OUT, DEAL_ENTRY_OUT_BY, DEAL_ENTRY_INOUT)]
        if not ins or not outs:
            continue
        inst = instrument_for_symbol(ins[0].symbol)
        if inst is None:
            continue
        si = symbol_info(inst)
        open_deal = ins[0]
        out_volume = sum(d.volume for d in outs) or 1
        out.append(
            {
                "id": str(pos_id),
                "instrument": inst,
                "units": units_from_volume(si, sum(d.volume for d in ins), open_deal.type == DEAL_TYPE_BUY),
                "price": open_deal.price,
                "closePrice": round(sum(d.price * d.volume for d in outs) / out_volume, si.digits),
                "openTime": open_deal.time - offset,
                "closeTime": max(d.time for d in outs) - offset,
                "realizedPL": round(sum(deal_pl(d) for d in ds), 2),
            }
        )
    out.sort(key=lambda t: t["closeTime"], reverse=True)
    return out[:limit]


def check_can_trade():
    info = require_account()
    if not is_demo(info) and not ALLOW_REAL:
        raise BridgeError("This MT5 account is a real-money account. Trade You only trades on demo accounts.", 403)


def fill_deal(position_id: int, order_ticket: int):
    """The deal that filled `order_ticket`. MT5's OrderSendResult often has price 0, and the deal can take
    a moment to appear in history, so look it up through the position (ID = its opening order ticket)."""
    for _ in range(20):
        deals = mt5.history_deals_get(position=position_id) or ()
        match = [d for d in deals if d.order == order_ticket]
        if match:
            return match[-1]
        time.sleep(0.05)
    return None


def place_order(body):
    check_can_trade()
    inst = body.get("instrument")
    units = body.get("units")
    if inst not in INSTRUMENTS:
        raise BridgeError("Invalid instrument", 400)
    if not isinstance(units, int) or units == 0:
        raise BridgeError("units must be a non-zero integer", 400)
    si = symbol_info(inst)
    tick = mt5.symbol_info_tick(si.name)
    if not tick:
        return {"ok": False, "error": "No price for this instrument"}
    is_buy = units > 0
    request = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": si.name,
        "volume": volume_from_units(si, units),
        "type": mt5.ORDER_TYPE_BUY if is_buy else mt5.ORDER_TYPE_SELL,
        "price": tick.ask if is_buy else tick.bid,
        "deviation": DEVIATION_POINTS,
        "magic": MAGIC,
        "comment": "trade-you",
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": filling_mode(si),
    }
    if body.get("stopLoss"):
        request["sl"] = round(float(body["stopLoss"]), si.digits)
    if body.get("takeProfit"):
        request["tp"] = round(float(body["takeProfit"]), si.digits)
    result = mt5.order_send(request)
    if result is None or result.retcode not in OK_RETCODES:
        return {"ok": False, "error": retcode_text(result)}
    deal = fill_deal(result.order, result.order)
    position_id = deal.position_id if deal else result.order
    price = deal.price if deal else result.price
    if not price:
        opened = mt5.positions_get(ticket=position_id)
        price = opened[0].price_open if opened else 0
    return {"ok": True, "tradeId": str(position_id), "price": price}


def close_trade(ticket: int):
    check_can_trade()
    positions = mt5.positions_get(ticket=ticket)
    if not positions:
        return {"ok": False, "error": "Trade not found"}
    p = positions[0]
    si = mt5.symbol_info(p.symbol)
    tick = mt5.symbol_info_tick(p.symbol)
    if si is None or not tick:
        return {"ok": False, "error": "No price for this instrument"}
    is_buy = p.type == mt5.POSITION_TYPE_BUY
    request = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": p.symbol,
        "volume": p.volume,
        "type": mt5.ORDER_TYPE_SELL if is_buy else mt5.ORDER_TYPE_BUY,
        "position": p.ticket,
        "price": tick.bid if is_buy else tick.ask,
        "deviation": DEVIATION_POINTS,
        "magic": MAGIC,
        "comment": "trade-you close",
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": filling_mode(si),
    }
    result = mt5.order_send(request)
    if result is None or result.retcode not in OK_RETCODES:
        return {"ok": False, "error": retcode_text(result)}
    deal = fill_deal(p.ticket, result.order)
    return {
        "ok": True,
        "price": deal.price if deal else (result.price or request["price"]),
        "realizedPL": round(deal_pl(deal), 2) if deal else round(p.profit + p.swap, 2),
    }


def modify_trade(ticket: int, body):
    """Sets SL/TP on an open position. Omitted key = keep, null = remove, number = new price."""
    check_can_trade()
    positions = mt5.positions_get(ticket=ticket)
    if not positions:
        return {"ok": False, "error": "Trade not found"}
    p = positions[0]
    si = mt5.symbol_info(p.symbol)
    if si is None:
        return {"ok": False, "error": "No symbol info for this trade"}

    def level(key, current):
        if key not in body:
            return current
        v = body[key]
        if v is None:
            return 0.0
        if not isinstance(v, (int, float)) or isinstance(v, bool) or not math.isfinite(v) or v <= 0:
            raise BridgeError(f"{key} must be a positive number or null", 400)
        return round(float(v), si.digits)

    sl = level("stopLoss", p.sl)
    tp = level("takeProfit", p.tp)
    if sl == p.sl and tp == p.tp:
        return {"ok": True}
    result = mt5.order_send(
        {"action": mt5.TRADE_ACTION_SLTP, "position": p.ticket, "symbol": p.symbol, "sl": sl, "tp": tp, "magic": MAGIC}
    )
    if result is not None and result.retcode == 10025:  # no changes
        return {"ok": True}
    if result is None or result.retcode not in OK_RETCODES:
        return {"ok": False, "error": retcode_text(result)}
    return {"ok": True}


CALENDAR_FILE = "tradeyou_calendar.json"
CALENDAR_STALE_SEC = 5 * 60
IMPACT = {0: "none", 1: "positive", 2: "negative"}


def get_calendar():
    """Economic calendar written by the TradeYouCalendar MQL5 service (bridge/mql5/TradeYouCalendar.mq5).

    The MetaTrader5 Python package has no calendar functions, so the service exports it to Common\\Files.
    """
    ensure_terminal()
    term = mt5.terminal_info()
    path = os.path.join(term.commondata_path, "Files", CALENDAR_FILE)
    how_to = "In MT5: Navigator > Services > right-click TradeYouCalendar > Add service."
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except FileNotFoundError:
        raise BridgeError(f"The calendar service is not running. {how_to}", 503)
    except (OSError, json.JSONDecodeError):
        raise BridgeError("Could not read the calendar file, try again", 503)
    if time.time() - os.path.getmtime(path) > CALENDAR_STALE_SEC:
        raise BridgeError(f"The calendar service has stopped updating. {how_to}", 503)
    offset = server_offset()
    events = []
    for e in data.get("events", []):
        events.append(
            {
                "id": str(e["id"]),
                "time": int(e["time"]) - offset,
                "currency": e["currency"],
                "country": e.get("country", ""),
                "name": e["name"],
                "importance": int(e["importance"]),
                "actual": e.get("actual"),
                "forecast": e.get("forecast"),
                "previous": e.get("previous"),
                "unit": int(e.get("unit", 0)),
                "multiplier": int(e.get("multiplier", 0)),
                "digits": int(e.get("digits", 0)),
                "impact": IMPACT.get(int(e.get("impact", 0)), "none"),
            }
        )
    events.sort(key=lambda ev: ev["time"])
    return events


# ---------------------------------------------------------------- HTTP


def parse_instruments(raw):
    if not raw:
        return list(INSTRUMENTS)
    names = [s.strip() for s in raw.split(",") if s.strip()]
    if not names or any(n not in INSTRUMENTS for n in names):
        raise BridgeError("Invalid instruments", 400)
    return names


class Handler(BaseHTTPRequestHandler):
    server_version = "TradeYouMT5Bridge/1"

    def log_message(self, fmt, *args):  # quiet: only log errors
        pass

    def _send(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _guard(self) -> bool:
        # Only the local Next.js server may call this. A custom header cannot be sent cross-origin by a
        # web page without a CORS preflight (which we never approve), and the Host check stops DNS rebinding.
        host = (self.headers.get("Host") or "").split(":")[0]
        if host not in ("127.0.0.1", "localhost") or self.headers.get("X-Trade-You") != "1":
            self._send(403, {"error": "Forbidden"})
            return False
        return True

    def _run(self, fn):
        try:
            with lock:
                body = fn()
            self._send(200, body)
        except BridgeError as e:
            self._send(e.status, {"error": str(e)})
        except Exception as e:  # noqa: BLE001
            print(f"[bridge] unexpected error: {e!r}")
            self._send(500, {"error": "Unexpected bridge error"})

    def do_GET(self):
        if not self._guard():
            return
        url = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        if url.path == "/health":
            return self._run(get_health)
        if url.path == "/account":
            return self._run(get_account)
        if url.path == "/candles":
            def candles():
                inst = q.get("instrument", "")
                if inst not in INSTRUMENTS:
                    raise BridgeError("Invalid instrument", 400)
                count = int(q.get("count", "500")) if q.get("count", "500").isdigit() else 0
                if not 1 <= count <= 5000:
                    raise BridgeError("count must be between 1 and 5000", 400)
                return get_candles(inst, q.get("granularity", "H1"), count)
            return self._run(candles)
        if url.path == "/ticks":
            return self._run(lambda: get_ticks(parse_instruments(q.get("instruments"))))
        if url.path == "/instruments":
            return self._run(get_instruments)
        if url.path == "/history":
            return self._run(get_history)
        if url.path == "/calendar":
            return self._run(get_calendar)
        self._send(404, {"error": "Not found"})

    def do_POST(self):
        if not self._guard():
            return
        length = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(length) or b"{}") if length else {}
        except json.JSONDecodeError:
            return self._send(400, {"error": "Invalid JSON body"})
        path = urlparse(self.path).path
        if path == "/orders":
            return self._run(lambda: place_order(body))
        m = re.fullmatch(r"/trades/(\d{1,20})/close", path)
        if m:
            return self._run(lambda: close_trade(int(m.group(1))))
        m = re.fullmatch(r"/trades/(\d{1,20})/sltp", path)
        if m:
            return self._run(lambda: modify_trade(int(m.group(1)), body))
        self._send(404, {"error": "Not found"})


def main():
    with lock:
        health = get_health()
    if health.get("ok"):
        kind = "demo" if health["demo"] else "REAL"
        print(f"[bridge] attached to MT5: {health['company']} - {health['server']} - {kind} account {health['login']}")
        if not health["demo"] and not ALLOW_REAL:
            print("[bridge] real-money account: orders are blocked (set MT5_ALLOW_REAL=1 to allow)")
        if health.get("warning"):
            print(f"[bridge] warning: {health['warning']}")
    else:
        print(f"[bridge] {health.get('error')} (will retry on each request)")
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"[bridge] listening on http://127.0.0.1:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    main()
