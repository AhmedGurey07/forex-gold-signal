# Aurum Daily Gold Signals

Dark-mode XAU/USD dashboard and Vercel daily email signal.

The dashboard embeds TradingView's Advanced Chart for OANDA:XAUUSD, with its native chart and drawing toolbars, EMA 9/21, and RSI 14. The dashboard controls switch between 5m, 15m, 1h, and 4h and support fullscreen. If a browser blocks the embedded chart, use the in-card link to open TradingView directly. The signal card shows a directional Entry/SL/TP1–TP3 position plan; the cross-origin TradingView chart cannot be automatically annotated by the dashboard, so use its Long/Short Position drawing tool to overlay one on the chart.

The shared signal engine scans nine methods on completed 15-minute candles: EMA 9/21 + RSI, MACD, Bollinger Bands, Supertrend, Stochastic RSI, ATR breakout/volatility, support and resistance, candlestick price action, and an 8/13/21/34/55 EMA ribbon. The dashboard displays their ranked directions and heuristic setup scores. The top candidate is used only when it meets the minimum score of 65; otherwise the result is WAIT. Scores are rule-based rankings, not probabilities or evidence of expected returns. The scan does not promise a trade every day.

The latest-signal card fetches `/api/latest-signal` when the dashboard opens and refreshes once per minute. This requires `TWELVE_DATA_API_KEY` on Vercel, but does not require Resend or email settings. If live data is unavailable, the card stays clearly marked as demo-only or shows the last available live signal.

## Daily email

The production Vercel Cron calls `/api/daily-signal` daily at 08:00 UTC. It fetches completed 15-minute XAU/USD candles from Twelve Data, applies the shared ranked strategy scan, and emails the result and full ranked breakdown through Resend.

- A qualifying BUY or SELL email includes Entry, SL, TP1 (1R), TP2 (2R), and TP3 (3R).
- Entry is the close of the confirming 15-minute signal candle; the dashboard labels demo-only prices so they are not mistaken for live entries.
- If the strategy does not qualify a trade, the email says WAIT and does not invent entry or target levels.
- If the market is closed, candles are stale, or the data provider fails, it emails a clearly marked WAIT/unavailable notice.
- The dashboard's in-browser demo and preferences are not the production scheduler.

## Previous BUY/SELL signals

The dashboard loads the five most recent qualifying daily BUY/SELL signals from `/api/signal-history`, calculated from completed 15-minute candles at 08:00 UTC. Each row includes Entry, SL, TP1–TP3, RSI, and the TP2 (2R) result after the following 24 hours. This endpoint uses Twelve Data and caches results for 15 minutes; it requires the app to be deployed with `TWELVE_DATA_API_KEY`. WAIT sessions are not shown in this trade-only list.

## Backtest historical candles

The backtest uses the same ranked multi-strategy signal function as the daily email, evaluates once per UTC session, and reports TP1/TP2/TP3 outcomes over the following 24 hours. It reports measured target-hit rates and sample counts; these are historical results, not confidence levels or guarantees of future performance.

Export XAU/USD 15-minute candles to CSV with `datetime` (UTC), `open`, `high`, `low`, and `close` columns, including enough candles before the first session for indicator warm-up and at least 24 hours of data after each trade. Then run:

```powershell
node backtest.js .\xauusd-15m.csv --session=08:00 --stop=swing
```

Use `--stop=atr` to test the ATR stop instead. If one candle touches both a stop and target, the backtest counts the stop first. Pending trades and sessions without fresh data are reported separately. Spreads, commissions, and slippage are not modeled, and daily trades are evaluated independently.

## Deploy to Vercel

1. Put this folder in a Git repository and import it into Vercel, or deploy the folder with the Vercel CLI (`vercel` to link it, then `vercel --prod`). Cron runs only on production deployments.
2. Add these variables in **Project Settings → Environment Variables**:
   - `CRON_SECRET`: random string of at least 16 characters.
   - `TWELVE_DATA_API_KEY`: Twelve Data API key with XAU/USD intraday candle access.
   - `RESEND_API_KEY`: Resend API key.
   - `RESEND_FROM`: sender address on a domain verified with Resend.
   - `ALERT_EMAIL_TO`: destination email address.
   - `MARKET_SYMBOL`: optional; defaults to `XAU/USD`.
   - `STOP_METHOD`: optional `swing` (default) or `atr`.
3. Redeploy to Production after adding variables. Confirm `/api/daily-signal` appears under the project's Cron Jobs/Schedules.

Do not commit real keys or put them in browser code. `.env.example` lists the required names; Vercel stores the real values.

The cron is configured in `vercel.json`. Change its schedule and redeploy if you want a different UTC send time. Vercel Hobby schedules have hourly precision, so the run may happen during the configured hour rather than at the exact minute. Cron jobs run every calendar day; when gold data is closed/stale, the email explicitly reports WAIT instead of reusing an old signal.

To test the endpoint manually, send an authenticated GET to `/api/daily-signal` with `Authorization: Bearer <CRON_SECRET>`. This sends a real email.
