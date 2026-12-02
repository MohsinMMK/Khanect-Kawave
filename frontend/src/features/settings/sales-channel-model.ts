import type { MessageKey } from "@/lib/i18n/i18n"
import type { SalesChannel, SalesChannelWrite } from "@/lib/types"

/** The server's limits (migration 0125). */
export const SALES_CHANNEL_NAME_MAX = 60
export const SALES_CHANNELS_MAX = 50

export type SalesChannelDraft = {
  name: string
  commission: string
  customerId: string | null
  active: boolean
}

export function salesChannelDraft(
  channel: SalesChannel | null
): SalesChannelDraft {
  return {
    name: channel?.name ?? "",
    commission: channel ? percentText(channel.commission_percent) : "",
    customerId: channel?.customer_id ?? null,
    active: channel?.active ?? true,
  }
}

/** "18.00" reads as "18"; the server keeps two places. */
export function percentText(value: string): string {
  const number = Number(value)
  return Number.isFinite(number) ? String(number) : value
}

type DraftCheck = {
  name?: MessageKey
  commission?: MessageKey
  body?: SalesChannelWrite
}

/**
 * The same rules the server applies: a name up to 60 characters and a
 * commission from 0 to 100 percent with at most two places. A blank
 * commission is 0 (own riders keep everything).
 */
export function checkSalesChannelDraft(draft: SalesChannelDraft): DraftCheck {
  const name = draft.name.trim()
  const commissionText = draft.commission.trim() || "0"
  const problems: DraftCheck = {}
  if (!name) problems.name = "settings.deliveryApps.nameNeeded"
  else if (Array.from(name).length > SALES_CHANNEL_NAME_MAX)
    problems.name = "settings.deliveryApps.nameTooLong"
  if (
    !/^\d{1,3}(\.\d{1,2})?$/.test(commissionText) ||
    Number(commissionText) > 100
  )
    problems.commission = "settings.deliveryApps.commissionRange"
  if (problems.name || problems.commission) return problems
  return {
    body: {
      name,
      commission_percent: commissionText,
      customer_id: draft.customerId,
      active: draft.active,
    },
  }
}

/** Active channels first, then by name. */
export function sortSalesChannels(
  channels: readonly SalesChannel[]
): SalesChannel[] {
  return [...channels].sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
  )
}

/** The write that turns a channel on or off and keeps everything else. */
export function toggledSalesChannel(channel: SalesChannel): SalesChannelWrite {
  return {
    name: channel.name,
    commission_percent: channel.commission_percent,
    customer_id: channel.customer_id,
    active: !channel.active,
  }
}
