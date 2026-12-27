const fs = require("node:fs");
const path = require("node:path");
const { calculateSignal } = require("./strategy");

const CANDLE_SECONDS = 15 * 60;
const MAX_CANDLE_AGE_SECONDS = 45 * 60;
const LOOKBACK_CANDLES = 120;
const HOLD_SECONDS = 24 * 60 * 60;
const TARGETS = [
  ["tp1", 1],
  ["tp2", 2],
  ["tp3", 3]
];

function parseTimestamp(value, rowNumber) {
  const text = value.trim();
  const numeric = Number(text);
  const milliseconds = /^\d{13}$/.test(text) ? numeric : null;
  const seconds = /^\d{10}$/.test(text) ? numeric : null;
  const timestamp = milliseconds !== null
    ? Math.floor(milliseconds / 1000)
    : seconds !== null
      ? seconds
      : Date.parse(/[zZ]|[+-]\d{2}:\d{2}$/.test(text.replace(" ", "T"))
        ? text.replace(" ", "T")
        : `${text.replace(" ", "T")}Z`) / 1000;
  if (!Number.isFinite(timestamp)) throw new Error(`CSV row ${rowNumber} has an invalid timestamp.`);
  return Math.floor(timestamp);
}

function parseCandlesCsv(csv) {
  if (typeof csv !== "string" || !csv.trim()) throw new Error("The candle CSV is empty.");
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  const headers = lines[0].split(",").map((value) => value.trim().replace(/^"|"$/g, "").toLowerCase());
  const timeColumn = ["datetime", "time", "timestamp"].find((name) => headers.includes(name));
  const requiredColumns = [timeColumn, "open", "high", "low", "close"];
  if (requiredColumns.some((column) => !column)) {
    throw new Error("CSV must have datetime (or time/timestamp), open, high, low, and close columns.");
  }

  const candles = lines.slice(1).map((line, index) => {
    const rowNumber = index + 2;
    const fields = line.split(",").map((value) => value.trim().replace(/^"|"$/g, "").replace(/""/g, '"'));
    const values = Object.fromEntries(headers.map((header, column) => [header, fields[column]]));
    const candle = {
      time: parseTimestamp(values[timeColumn] || "", rowNumber),
      open: Number(values.open),
      high: Number(values.high),
      low: Number(values.low),
      close: Number(values.close)
    };
    if (![candle.open, candle.high, candle.low, candle.close].every(Number.isFinite) ||
        candle.high < candle.low || candle.high < candle.open || candle.high < candle.close ||
        candle.low > candle.open || candle.low > candle.close) {
      throw new Error(`CSV row ${rowNumber} has invalid OHLC values.`);
    }
    return candle;
  }).sort((left, right) => left.time - right.time);

  if (!candles.length) throw new Error("The candle CSV has no data rows.");
  for (let index = 1; index < candles.length; index += 1) {
    if (candles[index].time === candles[index - 1].time) {
      throw new Error(`The candle CSV contains duplicate timestamp ${candles[index].time}.`);
    }
  }
  return candles;
}

