const assert = require("node:assert/strict");
const test = require("node:test");
const { calculateSignal } = require("../strategy");
const { parseCandlesCsv, runBacktest } = require("../backtest");

function makeSignalCandles(direction, sessionTimestamp) {
  const closes = Array.from({ length: 120 }, (_, index) => direction === "BUY"
    ? 100 - index * 0.04 + Math.sin(index * 1.7) * 0.04
    : 100 + index * 0.04 + Math.sin(index * 1.7) * 0.04);
  const amplitude = direction === "BUY" ? 0.26 : 0.28;
  for (let index = 0; index < 4; index += 1) {
    const current = closes.length - 4 + index;
    closes[current] = closes[current - 1] + (direction === "BUY" ? amplitude : -amplitude);
  }
  return closes.map((close, index) => ({
    time: sessionTimestamp - (closes.length - index) * 900,
    open: close + (direction === "BUY" ? -0.01 : 0.01),
    high: close + 0.12,
    low: close - 0.12,
    close
  }));
}

function makeBacktestCandles({ hitTarget = false, hitStop = false } = {}) {
  const session = Date.parse("2026-06-01T08:00:00Z") / 1000;
  const warmup = makeSignalCandles("BUY", session);
  const signal = calculateSignal(warmup);
  const risk = Math.abs(signal.entry - signal.stop);
  let previousClose = signal.entry;
  const future = Array.from({ length: 96 }, (_, index) => {
    const candle = {
      time: session + index * 900,
      open: previousClose,
      high: previousClose + 0.01,
      low: previousClose - 0.01,
      close: previousClose
    };
    if (index === 0 && hitTarget) {
      candle.high = signal.entry + risk * 1.5;
      candle.low = hitStop ? signal.stop - 0.01 : signal.entry - risk * 0.1;
      candle.close = signal.entry + risk * 0.2;
    }
    previousClose = candle.close;
    return candle;
  });
  return [...warmup, ...future];
}

test("CSV parser accepts ISO UTC candles and sorts them chronologically", () => {
  const candles = parseCandlesCsv([
    "datetime,open,high,low,close,volume",
    "2026-06-01 08:05:00,101,102,100,101.5,12",
    "2026-06-01 08:00:00,100,101,99,100.5,10"
  ].join("\n"));
  assert.equal(candles[0].time, Date.parse("2026-06-01T08:00:00Z") / 1000);
  assert.equal(candles.length, 2);
});

test("backtest evaluates once at session time and reports TP1 hits", () => {
  const report = runBacktest(makeBacktestCandles({ hitTarget: true }), { sessionTime: "08:00" });
  assert.equal(report.trades.length, 1);
  assert.equal(report.trades[0].direction, "BUY");
  assert.equal(report.targets.tp1.wins, 1);
  assert.equal(report.targets.tp1.targetHitRate, 100);
  assert.equal(report.targets.tp2.expired, 1);
  assert.equal(report.targets.tp3.expired, 1);
});

test("if stop and target are both touched in one candle, backtest counts the stop first", () => {
  const report = runBacktest(makeBacktestCandles({ hitTarget: true, hitStop: true }));
  assert.equal(report.targets.tp1.losses, 1);
  assert.equal(report.targets.tp1.wins, 0);
});

test("backtest marks trades pending when the supplied data ends before the holding window", () => {
  const session = Date.parse("2026-06-01T08:00:00Z") / 1000;
  const report = runBacktest(makeSignalCandles("BUY", session));
  assert.equal(report.trades.length, 1);
  assert.equal(report.targets.tp1.pending, 1);
  assert.equal(report.targets.tp1.targetHitRate, null);
});

test("backtest rejects invalid session and stop settings", () => {
  const candles = makeSignalCandles("BUY", Date.parse("2026-06-01T08:00:00Z") / 1000);
  assert.throws(() => runBacktest(candles, { sessionTime: "25:00" }), /Session time must be/);
  assert.throws(() => runBacktest(candles, { stopMethod: "unknown" }), /Stop method must be/);
});
