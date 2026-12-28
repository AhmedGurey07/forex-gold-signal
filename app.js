const STORAGE_KEYS = {
  settings: "aurum.settings.v1"
};

const SIGNAL_INTERVAL_MINUTES = 15;

const CHART_INTERVALS = {
  "5": { label: "5 minute", shortLabel: "5m" },
  "15": { label: "15 minute", shortLabel: "15m" },
  "60": { label: "1 hour", shortLabel: "1h" },
  "240": { label: "4 hour", shortLabel: "4h" }
};

const defaultSettings = {
  sessionTime: "08:00",
  sessionName: "London Open",
  stopMethod: "swing"
};

const numberFormat = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 3
});

const { calculateSignal } = window.AurumStrategy;
let settings = loadSettings();
let lastSignal = null;
let lastSignalIsDemo = false;
let toastTimer;
let chartInterval = String(SIGNAL_INTERVAL_MINUTES);
let chartLoadTimer;

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.settings) || "null");
    return { ...defaultSettings, ...(saved || {}) };
  } catch (error) {
    console.error("Could not read saved settings.", error);
    return { ...defaultSettings };
  }
}

function saveLocal(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.error(`Could not save ${key}.`, error);
    showToast("Your browser could not save this preference. Check storage settings.");
    return false;
  }
}

function createDemoCandles(count = 120) {
  const candles = [];
  const now = Date.now();
  let close = 2632.4;
  for (let index = 0; index < count; index += 1) {
    const cycle = index % 34;
    const drift = cycle < 17 ? 0.13 : -0.12;
    const wave = Math.sin(index * 0.7) * 0.44 + Math.cos(index * 0.22) * 0.16;
    const open = close;
    close += drift + wave;
    const spread = 0.34 + Math.abs(Math.sin(index * 0.51)) * 0.38;
    candles.push({
      time: Math.floor((now - (count - index) * SIGNAL_INTERVAL_MINUTES * 60 * 1000) / 1000),
      open,
      high: Math.max(open, close) + spread,
      low: Math.min(open, close) - spread * 0.92,
      close,
      volume: Math.round(90 + Math.abs(wave) * 140)
    });
  }
  return candles;
}

function formatPrice(value) {
  return Number.isFinite(value) ? `$${numberFormat.format(value)}` : "—";
}

function formatDate(date, options = { month: "short", day: "numeric", year: "numeric" }) {
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(date);
}

function formatTime(timestamp) {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short"
  }).format(new Date(timestamp * 1000));
}

function setIndicatorResult(elementId, status, label) {
  const element = document.getElementById(elementId);
  element.textContent = label;
  element.classList.toggle("pass", status === "pass");
  element.classList.toggle("fail", status === "fail");
}

function renderStrategyRankings(strategies) {
  const list = document.getElementById("strategy-list");
  list.replaceChildren();
  for (const [index, strategy] of strategies.entries()) {
    const item = document.createElement("li");
    item.className = `strategy-item ${strategy.direction.toLowerCase()}${index === 0 && strategy.score > 0 ? " is-top-ranked" : ""}`;

    const rank = document.createElement("span");
    rank.className = "strategy-rank";
    rank.textContent = String(index + 1).padStart(2, "0");

    const details = document.createElement("div");
    details.className = "strategy-details";
    const name = document.createElement("strong");
    name.textContent = strategy.name;
    const reason = document.createElement("span");
    reason.textContent = strategy.reason;
    details.append(name, reason);

    const direction = document.createElement("span");
    direction.className = `strategy-direction ${strategy.direction.toLowerCase()}`;
    direction.textContent = strategy.direction;

    const score = document.createElement("span");
    score.className = "strategy-score";
    score.textContent = strategy.score ? `${strategy.score} / 100` : "—";

    item.append(rank, details, direction, score);
    list.appendChild(item);
  }
}

