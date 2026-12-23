# Roadmap: yang belum di-code

Dokumen ini untuk melanjutkan pekerjaan. Isinya apa yang **sudah jadi**, apa yang **sudah didesain tapi belum
di-code**, dan catatan teknis untuk masing-masing.

Desain ada di `design/Trade You.pen` (buka di pen.dev). Kontrak API antara server dan UI ada di `docs/CONTRACT.md`.

---

## Melanjutkan di komputer lain

```bash
git clone https://github.com/fajarkusumaa/trade-you.git
cd trade-you
npm install
TRADEYOU_MOCK=1 npm run dev     # mode mock: data simulasi, tanpa OANDA
# atau
npm run dev                     # mode asli: masukkan API token + Account ID di layar setup
```

- **Token OANDA tidak ikut di git.** Token disimpan di `.data/oanda.json`, yang di-ignore. Di komputer baru,
  isi lagi lewat layar setup, atau buat `.env.local` dari `.env.example`.
- **Desain:** buka `design/Trade You.pen` di pen.dev. Kalau mau file di repo jadi file kerja utama, edit langsung
  file ini lalu commit. File asli di `~/.pencil/documents/...` hanya ada di komputer kantor.
- **Next.js 16** punya perubahan besar. Baca `AGENTS.md` dan `node_modules/next/dist/docs/` sebelum menulis route
  atau komponen baru. Contohnya, `cacheComponents: true` aktif, jadi `export const dynamic` tidak boleh dipakai.
  Route GET memakai `await connection()`.

---

## Sudah jadi (desktop)

- Koneksi ke OANDA practice: setup token, stream harga (SSE), candle, akun, market order dengan SL/TP, close trade,
  history 50 trade terakhir. Ada juga mode mock.
- Chart Lightweight Charts v5: candle live, timeframe M1–D, garis entry/SL/TP, indikator EMA, SMA, Bollinger,
  RSI, MACD, Stochastic, ATR. Pengaturan tersimpan di localStorage.
- Watchlist 8 instrumen, panel order (konfirmasi, berhasil, error), tabel posisi dan history (P/L berwarna).
- One-click trading ala MT5, bulk close (all, profit, loss, buy, sell, per instrumen).
- Layout: panel bawah bisa di-resize, panel kiri, kanan, dan bawah bisa disembunyikan.
- Risk calculator di panel order (mode `Lot | Risk %`, chip risiko, TP 1R/2R/3R). Tampilannya diturunkan dari
  style panel order yang ada, belum dicocokkan dengan frame `Order Panel — Risk Calculator`.

---

## Sudah didesain, belum di-code

Urutan di bawah adalah urutan pengerjaan yang disarankan.

### 1. Risk calculator di panel order ✅ sudah di-code
**Frame:** `Order Panel — Risk Calculator`

- Saklar `Lot | Risk %` di atas field lot.
- Mode Risk %: user memilih risiko (chip 0.5%, 1%, 2%, Custom) dan mengisi SL. **Lot dihitung otomatis**
  dan field lot jadi read-only.
  - Rumus: `lot = (balance × risk%) / (|entry − SL| × unitsPerLot)` untuk pair `XXX_USD` dan XAU.
  - Untuk pair `USD_XXX` (USD/JPY, USD/CAD, USD/CHF), P/L dalam quote currency harus dikonversi. Pakai
    `plUSD()` di `src/lib/instruments.ts`: hitung P/L untuk 1 lot, lalu bagi.
  - Bulatkan **ke bawah** ke 0.01 lot, supaya risiko tidak melebihi target.
- TP berdasarkan R: chip 1R, 2R, 3R. `TP = entry ± R × |entry − SL|`.
- Peringatan amber kalau risiko di atas 2%. Pengecekan margin tetap jalan seperti sekarang.
- **File:** `src/components/OrderPanel.tsx`. Helper lot-dari-risiko sebaiknya ditaruh di `src/lib/instruments.ts`.
  Simpan pilihan mode dan risiko terakhir di localStorage.

### 2. Edit SL/TP, trailing stop, dan geser garis di chart
**Frame:** `Edit SL/TP`

