/**
 * @stegopay/checkout: show a StegoPay checkout on your own page, as an overlay or inline.
 *
 * Browser-only, no dependencies. Create the payment on your server (it needs your secret key), pass the
 * returned `checkout_url` here. Callbacks are for your UI only: mark orders paid from the signed
 * webhook, never from `onPaid` (anyone can call a function in their own browser).
 *
 *   import { openCheckout } from "@stegopay/checkout";
 *   openCheckout(checkoutUrl, { onPaid: () => location.assign("/thanks") });
 *
 * Or with a script tag: <script src=".../stegopay-checkout.js"></script> then StegoPay.openCheckout(...).
 */

export type CheckoutStatus =
  | "open" | "pending" | "confirming" | "underpaid_pending" | "underpaid" | "paid" | "paid_late" | "expired";

export interface CheckoutCallbacks {
  /** Every status change, starting with the current one. */
  onStatus?: (status: CheckoutStatus, paymentId: string) => void;
  /** Once, when the payment is paid in full (paid or paid_late). */
  onPaid?: (paymentId: string) => void;
  /** Overlay only: the customer closed it (close button, Esc or backdrop). */
  onClose?: () => void;
}

export interface CheckoutHandle {
  readonly paymentId: string;
  readonly iframe: HTMLIFrameElement;
  /** Remove the checkout from the page. Safe to call twice. */
  close(): void;
}

export const PAID: ReadonlySet<CheckoutStatus> = new Set(["paid", "paid_late"]);
const STATUSES: ReadonlySet<string> = new Set(["open", "pending", "confirming", "underpaid_pending", "underpaid", "paid", "paid_late", "expired"]);

export interface ParsedCheckoutUrl {
  origin: string;
  paymentId: string;
  /** The URL to load in the iframe. */
  embedUrl: string;
}

/** Validate a checkout_url and build the iframe URL. Throws on anything that isn't one. */
export function parseCheckoutUrl(checkoutUrl: string, mode: "overlay" | "inline"): ParsedCheckoutUrl {
  let u: URL;
  try { u = new URL(checkoutUrl); } catch { throw new Error("StegoPay: checkoutUrl is not a URL"); }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error("StegoPay: checkoutUrl must be https");
  const m = u.pathname.match(/\/checkout\/(pay_[A-Za-z0-9_-]+)\/?$/);
  if (!m) throw new Error("StegoPay: checkoutUrl must be the checkout_url returned when creating the payment");
  u.searchParams.set("embed", "1");
  u.searchParams.set("mode", mode);
  u.hash = "";
  return { origin: u.origin, paymentId: m[1], embedUrl: u.href };
}

export type CheckoutMessage =
  | { type: "status"; status: CheckoutStatus }
  | { type: "resize"; height: number; width?: number; radius?: number; background?: string }
  | { type: "close" };

/**
 * Accept a postMessage only if it comes from this checkout's iframe and origin, for this payment, and
 * has a known shape. Everything else on the page's message bus is ignored.
 */
export function readMessage(ev: { origin: string; source: unknown; data: unknown },
                            expected: { origin: string; paymentId: string; window: unknown }): CheckoutMessage | null {
  if (ev.origin !== expected.origin || ev.source !== expected.window) return null;
  const d = ev.data as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || d.source !== "stegopay" || d.v !== 1 || d.payment_id !== expected.paymentId) return null;
  if (d.type === "status" && typeof d.status === "string" && STATUSES.has(d.status)) return { type: "status", status: d.status as CheckoutStatus };
  if (d.type === "resize" && typeof d.height === "number" && d.height > 0 && d.height < 10000) {
    // the pop-up frame's shape and colour, from the merchant's look; absent or odd values are left out
    const between = (v: unknown, min: number, max: number) => (typeof v === "number" && v >= min && v <= max ? v : undefined);
    const width = between(d.width, 320, 1000), radius = between(d.radius, 0, 40);
    const background = typeof d.background === "string" && /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(d.background) ? d.background : undefined;
    return { type: "resize", height: d.height, ...(width && { width }), ...(radius !== undefined && { radius }), ...(background && { background }) };
  }
  if (d.type === "close") return { type: "close" };
  return null;
}

function makeIframe(src: string, title: string): HTMLIFrameElement {
  const f = document.createElement("iframe");
  f.src = src;
  f.title = title;
  f.allow = "clipboard-write";
  f.referrerPolicy = "no-referrer";
  f.style.cssText = "border:0;width:100%;display:block;background:transparent;";
  return f;
}

function listen(p: ParsedCheckoutUrl, iframe: HTMLIFrameElement, cb: CheckoutCallbacks, extra: (m: CheckoutMessage) => void) {
  let paid = false;
  const onMsg = (ev: MessageEvent) => {
    const m = readMessage(ev, { origin: p.origin, paymentId: p.paymentId, window: iframe.contentWindow });
    if (!m) return;
    if (m.type === "status") {
      cb.onStatus?.(m.status, p.paymentId);
      if (PAID.has(m.status) && !paid) { paid = true; cb.onPaid?.(p.paymentId); }
    }
    extra(m);
  };
  window.addEventListener("message", onMsg);
  return () => window.removeEventListener("message", onMsg);
}

