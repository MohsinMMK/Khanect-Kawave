import {
  Restaurant01Icon,
  SmartPhone01Icon,
  Store01Icon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"

import type { MessageKey } from "@/lib/i18n/i18n"
import type { RetailCapabilities, ShopSettings } from "@/lib/types"

export type Profile = ShopSettings["business_profile"]

export type ShopType = {
  value: Profile
  label: MessageKey
  description: MessageKey
  icon: IconSvgElement
  /** The features choosing this type turns on; they stay editable before saving. */
  features: RetailCapabilities
}

/**
 * Every shop type Settings › Features and first-run setup offer, in display
 * order. Each entry is one choice card, so adding a business type is one
 * entry here once the server accepts its value (`business_profile` in
 * `ShopSettings`). `features` match the server's defaults for the type.
 */
export const SHOP_TYPES: readonly ShopType[] = [
  {
    value: "electronics",
    label: "settings.capabilities.profile.electronics",
    description: "settings.capabilities.profile.electronicsHelp",
    icon: SmartPhone01Icon,
    features: {
      device_identity: true,
      trade_ins: true,
      warranties: true,
      immediate_services: true,
      delivery: false,
      table_service: false,
    },
  },
  {
    value: "general_retail",
    label: "settings.capabilities.profile.generalRetail",
    description: "settings.capabilities.profile.generalRetailHelp",
    icon: Store01Icon,
    features: {
      device_identity: false,
      trade_ins: false,
      warranties: false,
      immediate_services: true,
      delivery: false,
      table_service: false,
    },
  },
  {
    value: "restaurant",
    label: "settings.capabilities.profile.restaurant",
    description: "settings.capabilities.profile.restaurantHelp",
    icon: Restaurant01Icon,
    features: {
      device_identity: false,
      trade_ins: false,
      warranties: false,
      immediate_services: false,
      delivery: false,
      table_service: true,
    },
  },
]

export function shopTypeFor(profile: string): ShopType | undefined {
  return SHOP_TYPES.find((shopType) => shopType.value === profile)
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
]

/**
 * Switches the shop type fixes, matching the server: electronics always
 * tracks phones by IMEI, and a restaurant never does, so its device-based
 * features stay off.
 */
export function capabilityLocked(
  profile: Profile,
  key: keyof RetailCapabilities
): boolean {
  if (profile === "electronics") return key === "device_identity"
  if (profile === "restaurant")
    return (
      key === "device_identity" || key === "trade_ins" || key === "warranties"
    )
  return false
}

/** Why a fixed switch cannot change, for the shop type that fixes it. */
export function lockedHint(profile: Profile): MessageKey {
  return profile === "restaurant"
    ? "settings.capabilities.restaurantNoDevices"
    : "settings.capabilities.electronicsNeedsIdentity"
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
