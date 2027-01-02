# @stegopay/nextjs

Crypto checkout and webhooks for Next.js App Router in two route files. The handlers take a Fetch `Request` and
return a `Response`, so they also work in Hono, Remix, SvelteKit, Bun, Deno and Cloudflare Workers.

```sh
npm i @stegopay/nextjs
```

Environment: `STEGOPAY_API_KEY`, `STEGOPAY_API_URL` (`https://api.stegopay.com`), `STEGOPAY_WEBHOOK_SECRET`.

```ts
// app/api/checkout/route.ts
import { Checkout } from "@stegopay/nextjs";

export const POST = Checkout({
  // Price comes from YOUR database, never from the request body.
  payment: async (req) => {
    const { cartId } = await req.json();
    const cart = await db.carts.find(cartId);
    return cart && { amount_usd: cart.totalUsd, order_id: cart.id, success_url: "https://shop.example/thanks" };
  },
});
```

`POST` answers `{ payment_id, checkout_url, status }`: open it with `@stegopay/checkout` or redirect. Export it as `GET`
instead to redirect the customer straight to the hosted checkout (303).

```ts
// app/api/webhooks/stegopay/route.ts
import { Webhooks } from "@stegopay/nextjs";

export const POST = Webhooks({
  onPaymentPaid: async (e) => { await db.orders.markPaid(e.data.order_id, e.data.payment_id); },
  onPaymentExpired: async (e) => { await db.orders.release(e.data.order_id); },
});
```

The signature and timestamp are checked on the raw body before any handler runs. Forged or stale requests get 400;
a handler that throws gives 500 so StegoPay retries. Events can repeat: make handlers idempotent.

Handlers: `onPaymentPaid` (paid and paid_late), `onPaymentConfirming`, `onPaymentUnderpaid`, `onPaymentExpired`,
`onPaymentSwap` (swap started, refunded or failed: information only, when the customer pays in another coin),
`onDepositDetected`, `onDepositConfirmed`, `onDepositReorged`, `onWithdrawalConfirmed`, `onWithdrawalFailed`
(failed and refused), `onEvent` (every event).

Going live also needs your own signer: see https://api.stegopay.com/agent.md. MIT licence.
