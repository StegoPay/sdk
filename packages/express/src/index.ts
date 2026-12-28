/**
 * @stegopay/express: StegoPay checkout and webhook handlers for Express 4/5 (and Connect-style Node servers).
 *
 *   app.post("/api/checkout", express.json(), Checkout({ payment: async (req) => ({ amount_usd: await price(req.body.cart) }) }));
 *   app.post("/webhooks/stegopay", Webhooks({ onPaymentPaid: async (e) => markPaid(e.data.order_id) }));
 *
 * Mount Webhooks BEFORE any app-wide express.json(), or give that route express.raw({ type: "*\/*" }):
 * the signature is over the raw bytes, so a body that was already parsed cannot be checked.
 */
import {
  StegoPay, StegoPayError, verifyWebhook, WebhookVerificationError,
  type CreatePaymentParams, type Payment, type StegoPayOptions, type VerifyOptions, type WebhookEvent,
} from "@stegopay/node";
import { dispatch, type WebhookHandlers } from "./events.js";

export type { WebhookHandlers } from "./events.js";
export { StegoPay, verifyWebhook, isPaid } from "@stegopay/node";
export type { Payment, PaymentEventData, WebhookEvent, CreatePaymentParams } from "@stegopay/node";

/** The parts of Express's request and response these handlers use (no dependency on express itself). */
export interface Req extends AsyncIterable<unknown> {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}
export interface Res {
  status(code: number): Res;
  json(body: unknown): unknown;
  redirect(status: number, url: string): unknown;
}
type Next = (err?: unknown) => void;

export interface CheckoutOptions<R extends Req = Req> extends StegoPayOptions {
  /**
   * Work out the payment ON THE SERVER: look up the price in your own database from what the request names
   * (a cart id, an order id, a product id). Never copy an amount from the request: the customer controls it.
   * Return null to answer 404.
   */
  payment: (req: R) => CreatePaymentParams | null | undefined | Promise<CreatePaymentParams | null | undefined>;
  client?: StegoPay;
}

/** POST answers `{ payment_id, checkout_url, status }`; GET redirects the customer to the checkout page (303). */
export function Checkout<R extends Req = Req>(opts: CheckoutOptions<R>): (req: R, res: Res, next: Next) => Promise<void> {
  let client = opts.client;
  return async (req, res, next) => {
    let params: CreatePaymentParams | null | undefined;
    try {
      params = await opts.payment(req);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : "bad request" });
      return;
    }
    if (!params) { res.status(404).json({ error: "not found" }); return; }
    let p: Payment;
    try {
      client ??= new StegoPay(opts);
      p = await client.payments.create(params);
    } catch (e) {
      if (e instanceof StegoPayError) { res.status(e.status >= 500 ? 502 : e.status).json({ error: e.message }); return; }
      next(e);
      return;
    }
    if (req.method === "GET") { res.redirect(303, p.checkout_url); return; }
    res.json({ payment_id: p.payment_id, checkout_url: p.checkout_url, status: p.status });
  };
}

export interface WebhooksOptions extends WebhookHandlers, VerifyOptions {
  /** Webhook signing secret. Defaults to process.env.STEGOPAY_WEBHOOK_SECRET. */
  secret?: string;
}

const MAX_BODY = 1 << 20;

async function rawBody(req: Req): Promise<Uint8Array> {
  const b = req.body;
  if (b instanceof Uint8Array) return b; // express.raw() gives a Buffer
  if (typeof b === "string") return new TextEncoder().encode(b); // express.text()
  if (b !== undefined && b !== null && !(typeof b === "object" && Object.keys(b as object).length === 0)) {
    throw new Error("the webhook body was already parsed (express.json()?): mount Webhooks before it, or use "
      + "express.raw({ type: \"*/*\" }) on this route, so the signature can be checked on the raw bytes");
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of req) {
    const c = typeof chunk === "string" ? new TextEncoder().encode(chunk) : (chunk as Uint8Array);
    size += c.length;
    if (size > MAX_BODY) throw new WebhookVerificationError("body too large");
    parts.push(c);
  }
  const out = new Uint8Array(size);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

/**
 * Receives StegoPay webhooks: checks the signature and age on the raw body, then calls your handlers.
 * Answers 400 to anything not signed by StegoPay, 500 if a handler throws (StegoPay retries), 200 otherwise.
 * Events can arrive more than once: make handlers idempotent (e.g. by `event_id` or `payment_id`).
 */
export function Webhooks(opts: WebhooksOptions): (req: Req, res: Res, next: Next) => Promise<void> {
  return async (req, res, next) => {
    let event: WebhookEvent<unknown>;
    try {
      event = await verifyWebhook(await rawBody(req), req.headers, opts.secret ?? undefined, opts);
    } catch (e) {
      if (e instanceof WebhookVerificationError) { res.status(400).json({ error: e.message }); return; }
      next(e);
      return;
    }
    try {
      await dispatch(event, opts);
    } catch (e) {
      console.error("stegopay webhook handler failed", event.type, event.event_id, e);
      res.status(500).json({ error: "handler failed" });
      return;
    }
    res.json({ received: true });
  };
}
