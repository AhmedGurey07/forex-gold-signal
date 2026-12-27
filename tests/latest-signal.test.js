const assert = require("node:assert/strict");
const test = require("node:test");
const latestSignalHandler = require("../api/latest-signal");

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

function makeCandles(latestOpen) {
  const closes = Array.from({ length: 80 }, (_, index) =>
    100 - index * 0.04 + Math.sin(index * 1.7) * 0.04
  );
  for (let index = closes.length - 4; index < closes.length; index += 1) {
    closes[index] = closes[index - 1] + 0.26;
  }
  return closes.map((close, index) => ({
    time: latestOpen - (closes.length - index - 1) * 900,
    open: close - 0.01,
    high: close + 0.12,
    low: close - 0.12,
    close,
    volume: 100
  }));
}

test("latest-signal endpoint rejects unsupported methods", async () => {
  const response = makeResponse();
  await latestSignalHandler({ method: "POST" }, response);
  assert.equal(response.statusCode, 405);
  assert.deepEqual(response.body, { error: "Method not allowed." });
});

test("latest-signal endpoint calculates from the latest completed 15-minute candle", async () => {
  const originalApiKey = process.env.TWELVE_DATA_API_KEY;
  const originalFetch = global.fetch;
  process.env.TWELVE_DATA_API_KEY = "test-market-key";
  const nowSeconds = Math.floor(Date.now() / 1000);
  const latestOpen = Math.floor(nowSeconds / 900) * 900 - 900;
  const completed = makeCandles(latestOpen);
  const incomplete = {
    ...completed[completed.length - 1],
    time: latestOpen + 900,
    close: 10,
    low: 10,
    open: 10,
    high: 10
  };
  const values = [...completed, incomplete].reverse().map((candle) => ({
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
    await latestSignalHandler({ method: "GET" }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["Cache-Control"], "public, s-maxage=60, stale-while-revalidate=30");
    assert.equal(response.body.source, "Twelve Data");
    assert.equal(response.body.interval, "15min");
    assert.equal(response.body.signal.time, latestOpen);
    assert.equal(response.body.signal.direction, "BUY");
  } finally {
    global.fetch = originalFetch;
    if (originalApiKey === undefined) delete process.env.TWELVE_DATA_API_KEY;
    else process.env.TWELVE_DATA_API_KEY = originalApiKey;
  }
});

test("latest-signal endpoint rejects stale candles", async () => {
  const originalApiKey = process.env.TWELVE_DATA_API_KEY;
  const originalFetch = global.fetch;
  process.env.TWELVE_DATA_API_KEY = "test-market-key";
  const candles = makeCandles(1700000000);
  const values = candles.reverse().map((candle) => ({
    datetime: new Date(candle.time * 1000).toISOString().slice(0, 19).replace("T", " "),
    open: String(candle.open),
    high: String(candle.high),
    low: String(candle.low),
    close: String(candle.close),
    volume: "100"
  }));
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ values }) });

  try {
    const response = makeResponse();
    await latestSignalHandler({ method: "GET" }, response);
    assert.equal(response.statusCode, 503);
    assert.match(response.body.error, /No fresh completed 15-minute/);
  } finally {
    global.fetch = originalFetch;
    if (originalApiKey === undefined) delete process.env.TWELVE_DATA_API_KEY;
    else process.env.TWELVE_DATA_API_KEY = originalApiKey;
  }
});
