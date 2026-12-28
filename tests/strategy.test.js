const assert = require("node:assert/strict");
const test = require("node:test");
const { calculateSignal } = require("../strategy");

function makeCandles(direction) {
  const closes = Array.from({ length: 80 }, (_, index) => direction === "BUY"
    ? 100 - index * 0.04 + Math.sin(index * 1.7) * 0.04
    : 100 + index * 0.04 + Math.sin(index * 1.7) * 0.04);
  const amplitude = direction === "BUY" ? 0.26 : 0.28;
  for (let index = 0; index < 4; index += 1) {
    const current = closes.length - 4 + index;
    closes[current] = closes[current - 1] + (direction === "BUY" ? amplitude : -amplitude);
  }
  return closes.map((close, index) => ({
    time: 1700000000 + index * 900,
    open: close + (direction === "BUY" ? -0.01 : 0.01),
    high: close + 0.12,
    low: close - 0.12,
    close,
    volume: 100
  }));
}

for (const direction of ["BUY", "SELL"]) {
  test(`${direction} signal produces 1R, 2R, and 3R targets`, () => {
    const signal = calculateSignal(makeCandles(direction));
    assert.equal(signal.direction, direction);
    const risk = Math.abs(signal.entry - signal.stop);
    const directionSign = direction === "BUY" ? 1 : -1;
    for (const [index, key] of ["tp1", "tp2", "tp3"].entries()) {
      const reward = (signal.targets[key] - signal.entry) * directionSign;
      assert.ok(Math.abs(reward - risk * (index + 1)) < 1e-8);
    }
  });
}

test("WAIT signal has no entry levels or targets", () => {
  const candles = Array.from({ length: 60 }, (_, index) => ({
    time: 1700000000 + index * 900,
    open: 100,
    high: 100.1,
    low: 99.9,
    close: 100,
    volume: 100
  }));
  const signal = calculateSignal(candles);
  assert.equal(signal.direction, "WAIT");
  assert.equal(signal.stop, null);
  assert.deepEqual(signal.targets, { tp1: null, tp2: null, tp3: null });
});

test("signal ranks all nine methods and selects the strongest qualifying setup", () => {
  const signal = calculateSignal(makeCandles("BUY"));
  assert.equal(signal.rankedStrategies.length, 9);
  assert.deepEqual(
    signal.rankedStrategies.map((candidate) => candidate.name).sort(),
    [
      "ATR trend / volatility",
      "Bollinger Bands",
      "EMA 9/21 + RSI",
      "MACD",
      "Moving-average ribbon",
      "Price action / candlestick",
      "Support and resistance",
      "Stochastic RSI",
      "Supertrend"
    ].sort()
  );
  assert.equal(signal.direction, "BUY");
  assert.equal(signal.selectedStrategy, signal.rankedStrategies.find((candidate) => candidate.direction !== "WAIT").name);
  assert.ok(signal.setupScore >= signal.minimumSignalScore);
  assert.ok(signal.rankedStrategies.every((candidate, index, ranked) =>
    index === 0 || ranked[index - 1].score >= candidate.score
  ));
});

test("invalid candle input is rejected", () => {
  assert.throws(() => calculateSignal([{ time: 1, open: 1, high: 1, low: 1, close: 1 }]), /At least 60/);
});