function renderSignal(signal, { demo = false } = {}) {
  lastSignal = signal;
  lastSignalIsDemo = demo;
  if (Array.isArray(signal.rankedStrategies)) renderStrategyRankings(signal.rankedStrategies);
  const date = new Date(signal.time * 1000);
  const status = document.getElementById("signal-status");
  status.classList.remove("buy-status", "sell-status", "wait-status");
  status.classList.add(signal.direction === "BUY" ? "buy-status" : signal.direction === "SELL" ? "sell-status" : "wait-status");
  document.getElementById("status-icon").textContent = signal.direction === "BUY" ? "↑" : signal.direction === "SELL" ? "↓" : "–";
  document.getElementById("signal-direction").textContent = signal.direction;
  document.getElementById("signal-summary").textContent = signal.direction === "BUY"
    ? `${signal.selectedStrategy} · setup score ${signal.setupScore}/100`
    : signal.direction === "SELL"
      ? `${signal.selectedStrategy} · setup score ${signal.setupScore}/100`
      : signal.topCandidate && signal.topCandidate.direction !== "WAIT"
        ? `Best: ${signal.topCandidate.name} · ${signal.topCandidate.score}/100 (minimum ${signal.minimumSignalScore})`
        : "No directional setup met the minimum score";
  document.getElementById("status-badge").textContent = demo && signal.direction !== "WAIT"
    ? "SAMPLE ONLY"
    : signal.direction === "WAIT"
      ? "WAIT"
      : "TOP RANKED";
  document.getElementById("entry-label").textContent = signal.direction === "WAIT" ? "NO ENTRY" : `${signal.direction} ENTRY`;
  document.getElementById("entry-price").textContent = formatPrice(signal.direction === "WAIT" ? null : signal.entry);
  const entryInstruction = document.getElementById("entry-instruction");
  entryInstruction.className = `entry-instruction ${signal.direction.toLowerCase()}-entry${demo ? " demo-entry" : ""}`;
  entryInstruction.textContent = signal.direction === "WAIT"
    ? demo
      ? "DEMO DATA ONLY · No live entry price is available."
      : signal.topCandidate && signal.topCandidate.direction !== "WAIT"
        ? `WAIT · Best setup scored ${signal.topCandidate.score}/100; minimum is ${signal.minimumSignalScore}.`
        : "WAIT · No strategy has a qualifying directional setup."
    : `${demo ? "DEMO ONLY · " : ""}${signal.direction} at ${formatPrice(signal.entry)} on the confirmed ${SIGNAL_INTERVAL_MINUTES}m signal-candle close.`;
  document.getElementById("stop-price").textContent = formatPrice(signal.stop);
  document.getElementById("tp1-price").textContent = formatPrice(signal.targets.tp1);
  document.getElementById("tp2-price").textContent = formatPrice(signal.targets.tp2);
  document.getElementById("tp3-price").textContent = formatPrice(signal.targets.tp3);
  const positionPreview = document.getElementById("position-preview");
  positionPreview.hidden = signal.direction === "WAIT";
  positionPreview.className = `position-preview ${signal.direction.toLowerCase()}-position${demo ? " demo-position" : ""}`;
  const positionHeading = document.getElementById("position-heading");
  const positionProfit = positionPreview.querySelector(".position-profit");
  const positionEntry = positionPreview.querySelector(".position-entry");
  const positionRisk = positionPreview.querySelector(".position-risk");
  positionHeading.textContent = `${demo ? "SAMPLE " : ""}TRADE PLAN · ${signal.direction}`;
  positionPreview.append(positionHeading, ...(signal.direction === "SELL"
    ? [positionRisk, positionEntry, positionProfit]
    : [positionProfit, positionEntry, positionRisk]));
  document.getElementById("position-entry").textContent = formatPrice(signal.direction === "WAIT" ? null : signal.entry);
  document.getElementById("position-stop").textContent = formatPrice(signal.stop);
  document.getElementById("position-tp1").textContent = formatPrice(signal.targets.tp1);
  document.getElementById("position-tp2").textContent = formatPrice(signal.targets.tp2);
  document.getElementById("position-tp3").textContent = formatPrice(signal.targets.tp3);
  document.getElementById("evaluated-at").textContent = formatTime(signal.time);
  document.getElementById("signal-date").textContent = formatDate(date, { month: "short", day: "numeric", year: "numeric" });
  document.getElementById("ema9-value").textContent = numberFormat.format(signal.ema9);
  document.getElementById("ema21-value").textContent = numberFormat.format(signal.ema21);
  document.getElementById("rsi-value").textContent = signal.rsi.toFixed(1);
  document.getElementById("ema-cross-description").textContent = signal.crossedUp
    ? "Bullish EMA 9/21 cross"
    : signal.crossedDown
      ? "Bearish EMA 9/21 cross"
      : signal.ema9 > signal.ema21
        ? "EMA 9 above EMA 21"
        : "EMA 9 below EMA 21";
  const emaPass = (signal.ema9 > signal.ema21 && signal.buyRsi) ||
    (signal.ema9 < signal.ema21 && signal.sellRsi);
  document.getElementById("ema-cross-icon").textContent = emaPass ? "✓" : "·";
  document.getElementById("ema-cross-icon").className = `check-indicator ${emaPass ? "passed" : "failed"}`;
  setIndicatorResult("ema-result", emaPass ? "pass" : "fail", emaPass
    ? signal.ema9 > signal.ema21 ? "BULLISH" : "BEARISH"
    : "FILTERED");
  const rsiPass = signal.direction === "BUY" ? signal.buyRsi : signal.direction === "SELL" ? signal.sellRsi : signal.rsi > 30 && signal.rsi < 70;
  document.getElementById("rsi-icon").textContent = rsiPass ? "✓" : "!";
  document.getElementById("rsi-icon").className = `check-indicator ${rsiPass ? "passed" : "failed"}`;
  setIndicatorResult("rsi-result", rsiPass ? "pass" : "fail", rsiPass ? "IN RANGE" : "FILTERED");
  document.getElementById("rsi-marker").style.left = `${Math.max(0, Math.min(100, signal.rsi))}%`;
  document.getElementById("candle-count").textContent = `${demo ? "Demo" : "Live"} · ${signal.candles} ${SIGNAL_INTERVAL_MINUTES}-minute candles`;
  document.getElementById("market-price").textContent = formatPrice(signal.entry);
  document.getElementById("market-change").textContent = demo ? "Sample data" : "Live feed";
  document.querySelector(".market-data-status > strong").textContent = demo ? "Demo snapshot" : "Live feed";
  document.querySelector(".demo-tag").textContent = demo ? "DEMO" : "LIVE";
}