- **Backend:** route baru `PUT /api/trades/[id]/orders`, diteruskan ke OANDA
  `PUT /v3/accounts/{accountID}/trades/{tradeID}/orders`.
  - Body: `{ stopLoss: { price, timeInForce: "GTC" }, takeProfit: { price }, trailingStopLoss: { distance } }`.
  - Field yang **tidak dikirim** tidak diubah. Field yang dikirim sebagai **`null`** akan **membatalkan** order
    tersebut, jadi itulah cara menghapus SL atau TP.
  - `trailingStopLoss.distance` dalam **satuan harga**, bukan points. Untuk XAU, 500 pts = 5.00.
  - Respons bisa berisi `...RejectTransaction`. Ubah jadi pesan error yang mudah dibaca, seperti di `orders`.
  - Tambahkan juga ke mode mock di `src/lib/server/mock.ts`, dan ke `CONTRACT.md`.
- **Tipe:** tambahkan `trailingStopDistance?: number` ke `Trade` di `src/lib/types.ts`, lalu isi dari
  `trailingStopLossOrder` di `openTrades`.
- **UI tabel:** sel SL/TP di `PositionsPanel.tsx` jadi pill yang bisa diklik. Kliknya membuka popover dengan stepper
  SL/TP, helper pts/$, saklar trailing stop beserta jaraknya, dan tombol Cancel / Save.
- **Geser garis di chart:** Lightweight Charts **tidak punya API drag**, jadi harus dibuat manual:
  - Pasang pointer events di container chart. Kalau posisi kursor dekat garis SL/TP (pakai
    `series.priceToCoordinate(price)` dengan toleransi ±4px), mulai drag.
  - Saat drag, `series.coordinateToPrice(y)` → `priceLine.applyOptions({ price })` dan tampilkan label live
    "SL 4,286.50 · −$86.00".
  - Saat dilepas, buka popover konfirmasi atau langsung simpan (perlu diputuskan).
  - Kodenya ada di `src/components/chart/controller.ts`, yang sudah mengelola price line untuk trade.

### 3. Navigasi Trade · Journal · Stats
**Frame:** top bar di semua frame desktop.

- Segmented nav setelah badge PRACTICE. Bisa pakai route terpisah (`/`, `/journal`, `/stats`) di App Router.
- Pertimbangkan memindahkan `usePrices` dan `useAccount` ke provider di layout, supaya stream harga tidak
  tersambung ulang setiap pindah halaman.
- Di halaman Journal dan Stats, sembunyikan tombol layout panel dan angka margin. Desainnya sudah begitu.

### 4. Halaman Stats
**Frame:** `Stats — Desktop`

- Isi: KPI (net P/L, win rate, profit factor, expectancy, max drawdown), kurva equity dengan arsiran drawdown,
  P/L per instrumen, P/L per hari dan jam masuk (WIB), histogram R-multiple, tabel trade terbaik dan terburuk.
  Ada filter periode (7D, 30D, 90D, All) dan filter instrumen.
- **Data:** `/api/history` saat ini hanya 50 trade (`trades?state=CLOSED&count=50` di `src/lib/server/oanda.ts`).
  Untuk Stats perlu **pagination** memakai `beforeID` sampai batas tanggal periode. OANDA maksimal 500 trade per
  request.
- **R-multiple butuh risiko awal (SL saat entry).** Setelah trade ditutup, SL-nya tidak selalu tersedia lagi.
  Ada dua opsi:
  (a) ambil dari transaksi `ORDER_FILL` / `stopLossOnFill` lewat endpoint transactions, atau
  (b) simpan SL awal sendiri saat order dikirim, di storage yang sama dengan Journal.
  Trade tanpa SL tidak punya R, jadi tampilkan "—".
- Perhitungan sebaiknya di fungsi murni (misalnya `src/lib/stats.ts`) supaya gampang dites. Grafik bisa
  digambar dengan Lightweight Charts (equity = `AreaSeries`/`BaselineSeries`, bar = `HistogramSeries`) atau SVG
  sederhana.

### 5. Journal
**Frame:** `Journal — Desktop`, `Journal — Quick note after close`

- Kiri: daftar trade per hari, filter (All, Needs review, Winners, Losers), tag, dan pencarian.
- Kanan: detail trade berisi header (entry → exit, P/L, R, durasi), snapshot chart, catatan (Why I entered, What
  went well, What to improve), setup, timeframe, tag, mistakes, emosi (5 skala), "Followed my plan?" (Yes, Partly,
  No), rating 1–5, lesson, dan autosave.
