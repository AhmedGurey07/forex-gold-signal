const assert = require("node:assert/strict");
const test = require("node:test");
const signalHistoryHandler = require("../api/signal-history");

function makeResponse() {
  return {
    statusCode: null,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

function makeBuyCandles(session) {
  const closes = Array.from({ length: 120 }, (_, index) =>
    100 - index * 0.04 + Math.sin(index * 1.7) * 0.04
  );
  for (let index = closes.length - 4; index < closes.length; index += 1) {
    closes[index] = closes[index - 1] + 0.26;
  }
  const setup = closes.map((close, index) => ({
    time: session - (closes.length - index) * 900,
    open: close - 0.01,
    high: close + 0.12,
    low: close - 0.12,
    close
  }));
  const entry = closes[closes.length - 1];
  const future = Array.from({ length: 96 }, (_, index) => ({
    time: session + index * 900,
    open: entry,
    high: entry + 0.01,
    low: entry - 0.01,
    close: entry
  }));
  return [...setup, ...future];
}

test("signal history returns prior BUY/SELL plans calculated from 15-minute candles", async () => {
  const originalApiKey = process.env.TWELVE_DATA_API_KEY;
  const originalFetch = global.fetch;
  process.env.TWELVE_DATA_API_KEY = "test-market-key";
  const session = Date.parse("2026-06-01T08:00:00Z") / 1000;
  const values = makeBuyCandles(session).reverse().map((candle) => ({
    datetime: new Date(candle.time * 1000).toISOString().slice(0, 19).replace("T", " "),
    open: String(candle.open),
    high: String(candle.high),
    low: String(candle.low),
    close: String(candle.close),
    volume: "100"
  }));
  global.fetch = async (url) => {
    assert.match(String(url), /interval=15min/);
    return { ok: true, status: 200, json: async () => ({ values }) };
  };

  try {
    const response = makeResponse();
    await signalHistoryHandler({ method: "GET" }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["Cache-Control"], "public, s-maxage=900, stale-while-revalidate=900");
    assert.equal(response.body.signals[0].direction, "BUY");
    assert.equal(response.body.signals[0].date, "2026-06-01");
    assert.equal(response.body.signals[0].result, "Expired");
    assert.ok(response.body.signals[0].targets.tp1 < response.body.signals[0].targets.tp2);
    assert.ok(response.body.signals[0].targets.tp2 < response.body.signals[0].targets.tp3);
  } finally {
    global.fetch = originalFetch;
    if (originalApiKey === undefined) delete process.env.TWELVE_DATA_API_KEY;
    else process.env.TWELVE_DATA_API_KEY = originalApiKey;
  }
});
