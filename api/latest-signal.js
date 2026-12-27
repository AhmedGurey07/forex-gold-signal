const { calculateSignal } = require("../strategy");
const { fetchMarketCandles } = require("./market-data");

const CANDLE_SECONDS = 15 * 60;
const MAX_CANDLE_AGE_SECONDS = 45 * 60;

module.exports = async function latestSignalHandler(request, response) {
  if (request.method !== "GET") return response.status(405).json({ error: "Method not allowed." });
  response.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=30");

  try {
    const candles = await fetchMarketCandles({ interval: "15min", outputsize: 120 });
    const nowSeconds = Math.floor(Date.now() / 1000);
    const completed = candles.filter((candle) => candle.time + CANDLE_SECONDS <= nowSeconds);
    const latest = completed[completed.length - 1];
    if (!latest || nowSeconds - (latest.time + CANDLE_SECONDS) > MAX_CANDLE_AGE_SECONDS) {
      return response.status(503).json({
        error: "No fresh completed 15-minute XAU/USD candle is available; the market may be closed or the feed delayed."
      });
    }

    const signal = calculateSignal(completed, {
      stopMethod: process.env.STOP_METHOD === "atr" ? "atr" : "swing"
    });
    return response.status(200).json({ signal, source: "Twelve Data", interval: "15min" });
  } catch (error) {
    console.error(`Latest XAU/USD signal failed: ${error.message}`);
    return response.status(502).json({ error: "Live signal unavailable. Check Twelve Data configuration and function logs." });
  }
};