function parseSessionTime(value) {
  const match = typeof value === "string" ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value) : null;
  if (!match) throw new Error("Session time must be in 24-hour UTC format, such as 08:00.");
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function findLastCompletedCandle(candles, sessionTimestamp) {
  let low = 0;
  let high = candles.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (candles[middle].time + CANDLE_SECONDS <= sessionTimestamp) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

function resolveTarget(candles, entryIndex, sessionTimestamp, signal, multiple, key) {
  const risk = Math.abs(signal.entry - signal.stop);
  const sign = signal.direction === "BUY" ? 1 : -1;
  const target = signal.targets[key];
  const deadline = sessionTimestamp + HOLD_SECONDS;
  let lastCandle = null;

  for (let index = entryIndex + 1; index < candles.length; index += 1) {
    const candle = candles[index];
    if (candle.time + CANDLE_SECONDS > deadline) break;
    lastCandle = candle;
    const stopHit = sign > 0 ? candle.low <= signal.stop : candle.high >= signal.stop;
    const targetHit = sign > 0 ? candle.high >= target : candle.low <= target;

    if (stopHit) {
      const gappedPastStop = sign > 0 ? candle.open < signal.stop : candle.open > signal.stop;
      const exit = gappedPastStop ? candle.open : signal.stop;
      return { result: "LOSS", r: sign * (exit - signal.entry) / risk };
    }
    if (targetHit) return { result: "WIN", r: multiple };
  }

  const dataCoversDeadline = candles[candles.length - 1].time + CANDLE_SECONDS >= deadline;
  if (!dataCoversDeadline) return { result: "PENDING", r: null };
  if (!lastCandle) return { result: "NO_DATA", r: null };
  return {
    result: "EXPIRED",
    r: sign * (lastCandle.close - signal.entry) / risk
  };
}

function summarizeTarget(results) {
  const summary = { wins: 0, losses: 0, expired: 0, pending: 0, noData: 0, netR: 0 };
  for (const { result, r } of results) {
    if (result === "WIN") summary.wins += 1;
    else if (result === "LOSS") summary.losses += 1;
    else if (result === "EXPIRED") summary.expired += 1;
    else if (result === "PENDING") summary.pending += 1;
    else summary.noData += 1;
    if (Number.isFinite(r)) summary.netR += r;
  }
  const closed = summary.wins + summary.losses + summary.expired;
  return {
    ...summary,
    closed,
    targetHitRate: closed ? (summary.wins / closed) * 100 : null,
    averageR: closed ? summary.netR / closed : null
  };
}

function runBacktest(candles, options = {}) {
  if (!Array.isArray(candles) || !candles.length) throw new Error("At least one candle is required.");
  const sessionLabel = options.sessionTime === undefined ? "08:00" : options.sessionTime;
  const sessionTime = parseSessionTime(sessionLabel);
  const stopMethod = options.stopMethod === undefined ? "swing" : options.stopMethod;
  if (!["swing", "atr"].includes(stopMethod)) throw new Error("Stop method must be swing or atr.");
  for (const candle of candles) {
    if (![candle.time, candle.open, candle.high, candle.low, candle.close].every(Number.isFinite) ||
        candle.high < candle.low || candle.high < candle.open || candle.high < candle.close ||
        candle.low > candle.open || candle.low > candle.close) {
      throw new Error("Market data contains an invalid OHLC candle.");
    }
  }
  const sorted = candles.slice().sort((left, right) => left.time - right.time);
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index].time === sorted[index - 1].time) throw new Error("Market data contains duplicate candle timestamps.");
  }

  const firstDay = new Date(sorted[0].time * 1000);
  const lastDay = new Date(sorted[sorted.length - 1].time * 1000);
  const day = Date.UTC(firstDay.getUTCFullYear(), firstDay.getUTCMonth(), firstDay.getUTCDate());
  const finalDay = Date.UTC(lastDay.getUTCFullYear(), lastDay.getUTCMonth(), lastDay.getUTCDate());
  const trades = [];
  let evaluatedSessions = 0;
  let waitSessions = 0;
  let staleSessions = 0;
  let insufficientHistorySessions = 0;

  for (let date = day; date <= finalDay; date += 24 * 60 * 60 * 1000) {
    const sessionTimestamp = Math.floor(date / 1000) + sessionTime.hour * 3600 + sessionTime.minute * 60;
    const candleIndex = findLastCompletedCandle(sorted, sessionTimestamp);
    const latest = sorted[candleIndex];
    if (!latest || sessionTimestamp - (latest.time + CANDLE_SECONDS) > MAX_CANDLE_AGE_SECONDS) {
      staleSessions += 1;
      continue;
    }

    const window = sorted.slice(Math.max(0, candleIndex + 1 - LOOKBACK_CANDLES), candleIndex + 1);
    if (window.length < LOOKBACK_CANDLES) {
      insufficientHistorySessions += 1;
      continue;
    }
    const signal = calculateSignal(window, { stopMethod });
    evaluatedSessions += 1;
    if (signal.direction === "WAIT") {
      waitSessions += 1;
      continue;
    }
    const dateString = new Date(sessionTimestamp * 1000).toISOString().slice(0, 10);
    const outcomes = Object.fromEntries(TARGETS.map(([key, multiple]) => [
      key,
      resolveTarget(sorted, candleIndex, sessionTimestamp, signal, multiple, key)
    ]));
    trades.push({
      date: dateString,
      direction: signal.direction,
      entry: signal.entry,
      stop: signal.stop,
      rsi: signal.rsi,
      time: signal.time,
      outcomes
    });
  }

  return {
    sessionTime: sessionLabel,
    stopMethod,
    evaluatedSessions,
    waitSessions,
    staleSessions,
    insufficientHistorySessions,
    trades,
    targets: Object.fromEntries(TARGETS.map(([key]) => [
      key,
      summarizeTarget(trades.map((trade) => trade.outcomes[key]))
    ]))
  };
}

