/**
 * @stegopay/react: React bindings for @stegopay/checkout.
 *
 *   const open = useStegoPayCheckout({ onPaid: () => router.push("/thanks") });
 *   <button onClick={async () => open(await createPaymentOnYourServer())}>Pay with crypto</button>
 *
 *   <StegoPayCheckout checkoutUrl={url} onPaid={...} />   // inline
 *
 * Callbacks update your UI only: mark orders paid from the signed webhook on your server.
 */
import { useCallback, useEffect, useRef } from "react";
import { mountCheckout, openCheckout, type CheckoutCallbacks, type CheckoutHandle } from "@stegopay/checkout";

export type { CheckoutCallbacks, CheckoutHandle, CheckoutStatus } from "@stegopay/checkout";

/** Returns `open(checkoutUrl)`, which shows the overlay. Closes it if the component unmounts. */
export function useStegoPayCheckout(callbacks: CheckoutCallbacks = {}): (checkoutUrl: string) => CheckoutHandle {
  const cb = useRef(callbacks);
  cb.current = callbacks;
  const handle = useRef<CheckoutHandle | null>(null);
  useEffect(() => () => handle.current?.close(), []);
  return useCallback((checkoutUrl: string) => {
    handle.current?.close();
    handle.current = openCheckout(checkoutUrl, {
      onStatus: (s, id) => cb.current.onStatus?.(s, id),
      onPaid: (id) => cb.current.onPaid?.(id),
      onClose: () => { handle.current = null; cb.current.onClose?.(); },
    });
    return handle.current;
  }, []);
}

export interface StegoPayCheckoutProps extends Omit<CheckoutCallbacks, "onClose"> {
  /** The checkout_url from creating the payment on your server. */
  checkoutUrl: string;
  className?: string;
  style?: React.CSSProperties;
}

/** The checkout rendered inline, growing to fit its content. */
export function StegoPayCheckout({ checkoutUrl, onStatus, onPaid, className, style }: StegoPayCheckoutProps) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef({ onStatus, onPaid });
  cb.current = { onStatus, onPaid };
  useEffect(() => {
    if (!ref.current) return;
    const h = mountCheckout(ref.current, checkoutUrl, {
      onStatus: (s, id) => cb.current.onStatus?.(s, id),
      onPaid: (id) => cb.current.onPaid?.(id),
    });
    return () => h.close();
  }, [checkoutUrl]);
  return <div ref={ref} className={className} style={style} />;
}