- Pop-up "How did this trade go?" muncul setelah posisi ditutup, termasuk lewat bulk close. Kalau bulk close,
  tampilkan satu pop-up saja atau tandai trade-nya sebagai "Needs review".
- **Penyimpanan:** belum ada. Opsi yang paling simpel:
  - `node:sqlite` (bawaan Node 22, tanpa dependency), file di `.data/journal.db`, atau
  - JSON di `.data/journal.json`, cukup untuk dipakai sendiri.
  - Route baru: `GET/PUT /api/journal/[tradeId]` dan `GET /api/journal?from=&to=`.
- **Snapshot chart:** render chart kecil dengan candle di sekitar waktu trade (ambil dari `/api/candles` dengan
  `from`/`to`), atau simpan gambar saat close memakai `chart.takeScreenshot()`, yang tersedia di Lightweight
  Charts v5.

### 6. Versi mobile (responsive)
**Frame:** `Mobile — Chart`, `Order Sheet`, `Positions`, `Indicators`, `Indicator Picker`, `Bulk Close`,
`Bulk Close Confirm`

- Saat ini `Terminal.tsx` memakai `min-w-[1200px]`, jadi belum responsive.
- Mobile memakai tab bawah (Chart, Positions, Journal, Stats), bar Sell / lot / Buy yang menempel di bawah layar,
  dan bottom sheet untuk order, indikator, serta bulk close.

---

## Ide yang belum didesain

- Pending order Limit/Stop. Tab "Orders" masih kosong, dan OANDA mendukung `LIMIT`, `STOP`, dan `MARKET_IF_TOUCHED`.
- Partial close, misalnya 50%. OANDA mendukung `PUT .../trades/{id}/close` dengan `{ units }`.
- Price alert dengan notifikasi browser.
- Alat gambar di chart: garis horizontal, trendline, fibonacci. Butuh plugin Lightweight Charts.
- Multi-chart (2 atau 4 chart).
- Penanda entry/exit dari history di chart (`createSeriesMarkers`).
- Keyboard shortcut (B/S, angka untuk timeframe).
- Penanda sesi pasar (London, New York) dan kalender ekonomi.
- Mode replay chart untuk latihan saat weekend.

---

## Catatan dan known issues

- **SL/TP untuk semua posisi satu instrumen sudah di-code:** tombol "SL/TP all" di header chart, garis SL/TP yang
  bisa ditarik, estimasi P/L total, Apply. Backend `PUT /api/trades/[id]/orders` (OANDA, MT5, mock) sudah ada dan
  bisa dipakai juga untuk edit SL/TP per posisi (roadmap no. 2). Trailing stop dan popover per posisi belum.

- **MT5 (via `bridge/mt5_bridge.py`) sudah dites dengan akun demo MetaQuotes-Demo:** harga live, candle,
  order dengan SL/TP, close, history. Catatan MT5:
  - Candle H4 dan D dibangun dari H1 supaya sejajar dengan UTC (MT5 memakai jam server broker, biasanya UTC+2/+3).
    Offset dideteksi dari tick; saat market tutup set `MT5_SERVER_UTC_OFFSET`.
  - Semua angka uang dianggap USD. Akun MT5 dengan mata uang lain (mis. IDR, cent account) belum didukung.
  - Edit SL/TP (roadmap no. 2) perlu endpoint baru di bridge juga: `TRADE_ACTION_SLTP` dengan `position`, `sl`, `tp`.
    MT5 tidak punya trailing stop di server; trailing harus dijalankan oleh bridge sendiri.

- **Belum pernah dites dengan akun OANDA asli.** Semua tes dilakukan dalam mode mock. Hal pertama yang perlu
  dilakukan: jalankan `npm run dev`, masukkan token practice, lalu cek connect, harga live, kirim order, dan close.
- Link "How to get a token" di layar setup ditulis dari ingatan dan belum dicek.
- Teks "Market closed until Mon 04:00" di desain hanya placeholder. Jam buka sebenarnya bergeser mengikuti DST.
- Di lebar 1440px, header chart memotong nama instrumen ("Gold / US Do...").
- Persentase perubahan di header chart dihitung dari bid, sedangkan watchlist dari mid. Bisa beda sekitar 0.01%.
- Tick yang datang saat candle sedang dimuat diabaikan (`ChartPanel`).
- History hanya 50 trade terakhir. Lihat bagian Stats.
- Di file desain, saldo contoh halaman Journal dan Stats berbeda karena datasetnya berbeda.
