import { businessTypeFor, type BusinessType } from "@/lib/business-type"
import type { MessageKey } from "@/lib/i18n/i18n"
import type {
  BusinessTypeOption,
  RetailCapabilities,
  ShopSettings,
} from "@/lib/types"

/** A shop type to choose: the server's rules with this app's words. */
export type ShopTypeChoice = BusinessTypeOption & BusinessType

/**
 * The shop types Settings › Features and first-run setup offer, in the
 * server's order. A type this version has no words for is left out.
 */
export function shopTypeChoices(
  offered: readonly BusinessTypeOption[] | undefined
): ShopTypeChoice[] {
  return (offered ?? []).flatMap((option) => {
    const words = businessTypeFor(option.value)
    return words ? [{ ...words, ...option }] : []
  })
}

export const CAPABILITY_ROWS: ReadonlyArray<{
  key: keyof RetailCapabilities
  label: MessageKey
  description: MessageKey
}> = [
  {
    key: "device_identity",
    label: "settings.capabilities.deviceIdentity",
    description: "settings.capabilities.deviceIdentityHelp",
  },
  {
    key: "trade_ins",
    label: "settings.capabilities.tradeIns",
    description: "settings.capabilities.tradeInsHelp",
  },
  {
    key: "warranties",
    label: "settings.capabilities.warranties",
    description: "settings.capabilities.warrantiesHelp",
  },
  {
    key: "immediate_services",
    label: "settings.capabilities.services",
    description: "settings.capabilities.servicesHelp",
  },
  {
    key: "delivery",
    label: "settings.capabilities.delivery",
    description: "settings.capabilities.deliveryHelp",
  },
  {
    key: "table_service",
    label: "settings.capabilities.tableService",
    description: "settings.capabilities.tableServiceHelp",
  },
  {
    key: "rooms",
    label: "settings.capabilities.rooms",
    description: "settings.capabilities.roomsHelp",
  },
]

/** True when the shop type fixes this switch, so nobody can turn it. */
export function capabilityLocked(
  choice: ShopTypeChoice | undefined,
  key: keyof RetailCapabilities
): boolean {
  return choice?.locked.includes(key) ?? false
}

/** Why a shop type and feature set cannot be saved together. */
export function capabilitiesError(
  choice: ShopTypeChoice | undefined,
  capabilities: RetailCapabilities
): MessageKey | undefined {
  if (
    choice &&
    capabilityLocked(choice, "device_identity") &&
    capabilities.device_identity !== choice.defaults.device_identity
  )
    return choice.lockedReason
  if (
    !capabilities.device_identity &&
    (capabilities.trade_ins || capabilities.warranties)
  )
    return "settings.capabilities.needsIdentity"
  return undefined
}

/**
 * The switches a shop keeps when it changes type, shown before the save: one
 * the owner never touched takes the new type's setting, one they changed
 * stays, and the new type's fixed switches win. Starts from what is saved, not
 * from the draft, so choosing the saved type again gives its switches back.
 * The server does the same (`domain/business_type.rs`).
 */
export function capabilitiesAfter(
  choices: readonly ShopTypeChoice[],
  saved: Pick<ShopSettings, "business_profile" | "capabilities">,
  next: ShopTypeChoice
): RetailCapabilities {
  if (next.value === saved.business_profile) return { ...saved.capabilities }
  const before = choices.find((type) => type.value === saved.business_profile)
  if (!before) return { ...next.defaults }
  const after = { ...next.defaults }
  for (const { key } of CAPABILITY_ROWS)
    if (
      !capabilityLocked(next, key) &&
      saved.capabilities[key] !== before.defaults[key]
    )
      after[key] = saved.capabilities[key]
  return after.device_identity
    ? after
    : withCapability(after, "device_identity", false)
}

/**
 * One switch changed, keeping the server's rule that trade-ins and
 * warranties need IMEI tracking: turning tracking off clears both, and
 * turning either on turns tracking on.
 */
export function withCapability(
  current: RetailCapabilities,
  key: keyof RetailCapabilities,
  on: boolean
): RetailCapabilities {
  const updated = { ...current, [key]: on }
  if (key === "device_identity" && !on) {
    updated.trade_ins = false
    updated.warranties = false
  }
  if ((key === "trade_ins" || key === "warranties") && on)
    updated.device_identity = true
  return updated
}
