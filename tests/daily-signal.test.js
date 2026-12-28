const assert = require("node:assert/strict");
const test = require("node:test");
const dailySignalHandler = require("../api/daily-signal");

function makeResponse() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

test("daily endpoint rejects unsupported methods", async () => {
  const response = makeResponse();
  await dailySignalHandler({ method: "POST", headers: {} }, response);
  assert.equal(response.statusCode, 405);
});

test("daily endpoint rejects requests without the cron secret", async () => {
  const originalSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "test-secret";
  try {
    const response = makeResponse();
    await dailySignalHandler({ method: "GET", headers: {} }, response);
    assert.equal(response.statusCode, 401);
  } finally {
    if (originalSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalSecret;
  }
});

test("daily endpoint emails a qualifying trade with all three targets", async () => {
  const keys = ["CRON_SECRET", "TWELVE_DATA_API_KEY", "RESEND_API_KEY", "RESEND_FROM", "ALERT_EMAIL_TO"];
  const originalEnvironment = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const originalFetch = global.fetch;
  Object.assign(process.env, {
    CRON_SECRET: "test-secret",
    TWELVE_DATA_API_KEY: "test-market-key",
    RESEND_API_KEY: "test-email-key",
    RESEND_FROM: "Aurum Test <test@example.com>",
    ALERT_EMAIL_TO: "recipient@example.com"
  });

  const closes = Array.from({ length: 80 }, (_, index) => 100 - index * 0.04 + Math.sin(index * 1.7) * 0.04);
  for (let index = 0; index < 4; index += 1) {
    const current = closes.length - 4 + index;
    closes[current] = closes[current - 1] + 0.26;
  }
  const latestOpen = Math.floor((Date.now() / 1000 - 1800) / 900) * 900;
  const values = closes.map((close, index) => {
    const open = close - 0.01;
    return {
      datetime: new Date((latestOpen - (closes.length - index - 1) * 900) * 1000).toISOString().slice(0, 19).replace("T", " "),
      open: String(open),
      high: String(close + 0.12),
      low: String(close - 0.12),
      close: String(close),
      volume: "100"
    };
  }).reverse();
  let sentEmail;

  global.fetch = async (url, options) => {
    if (String(url).includes("/time_series?")) {
      assert.match(String(url), /interval=15min/);
      return { ok: true, status: 200, json: async () => ({ values }) };
    }
    sentEmail = JSON.parse(options.body);
    return { ok: true, status: 200 };
  };

  try {
    const response = makeResponse();
    await dailySignalHandler({
      method: "GET",
      headers: { authorization: "Bearer test-secret" }
    }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.direction, "BUY");
    assert.ok(response.body.selectedStrategy);
    assert.ok(response.body.setupScore >= 65);
    assert.match(sentEmail.text, /ranked 15-minute strategy scan/);
    assert.match(sentEmail.text, /Ranked strategy scan/);
    assert.deepEqual(sentEmail.to, ["recipient@example.com"]);
    assert.match(sentEmail.text, /TP1 \(1R\):/);
    assert.match(sentEmail.text, /TP2 \(2R\):/);
    assert.match(sentEmail.text, /TP3 \(3R\):/);
  } finally {
    global.fetch = originalFetch;
    for (const key of keys) {
      if (originalEnvironment[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnvironment[key];
    }
  }
});