async function loadLatestSignal({ notify = false } = {}) {
  const previousSignal = lastSignal;
  const previousWasDemo = lastSignalIsDemo;
  try {
    const response = await fetch("/api/latest-signal", { cache: "no-store" });
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("The live signal service returned an invalid response.");
    }
    if (!response.ok) throw new Error(payload.error || `Signal request failed (${response.status}).`);
    if (!payload.signal || !["BUY", "SELL", "WAIT"].includes(payload.signal.direction)) {
      throw new Error("The live signal service returned an invalid signal.");
    }

    renderSignal(payload.signal);
    if (!previousWasDemo && previousSignal && payload.signal.direction !== "WAIT" &&
        (payload.signal.direction !== previousSignal.direction || payload.signal.time !== previousSignal.time)) {
      showToast(`New ${payload.signal.direction} signal on the completed 15-minute candle.`);
    } else if (notify) {
      showToast(`Live signal refreshed: ${payload.signal.direction}.`);
    }
    return true;
  } catch (error) {
    console.error("Could not load the latest live signal.", error);
    if (lastSignalIsDemo) {
      document.querySelector(".market-data-status > strong").textContent = "Live unavailable · demo only";
    } else {
      document.querySelector(".market-data-status > strong").textContent = "Live update failed · last signal shown";
    }
    if (notify) showToast(`Could not refresh live signal: ${error.message}`);
    return false;
  }
}

