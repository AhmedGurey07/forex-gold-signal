const { calculateSignal } = require("../strategy");
const { fetchMarketCandles } = require("./market-data");

const FIFTEEN_MINUTES_SECONDS = 15 * 60;
const MAX_CANDLE_AGE_SECONDS = 45 * 60;

function utcDate(date) {
  return date.toISOString().slice(0, 10);
}

function utcTimestamp(date) {
  return new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short"
  }).format(date);
}

function formatPrice(value) {
  return Number.isFinite(value)
    ? `$${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`
    : "—";
}

function makeWaitSignal(now, reason) {
  return {
    direction: "WAIT",
    entry: null,
    stop: null,
    targets: { tp1: null, tp2: null, tp3: null },
    ema9: null,
    ema21: null,
    rsi: null,
    time: Math.floor(now.getTime() / 1000),
    reason
  };
}

function formatEmail(signal) {
  const checkedAt = utcTimestamp(new Date(signal.time * 1000));
  const lines = [
    "AURUM · XAU/USD · ranked 15-minute strategy scan",
    `Daily signal: ${signal.direction}`,
    `Checked: ${checkedAt}`,
    ""
  ];

  if (signal.reason) lines.push(signal.reason, "");
  if (signal.selectedStrategy) {
    lines.push(`Top-ranked method: ${signal.selectedStrategy} · setup score ${signal.setupScore}/100.`);
  } else if (signal.topCandidate && signal.topCandidate.direction !== "WAIT") {
    lines.push(
      `Strongest candidate: ${signal.topCandidate.name} · ${signal.topCandidate.direction} · ` +
      `${signal.topCandidate.score}/100 (minimum ${signal.minimumSignalScore}).`
    );
  }
  if (Array.isArray(signal.rankedStrategies)) {
    lines.push(
      "",
      "Ranked strategy scan (heuristic setup scores, not probabilities):",
      ...signal.rankedStrategies.map((candidate, index) =>
        `${index + 1}. ${candidate.name}: ${candidate.direction}${candidate.score ? ` · ${candidate.score}/100` : ""} — ${candidate.reason}`
      ),
      ""
    );
  }
  if (signal.direction === "WAIT") {
    lines.push("No entry, stop loss, or take-profit levels are issued.");
  } else {
    lines.push(
      `Entry: ${formatPrice(signal.entry)}`,
      `Stop loss: ${formatPrice(signal.stop)}`,
      `TP1 (1R): ${formatPrice(signal.targets.tp1)}`,
      `TP2 (2R): ${formatPrice(signal.targets.tp2)}`,
      `TP3 (3R): ${formatPrice(signal.targets.tp3)}`
    );
  }

  if (Number.isFinite(signal.ema9)) lines.push(`EMA 9: ${formatPrice(signal.ema9)}`);
  if (Number.isFinite(signal.ema21)) lines.push(`EMA 21: ${formatPrice(signal.ema21)}`);
  if (Number.isFinite(signal.rsi)) lines.push(`RSI (14): ${signal.rsi.toFixed(1)}`);
  lines.push("", "Educational information only. Trading involves risk; this is not financial advice.");
  return lines.join("\n");
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

async function sendEmail(signal, date) {
  const { RESEND_API_KEY, ALERT_EMAIL_TO, RESEND_FROM } = process.env;
  if (!RESEND_API_KEY || !ALERT_EMAIL_TO || !RESEND_FROM) {
    throw new Error("Set RESEND_API_KEY, ALERT_EMAIL_TO, and RESEND_FROM in Vercel.");
  }

  const text = formatEmail(signal);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: RESEND_FROM,
      to: [ALERT_EMAIL_TO],
      subject: `Aurum · XAU/USD ${signal.direction} · ${date}`,
      text,
      html: `<div style="background:#0b0d10;color:#f1f3f5;padding:24px;font:14px/1.7 monospace"><pre style="white-space:pre-wrap">${escapeHtml(text)}</pre></div>`
    })
  });
  if (!response.ok) throw new Error(`Resend returned HTTP ${response.status}.`);
}

module.exports = async function dailySignalHandler(request, response) {
  if (request.method !== "GET") return response.status(405).json({ error: "Method not allowed." });
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return response.status(500).json({ error: "CRON_SECRET is not configured." });
  if (request.headers.authorization !== `Bearer ${cronSecret}`) {
    return response.status(401).json({ error: "Unauthorized." });
  }

  const now = new Date();
  const date = utcDate(now);
  let signal;
  try {
    const candles = await fetchMarketCandles({ interval: "15min", outputsize: 120 });
    const nowSeconds = Math.floor(now.getTime() / 1000);
    const completed = candles.filter((candle) => candle.time + FIFTEEN_MINUTES_SECONDS <= nowSeconds);
    const latest = completed[completed.length - 1];
    if (!latest || nowSeconds - (latest.time + FIFTEEN_MINUTES_SECONDS) > MAX_CANDLE_AGE_SECONDS) {
      signal = makeWaitSignal(now, "No fresh completed 15-minute candles; the market may be closed or the feed delayed.");
    } else {
      signal = calculateSignal(completed, { stopMethod: process.env.STOP_METHOD === "atr" ? "atr" : "swing" });
      if (signal.direction === "WAIT") {
        signal.reason = `No strategy reached the minimum setup score of ${signal.minimumSignalScore}. No trade today.`;
      }
    }
  } catch (error) {
    console.error(`Daily XAU/USD evaluation failed: ${error.message}`);
    signal = makeWaitSignal(now, "Live market data was unavailable; no trade signal was generated.");
  }

  try {
    await sendEmail(signal, date);
  } catch (error) {
    console.error(`Daily XAU/USD email delivery failed: ${error.message}`);
    return response.status(500).json({ error: "Daily signal email could not be sent. Check Vercel function logs." });
  }

  console.info(`Daily XAU/USD ${signal.direction} email sent for ${date}.`);
  return response.status(200).json({
    sent: true,
    direction: signal.direction,
    selectedStrategy: signal.selectedStrategy || null,
    setupScore: signal.setupScore || null,
    date
  });
};
