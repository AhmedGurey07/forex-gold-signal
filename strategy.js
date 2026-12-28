(function attachStrategy(root, factory) {
  const strategy = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = strategy;
  } else {
    root.AurumStrategy = strategy;
  }
})(globalThis, function createStrategy() {
  const MINIMUM_SIGNAL_SCORE = 65;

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

  function emaSeries(values, period) {
    const results = Array(values.length).fill(null);
    if (values.length < period) return results;
    const multiplier = 2 / (period + 1);
    let current = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
    results[period - 1] = current;
    for (let index = period; index < values.length; index += 1) {
      current = (values[index] - current) * multiplier + current;
      results[index] = current;
    }
    return results;
  }

  function rsiSeries(values, period = 14) {
    const results = Array(values.length).fill(null);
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
    results[period] = averageLoss === 0
      ? averageGain === 0 ? 50 : 100
      : 100 - 100 / (1 + averageGain / averageLoss);
    for (let index = period + 1; index < values.length; index += 1) {
      const change = values[index] - values[index - 1];
      averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
      averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
      results[index] = averageLoss === 0
        ? averageGain === 0 ? 50 : 100
        : 100 - 100 / (1 + averageGain / averageLoss);
    }
    return results;
  }

  function rsi(values, period = 14) {
    return rsiSeries(values, period).at(-1);
  }

  function trueRanges(candles) {
    return candles.map((candle, index) => {
      if (index === 0) return candle.high - candle.low;
      const previousClose = candles[index - 1].close;
      return Math.max(
        candle.high - candle.low,
        Math.abs(candle.high - previousClose),
        Math.abs(candle.low - previousClose)
      );
    });
  }

  function averageTrueRange(candles, period = 14) {
    if (candles.length <= period) throw new Error(`ATR ${period} requires at least ${period + 1} candles.`);
    const ranges = trueRanges(candles);
    return ranges.slice(-period).reduce((sum, value) => sum + value, 0) / period;
  }

  function mean(values) {
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  function standardDeviation(values, average = mean(values)) {
    return Math.sqrt(mean(values.map((value) => (value - average) ** 2)));
  }

  function calculateSupertrend(candles, period = 10, factor = 3) {
    const ranges = trueRanges(candles);
    let atr = mean(ranges.slice(0, period));
    let upper = null;
    let lower = null;
    let trend = null;
    let priorTrend = null;
    let previousClose = candles[period - 1].close;

    for (let index = period; index < candles.length; index += 1) {
      atr = (atr * (period - 1) + ranges[index]) / period;
      const midpoint = (candles[index].high + candles[index].low) / 2;
      const basicUpper = midpoint + factor * atr;
      const basicLower = midpoint - factor * atr;
      const nextUpper = upper === null || basicUpper < upper || previousClose > upper ? basicUpper : upper;
      const nextLower = lower === null || basicLower > lower || previousClose < lower ? basicLower : lower;
      priorTrend = trend;
      if (trend === null) trend = candles[index].close >= midpoint ? "BUY" : "SELL";
      else if (trend === "SELL" && candles[index].close > nextUpper) trend = "BUY";
      else if (trend === "BUY" && candles[index].close < nextLower) trend = "SELL";
      upper = nextUpper;
      lower = nextLower;
      previousClose = candles[index].close;
    }

    const previous = candles[candles.length - 2];
    const latest = candles[candles.length - 1];
    const flipped = priorTrend !== null && priorTrend !== trend;
    return { direction: trend, line: trend === "BUY" ? lower : upper, flipped, atr };
  }

  function makeCandidate(name, direction, score, reason) {
    return { name, direction, score, reason };
  }

  function calculateStrategies(candles, context) {
    const { closes, latest, previous, currentEma9, currentEma21, priorEma9, priorEma21, currentRsi, atr } = context;
    const candidates = [];
    const crossedUp = priorEma9 <= priorEma21 && currentEma9 > currentEma21;
    const crossedDown = priorEma9 >= priorEma21 && currentEma9 < currentEma21;

    const emaDirection = currentEma9 > currentEma21 && currentRsi > 50 && currentRsi < 70
      ? "BUY"
      : currentEma9 < currentEma21 && currentRsi < 50 && currentRsi > 30
        ? "SELL"
        : "WAIT";
    const emaDistance = Math.abs(currentEma9 - currentEma21) / atr;
    const emaScore = emaDirection === "WAIT" ? 0 : Math.min(
      95,
      65 + (emaDistance > 0.15 ? 8 : 0) +
        ((emaDirection === "BUY" && crossedUp) || (emaDirection === "SELL" && crossedDown) ? 10 : 0)
    );
    candidates.push(makeCandidate(
      "EMA 9/21 + RSI",
      emaDirection,
      emaScore,
      emaDirection === "WAIT"
        ? "EMA trend and RSI are not aligned in a non-extreme range."
        : `EMA trend and RSI ${currentRsi.toFixed(1)} align ${emaDirection === "BUY" ? "bullishly" : "bearishly"}.`
    ));

    const ema12 = emaSeries(closes, 12);
    const ema26 = emaSeries(closes, 26);
    const macdLine = ema12.map((value, index) =>
      value === null || ema26[index] === null ? null : value - ema26[index]
    );
    const validMacd = macdLine.filter((value) => value !== null);
    const macdSignalValues = emaSeries(validMacd, 9);
    const macdOffset = macdLine.length - validMacd.length;
    const macdSignal = Array(macdOffset).fill(null).concat(macdSignalValues);
    const currentMacd = macdLine.at(-1);
    const priorHistogram = macdLine.at(-2) - macdSignal.at(-2);
    const histogram = currentMacd - macdSignal.at(-1);
    const macdDirection = histogram > 0 && currentMacd > 0
      ? "BUY"
      : histogram < 0 && currentMacd < 0
        ? "SELL"
        : "WAIT";
    candidates.push(makeCandidate(
      "MACD",
      macdDirection,
      macdDirection === "WAIT" ? 0 : 68 + (Math.sign(histogram) === Math.sign(priorHistogram) ? 7 : 0),
      macdDirection === "WAIT" ? "MACD has no confirmed directional alignment." : "MACD line and histogram confirm trend direction."
    ));

    const bandCloses = closes.slice(-20);
    const bandAverage = mean(bandCloses);
    const bandWidth = 2 * standardDeviation(bandCloses, bandAverage);
    const upperBand = bandAverage + bandWidth;
    const lowerBand = bandAverage - bandWidth;
    const bandDirection = latest.close > upperBand
      ? "BUY"
      : latest.close < lowerBand
        ? "SELL"
        : "WAIT";
    candidates.push(makeCandidate(
      "Bollinger Bands",
      bandDirection,
      bandDirection === "WAIT" ? 0 : 70 + (
        (bandDirection === "BUY" && latest.close > previous.high) ||
        (bandDirection === "SELL" && latest.close < previous.low) ? 8 : 0
      ),
      bandDirection === "WAIT" ? "Price has not closed outside the 20-period bands." : "Close broke outside the 20-period, 2σ band."
    ));

    const supertrend = calculateSupertrend(candles);
    const supertrendMove = Math.abs(latest.close - candles[candles.length - 15].close) > supertrend.atr * 2;
    const supertrendDirection = supertrend.flipped || supertrendMove ? supertrend.direction : "WAIT";
    candidates.push(makeCandidate(
      "Supertrend",
      supertrendDirection,
      supertrendDirection === "WAIT"
        ? 0
        : Math.min(95, 65 + (supertrend.flipped ? 12 : 0) + (Math.abs(latest.close - supertrend.line) > supertrend.atr * 0.3 ? 5 : 0)),
      supertrendDirection === "WAIT"
        ? "No recent Supertrend flip or sustained 15-candle move."
        : `${supertrend.direction === "BUY" ? "Price is above" : "Price is below"} the Supertrend line${supertrend.flipped ? " after a trend flip" : ""}.`
    ));

    const rsiValues = rsiSeries(closes);
    const stochRsi = [];
    for (let index = 27; index < rsiValues.length; index += 1) {
      const window = rsiValues.slice(index - 13, index + 1);
      if (window.some((value) => value === null)) {
        stochRsi.push(null);
        continue;
      }
      const low = Math.min(...window);
      const high = Math.max(...window);
      stochRsi.push(high === low ? 50 : ((rsiValues[index] - low) / (high - low)) * 100);
    }
    const stochPrevious = stochRsi.at(-2);
    const stochCurrent = stochRsi.at(-1);
    const stochBeforePrevious = stochRsi.at(-3);
    const stochDirection = stochPrevious <= 20 && stochCurrent > stochPrevious && stochBeforePrevious >= stochPrevious
      ? "BUY"
      : stochPrevious >= 80 && stochCurrent < stochPrevious && stochBeforePrevious <= stochPrevious
        ? "SELL"
        : "WAIT";
    candidates.push(makeCandidate(
      "Stochastic RSI",
      stochDirection,
      stochDirection === "WAIT" ? 0 : 68,
      stochDirection === "WAIT" ? "No reversal from a Stoch RSI extreme is confirmed." : `Stoch RSI reversed from an extreme (${stochCurrent.toFixed(1)}).`
    ));

    const ranges = trueRanges(candles);
    const previousAtr = mean(ranges.slice(-15, -1));
    const priorCandles = candles.slice(-21, -1);
    const highestHigh = Math.max(...priorCandles.map((candle) => candle.high));
    const lowestLow = Math.min(...priorCandles.map((candle) => candle.low));
    const volatilityExpanded = atr > previousAtr;
    const atrDirection = volatilityExpanded && latest.close > highestHigh
      ? "BUY"
      : volatilityExpanded && latest.close < lowestLow
        ? "SELL"
        : "WAIT";
    candidates.push(makeCandidate(
      "ATR trend / volatility",
      atrDirection,
      atrDirection === "WAIT" ? 0 : 78,
      atrDirection === "WAIT" ? "No 20-candle breakout with rising ATR." : "20-candle breakout confirmed by rising ATR."
    ));

    const structureCandles = candles.slice(-31, -1);
    const support = Math.min(...structureCandles.map((candle) => candle.low));
    const resistance = Math.max(...structureCandles.map((candle) => candle.high));
    const nearSupport = latest.low <= support + atr * 0.25 && latest.close > support && latest.close > latest.open;
    const nearResistance = latest.high >= resistance - atr * 0.25 && latest.close < resistance && latest.close < latest.open;
    const brokeResistance = latest.close > resistance && latest.close > latest.open;
    const brokeSupport = latest.close < support && latest.close < latest.open;
    const structureDirection = nearSupport || brokeResistance
      ? "BUY"
      : nearResistance || brokeSupport
        ? "SELL"
        : "WAIT";
    candidates.push(makeCandidate(
      "Support and resistance",
      structureDirection,
      structureDirection === "WAIT" ? 0 : brokeResistance || brokeSupport ? 76 : 70,
      structureDirection === "WAIT"
        ? "No support bounce, resistance rejection, or confirmed level break."
        : brokeResistance || brokeSupport ? "Price closed through a recent 30-candle level." : "Price reacted at a recent 30-candle level."
    ));

    const body = Math.abs(latest.close - latest.open);
    const range = latest.high - latest.low;
    const priorBody = Math.abs(previous.close - previous.open);
    const bullishEngulfing = previous.close < previous.open && latest.close > latest.open &&
      latest.open <= previous.close && latest.close >= previous.open && body > priorBody;
    const bearishEngulfing = previous.close > previous.open && latest.close < latest.open &&
      latest.open >= previous.close && latest.close <= previous.open && body > priorBody;
    const lowerWick = Math.min(latest.open, latest.close) - latest.low;
    const upperWick = latest.high - Math.max(latest.open, latest.close);
    const bullishPin = range > 0 && lowerWick >= body * 2 && upperWick <= body && latest.close > latest.low + range * 0.65;
    const bearishPin = range > 0 && upperWick >= body * 2 && lowerWick <= body && latest.close < latest.low + range * 0.35;
    const priceActionDirection = bullishEngulfing || bullishPin
      ? "BUY"
      : bearishEngulfing || bearishPin
        ? "SELL"
        : "WAIT";
    const namedPattern = bullishEngulfing || bearishEngulfing ? "engulfing candle" : "pin-bar rejection";
    candidates.push(makeCandidate(
      "Price action / candlestick",
      priceActionDirection,
      priceActionDirection === "WAIT" ? 0 : bullishEngulfing || bearishEngulfing ? 76 : 70,
      priceActionDirection === "WAIT" ? "No qualifying engulfing candle or pin-bar rejection." : `Confirmed ${namedPattern}.`
    ));

    const ribbonPeriods = [8, 13, 21, 34, 55];
    const ribbon = ribbonPeriods.map((period) => ema(closes, period));
    const priorEma8 = ema(closes.slice(0, -3), 8);
    const ribbonBullish = ribbon.every((value, index) => index === 0 || ribbon[index - 1] > value) &&
      latest.close > ribbon[4] && ribbon[0] - priorEma8 > atr * 0.1;
    const ribbonBearish = ribbon.every((value, index) => index === 0 || ribbon[index - 1] < value) &&
      latest.close < ribbon[4] && priorEma8 - ribbon[0] > atr * 0.1;
    const ribbonDirection = ribbonBullish ? "BUY" : ribbonBearish ? "SELL" : "WAIT";
    candidates.push(makeCandidate(
      "Moving-average ribbon",
      ribbonDirection,
      ribbonDirection === "WAIT" ? 0 : 72 + (Math.abs(ribbon[0] - ribbon[4]) > atr * 0.5 ? 6 : 0),
      ribbonDirection === "WAIT" ? "The 8/13/21/34/55 EMA ribbon is not fully stacked." : "The 8/13/21/34/55 EMA ribbon is fully stacked."
    ));

    return candidates.sort((left, right) =>
      right.score - left.score || left.name.localeCompare(right.name)
    );
  }

  function calculateSignal(candles, options = {}) {
    if (!Array.isArray(candles) || candles.length < 60) {
      throw new Error("At least 60 candles are required to evaluate the full strategy set.");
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
    const atr = averageTrueRange(candles, 14);
    const latest = candles[candles.length - 1];
    const previous = candles[candles.length - 2];
    const rankedStrategies = calculateStrategies(candles, {
      closes, latest, previous, currentEma9, currentEma21, priorEma9, priorEma21, currentRsi, atr
    });
    const bestCandidate = rankedStrategies.find((candidate) => candidate.direction !== "WAIT");
    const direction = bestCandidate && bestCandidate.score >= MINIMUM_SIGNAL_SCORE
      ? bestCandidate.direction
      : "WAIT";
    const recent = candles.slice(-6, -1);
    let stop = null;
    let targets = { tp1: null, tp2: null, tp3: null };

    if (direction !== "WAIT") {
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

    const crossedUp = priorEma9 <= priorEma21 && currentEma9 > currentEma21;
    const crossedDown = priorEma9 >= priorEma21 && currentEma9 < currentEma21;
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
      sellRsi: currentRsi < 50 && currentRsi > 30,
      selectedStrategy: direction === "WAIT" ? null : bestCandidate.name,
      topCandidate: bestCandidate,
      setupScore: bestCandidate && bestCandidate.score >= MINIMUM_SIGNAL_SCORE ? bestCandidate.score : null,
      minimumSignalScore: MINIMUM_SIGNAL_SCORE,
      rankedStrategies
    };
  }

  return { calculateSignal };
});
