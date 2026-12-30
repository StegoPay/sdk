# StegoPay SDK

Open-source SDKs for [StegoPay](https://stegopay.com): crypto checkout where **you keep the keys**. Payments go straight to
wallets only you control; StegoPay never holds your money, so it can't freeze it.

| Package | What it does |
|---|---|
| [`@stegopay/node`](packages/node) | Server: create payments, verify webhooks. Node 18+, Bun, Deno, edge, Workers. |
| [`@stegopay/checkout`](packages/checkout) | Browser: show checkout as an **overlay** or **inline** on your page. 4.5 KB, no deps. |
| [`@stegopay/react`](packages/react) | React hook and component for the above. |
| [`@stegopay/nextjs`](packages/nextjs) | Next.js App Router (and Hono, Remix, SvelteKit, Workers): `Checkout` and `Webhooks` route handlers. |
| [`@stegopay/express`](packages/express) | Express 4/5: the same `Checkout` and `Webhooks` handlers. |
| [`stegopay`](https://github.com/StegoPay/stegopay-python) (PyPI) | Python: create payments, verify webhooks. No deps. Own repo. |
| [`github.com/StegoPay/stegopay-go`](https://github.com/StegoPay/stegopay-go) | Go: payments, deposit addresses, signed withdrawals, webhook `http.Handler`. Standard library only. Own repo. |
| [`stegopay`](https://github.com/StegoPay/stegopay-rust) (crates.io) | Rust: the same, async; webhook and withdrawal signing work without the HTTP client. Own repo. |

Setting up with an AI coding agent? Point it at `https://api.stegopay.com/agent.md`, or install the
[Claude Code plugin](https://github.com/StegoPay/agent-plugin).

## 1. Create a payment (server)

```ts
import { StegoPay } from "@stegopay/node";
const stego = new StegoPay(); // reads STEGOPAY_API_KEY

const payment = await stego.payments.create({
  amount_usd: "49.99",
  order_id: order.id,                 // same order_id again = same payment, safe to retry
  success_url: "https://shop.example/thanks",
});
// return payment.checkout_url to the browser, or redirect to it
```

The checkout uses the design you save in the dashboard (Checkout). To change it for one payment, add for example
`appearance: { accent: "#2340c7", theme: "dark" }`.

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

Use the **raw** body (`req.text()`, `express.raw()`, `request.get_data()`), not parsed JSON. Or let
`@stegopay/nextjs` / `@stegopay/express` do this for you:

```ts
export const POST = Webhooks({ onPaymentPaid: (e) => markOrderPaid(e.data.order_id) });
```

**Only the webhook proves payment.** `onPaid` and the `success_url` redirect run in the customer's browser
and can be faked; use them to update the screen, never to ship an order.

## Develop

```bash
npm install && npm test                   # JS packages
```

`fixtures/webhook-vectors.json` and `fixtures/withdrawal-vectors.json` hold signatures produced by the StegoPay
engine; every SDK's tests check against them. The Python, Go and Rust repos keep copies: update them
together.

MIT licensed.
