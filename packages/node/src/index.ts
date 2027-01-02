/**
 * @stegopay/node: server-side client for the StegoPay API.
 *
 * Works in Node 18+, Bun, Deno, Vercel/Netlify edge functions and Cloudflare Workers: it only uses
 * `fetch` and WebCrypto. Never use it in a browser: it needs your secret API key.
 */

export const VERSION = "0.1.3";

/** Used when neither `baseUrl` nor STEGOPAY_API_URL is set. */
export const DEFAULT_BASE_URL = "https://api.stegopay.com";

export type PaymentStatus =
  | "open" | "pending" | "confirming" | "underpaid_pending" | "underpaid" | "paid" | "paid_late" | "expired";

/** How the checkout looks. Anything left out comes from the design saved in the dashboard; null means the default. */
export interface Appearance {
  /** An https URL of an image. */
  logo?: string | null;
  /** Brand colour for buttons, like "#2340c7". */
  accent?: string | null;
  /** Page colour, like "#fffdf8". Text and lines adjust so they stay readable. */
  background?: string | null;
  /** "auto" follows the customer's device. */
  theme?: "light" | "dark" | "auto" | null;
  font?: "inter" | "instrument" | "poppins" | "overpass" | "lora" | "mono" | "system" | null;
  /** Corner size, 0 to 24. */
  radius?: number | null;
  /** The order beside the payment, above it, or "auto". */
  layout?: "auto" | "split" | "compact" | null;
  /** The order's background: plain, or the brand colour. */
  panel?: "plain" | "brand" | null;
}

export interface CreatePaymentParams {
  /** Price in USD as a string with at most 2 decimals, e.g. "49.99". */
  amount_usd: string;
  /** Your own order id. Sending the same order_id and amount again returns the same payment. */
  order_id?: string;
  description?: string;
  success_url?: string;
  cancel_url?: string;
  metadata?: Record<string, unknown>;
  /** Limit the coins offered, e.g. ["USDT-TRON", "USDC-BASE"]. */
  assets?: string[];
  /** Change how this payment's checkout looks. */
  appearance?: Appearance;
}

export interface Payment {
  payment_id: string;
  order_id: string | null;
  status: PaymentStatus;
  amount_usd: string;
  description: string | null;
  asset: string | null;
  /** Amount owed in base units of `asset`, once a coin is chosen. */
  amount: string | null;
  address: string | null;
  destination_tag: string | null;
  /** Received so far, base units of `asset`. */
  received: string;
  metadata: Record<string, unknown> | null;
  checkout_url: string;
  success_url: string | null;
  cancel_url: string | null;
  quote_expires_at: string | null;
  expires_at: string | null;
  paid_at: string | null;
  created_at: string | null;
  /** Set when the customer is paying in another coin through a swap. */
  swap?: SwapInfo | null;
}

/** The same for every swap service. Fulfil only on payment.paid, never on a swap state. */
export type SwapState = "awaiting_deposit" | "swapping" | "delivered" | "refunded" | "failed";

export interface SwapInfo {
  from_symbol: string;
  from_network: string;
  /** Decimal (not base units): what the customer was asked to send. */
  from_amount: string | null;
  /** `near-intents`, or `swapkit:<route>` such as `swapkit:chainflip`. */
  provider: string;
  /** The swap service's own word, for support. */
  status: string;
  state: SwapState;
}

/** On payment.* events when the payment's coin came through a swap. */
export interface PaidWith {
  asset: string | null;
  symbol: string;
  network: string;
  network_name: string;
  amount: string | null;
  via: "swap";
  provider: string;
}

/** payment.swap_started, payment.swap_refunded, payment.swap_failed: information only. */
export interface SwapEventData {
  payment_id: string;
  order_id: string | null;
  /** The payment's status, not the swap's. */
  status: PaymentStatus;
  metadata: Record<string, unknown> | null;
  swap: SwapInfo & { refunded: string | null };
}

export interface WebhookEvent<T = unknown> {
  event_id: string;
  type: string;
  created_at: string;
  data: T;
}

export interface PaymentEventData {
  payment_id: string;
  order_id: string | null;
  status: PaymentStatus;
  amount_usd: string;
  asset: string | null;
  amount: string | null;
  received: string;
  overpaid: string;
  metadata: Record<string, unknown> | null;
  /** Only when the customer paid in another coin through a swap. */
  paid_with?: PaidWith;
}

export class StegoPayError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown) {
    super(message);
    this.name = "StegoPayError";
  }
}

export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookVerificationError";
  }
}

export interface StegoPayOptions {
  /** Secret API key (stego_test_… or stego_live_…). Defaults to process.env.STEGOPAY_API_KEY. */
  apiKey?: string;
  /** API base URL. Defaults to process.env.STEGOPAY_API_URL, then https://api.stegopay.com. */
  baseUrl?: string;
  /** Request timeout in ms (default 15000). */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

const env = (k: string): string | undefined =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[k];

export class StegoPay {
  readonly payments: Payments;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: StegoPayOptions = {}) {
    const apiKey = opts.apiKey ?? env("STEGOPAY_API_KEY");
    const baseUrl = opts.baseUrl || env("STEGOPAY_API_URL") || DEFAULT_BASE_URL;
    if (!apiKey) throw new Error("StegoPay: missing apiKey (or STEGOPAY_API_KEY)");
    if (typeof window !== "undefined" && typeof (globalThis as { document?: unknown }).document !== "undefined") {
      throw new Error("StegoPay: @stegopay/node is for servers only; it would expose your secret key in a browser");
    }
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.timeoutMs = opts.timeoutMs ?? 15000;
    this.fetchImpl = opts.fetch ?? fetch;
    this.payments = new Payments(this);
  }

