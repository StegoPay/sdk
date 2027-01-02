import type { PaymentEventData, SwapEventData, WebhookEvent } from "@stegopay/node";

type Handler<T = unknown> = (event: WebhookEvent<T>) => unknown | Promise<unknown>;

/** One function per kind of event. Each is awaited; if it throws, StegoPay gets a 500 and retries later. */
export interface WebhookHandlers {
  /** `payment.paid` and `payment.paid_late`: the order is paid in full. Fulfil it here (once per payment_id). */
  onPaymentPaid?: Handler<PaymentEventData>;
  onPaymentConfirming?: Handler<PaymentEventData>;
  onPaymentUnderpaid?: Handler<PaymentEventData>;
  onPaymentExpired?: Handler<PaymentEventData>;
  /** `payment.swap_started`, `payment.swap_refunded` and `payment.swap_failed`: information only, never fulfil here. */
  onPaymentSwap?: Handler<SwapEventData>;
  onDepositDetected?: Handler;
  onDepositConfirmed?: Handler;
  onDepositReorged?: Handler;
  onWithdrawalConfirmed?: Handler;
  /** `withdrawal.failed` and `withdrawal.refused`. */
  onWithdrawalFailed?: Handler;
  /** Every event, after the specific handler (including ping, hot_wallet.low and others). */
  onEvent?: Handler;
}

const ROUTES: Record<string, keyof WebhookHandlers> = {
  "payment.paid": "onPaymentPaid",
  "payment.paid_late": "onPaymentPaid",
  "payment.confirming": "onPaymentConfirming",
  "payment.underpaid": "onPaymentUnderpaid",
  "payment.expired": "onPaymentExpired",
  "payment.swap_started": "onPaymentSwap",
  "payment.swap_refunded": "onPaymentSwap",
  "payment.swap_failed": "onPaymentSwap",
  "deposit.detected": "onDepositDetected",
  "deposit.confirmed": "onDepositConfirmed",
  "deposit.reorged": "onDepositReorged",
  "withdrawal.confirmed": "onWithdrawalConfirmed",
  "withdrawal.failed": "onWithdrawalFailed",
  "withdrawal.refused": "onWithdrawalFailed",
};

export async function dispatch(event: WebhookEvent<unknown>, h: WebhookHandlers): Promise<void> {
  const name = ROUTES[event.type];
  const specific = name ? (h[name] as Handler | undefined) : undefined;
  if (specific) await specific(event);
  if (h.onEvent) await h.onEvent(event);
}