const STYLE_ID = "stegopay-checkout-style";
function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement("style");
  s.id = STYLE_ID;
  s.textContent = `
.stegopay-backdrop{position:fixed;inset:0;z-index:2147483646;background:rgba(8,18,20,.5);-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px;opacity:0;transition:opacity .22s ease}
.stegopay-backdrop.on{opacity:1}
.stegopay-frame{position:relative;width:100%;max-width:432px;max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px);overflow:auto;overscroll-behavior:contain;border-radius:var(--r,20px);background:#fff;box-shadow:0 24px 70px rgba(8,18,20,.32);transform:translateY(18px) scale(.975);transition:transform .34s cubic-bezier(.22,.8,.24,1),max-width .32s cubic-bezier(.22,.8,.24,1)}
.stegopay-frame:not(.ready){background:transparent;box-shadow:none}
.stegopay-backdrop.on .stegopay-frame{transform:none}
.stegopay-backdrop.off{opacity:0;pointer-events:none;transition-duration:.16s}
.stegopay-backdrop.off .stegopay-frame{transform:translateY(8px) scale(.985);transition-duration:.16s}
.stegopay-frame iframe{opacity:0;transition:height .32s cubic-bezier(.22,.8,.24,1),opacity .2s ease}
.stegopay-frame.ready iframe{opacity:1}
.stegopay-frame::before{content:"";position:absolute;left:50%;top:50%;width:26px;height:26px;margin:-13px;border-radius:50%;border:3px solid rgba(255,255,255,.3);border-top-color:#fff;animation:stegopay-spin .8s linear infinite}
.stegopay-frame.ready::before{display:none}
@keyframes stegopay-spin{to{transform:rotate(360deg)}}
@media (max-width:480px){.stegopay-backdrop{padding:0;align-items:flex-end}.stegopay-frame{max-width:none;border-radius:var(--r,20px) var(--r,20px) 0 0;max-height:94vh;max-height:94dvh;transform:translateY(100%)}.stegopay-backdrop.off .stegopay-frame{transform:translateY(100%)}}
@media (prefers-reduced-motion:reduce){.stegopay-backdrop,.stegopay-frame,.stegopay-frame iframe{transition:none!important}}`;
  document.head.appendChild(s);
}

/** Open the checkout in a modal overlay above your page. */
export function openCheckout(checkoutUrl: string, cb: CheckoutCallbacks = {}): CheckoutHandle {
  const p = parseCheckoutUrl(checkoutUrl, "overlay");
  ensureStyle();
  const backdrop = document.createElement("div");
  backdrop.className = "stegopay-backdrop";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-label", "Pay with crypto");
  const box = document.createElement("div");
  box.className = "stegopay-frame";
  const iframe = makeIframe(p.embedUrl, "Pay with crypto");
  iframe.style.height = "520px";
  // a frame whose color-scheme differs from the page's gets an opaque white backing in some browsers
  iframe.style.colorScheme = "normal";
  box.appendChild(iframe);
  backdrop.appendChild(box);

  const prevOverflow = document.body.style.overflow;
  const prevFocus = document.activeElement as HTMLElement | null;
  let closed = false;
  const close = (byUser = false) => {
    if (closed) return;
    closed = true;
    stop();
    document.removeEventListener("keydown", onKey);
    backdrop.classList.remove("on");
    backdrop.classList.add("off");
    setTimeout(() => backdrop.remove(), 180);
    document.body.style.overflow = prevOverflow;
    prevFocus?.focus?.();
    if (byUser) cb.onClose?.();
  };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(true); };
  const stop = listen(p, iframe, cb, (m) => {
    if (m.type === "resize") {
      iframe.style.height = `${m.height}px`;
      if (m.width) box.style.maxWidth = `${m.width}px`;
      if (m.radius !== undefined) box.style.setProperty("--r", `${m.radius}px`);
      if (m.background) box.style.background = m.background;
    }
    box.classList.add("ready"); // the first message means the checkout has drawn itself
    if (m.type === "close") close(true);
  });
  // whatever happens to the messages, never leave a blank box: an error page in the frame should be visible
  iframe.addEventListener("load", () => setTimeout(() => box.classList.add("ready"), 1500));
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(true); });
  document.addEventListener("keydown", onKey);
  document.body.style.overflow = "hidden";
  document.body.appendChild(backdrop);
  requestAnimationFrame(() => backdrop.classList.add("on"));
  iframe.focus();
  return { paymentId: p.paymentId, iframe, close: () => close(false) };
}

/** Render the checkout inside an element of your page; it grows to fit its content. */
export function mountCheckout(target: string | Element, checkoutUrl: string, cb: CheckoutCallbacks = {}): CheckoutHandle {
  const el = typeof target === "string" ? document.querySelector(target) : target;
  if (!el) throw new Error(`StegoPay: no element matches ${String(target)}`);
  const p = parseCheckoutUrl(checkoutUrl, "inline");
  const iframe = makeIframe(p.embedUrl, "Pay with crypto");
  iframe.style.height = "520px";
  iframe.style.colorScheme = "normal";
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) iframe.style.transition = "height .32s cubic-bezier(.22,.8,.24,1)";
  const stop = listen(p, iframe, cb, (m) => { if (m.type === "resize") iframe.style.height = `${m.height}px`; });
  el.appendChild(iframe);
  let closed = false;
  return { paymentId: p.paymentId, iframe, close: () => { if (closed) return; closed = true; stop(); iframe.remove(); } };
}