function renderHistory(history) {
  const body = document.getElementById("history-body");
  body.replaceChildren();
  const rows = history.slice(0, 5);
  document.getElementById("history-empty").hidden = rows.length > 0;
  for (const item of rows) {
    const row = document.createElement("tr");
    const directionClass = item.direction === "BUY" ? "buy" : item.direction === "SELL" ? "sell" : "wait";
    const resultClass = item.result === "Win" ? "result-win"
      : item.result === "Loss" ? "result-loss"
        : item.result === "Pending" ? "result-pending"
          : "result-no-trade";
    const targets = getHistoryTargets(item);
    const values = [
      item.date,
      item.direction,
      item.entry == null ? "—" : numberFormat.format(item.entry),
      item.stop == null ? "—" : numberFormat.format(item.stop),
      targets.tp1 == null ? "—" : numberFormat.format(targets.tp1),
      targets.tp2 == null ? "—" : numberFormat.format(targets.tp2),
      targets.tp3 == null ? "—" : numberFormat.format(targets.tp3),
      item.rsi == null ? "—" : Number(item.rsi).toFixed(1),
      item.result
    ];
    for (const [index, value] of values.entries()) {
      const cell = document.createElement("td");
      if (index === 1 || index === 8) {
        const badge = document.createElement("span");
        badge.textContent = String(value);
        badge.className = index === 1 ? `direction ${directionClass}` : resultClass;
        cell.appendChild(badge);
      } else {
        cell.textContent = value == null ? "—" : String(value);
      }
      row.appendChild(cell);
    }
    body.appendChild(row);
  }
  const closedTrades = history.filter((item) => item.result === "Win" || item.result === "Loss");
  const wins = closedTrades.filter((item) => item.result === "Win").length;
  const totalR = closedTrades.reduce((sum, item) => sum + Number(item.r || 0), 0);
  document.getElementById("win-rate").textContent = closedTrades.length ? `${Math.round((wins / closedTrades.length) * 100)}%` : "—";
  document.getElementById("win-rate-caption").textContent = `${wins} wins · ${closedTrades.length} closed`;
  document.getElementById("total-r").textContent = closedTrades.length
    ? `${totalR > 0 ? "+" : ""}${totalR.toFixed(1)}R`
    : "—";
}

async function loadSignalHistory() {
  const status = document.getElementById("history-status");
  status.textContent = "Loading recent signals from live 15-minute candles…";
  try {
    const response = await fetch("/api/signal-history", { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`History request failed (${response.status}).`);
    const payload = await response.json();
    if (!Array.isArray(payload.signals)) throw new Error("The history response has an invalid format.");
    renderHistory(payload.signals);
    status.textContent = "Live 15-minute history · results are measured at TP2 (2R) over 24 hours.";
  } catch (error) {
    console.error("Could not load live signal history.", error);
    renderHistory([]);
    status.textContent = "Live history unavailable. Deploy the API and configure Twelve Data to see past signals.";
  }
}

function getHistoryTargets(item) {
  if (item.targets && ["tp1", "tp2", "tp3"].every((key) => Number.isFinite(item.targets[key]))) {
    return item.targets;
  }
  if (!Number.isFinite(item.entry) || !Number.isFinite(item.stop) || !Number.isFinite(item.target)) {
    return { tp1: null, tp2: null, tp3: null };
  }
  const risk = Math.abs(item.entry - item.stop);
  const direction = item.direction === "SELL" ? -1 : 1;
  return {
    tp1: item.entry + direction * risk,
    tp2: item.target,
    tp3: item.entry + direction * risk * 3
  };
}

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 3200);
}

function showChartFallback(loading, chartUrl) {
  if (!loading.isConnected || loading.classList.contains("chart-error")) return;
  loading.classList.add("chart-error");
  loading.replaceChildren();
  const message = document.createElement("span");
  message.textContent = "TradingView is not displaying inside this preview.";
  const link = document.createElement("a");
  link.href = chartUrl;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.textContent = "Open the full chart ↗";
  loading.append(message, link);
}

