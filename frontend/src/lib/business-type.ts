import {
  BedDoubleIcon,
  ClothesIcon,
  Coffee02Icon,
  Restaurant01Icon,
  SmartPhone01Icon,
  Store01Icon,
} from "@hugeicons/core-free-icons"
import type { IconSvgElement } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"

import type { MessageKey } from "@/lib/i18n/i18n"
import { settingsQueryOptions } from "@/lib/settings-query"
import type {
  BusinessProfile,
  RetailCapabilities,
  ShopSettings,
} from "@/lib/types"

/**
 * What a kind of shop is called and how its screens differ. This file is the
 * only one that says so: a screen asks `useShop()` for the fact it needs, so
 * a new type is its name in `BUSINESS_PROFILES` and one entry here. Which
 * features a type starts with, and which it fixes, come from the server
 * (`business_types`).
 */
export type BusinessType = {
  label: MessageKey
  description: MessageKey
  icon: IconSvgElement
  /** The wider name the Console uses. */
  consoleLabel: MessageKey
  /** Why the features this type fixes cannot change. */
  lockedReason?: MessageKey
  /** A product may be saved without a brand (owner decision D5). */
  brandOptional: boolean
  /**
   * The catalog is a menu (owner decisions D1, D3 and D5): it opens on its
   * sections, and items have options, an Arabic name and a kitchen station.
   */
  menuCatalog: boolean
  /** Two categories such a shop would have, as a placeholder. */
  categoryExample: string
  /** The example lines on a sample receipt. */
  sampleLines: "devices" | "goods" | "menu" | "clothes"
  /** What a new product's items usually differ by. */
  variationNames: readonly string[]
}

const BUSINESS_TYPES: Record<BusinessProfile, BusinessType> = {
  electronics: {
    label: "settings.capabilities.profile.electronics",
    description: "settings.capabilities.profile.electronicsHelp",
    icon: SmartPhone01Icon,
    consoleLabel: "console.businessType.electronics",
    lockedReason: "settings.capabilities.electronicsNeedsIdentity",
    brandOptional: false,
    menuCatalog: false,
    categoryExample: "Phones or Chargers",
    sampleLines: "devices",
    variationNames: ["Storage", "Color"],
  },
  general_retail: {
    label: "settings.capabilities.profile.generalRetail",
    description: "settings.capabilities.profile.generalRetailHelp",
    icon: Store01Icon,
    consoleLabel: "console.businessType.generalRetail",
    brandOptional: false,
    menuCatalog: false,
    categoryExample: "Phones or Chargers",
    sampleLines: "goods",
    variationNames: ["Size", "Color"],
  },
  restaurant: {
    label: "settings.capabilities.profile.restaurant",
    description: "settings.capabilities.profile.restaurantHelp",
    icon: Restaurant01Icon,
    consoleLabel: "console.businessType.restaurant",
    lockedReason: "settings.capabilities.restaurantNoDevices",
    brandOptional: true,
    menuCatalog: true,
    categoryExample: "Hot Drinks or Desserts",
    sampleLines: "menu",
    variationNames: ["Size"],
  },
  cafe: {
    label: "settings.capabilities.profile.cafe",
    description: "settings.capabilities.profile.cafeHelp",
    icon: Coffee02Icon,
    consoleLabel: "console.businessType.cafe",
    lockedReason: "settings.capabilities.cafeNoDevices",
    brandOptional: true,
    menuCatalog: true,
    categoryExample: "Hot Drinks or Desserts",
    sampleLines: "menu",
    variationNames: ["Size"],
  },
  clothing: {
    label: "settings.capabilities.profile.clothing",
    description: "settings.capabilities.profile.clothingHelp",
    icon: ClothesIcon,
    consoleLabel: "console.businessType.clothing",
    lockedReason: "settings.capabilities.clothingNoDevices",
    brandOptional: true,
    menuCatalog: false,
    categoryExample: "Dresses or Shirts",
    sampleLines: "clothes",
    variationNames: ["Size", "Color"],
  },
  hotel: {
    label: "settings.capabilities.profile.hotel",
    description: "settings.capabilities.profile.hotelHelp",
    icon: BedDoubleIcon,
    consoleLabel: "console.businessType.hotel",
    lockedReason: "settings.capabilities.hotelNoDevices",
    brandOptional: true,
    menuCatalog: true,
    categoryExample: "Rooms or Extras",
    sampleLines: "menu",
    variationNames: ["Size"],
  },
}

/** Undefined for a type this version does not know. */
export function businessTypeFor(value: string): BusinessType | undefined {
  return Object.hasOwn(BUSINESS_TYPES, value)
    ? BUSINESS_TYPES[value as BusinessProfile]
    : undefined
}

export type Shop = {
  type: BusinessType
  /** The feature switches (Settings › Features). */
  features: RetailCapabilities
}

/**
 * The shop behind a settings answer. Before settings load, the features most
 * shops use read as on, so no screen hides something the shop uses; delivery
 * tables and rooms read as off. The server refuses anything switched off.
 */
export function shopFrom(settings: ShopSettings | undefined): Shop {
  const saved = settings?.capabilities
  return {
    type:
      businessTypeFor(settings?.business_profile ?? "") ??
      BUSINESS_TYPES.general_retail,
    features: {
      device_identity: saved?.device_identity !== false,
      trade_ins: saved?.trade_ins !== false,
      warranties: saved?.warranties !== false,
      immediate_services: saved?.immediate_services !== false,
      delivery: saved?.delivery === true,
      table_service: saved?.table_service === true,
      rooms: saved?.rooms === true,
    },
  }
}

const SHOP_LOADING = shopFrom(undefined)

/**
 * The shop on screen. `pending` is true until its settings first answer.
 * The shell passes `enabled: false` for a person who may not read them yet.
 */
export function useShop({
  enabled = true,
}: { enabled?: boolean } = {}): Shop & {
  pending: boolean
} {
  const { data, isPending } = useQuery({
    ...settingsQueryOptions(),
    enabled,
    select: shopFrom,
  })
  return { ...(data ?? SHOP_LOADING), pending: isPending }
}
