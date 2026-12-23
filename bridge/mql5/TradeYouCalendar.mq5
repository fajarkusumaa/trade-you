//+------------------------------------------------------------------+
//| Trade You calendar exporter (MT5 service)                        |
//|                                                                  |
//| Writes the MT5 economic calendar (MetaQuotes) for the 8 currencies|
//| Trade You trades to Common\Files\tradeyou_calendar.json every     |
//| minute. bridge/mt5_bridge.py reads that file. The MetaTrader5     |
//| Python package has no calendar functions, hence this service.     |
//|                                                                  |
//| Install: copy to <MT5 data folder>\MQL5\Services, compile, then   |
//| Navigator > Services > right-click TradeYouCalendar > Add service.|
//+------------------------------------------------------------------+
#property service
#property copyright "Trade You"
#property version   "1.00"

input int LookbackDays    = 7;   // days of released events to export
input int LookaheadDays   = 7;   // days of upcoming events to export
input int IntervalSeconds = 60;  // export interval

const string CURRENCIES = "USD,EUR,GBP,JPY,AUD,CAD,CHF,NZD";
const string FILE_NAME  = "tradeyou_calendar.json";
const string TEMP_NAME  = "tradeyou_calendar.tmp";

string Esc(string s)
  {
   StringReplace(s, "\\", "\\\\");
   StringReplace(s, "\"", "\\\"");
   StringReplace(s, "\n", " ");
   StringReplace(s, "\r", " ");
   return s;
  }

// Calendar values are stored as long * 10^6; LONG_MIN means "no value".
string Num(long v)
  {
   if(v == LONG_MIN)
      return "null";
   return DoubleToString((double)v / 1000000.0, 6);
  }

bool Export()
  {
   datetime now = TimeTradeServer();
   MqlCalendarValue values[];
   int n = CalendarValueHistory(values, now - LookbackDays * 86400, now + LookaheadDays * 86400);
   if(n < 0)
     {
      PrintFormat("TradeYouCalendar: CalendarValueHistory failed (%d)", GetLastError());
      return false;
     }

   string out = "{\"generated\":" + IntegerToString((long)now) + ",\"events\":[";
   int written = 0;
   for(int i = 0; i < n; i++)
     {
      MqlCalendarEvent ev;
      if(!CalendarEventById(values[i].event_id, ev))
         continue;
      if(ev.importance == CALENDAR_IMPORTANCE_NONE)
         continue;
      MqlCalendarCountry country;
      if(!CalendarCountryById(ev.country_id, country))
         continue;
      if(StringLen(country.currency) != 3 || StringFind(CURRENCIES, country.currency) < 0)
         continue;

      if(written > 0)
         out += ",";
      out += "{\"id\":" + IntegerToString((long)values[i].id)
             + ",\"time\":" + IntegerToString((long)values[i].time)
             + ",\"currency\":\"" + country.currency + "\""
             + ",\"country\":\"" + Esc(country.name) + "\""
             + ",\"name\":\"" + Esc(ev.name) + "\""
             + ",\"importance\":" + IntegerToString((int)ev.importance)
             + ",\"unit\":" + IntegerToString((int)ev.unit)
             + ",\"multiplier\":" + IntegerToString((int)ev.multiplier)
             + ",\"digits\":" + IntegerToString((int)ev.digits)
             + ",\"actual\":" + Num(values[i].actual_value)
             + ",\"forecast\":" + Num(values[i].forecast_value)
             + ",\"previous\":" + Num(values[i].revised_prev_value != LONG_MIN ? values[i].revised_prev_value : values[i].prev_value)
             + ",\"impact\":" + IntegerToString((int)values[i].impact_type)
             + "}";
      written++;
     }
   out += "]}";

   // Write UTF-8 to a temp file, then swap it in so the bridge never reads a half-written file.
   uchar bytes[];
   int len = StringToCharArray(out, bytes, 0, WHOLE_ARRAY, CP_UTF8) - 1; // drop the trailing \0
   int h = FileOpen(TEMP_NAME, FILE_WRITE | FILE_BIN | FILE_COMMON);
   if(h == INVALID_HANDLE)
     {
      PrintFormat("TradeYouCalendar: cannot open %s (%d)", TEMP_NAME, GetLastError());
      return false;
     }
   FileWriteArray(h, bytes, 0, len);
   FileClose(h);
   if(!FileMove(TEMP_NAME, FILE_COMMON, FILE_NAME, FILE_COMMON | FILE_REWRITE))
     {
      PrintFormat("TradeYouCalendar: cannot replace %s (%d)", FILE_NAME, GetLastError());
      return false;
     }
   return true;
  }

void OnStart()
  {
   Print("TradeYouCalendar: started");
   while(!IsStopped())
     {
      Export();
      for(int s = 0; s < IntervalSeconds && !IsStopped(); s++)
         Sleep(1000);
     }
   Print("TradeYouCalendar: stopped");
  }