function loadTradingView() {
  const container = document.getElementById("tradingview-widget");
  window.clearTimeout(chartLoadTimer);
  container.querySelectorAll('iframe[title="advanced chart TradingView widget"]').forEach((iframe) => {
    if (iframe.parentElement === container) {
      iframe.remove();
    } else {
      iframe.parentElement.remove();
    }
  });
  container.querySelectorAll(".tradingview-widget-container__widget, script[src*='external-embedding/embed-widget-advanced-chart.js']").forEach((element) => element.remove());
  let loading = container.querySelector(".chart-loading");
  if (!loading) {
    loading = document.createElement("div");
    loading.className = "chart-loading";
    container.appendChild(loading);
  }
  loading.classList.remove("chart-error");
  const spinner = document.createElement("span");
  spinner.className = "chart-loader";
  const loadingText = document.createElement("span");
  loadingText.textContent = "Loading TradingView chart…";
  loading.replaceChildren(spinner, loadingText);
  const iframe = document.createElement("iframe");
  iframe.title = "advanced chart TradingView widget";
  iframe.setAttribute("scrolling", "no");
  iframe.setAttribute("frameborder", "0");
  iframe.setAttribute("allowtransparency", "true");
  const pageUri = window.location.host
    ? `${window.location.host}${window.location.pathname}`
    : "__NHTTP__";
  const config = {
    allow_symbol_change: false,
    calendar: false,
    details: false,
    hide_side_toolbar: false,
    hide_top_toolbar: false,
    hide_legend: false,
    hide_volume: true,
    interval: chartInterval,
    locale: "en",
    save_image: false,
    style: "1",
    symbol: "OANDA:XAUUSD",
    theme: "dark",
    timezone: "Etc/UTC",
    withdateranges: true,
    autosize: true,
    studies: [
      { id: "MAExp@tv-basicstudies", inputs: { length: 9 } },
      { id: "MAExp@tv-basicstudies", inputs: { length: 21 } },
      { id: "RSI@tv-basicstudies", inputs: { length: 14 } }
    ],
    width: "100%",
    height: "100%",
    utm_source: window.location.hostname,
    utm_medium: "widget",
    utm_campaign: "advanced-chart",
    "page-uri": pageUri
  };
  const chartUrl = `https://www.tradingview-widget.com/embed-widget/advanced-chart/?locale=en#${encodeURIComponent(JSON.stringify(config))}`;
  document.getElementById("open-chart-link").href = chartUrl;
  iframe.src = chartUrl;
  iframe.addEventListener("load", () => {
    window.clearTimeout(chartLoadTimer);
    loading.remove();
  }, { once: true });
  iframe.addEventListener("error", () => {
    showChartFallback(loading, chartUrl);
  }, { once: true });
  container.appendChild(iframe);
  chartLoadTimer = window.setTimeout(() => showChartFallback(loading, chartUrl), 10000);
}

