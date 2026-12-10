import { useMemo } from "react"
import {
  fetchCashSessions,
  fetchOpenPeriods,
  fetchVariantUnitProfiles,
} from "@/lib/api"
import type { Party, SellCustomer, SellService, SellVariant } from "@/lib/types"
import { type AccessoryChoice } from "./sale-accessory-finder"
import type { UseQueryResult } from "@tanstack/react-query"

/** What the sale's fields choose from: open periods, customers, items, packs,
 * services and tills. */
export function useSaleChoices({
  periods,
  periodId,
  parties,
  variants,
  itemTitles,
  unitProfiles,
  accessoryId,
  accessoryPackId,
  services,
  cash,
}: {
  periods: UseQueryResult<Awaited<ReturnType<typeof fetchOpenPeriods>>>
  periodId: string
  parties: UseQueryResult<(SellCustomer | Party)[]>
  variants: UseQueryResult<SellVariant[]>
  itemTitles: ReadonlyMap<string, string>
  unitProfiles: UseQueryResult<
    Awaited<ReturnType<typeof fetchVariantUnitProfiles>>
  >
  accessoryId: string
  accessoryPackId: string
  services: UseQueryResult<SellService[]>
  cash: UseQueryResult<Awaited<ReturnType<typeof fetchCashSessions>>>
}) {
  const openPeriodOptions = useMemo(
    () =>
      (periods.data ?? []).map((period) => ({
        value: period.id,
        label: period.name,
      })),
    [periods.data]
  )
  // Any chosen period (automatic, hand-picked or reviewed) that is no longer
  // open blocks posting until another one is chosen.
  const periodUnavailable = Boolean(
    periodId &&
    periods.isSuccess &&
    !openPeriodOptions.some((period) => period.value === periodId)
  )
  const customerOptions = useMemo(
    () =>
      (parties.data ?? [])
        .filter((party) => party.is_customer && party.is_active)
        .map((party) => ({
          value: party.id,
          label: party.display_name,
        })),
    [parties.data]
  )
  // Brand, type and specs come with each item from the till's list.
  const accessoryChoices = useMemo<AccessoryChoice[]>(
    () =>
      (variants.data ?? [])
        .filter(
          (variant) => variant.tracking_mode === "quantity" && variant.is_active
        )
        .map((variant) => ({
          id: variant.id,
          title: itemTitles.get(variant.id) ?? variant.name,
          brand: variant.brand_name,
          brandLogo: variant.brand_id
            ? { id: variant.brand_id, hasLogo: variant.brand_has_logo }
            : null,
          type: variant.category_name ?? "",
          sku: variant.sku,
          barcode: variant.barcode,
          unit: variant.base_unit_symbol,
          specs: variant.attributes,
        })),
    [variants.data, itemTitles]
  )
  const selectedAccessoryProfile = (unitProfiles.data ?? []).find(
    (profile) => profile.variant_id === accessoryId
  )
  const selectedAccessoryVariant = variants.data?.find(
    (variant) => variant.id === accessoryId
  )
  // The owner's reference cost of the chosen accessory, shown by its price.
  const accessoryCost = selectedAccessoryVariant?.reference_cost ?? null
  const selectedAccessoryPacks = (selectedAccessoryProfile?.packs ?? []).filter(
    (pack) => pack.is_active
  )
  const selectedAccessoryPack = selectedAccessoryPacks.find(
    (pack) => pack.id === accessoryPackId
  )

  const serviceOptions = useMemo(
    () =>
      (services.data ?? [])
        .filter((service) => service.is_active)
        .map((service) => ({ value: service.id, label: service.name })),
    [services.data]
  )
  const openSessions = (cash.data ?? []).filter(
    (session) => session.status === "open"
  )
  // A shop has at most one open till (the database allows no more).
  const openSession = openSessions[0]

  return {
    openPeriodOptions,
    periodUnavailable,
    customerOptions,
    accessoryChoices,
    selectedAccessoryProfile,
    selectedAccessoryVariant,
    accessoryCost,
    selectedAccessoryPacks,
    selectedAccessoryPack,
    serviceOptions,
    openSessions,
    openSession,
  }
}
