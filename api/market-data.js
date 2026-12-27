async function fetchMarketCandles({ interval, outputsize }) {
  const apiKey = process.env.TWELVE_DATA_API_KEY;
  if (!apiKey) throw new Error("TWELVE_DATA_API_KEY is not configured.");
  if (!Number.isInteger(outputsize) || outputsize < 22 || outputsize > 5000) {
    throw new Error("Candle output size must be between 22 and 5000.");
  }

  const url = new URL("https://api.twelvedata.com/time_series");
  url.search = new URLSearchParams({
    symbol: process.env.MARKET_SYMBOL || "XAU/USD",
    interval,
    outputsize: String(outputsize),
    timezone: "UTC",
    format: "JSON",
    apikey: apiKey
  }).toString();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  let response;
  try {
    response = await fetch(url, { signal: controller.signal });
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Twelve Data request timed out.");
    throw new Error("Could not reach Twelve Data.");
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) throw new Error(`Twelve Data returned HTTP ${response.status}.`);

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Twelve Data returned invalid JSON.");
  }
  if (payload.status === "error") throw new Error(`Twelve Data error: ${payload.message || "request rejected"}.`);
  if (!Array.isArray(payload.values) || !payload.values.length) {
    throw new Error("Twelve Data returned no candle values.");
  }

  const candles = payload.values.map((value) => {
    const datetime = String(value.datetime || "").replace(" ", "T");
    const timestamp = Date.parse(/[zZ]|[+-]\d{2}:\d{2}$/.test(datetime) ? datetime : `${datetime}Z`);
    const candle = {
      time: Math.floor(timestamp / 1000),
      open: Number(value.open),
      high: Number(value.high),
      low: Number(value.low),
      close: Number(value.close),
      volume: Number(value.volume || 0)
    };
    if (![candle.time, candle.open, candle.high, candle.low, candle.close].every(Number.isFinite) ||
        candle.high < candle.low || candle.high < candle.open || candle.high < candle.close ||
        candle.low > candle.open || candle.low > candle.close) {
      throw new Error("Twelve Data returned an invalid OHLC candle.");
    }
    return candle;
  }).sort((left, right) => left.time - right.time);

  for (let index = 1; index < candles.length; index += 1) {
    if (candles[index].time === candles[index - 1].time) {
      throw new Error("Twelve Data returned duplicate candle timestamps.");
    }
  }
  return candles;
}

module.exports = { fetchMarketCandles };
