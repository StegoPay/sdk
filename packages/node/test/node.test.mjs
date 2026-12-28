import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { StegoPay, StegoPayError, verifyWebhook, WebhookVerificationError, isPaid } from "../dist/index.js";

const vectors = JSON.parse(readFileSync(new URL("../../../fixtures/webhook-vectors.json", import.meta.url)));

test("verifies signatures made by the StegoPay engine (string and bytes bodies, any header case)", async () => {
  for (const c of vectors.cases) {
    const h = { "X-Stego-Timestamp": String(c.timestamp), "x-stego-signature": c.signature };
    const e1 = await verifyWebhook(c.body, h, vectors.secret, { now: c.timestamp + 10 });
    const e2 = await verifyWebhook(new TextEncoder().encode(c.body), new Headers(h), vectors.secret, { now: c.timestamp });
    assert.deepEqual(e1, JSON.parse(c.body));
    assert.deepEqual(e2, e1);
  }
});

test("rejects tampering, wrong secret, stale timestamps and parsed bodies", async () => {
  const c = vectors.cases[0];
  const h = { "x-stego-timestamp": String(c.timestamp), "x-stego-signature": c.signature };
  const opts = { now: c.timestamp };
  await assert.rejects(verifyWebhook(c.body.replace("49.99", "4999.00"), h, vectors.secret, opts), WebhookVerificationError);
  await assert.rejects(verifyWebhook(c.body, h, "whsec_other", opts), WebhookVerificationError);
  await assert.rejects(verifyWebhook(c.body, h, vectors.secret, { now: c.timestamp + 301 }), /too old/);
  await assert.rejects(verifyWebhook(c.body, { ...h, "x-stego-timestamp": String(c.timestamp + 1) }, vectors.secret, opts), /does not match/);
  await assert.rejects(verifyWebhook(c.body, {}, vectors.secret, opts), /missing/);
  await assert.rejects(verifyWebhook(JSON.parse(c.body), h, vectors.secret, opts), /raw request body/);
  await assert.rejects(verifyWebhook(c.body, h, "", opts), /missing webhook secret/);
});

test("isPaid covers paid and paid_late only", () => {
  assert.equal(isPaid({ type: "payment.paid" }), true);
  assert.equal(isPaid({ type: "payment.paid_late" }), true);
  assert.equal(isPaid({ type: "payment.underpaid" }), false);
});

function fakeFetch(handler) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url: String(url), init });
    const [status, body] = handler(String(url), init);
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  return { f, calls };
}

test("payments.create sends the key and body; errors carry the API detail", async () => {
  const { f, calls } = fakeFetch((url, init) =>
    init.method === "POST" ? [200, { payment_id: "pay_1", checkout_url: "https://x/checkout/pay_1" }] : [402, { detail: "out of credit" }]);
  const sp = new StegoPay({ apiKey: "stego_test_abc", baseUrl: "https://api.example.com/", fetch: f });
  assert.equal(sp.testMode, true);
  const p = await sp.payments.create({ amount_usd: "49.99", order_id: "o1" });
  assert.equal(p.payment_id, "pay_1");
  assert.equal(calls[0].url, "https://api.example.com/v1/payments");
  assert.equal(calls[0].init.headers.Authorization, "Bearer stego_test_abc");
  assert.deepEqual(JSON.parse(calls[0].init.body), { amount_usd: "49.99", order_id: "o1" });
  await assert.rejects(sp.payments.retrieve("pay/../x"), (e) => e instanceof StegoPayError && e.status === 402 && e.message === "out of credit");
  assert.equal(calls[1].url, "https://api.example.com/v1/payments/pay%2F..%2Fx");
  await sp.payments.list({ status: "paid", limit: 5 }).catch(() => {});
  assert.equal(calls[2].url, "https://api.example.com/v1/payments?status=paid&limit=5");
});

test("needs a key; the API URL defaults to api.stegopay.com", async () => {
  delete process.env.STEGOPAY_API_KEY; delete process.env.STEGOPAY_API_URL;
  assert.throws(() => new StegoPay({ baseUrl: "https://x" }), /apiKey/);
  const { f, calls } = fakeFetch(() => [200, []]);
  const first = async (opts) => { await new StegoPay({ apiKey: "k", fetch: f, ...opts }).payments.list(); return calls.at(-1).url; };
  assert.equal(await first({}), "https://api.stegopay.com/v1/payments");
  process.env.STEGOPAY_API_URL = "";                       // an empty line in .env counts as unset
  assert.equal(await first({}), "https://api.stegopay.com/v1/payments");
  process.env.STEGOPAY_API_URL = "https://env.example";
  assert.equal(await first({}), "https://env.example/v1/payments");
  assert.equal(await first({ baseUrl: "https://opt.example" }), "https://opt.example/v1/payments");
  delete process.env.STEGOPAY_API_URL;
});

test("errors also carry the engine's {error} message for bad requests", async () => {
  const { f } = fakeFetch(() => [400, { error: "unknown asset" }]);
  const sp = new StegoPay({ apiKey: "stego_test_abc", baseUrl: "https://api.example.com", fetch: f });
  await assert.rejects(sp.payments.create({ amount_usd: "1.00" }), (e) => e.status === 400 && e.message === "unknown asset");
});