  /** True for a test-mode key: nothing moves real money. */
  get testMode(): boolean {
    return this.apiKey.startsWith("stego_test_");
  }

  /** @internal */
  async request<T>(method: string, path: string, body?: unknown, query?: Record<string, string | number | undefined>): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "User-Agent": `stegopay-node/${VERSION}`,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(t);
    }
    const text = await res.text();
    let json: unknown = undefined;
    try { json = text ? JSON.parse(text) : undefined; } catch { /* not JSON */ }
    if (!res.ok) {
      const { detail, error } = (json ?? {}) as { detail?: unknown; error?: unknown };
      const msg = typeof detail === "string" ? detail : typeof error === "string" ? error : `HTTP ${res.status}`;
      throw new StegoPayError(msg, res.status, json ?? text);
    }
    return json as T;
  }

  /** Verify a webhook and return the parsed event. See {@link verifyWebhook}. */
  static verifyWebhook = verifyWebhook;
}

class Payments {
  constructor(private readonly c: StegoPay) {}

  /** Create a hosted-checkout payment. Send the customer to `checkout_url`. */
  create(params: CreatePaymentParams): Promise<Payment> {
    return this.c.request("POST", "/v1/payments", params);
  }

  retrieve(paymentId: string): Promise<Payment> {
    return this.c.request("GET", `/v1/payments/${encodeURIComponent(paymentId)}`);
  }

  list(params: { status?: PaymentStatus; limit?: number; before_id?: string } = {}): Promise<Payment[]> {
    return this.c.request("GET", "/v1/payments", undefined, params);
  }
}

// ------------------------------------------------------------------ webhooks

type HeaderBag = Headers | Record<string, string | string[] | undefined>;

function header(h: HeaderBag, name: string): string | undefined {
  if (typeof (h as Headers).get === "function") return (h as Headers).get(name) ?? undefined;
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(h)) if (k.toLowerCase() === want) return Array.isArray(v) ? v[0] : v;
  return undefined;
}

const enc = new TextEncoder();

function toBytes(body: string | Uint8Array | ArrayBuffer): Uint8Array {
  if (typeof body === "string") return enc.encode(body);
  return body instanceof Uint8Array ? body : new Uint8Array(body);
}

async function hmacHex(secret: string, data: Uint8Array<ArrayBuffer>): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export interface VerifyOptions {
  /** Max age of the X-Stego-Timestamp header, seconds (default 300). */
  toleranceSeconds?: number;
  /** Current unix time in seconds; for tests. */
  now?: number;
}

/**
 * Check a webhook's signature and age, then return the parsed event.
 *
 * Pass the RAW request body (string or bytes, before JSON parsing), the request headers, and your
 * webhook signing secret (STEGOPAY_WEBHOOK_SECRET). Throws {@link WebhookVerificationError} if the
 * request did not come from StegoPay or is too old. Deduplicate by `event_id`: events can repeat.
 */
export async function verifyWebhook<T = unknown>(
  rawBody: string | Uint8Array | ArrayBuffer,
  headers: HeaderBag,
  secret: string | undefined = env("STEGOPAY_WEBHOOK_SECRET"),
  opts: VerifyOptions = {},
): Promise<WebhookEvent<T>> {
  if (!secret) throw new WebhookVerificationError("missing webhook secret (STEGOPAY_WEBHOOK_SECRET)");
  if (typeof rawBody !== "string" && !(rawBody instanceof Uint8Array) && !(rawBody instanceof ArrayBuffer)) {
    throw new WebhookVerificationError("pass the raw request body (string or bytes), not a parsed object");
  }
  const ts = header(headers, "x-stego-timestamp") ?? "";
  const sig = (header(headers, "x-stego-signature") ?? "").trim().toLowerCase();
  if (!/^\d+$/.test(ts) || !sig) throw new WebhookVerificationError("missing X-Stego-Timestamp or X-Stego-Signature");
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(ts)) > (opts.toleranceSeconds ?? 300)) throw new WebhookVerificationError("timestamp too old or in the future");
  const body = toBytes(rawBody);
  const signed = new Uint8Array(new ArrayBuffer(enc.encode(ts + ".").length + body.length));
  signed.set(enc.encode(ts + "."), 0);
  signed.set(body, enc.encode(ts + ".").length);
  if (!safeEqual(await hmacHex(secret, signed), sig)) throw new WebhookVerificationError("signature does not match");
  return JSON.parse(new TextDecoder().decode(body)) as WebhookEvent<T>;
}

/** True when this event means the order is paid in full (`payment.paid` or `payment.paid_late`). */
export function isPaid(event: WebhookEvent<unknown>): event is WebhookEvent<PaymentEventData> {
  return event.type === "payment.paid" || event.type === "payment.paid_late";
}

export default StegoPay;
