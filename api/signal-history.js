const { runBacktest } = require("../backtest");
const { fetchMarketCandles } = require("./market-data");

function mapResult(outcome) {
  if (outcome.result === "WIN") return "Win";
  if (outcome.result === "LOSS") return "Loss";
  if (outcome.result === "PENDING") return "Pending";
  if (outcome.result === "EXPIRED") return "Expired";
  return "No Data";
}

function formatSignal(trade) {
  const risk = Math.abs(trade.entry - trade.stop);
  const sign = trade.direction === "BUY" ? 1 : -1;
  return {
    date: trade.date,
    direction: trade.direction,
    entry: trade.entry,
    stop: trade.stop,
    targets: {
      tp1: trade.entry + sign * risk,
      tp2: trade.entry + sign * risk * 2,
      tp3: trade.entry + sign * risk * 3
    },
    rsi: trade.rsi,
    result: mapResult(trade.outcomes.tp2),
    r: trade.outcomes.tp2.r
  };
}

module.exports = async function signalHistoryHandler(request, response) {
  if (request.method !== "GET") return response.status(405).json({ error: "Method not allowed." });
  response.setHeader("Cache-Control", "public, s-maxage=900, stale-while-revalidate=900");

  try {
    const candles = await fetchMarketCandles({ interval: "15min", outputsize: 1500 });
    const report = runBacktest(candles, {
      sessionTime: "08:00",
      stopMethod: process.env.STOP_METHOD === "atr" ? "atr" : "swing"
    });
    const signals = report.trades.slice(-5).reverse().map(formatSignal);
    return response.status(200).json({ signals, evaluatedSessions: report.evaluatedSessions });
  } catch (error) {
    console.error(`XAU/USD signal history failed: ${error.message}`);
    return response.status(502).json({ error: "Live signal history is unavailable. Check market-data configuration and function logs." });
  }
};
