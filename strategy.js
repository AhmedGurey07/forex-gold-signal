(function attachStrategy(root, factory) {
  const strategy = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = strategy;
  } else {
    root.AurumStrategy = strategy;
  }
})(globalThis, function createStrategy() {
  function ema(values, period) {
    if (!Array.isArray(values) || values.length < period || values.some((value) => !Number.isFinite(value))) {
      throw new Error(`EMA ${period} requires at least ${period} valid closing prices.`);
    }
    const multiplier = 2 / (period + 1);
    let result = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
    for (let index = period; index < values.length; index += 1) {
      result = (values[index] - result) * multiplier + result;
    }
    return result;
  }

  function rsi(values, period = 14) {
    if (!Array.isArray(values) || values.length <= period || values.some((value) => !Number.isFinite(value))) {
      throw new Error(`RSI ${period} requires at least ${period + 1} valid closing prices.`);
    }
    let gains = 0;
    let losses = 0;
    for (let index = 1; index <= period; index += 1) {
      const change = values[index] - values[index - 1];
      gains += Math.max(change, 0);
      losses += Math.max(-change, 0);
    }
    let averageGain = gains / period;
    let averageLoss = losses / period;
    for (let index = period + 1; index < values.length; index += 1) {
      const change = values[index] - values[index - 1];
      averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
      averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
    }
    if (averageLoss === 0) return averageGain === 0 ? 50 : 100;
    return 100 - 100 / (1 + averageGain / averageLoss);
  }

  function averageTrueRange(candles, period = 14) {
    if (candles.length <= period) throw new Error(`ATR ${period} requires at least ${period + 1} candles.`);
    const ranges = candles.slice(1).map((candle, index) => {
      const previousClose = candles[index].close;
      return Math.max(
        candle.high - candle.low,
        Math.abs(candle.high - previousClose),
        Math.abs(candle.low - previousClose)
      );
    });
    return ranges.slice(-period).reduce((sum, value) => sum + value, 0) / period;
  }

  function calculateSignal(candles, options = {}) {
    if (!Array.isArray(candles) || candles.length < 22) {
      throw new Error("At least 22 candles are required to evaluate EMA 9/21.");
    }
    for (const candle of candles) {
      if (![candle.open, candle.high, candle.low, candle.close, candle.time].every(Number.isFinite) ||
          candle.high < candle.low || candle.high < candle.open || candle.high < candle.close ||
          candle.low > candle.open || candle.low > candle.close) {
        throw new Error("Market data contains an invalid OHLCV candle.");
      }
    }
    const closes = candles.map((candle) => candle.close);
    const currentEma9 = ema(closes, 9);
    const currentEma21 = ema(closes, 21);
    const priorEma9 = ema(closes.slice(0, -1), 9);
    const priorEma21 = ema(closes.slice(0, -1), 21);
    const currentRsi = rsi(closes, 14);
    const crossedUp = priorEma9 <= priorEma21 && currentEma9 > currentEma21;
    const crossedDown = priorEma9 >= priorEma21 && currentEma9 < currentEma21;
    const buy = crossedUp && currentRsi > 50 && currentRsi < 70;
    const sell = crossedDown && currentRsi < 50 && currentRsi > 30;
    const direction = buy ? "BUY" : sell ? "SELL" : "WAIT";
    const latest = candles[candles.length - 1];
    const recent = candles.slice(-6, -1);
    let stop = null;
    let targets = { tp1: null, tp2: null, tp3: null };

    if (direction !== "WAIT") {
      const atr = averageTrueRange(candles, 14);
      const buffer = options.stopMethod === "atr" ? atr * 0.5 : 0;
      stop = direction === "BUY"
        ? (options.stopMethod === "atr"
          ? latest.close - buffer
          : Math.min(...recent.map((candle) => candle.low)) - buffer)
        : (options.stopMethod === "atr"
          ? latest.close + buffer
          : Math.max(...recent.map((candle) => candle.high)) + buffer);
      if (direction === "BUY" && stop >= latest.close) stop = latest.close - atr * 0.5;
      if (direction === "SELL" && stop <= latest.close) stop = latest.close + atr * 0.5;
      const risk = Math.abs(latest.close - stop);
      targets = {
        tp1: direction === "BUY" ? latest.close + risk : latest.close - risk,
        tp2: direction === "BUY" ? latest.close + risk * 2 : latest.close - risk * 2,
        tp3: direction === "BUY" ? latest.close + risk * 3 : latest.close - risk * 3
      };
    }

    return {
      direction,
      entry: latest.close,
      stop,
      targets,
      ema9: currentEma9,
      ema21: currentEma21,
      priorEma9,
      priorEma21,
      rsi: currentRsi,
      time: latest.time,
      candles: candles.length,
      crossedUp,
      crossedDown,
      buyRsi: currentRsi > 50 && currentRsi < 70,
      sellRsi: currentRsi < 50 && currentRsi > 30
    };
  }

  return { calculateSignal };
});
