import type { OrderType, SalesChannel } from "@/lib/types"

/**
 * The delivery channel a sale carries, derived rather than stored: the
 * cashier's choice counts only on a delivery order, while the channel is
 * still on, and, for an app, while the sale is still to the app's customer.
 * So a stale choice (order type changed, channel turned off since the cart
 * was held, customer changed) never reaches the server.
 */
export function effectiveSaleChannel({
  choiceId,
  orderType,
  partyId,
  channels,
}: {
  choiceId: string
  orderType: OrderType | ""
  partyId: string
  channels: readonly SalesChannel[] | undefined
}): SalesChannel | null {
  if (orderType !== "delivery" || !choiceId) return null
  const channel = channels?.find(
    (candidate) => candidate.id === choiceId && candidate.active
  )
  if (!channel) return null
  if (channel.customer_id && channel.customer_id !== partyId) return null
  return channel
}

/** Channels Sell offers: those turned on, by name. */
export function offeredSaleChannels(
  channels: readonly SalesChannel[] | undefined
): SalesChannel[] {
  return (channels ?? [])
    .filter((channel) => channel.active)
    .sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
    )
}

/**
 * What picking (or leaving) a channel does to the rest of the sale. An app
 * sells to its customer on account. Leaving an app undoes only what it set:
 * the customer while it is still the app's, and On account while that is
 * still the method.
 */
export function saleChannelSwitch({
  from,
  to,
  partyId,
  paymentMethod,
}: {
  from: SalesChannel | null
  to: SalesChannel | null
  partyId: string
  paymentMethod: string
}): { partyId?: string; onAccount?: boolean } {
  if (to?.customer_id) return { partyId: to.customer_id, onAccount: true }
  if (from?.customer_id && partyId === from.customer_id)
    return {
      partyId: "",
      ...(paymentMethod === "on_account" ? { onAccount: false } : {}),
    }
  return {}
}

/**
 * Whether a resumed held order goes back to On account: an app order still
 * to the app's customer, with no payment saved on the held cart (a held
 * cart keeps a method only once a payment is entered).
 */
export function resumesOnAccount({
  channelId,
  orderType,
  partyId,
  channels,
  tendered,
}: {
  channelId: string
  orderType: OrderType | ""
  partyId: string
  channels: readonly SalesChannel[] | undefined
  tendered: boolean
}): boolean {
  if (tendered) return false
  return Boolean(
    effectiveSaleChannel({ choiceId: channelId, orderType, partyId, channels })
      ?.customer_id
  )
}