function setChartInterval(interval) {
  if (!Object.prototype.hasOwnProperty.call(CHART_INTERVALS, interval)) return;
  chartInterval = interval;
  document.querySelectorAll(".interval-button").forEach((button) => {
    const active = button.dataset.interval === chartInterval;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  document.getElementById("chart-timeframe").textContent = `· ${CHART_INTERVALS[interval].label}`;
  document.getElementById("chart-caption-interval").textContent = CHART_INTERVALS[interval].shortLabel;
  document.getElementById("tradingview-widget").setAttribute(
    "aria-label",
    `TradingView XAU/USD ${CHART_INTERVALS[interval].label} chart`
  );
  const openChart = document.getElementById("open-chart-link");
  openChart.href = `https://www.tradingview.com/chart/?symbol=OANDA%3AXAUUSD&interval=${interval}`;
  loadTradingView();
}

async function toggleChartFullscreen() {
  const chart = document.getElementById("market-chart");
  if (!chart.requestFullscreen) {
    showToast("Fullscreen mode is not supported by this browser.");
    return;
  }
  try {
    if (document.fullscreenElement === chart) {
      await document.exitFullscreen();
    } else {
      if (document.fullscreenElement) await document.exitFullscreen();
      await chart.requestFullscreen();
    }
  } catch (error) {
    console.error("Could not change chart fullscreen mode.", error);
    showToast("Could not open the chart fullscreen. Check browser permissions.");
  }
}

function updateFullscreenButton() {
  const button = document.getElementById("fullscreen-toggle");
  const active = document.fullscreenElement === document.getElementById("market-chart");
  const label = active ? "EXIT FULL SCREEN" : "FULL SCREEN";
  button.setAttribute("aria-pressed", String(active));
  button.setAttribute("aria-label", active ? "Exit chart fullscreen" : "Open chart fullscreen");
  button.title = active ? "Exit chart fullscreen" : "Open chart fullscreen";
  button.querySelector(".fullscreen-label").textContent = label;
}

function initializeChartControls() {
  document.querySelectorAll(".interval-button").forEach((button) => {
    button.addEventListener("click", () => setChartInterval(button.dataset.interval));
  });
  document.getElementById("fullscreen-toggle").addEventListener("click", toggleChartFullscreen);
  document.addEventListener("fullscreenchange", updateFullscreenButton);
}

function syncSettingsForm() {
  const sessionValue = settings.sessionName === "Custom" ? "custom|Custom" : `${settings.sessionTime}|${settings.sessionName}`;
  const sessionSelect = document.getElementById("session-select");
  const matchingOption = [...sessionSelect.options].find((option) => option.value === sessionValue);
  sessionSelect.value = matchingOption ? sessionValue : "custom|Custom";
  document.getElementById("custom-time").value = settings.sessionTime;
  document.getElementById("custom-time-row").hidden = sessionSelect.value !== "custom|Custom";
  document.getElementById("stop-method").value = settings.stopMethod;
  document.getElementById("session-name").textContent = settings.sessionName.toUpperCase();
  document.getElementById("session-clock").textContent = `${settings.sessionTime} UTC`;
}

async function recalculate() {
  const button = document.getElementById("refresh-button");
  button.disabled = true;
  try {
    await loadLatestSignal({ notify: true });
  } finally {
    button.disabled = false;
  }
}

function initializeSettings() {
  const dialog = document.getElementById("settings-dialog");
  syncSettingsForm();
  document.getElementById("settings-toggle").addEventListener("click", () => dialog.showModal());
  document.getElementById("session-select").addEventListener("change", (event) => {
    document.getElementById("custom-time-row").hidden = event.target.value !== "custom|Custom";
  });
  document.getElementById("settings-form").addEventListener("submit", (event) => {
    if (event.submitter?.id !== "save-settings") return;
    event.preventDefault();
    const [sessionTime, sessionName] = document.getElementById("session-select").value.split("|");
    settings = {
      sessionTime: sessionName === "Custom" ? document.getElementById("custom-time").value : sessionTime,
      sessionName,
      stopMethod: document.getElementById("stop-method").value
    };
    if (!settings.sessionTime || !saveLocal(STORAGE_KEYS.settings, settings)) return;
    syncSettingsForm();
    if (lastSignal) void loadLatestSignal();
    dialog.close();
    showToast("Signal settings saved.");
  });
}

function initializeDate() {
  const now = new Date();
  document.getElementById("today-date").textContent = formatDate(now, { weekday: "short", month: "long", day: "numeric", year: "numeric" });
}

function initialize() {
  initializeDate();
  syncSettingsForm();
  initializeSettings();
  loadSignalHistory();
  const candles = createDemoCandles();
  renderSignal(calculateSignal(candles), { demo: true });
  document.querySelector(".market-data-status > strong").textContent = "Connecting to live data…";
  void loadLatestSignal();
  window.setInterval(() => void loadLatestSignal(), 60_000);
  initializeChartControls();
  loadTradingView();
  document.getElementById("refresh-button").addEventListener("click", recalculate);
}

document.addEventListener("DOMContentLoaded", initialize);