function formatReport(report) {
  const lines = [
    `Gold 15-minute backtest · ${report.sessionTime} UTC · ${report.stopMethod} stop`,
    `Sessions evaluated: ${report.evaluatedSessions} · WAIT: ${report.waitSessions} · stale: ${report.staleSessions} · ` +
    `insufficient warm-up: ${report.insufficientHistorySessions}`,
    `Trades: ${report.trades.length}`
  ];
  for (const [key, multiple] of TARGETS) {
    const result = report.targets[key];
    const rate = result.targetHitRate === null ? "n/a" : `${result.targetHitRate.toFixed(1)}%`;
    const average = result.averageR === null ? "n/a" : `${result.averageR.toFixed(2)}R`;
    lines.push(
      `${key.toUpperCase()} (${multiple}R): hit rate ${rate} · ${result.wins} wins / ${result.losses} losses / ` +
      `${result.expired} expired · ${result.pending} pending · ${result.noData} no-data · net ${result.netR.toFixed(2)}R · avg ${average}`
    );
  }
  if (report.trades.length) {
    lines.push("Trade log:");
    for (const trade of report.trades) {
      lines.push(
        `${trade.date} ${trade.direction} · RSI ${trade.rsi.toFixed(1)} · ` +
        `TP1 ${trade.outcomes.tp1.result} · TP2 ${trade.outcomes.tp2.result} · TP3 ${trade.outcomes.tp3.result}`
      );
    }
  }
  lines.push(
    "Historical results are not a probability of future success. No spreads, commissions, or slippage are modeled; " +
    "if a candle touches both stop and target, the stop is counted first."
  );
  return lines.join("\n");
}

function parseArguments(args) {
  const input = args.find((argument) => !argument.startsWith("--"));
  const options = { sessionTime: "08:00", stopMethod: "swing" };
  for (const argument of args.filter((value) => value.startsWith("--"))) {
    const [key, value] = argument.slice(2).split("=", 2);
    if (key === "session") options.sessionTime = value;
    else if (key === "stop" && ["swing", "atr"].includes(value)) options.stopMethod = value;
    else throw new Error(`Unknown or invalid option: ${argument}`);
  }
  if (!input) throw new Error("Usage: node backtest.js <15m-candles.csv> [--session=08:00] [--stop=swing|atr]");
  return { input, options };
}

if (require.main === module) {
  try {
    const { input, options } = parseArguments(process.argv.slice(2));
    const candles = parseCandlesCsv(fs.readFileSync(path.resolve(input), "utf8"));
    const report = runBacktest(candles, options);
    console.log(formatReport(report));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { formatReport, parseCandlesCsv, runBacktest };
