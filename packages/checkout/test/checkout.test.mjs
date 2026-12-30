import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCheckoutUrl, readMessage } from "../dist/index.js";

test("parseCheckoutUrl builds the embed URL and pulls the payment id", () => {
  const p = parseCheckoutUrl("https://api.example.com/checkout/pay_Ab3-x_9?utm=1#top", "overlay");
  assert.equal(p.origin, "https://api.example.com");
  assert.equal(p.paymentId, "pay_Ab3-x_9");
  assert.equal(p.embedUrl, "https://api.example.com/checkout/pay_Ab3-x_9?utm=1&embed=1&mode=overlay");
  assert.equal(parseCheckoutUrl("http://localhost:8799/checkout/pay_1", "inline").origin, "http://localhost:8799");
});

test("parseCheckoutUrl refuses anything that isn't a checkout_url", () => {
  for (const bad of ["not a url", "http://shop.example/checkout/pay_1", "javascript:alert(1)//checkout/pay_1",
                     "https://x.example/evil", "https://x.example/checkout/../admin", "https://x.example/checkout/pay_1/extra"]) {
    assert.throws(() => parseCheckoutUrl(bad, "overlay"), /StegoPay/, bad);
  }
});

const win = {};
const exp = { origin: "https://api.example.com", paymentId: "pay_1", window: win };
const msg = (data, over = {}) => ({ origin: exp.origin, source: win, data, ...over });

test("readMessage accepts only this iframe, origin and payment", () => {
  const good = { source: "stegopay", v: 1, payment_id: "pay_1", type: "status", status: "paid" };
  assert.deepEqual(readMessage(msg(good), exp), { type: "status", status: "paid" });
  assert.equal(readMessage(msg(good, { origin: "https://evil.example" }), exp), null);
  assert.equal(readMessage(msg(good, { source: {} }), exp), null);
  assert.equal(readMessage(msg({ ...good, payment_id: "pay_2" }), exp), null);
  assert.equal(readMessage(msg({ ...good, source: "other" }), exp), null);
  assert.equal(readMessage(msg({ ...good, status: "refunded" }), exp), null);
  assert.equal(readMessage(msg("paid"), exp), null);
  assert.equal(readMessage(msg(null), exp), null);
});

test("readMessage resize and close", () => {
  const base = { source: "stegopay", v: 1, payment_id: "pay_1" };
  assert.deepEqual(readMessage(msg({ ...base, type: "resize", height: 612 }), exp), { type: "resize", height: 612 });
  assert.equal(readMessage(msg({ ...base, type: "resize", height: 1e9 }), exp), null);
  assert.deepEqual(readMessage(msg({ ...base, type: "close" }), exp), { type: "close" });
});

test("readMessage passes on the frame's look, and drops odd values", () => {
  const m = { source: "stegopay", v: 1, payment_id: "pay_1", type: "resize", height: 500 };
  assert.deepEqual(readMessage(msg({ ...m, width: 880, radius: 0, background: "rgb(255, 255, 255)" }), exp),
    { type: "resize", height: 500, width: 880, radius: 0, background: "rgb(255, 255, 255)" });
  assert.deepEqual(readMessage(msg({ ...m, width: 9999, radius: "1", background: "url(https://evil.example)" }), exp), { type: "resize", height: 500 });
});
