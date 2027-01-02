import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import express from "express";
import { StegoPay } from "@stegopay/node";
import { Checkout, Webhooks } from "../dist/index.js";

const vectors = JSON.parse(readFileSync(new URL("../../../fixtures/webhook-vectors.json", import.meta.url)));
const c = vectors.cases[0];
const servers = [];
after(() => servers.forEach((s) => s.close()));

async function serve(app) {
  const s = app.listen(0);
  servers.push(s);
  await new Promise((r) => s.once("listening", r));
  return `http://127.0.0.1:${s.address().port}`;
}

function fakeClient(reply = { payment_id: "pay_1", checkout_url: "https://pay.example/c/pay_1", status: "open" }, status = 200) {
  const calls = [];
  const client = new StegoPay({ apiKey: "stego_test_x", baseUrl: "https://api.example", fetch: async (url, init) => {
    calls.push({ url: String(url), body: init.body && JSON.parse(init.body) });
    return new Response(JSON.stringify(reply), { status });
  } });
  return { client, calls };
}

const hook = (base, body = c.body, extra = {}) => fetch(base + "/hook", { method: "POST", body,
  headers: { "content-type": "application/json", "x-stego-timestamp": String(c.timestamp), "x-stego-signature": c.signature, ...extra } });

test("Checkout: POST returns the url, GET redirects, the amount comes from the server", async () => {
  const { client, calls } = fakeClient();
  const app = express();
  const payment = (req) => (req.body?.cart ?? req.query.cart) === "c1" ? { amount_usd: "49.99", order_id: "c1" } : null;
  app.post("/checkout", express.json(), Checkout({ client, payment }));
  app.get("/checkout", Checkout({ client, payment }));
  const base = await serve(app);
  const r = await fetch(base + "/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cart: "c1", amount_usd: "0.01" }) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).checkout_url, "https://pay.example/c/pay_1");
  assert.deepEqual(calls[0].body, { amount_usd: "49.99", order_id: "c1" });
  const g = await fetch(base + "/checkout?cart=c1", { redirect: "manual" });
  assert.equal(g.status, 303);
  assert.equal(g.headers.get("location"), "https://pay.example/c/pay_1");
  assert.equal((await fetch(base + "/checkout?cart=nope", { redirect: "manual" })).status, 404);
});

test("Checkout passes API errors through (5xx as 502)", async () => {
  const app = express();
  app.post("/a", Checkout({ client: fakeClient({ detail: "too small" }, 422).client, payment: () => ({ amount_usd: "0.01" }) }));
  app.post("/b", Checkout({ client: fakeClient({ detail: "x" }, 503).client, payment: () => ({ amount_usd: "1.00" }) }));
  const base = await serve(app);
  const a = await fetch(base + "/a", { method: "POST" });
  assert.equal(a.status, 422);
  assert.deepEqual(await a.json(), { error: "too small" });
  assert.equal((await fetch(base + "/b", { method: "POST" })).status, 502);
});

test("Webhooks reads the raw body itself, verifies it and calls the handlers", async () => {
  const seen = [];
  const app = express();
  app.post("/hook", Webhooks({ secret: vectors.secret, now: c.timestamp,
    onPaymentPaid: (e) => { seen.push(e.data.order_id); }, onEvent: (e) => { seen.push(e.type); } }));
  const base = await serve(app);
  const r = await hook(base);
  assert.equal(r.status, 200);
  assert.deepEqual(seen, ["o1", "payment.paid"]);
});

test("Webhooks works behind express.raw() and refuses forged or stale requests", async () => {
  let called = 0;
  const app = express();
  const opts = { secret: vectors.secret, now: c.timestamp, onEvent: () => { called++; } };
  app.post("/hook", express.raw({ type: "*/*" }), Webhooks(opts));
  const base = await serve(app);
  assert.equal((await hook(base)).status, 200);
  assert.equal((await hook(base, c.body.replace("49.99", "4999.00"))).status, 400);
  assert.equal((await hook(base, c.body, { "x-stego-signature": "0".repeat(64) })).status, 400);
  const stale = express();
  stale.post("/hook", Webhooks({ ...opts, now: c.timestamp + 301 }));
  assert.equal((await hook(await serve(stale))).status, 400);
  assert.equal(called, 1);
});

test("Webhooks behind express.json() fails loudly instead of trusting a parsed body", async () => {
  let called = 0, err;
  const app = express();
  app.use(express.json());
  app.post("/hook", Webhooks({ secret: vectors.secret, now: c.timestamp, onEvent: () => { called++; } }));
  app.use((e, req, res, next) => { err = e; res.status(500).end(); });
  const base = await serve(app);
  assert.equal((await hook(base)).status, 500);
  assert.match(String(err?.message), /already parsed/);
  assert.equal(called, 0);
});

test("Webhooks answers 500 when a handler throws, so StegoPay retries", async () => {
  const orig = console.error; console.error = () => {};
  try {
    const app = express();
    app.post("/hook", Webhooks({ secret: vectors.secret, now: c.timestamp, onPaymentPaid: () => { throw new Error("db down"); } }));
    assert.equal((await hook(await serve(app))).status, 500);
  } finally { console.error = orig; }
});

test("events.ts is the same file in @stegopay/express and @stegopay/nextjs", () => {
  const a = readFileSync(new URL("../src/events.ts", import.meta.url), "utf8");
  const b = readFileSync(new URL("../../nextjs/src/events.ts", import.meta.url), "utf8");
  assert.equal(a, b);
});

test("the three payment.swap_* events go to onPaymentSwap, then onEvent; payment.paid never does", async () => {
  const { dispatch } = await import("../dist/events.js");
  const seen = [];
  const h = { onPaymentSwap: (e) => { seen.push(`swap:${e.type}:${e.data.swap.state}`); },
              onPaymentPaid: (e) => { seen.push(`paid:${e.type}`); }, onEvent: (e) => { seen.push(`any:${e.type}`); } };
  const ev = (type, state) => ({ event_id: "e", type, created_at: "", data: { payment_id: "pay_1", order_id: "o1",
    status: "pending", metadata: null, swap: { from_symbol: "BTC", from_network: "btc", from_amount: "0.001",
      provider: "swapkit:chainflip", status: "x", state, refunded: null } } });
  await dispatch(ev("payment.swap_started", "swapping"), h);
  await dispatch(ev("payment.swap_refunded", "refunded"), h);
  await dispatch(ev("payment.swap_failed", "failed"), h);
  await dispatch({ event_id: "p", type: "payment.paid", created_at: "", data: {} }, h);
  assert.deepEqual(seen, ["swap:payment.swap_started:swapping", "any:payment.swap_started",
    "swap:payment.swap_refunded:refunded", "any:payment.swap_refunded", "swap:payment.swap_failed:failed",
    "any:payment.swap_failed", "paid:payment.paid", "any:payment.paid"]);
});
