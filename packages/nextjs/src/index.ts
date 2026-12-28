/**
 * @stegopay/nextjs: route handlers for StegoPay checkout and webhooks.
 *
 * They take a Fetch `Request` and return a `Response`, so they work in Next.js App Router route handlers and in
 * any framework built on the same API (Hono, Remix, SvelteKit, Bun, Deno, Cloudflare Workers).
 *
 *   // app/api/checkout/route.ts
 *   export const POST = Checkout({ payment: async (req) => ({ amount_usd: priceFromYourDb(...), order_id }) });
 *
 *   // app/api/webhooks/stegopay/route.ts
 *   export const POST = Webhooks({ onPaymentPaid: async (e) => markOrderPaid(e.data.order_id) });
 */
import {
  StegoPay, StegoPayError, verifyWebhook, WebhookVerificationError,
  type CreatePaymentParams, type Payment, type StegoPayOptions, type VerifyOptions, type WebhookEvent,
} from "@stegopay/node";
import { dispatch, type WebhookHandlers } from "./events.js";

export type { WebhookHandlers } from "./events.js";
export { StegoPay, verifyWebhook, isPaid } from "@stegopay/node";
export type { Payment, PaymentEventData, WebhookEvent, CreatePaymentParams } from "@stegopay/node";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export interface CheckoutOptions extends StegoPayOptions {
  /**
   * Work out the payment ON THE SERVER: look up the price in your own database from what the request names
   * (a cart id, an order id, a product id). Never copy an amount from the request: the customer controls it.
   * Return null to answer 404.
   */
  payment: (req: Request) => CreatePaymentParams | null | undefined | Promise<CreatePaymentParams | null | undefined>;
  /** Reuse a client you already made (otherwise one is made from apiKey/baseUrl or the environment). */
  client?: StegoPay;
}

/**
 * Creates a hosted checkout. POST answers `{ payment_id, checkout_url }` (open it with @stegopay/checkout or send
 * the customer there); GET redirects the customer straight to the checkout page (303).
 */
export function Checkout(opts: CheckoutOptions): (req: Request) => Promise<Response> {
  let client = opts.client;
  return async (req) => {
    let params: CreatePaymentParams | null | undefined;
    try {
      params = await opts.payment(req);
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : "bad request" }, 400);
    }
    if (!params) return json({ error: "not found" }, 404);
    let p: Payment;
    try {
      client ??= new StegoPay(opts);
      p = await client.payments.create(params);
    } catch (e) {
      if (e instanceof StegoPayError) return json({ error: e.message }, e.status >= 500 ? 502 : e.status);
      throw e;
    }
    if (req.method === "GET") return Response.redirect(p.checkout_url, 303);
    return json({ payment_id: p.payment_id, checkout_url: p.checkout_url, status: p.status });
  };
}

export interface WebhooksOptions extends WebhookHandlers, VerifyOptions {
  /** Webhook signing secret. Defaults to process.env.STEGOPAY_WEBHOOK_SECRET. */
  secret?: string;
}

/**
 * Receives StegoPay webhooks: checks the signature and age on the raw body, then calls your handlers.
 * Answers 400 to anything not signed by StegoPay, 500 if a handler throws (StegoPay retries), 200 otherwise.
 * Events can arrive more than once: make handlers idempotent (e.g. by `event_id` or `payment_id`).
 */
export function Webhooks(opts: WebhooksOptions): (req: Request) => Promise<Response> {
  return async (req) => {
    let event: WebhookEvent<unknown>;
    try {
      const raw = new Uint8Array(await req.arrayBuffer());
      event = await verifyWebhook(raw, req.headers, opts.secret ?? undefined, opts);
    } catch (e) {
      if (e instanceof WebhookVerificationError) return json({ error: e.message }, 400);
      throw e;
    }
    try {
      await dispatch(event, opts);
    } catch (e) {
      console.error("stegopay webhook handler failed", event.type, event.event_id, e);
      return json({ error: "handler failed" }, 500);
    }
    return json({ received: true });
  };
}
