# @stegopay/express

Crypto checkout and webhooks for Express 4 and 5.

```sh
npm i @stegopay/express
```

Environment: `STEGOPAY_API_KEY`, `STEGOPAY_API_URL` (`https://api.stegopay.com`), `STEGOPAY_WEBHOOK_SECRET`.

```js
import express from "express";
import { Checkout, Webhooks } from "@stegopay/express";

const app = express();

// Webhooks first: the signature is over the raw body, so mount it before any app-wide express.json().
app.post("/webhooks/stegopay", Webhooks({
  onPaymentPaid: async (e) => { await db.orders.markPaid(e.data.order_id, e.data.payment_id); },
}));

app.use(express.json());

// Price comes from YOUR database, never from the request body.
app.post("/api/checkout", Checkout({
  payment: async (req) => {
    const cart = await db.carts.find(req.body.cartId);
    return cart && { amount_usd: cart.totalUsd, order_id: cart.id };
  },
}));
```

`POST` answers `{ payment_id, checkout_url, status }`; mount `Checkout` on a `GET` route to redirect the customer to
the hosted checkout (303). If `express.json()` already parsed the webhook body, `Webhooks` refuses with an error
rather than trust it; use `express.raw({ type: "*/*" })` on that route if you can't reorder.

Forged or stale webhooks get 400; a handler that throws gives 500 so StegoPay retries. Events can repeat: make
handlers idempotent. Handler names are the same as in `@stegopay/nextjs`.

Going live also needs your own signer: see https://api.stegopay.com/agent.md. MIT licence.
