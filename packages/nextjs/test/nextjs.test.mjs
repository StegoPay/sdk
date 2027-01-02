import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { StegoPay } from "@stegopay/node";
import { Checkout, Webhooks } from "../dist/index.js";

const vectors = JSON.parse(readFileSync(new URL("../../../fixtures/webhook-vectors.json", import.meta.url)));
const paidCase = vectors.cases[0];

function fakeClient(reply = { payment_id: "pay_1", checkout_url: "https://pay.example/c/pay_1", status: "open" }, status = 200) {
  const calls = [];
  const client = new StegoPay({
    apiKey: "stego_test_x", baseUrl: "https://api.example",
    fetch: async (url, init) => {
      calls.push({ url: String(url), body: init.body && JSON.parse(init.body) });
      return new Response(JSON.stringify(reply), { status });
    },
  });
  return { client, calls };
}

const signedRequest = (c, ts = c.timestamp) => new Request("https://shop.example/api/webhooks", {
  method: "POST", body: c.body,
  headers: { "x-stego-timestamp": String(ts), "x-stego-signature": c.signature },
});

test("Checkout POST creates the payment the server worked out and returns the checkout url", async () => {
  const { client, calls } = fakeClient();
  const POST = Checkout({ client, payment: async (req) => {
    const { cart } = await req.json();
    return { amount_usd: cart === "c1" ? "49.99" : "0", order_id: cart };
  } });
  const res = await POST(new Request("https://shop.example/api/checkout", { method: "POST", body: JSON.stringify({ cart: "c1", amount_usd: "0.01" }) }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { payment_id: "pay_1", checkout_url: "https://pay.example/c/pay_1", status: "open" });
  assert.equal(calls[0].url, "https://api.example/v1/payments");
  assert.deepEqual(calls[0].body, { amount_usd: "49.99", order_id: "c1" });
});

test("Checkout GET redirects to the hosted checkout; null means 404; API errors pass through", async () => {
  const { client } = fakeClient();
  const res = await Checkout({ client, payment: () => ({ amount_usd: "5.00" }) })(new Request("https://shop.example/buy"));
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "https://pay.example/c/pay_1");
  assert.equal((await Checkout({ client, payment: () => null })(new Request("https://shop.example/buy"))).status, 404);
  const bad = fakeClient({ detail: "amount_usd too small" }, 422);
  const r = await Checkout({ client: bad.client, payment: () => ({ amount_usd: "0.01" }) })(new Request("https://s/x", { method: "POST" }));
  assert.equal(r.status, 422);
  assert.deepEqual(await r.json(), { error: "amount_usd too small" });
  const down = fakeClient({ detail: "boom" }, 503);
  assert.equal((await Checkout({ client: down.client, payment: () => ({ amount_usd: "1.00" }) })(new Request("https://s/x", { method: "POST" }))).status, 502);
});

test("Checkout answers 400 when the payment callback throws", async () => {
  const { client, calls } = fakeClient();
  const res = await Checkout({ client, payment: () => { throw new Error("unknown cart"); } })(new Request("https://s/x", { method: "POST" }));
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});

test("Webhooks verifies the signature, then calls onPaymentPaid and onEvent", async () => {
  const seen = [];
  const POST = Webhooks({
    secret: vectors.secret, now: paidCase.timestamp,
    onPaymentPaid: (e) => { seen.push(["paid", e.data.order_id]); },
    onPaymentExpired: () => { seen.push(["expired"]); },
    onEvent: (e) => { seen.push(["any", e.type]); },
  });
  const res = await POST(signedRequest(paidCase));
  assert.equal(res.status, 200);
  assert.deepEqual(seen, [["paid", "o1"], ["any", "payment.paid"]]);
});

test("Webhooks answers 400 to forged, tampered or stale requests and calls nothing", async () => {
  let called = 0;
  const opts = { secret: vectors.secret, now: paidCase.timestamp, onPaymentPaid: () => { called++; }, onEvent: () => { called++; } };
  const forged = new Request("https://s/x", { method: "POST", body: paidCase.body.replace("49.99", "4999.00"),
    headers: { "x-stego-timestamp": String(paidCase.timestamp), "x-stego-signature": paidCase.signature } });
  assert.equal((await Webhooks(opts)(forged)).status, 400);
  assert.equal((await Webhooks({ ...opts, secret: "whsec_other" })(signedRequest(paidCase))).status, 400);
  assert.equal((await Webhooks({ ...opts, now: paidCase.timestamp + 301 })(signedRequest(paidCase))).status, 400);
  assert.equal((await Webhooks(opts)(new Request("https://s/x", { method: "POST", body: paidCase.body }))).status, 400);
  assert.equal(called, 0);
});

test("Webhooks answers 500 when a handler throws, so StegoPay retries", async () => {
  const orig = console.error; console.error = () => {};
  try {
    const res = await Webhooks({ secret: vectors.secret, now: paidCase.timestamp, onPaymentPaid: () => { throw new Error("db down"); } })(signedRequest(paidCase));
    assert.equal(res.status, 500);
  } finally { console.error = orig; }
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
