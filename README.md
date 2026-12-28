# StegoPay SDK

Open-source SDKs for [StegoPay](#): crypto checkout where **you keep the keys**. Payments go straight to
wallets only you control; StegoPay never holds your money, so it can't freeze it.

| Package | What it does |
|---|---|
| [`@stegopay/node`](packages/node) | Server: create payments, verify webhooks. Node 18+, Bun, Deno, edge, Workers. |
| [`@stegopay/checkout`](packages/checkout) | Browser: show checkout as an **overlay** or **inline** on your page. 4.5 KB, no deps. |
| [`@stegopay/react`](packages/react) | React hook and component for the above. |
| [`stegopay`](python) (PyPI) | Python: create payments, verify webhooks. No deps. |

Setting up with an AI coding agent? Point it at `<your StegoPay API URL>/agent.md`.

## 1. Create a payment (server)

```ts
import { StegoPay } from "@stegopay/node";
const stego = new StegoPay(); // STEGOPAY_API_KEY, STEGOPAY_API_URL

const payment = await stego.payments.create({
  amount_usd: "49.99",
  order_id: order.id,                 // same order_id again = same payment, safe to retry
  success_url: "https://shop.example/thanks",
});
// return payment.checkout_url to the browser, or redirect to it
```

## 2. Show the checkout (browser)

Redirect to `checkout_url`, or keep the customer on your page:

```ts
import { openCheckout, mountCheckout } from "@stegopay/checkout";

openCheckout(checkoutUrl, { onPaid: () => showThanks() });        // overlay
mountCheckout("#pay", checkoutUrl, { onStatus: (s) => setStatus(s) }); // inline
```

No bundler? `<script src="https://unpkg.com/@stegopay/checkout/dist/stegopay-checkout.js"></script>` then
`StegoPay.openCheckout(url, {...})`.

React:

```tsx
import { useStegoPayCheckout, StegoPayCheckout } from "@stegopay/react";

const open = useStegoPayCheckout({ onPaid: () => router.push("/thanks") });
<button onClick={async () => open(await createPayment())}>Pay with crypto</button>
// or inline: <StegoPayCheckout checkoutUrl={url} onPaid={...} />
```

## 3. Mark the order paid (webhook)

```ts
import { verifyWebhook, isPaid } from "@stegopay/node";

// Next.js route handler: app/api/webhooks/stegopay/route.ts
export async function POST(req: Request) {
  const event = await verifyWebhook(await req.text(), req.headers); // STEGOPAY_WEBHOOK_SECRET; throws if forged
  if (isPaid(event)) await markOrderPaid(event.data.order_id);        // dedupe by event.event_id
  return new Response("ok");
}
```

Use the **raw** body (`req.text()`, `express.raw()`, `request.get_data()`), not parsed JSON.

**Only the webhook proves payment.** `onPaid` and the `success_url` redirect run in the customer's browser
and can be faked; use them to update the screen, never to ship an order.

## Develop

```bash
npm install && npm test                   # JS packages
cd python && PYTHONPATH=. pytest          # Python
```

`fixtures/webhook-vectors.json` holds signatures produced by the StegoPay engine; every SDK's tests verify
against it.

MIT licensed.
