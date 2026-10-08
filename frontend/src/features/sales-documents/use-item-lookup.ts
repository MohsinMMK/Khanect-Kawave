import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  fetchDevicePage,
  fetchProducts,
  fetchServices,
  fetchVariantByBarcode,
  fetchVariants,
  resolvePrice,
} from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import { keys } from "@/lib/query-keys"
import type {
  DeviceView,
  ResolvedPrice,
  SellService,
  SellVariant,
  Variant,
} from "@/lib/types"
import { lookupSellableDevice } from "@/features/sell/sale-item-lookup"

type CatalogVariant = SellVariant | Variant

/** An item ready to become a document line, priced for the customer. */
export type ResolvedItem =
  | {
      kind: "device"
      id: string
      variantId: string
      title: string
      identifiers: string[]
      device: DeviceView
      resolvedPrice: ResolvedPrice
    }
  | {
      kind: "variant"
      id: string
      title: string
      identifiers: string[]
      baseUnitSymbol: string | null
      variant: CatalogVariant
      resolvedPrice: ResolvedPrice
    }
  | {
      kind: "service"
      id: string
      title: string
      identifiers: string[]
      service: SellService
      resolvedPrice: ResolvedPrice
    }

/**
 * An autocomplete suggestion from cached catalog data (not yet priced). A
 * `device_model` is a serialized variant: choosing it asks for a unit.
 */
export type ItemSuggestion = {
  value: string
  kind: "variant" | "device_model" | "service"
  id: string
  title: string
  detail: string | null
}

/** A serialized model whose individual unit must be chosen. */
export type DeviceModel = { variantId: string; title: string }

/** A priced item, or a serialized model that needs a unit chosen. */
export type ItemResolution =
  | { status: "found"; item: ResolvedItem }
  | { status: "choose_unit"; model: DeviceModel }

export type ExactLookupOutcome =
  | ItemResolution
  | { status: "rejected"; message: string }
  /** No exact identifier, barcode or SKU; the caller may offer suggestions. */
  | { status: "not_found" }

export const DUPLICATE_DEVICE_MESSAGE = "This device is already on the document"

export const SUGGESTION_LIMIT = 20

/** Product names by product ID, from the cached catalog products. */
export type ProductNames = ReadonlyMap<string, string>

const NO_PRODUCTS: ProductNames = new Map()

function productNameOf(
  variant: CatalogVariant,
  productNames: ProductNames
): string | undefined {
  return "product_id" in variant
    ? productNames.get(variant.product_id)?.trim() || undefined
    : undefined
}

/**
 * A catalog item's display name: the product with its variant (“iPhone case ·
 * White”). A variant name that already contains the product name is used as
 * is; without a known product the variant name stands alone.
 */
export function catalogItemTitle(
  variantName: string,
  productName: string | undefined
): string {
  const variant = variantName.trim()
  const product = productName?.trim()
  if (!product) return variant
  const lowerVariant = variant.toLocaleLowerCase()
  const lowerProduct = product.toLocaleLowerCase()
  if (!variant || lowerVariant === lowerProduct) return product
  if (lowerVariant.includes(lowerProduct)) return variant
  return `${product} · ${variant}`
}

/** A catalog variant's display name with its product (see catalogItemTitle). */
export function variantTitle(
  variant: CatalogVariant,
  productNames: ProductNames = NO_PRODUCTS
): string {
  return catalogItemTitle(variant.name, productNameOf(variant, productNames))
}

function variantIdentifiers(variant: CatalogVariant): string[] {
  return [
    `SKU ${variant.sku}`,
    ...(variant.barcode ? [`Barcode ${variant.barcode}`] : []),
  ]
}

/**
 * Every token must match the product or item name, SKU or barcode. Active
 * quantity items and serialized models (unit chosen next) are offered.
 */
export function itemSuggestions(
  query: string,
  variants: readonly CatalogVariant[],
  services: readonly SellService[],
  limit = SUGGESTION_LIMIT,
  productNames: ProductNames = NO_PRODUCTS
): ItemSuggestion[] {
  const tokens = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (!tokens.length) return []
  const matches = (text: string) =>
    tokens.every((token) => text.toLocaleLowerCase().includes(token))
  const variantSuggestions: ItemSuggestion[] = variants
    .filter(
      (variant) =>
        variant.is_active &&
        matches(
          `${productNameOf(variant, productNames) ?? ""} ${variant.name} ${variant.sku} ${variant.barcode ?? ""}`
        )
    )
    .map((variant) =>
      variant.tracking_mode === "quantity"
        ? {
            value: `variant:${variant.id}`,
            kind: "variant",
            id: variant.id,
            title: variantTitle(variant, productNames),
            detail: variant.sku,
          }
        : {
            value: `device_model:${variant.id}`,
            kind: "device_model",
            id: variant.id,
            title: variantTitle(variant, productNames),
            detail: `${variant.sku} · choose a unit`,
          }
    )
  const serviceSuggestions: ItemSuggestion[] = services
    .filter((service) => service.is_active && matches(service.name))
    .map((service) => ({
      value: `service:${service.id}`,
      kind: "service",
      id: service.id,
      title: service.name,
      detail: "Service",
    }))
  return [...variantSuggestions, ...serviceSuggestions].slice(0, limit)
}

/** Available-device pages read for one unit picker (100 devices each). */
export const UNIT_PICKER_PAGE_LIMIT = 20
const UNIT_PICKER_PAGE_SIZE = 100

export type AvailableUnits = {
  units: DeviceView[]
  /** More available devices exist beyond the pages read. */
  truncated: boolean
}

/**
 * Available devices of one serialized model. The device API filters by
 * status but not by model, so this pages the available devices and keeps
 * the model's units, stopping after `UNIT_PICKER_PAGE_LIMIT` pages.
 */
export async function fetchAvailableUnits(
  variantId: string
): Promise<AvailableUnits> {
  const units: DeviceView[] = []
  let cursor: string | null = null
  for (let page = 0; page < UNIT_PICKER_PAGE_LIMIT; page += 1) {
    const result = await fetchDevicePage({
      status: "available",
      cursor,
      limit: UNIT_PICKER_PAGE_SIZE,
    })
    units.push(...result.items.filter((item) => item.variant_id === variantId))
    if (!result.next_cursor) return { units, truncated: false }
    cursor = result.next_cursor
  }
  return { units, truncated: true }
}

/** Exact catalog barcode; a missing barcode is null, other failures throw. */
async function variantByBarcode(code: string): Promise<Variant | null> {
  try {
    return await fetchVariantByBarcode(code)
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 404) return null
    throw error
  }
}

/**
 * Item lookup for document editors, built on the Sell device lookup, the
 * catalog `keys.variants` / `keys.products` caches (variants carry their
 * product, so suggestions read “iPhone case · White”) and the
 * `keys.sellServices` cache warmed by Sell.
 *
 * - `resolveCode`: exact device IMEI/serial, then catalog barcode, then
 *   exact SKU. A serialized model's barcode or SKU asks for a unit.
 * - `suggest`: autocomplete over cached active items, models and services.
 * - `resolveSuggestion`: prices a chosen suggestion for the customer (a
 *   model asks for a unit).
 * - `resolveDevice`: prices a unit chosen from the unit picker.
 */
export function useItemLookup({
  customerId,
  existingDeviceIds = [],
}: {
  customerId: string | null
  existingDeviceIds?: readonly string[]
}) {
  const variants = useQuery<CatalogVariant[]>({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  // Product names only enrich titles; a failed read leaves variant names.
  const products = useQuery({
    queryKey: keys.products,
    queryFn: fetchProducts,
  })
  const services = useQuery<SellService[]>({
    queryKey: keys.sellServices,
    queryFn: fetchServices,
  })
  const variantList = useMemo(() => variants.data ?? [], [variants.data])
  const serviceList = useMemo(() => services.data ?? [], [services.data])
  const productNames = useMemo<ProductNames>(
    () =>
      new Map(
        (products.data ?? []).map((product) => [product.id, product.name])
      ),
    [products.data]
  )

  async function price(kind: "variant" | "service", id: string) {
    return resolvePrice(kind, id, customerId || undefined)
  }

  async function variantResolution(
    variant: CatalogVariant
  ): Promise<ItemResolution> {
    const title = variantTitle(variant, productNames)
    if (variant.tracking_mode !== "quantity") {
      return { status: "choose_unit", model: { variantId: variant.id, title } }
    }
    return {
      status: "found",
      item: {
        kind: "variant",
        id: variant.id,
        title,
        identifiers: variantIdentifiers(variant),
        baseUnitSymbol: variant.base_unit_symbol ?? null,
        variant,
        resolvedPrice: await price("variant", variant.id),
      },
    }
  }

  async function resolveDevice(device: DeviceView): Promise<ResolvedItem> {
    const variant = variantList.find((item) => item.id === device.variant_id)
    return {
      kind: "device",
      id: device.id,
      variantId: device.variant_id,
      title: variant ? variantTitle(variant, productNames) : "Device",
      identifiers: device.identifiers.map((item) => item.value),
      device,
      resolvedPrice: await price("variant", device.variant_id),
    }
  }

  async function resolveCode(rawCode: string): Promise<ExactLookupOutcome> {
    const code = rawCode.trim()
    if (!code) return { status: "rejected", message: "Scan or type an item" }
    const device = await lookupSellableDevice(code, existingDeviceIds)
    if (device.status === "found") {
      return { status: "found", item: await resolveDevice(device.value) }
    }
    if (device.reason === "duplicate")
      return { status: "rejected", message: DUPLICATE_DEVICE_MESSAGE }
    if (device.reason !== "not_found")
      return { status: "rejected", message: device.message }
    const barcode = await variantByBarcode(code)
    if (barcode) return variantResolution(barcode)
    const lowerCode = code.toLocaleLowerCase()
    const bySku = variantList.filter(
      (variant) =>
        variant.is_active && variant.sku.toLocaleLowerCase() === lowerCode
    )
    if (bySku.length === 1) return variantResolution(bySku[0])
    return { status: "not_found" }
  }

  function suggest(query: string): ItemSuggestion[] {
    return itemSuggestions(
      query,
      variantList,
      serviceList,
      SUGGESTION_LIMIT,
      productNames
    )
  }

  async function resolveSuggestion(
    suggestion: ItemSuggestion
  ): Promise<ItemResolution> {
    if (suggestion.kind === "service") {
      const service = serviceList.find((item) => item.id === suggestion.id)
      if (!service) throw new Error("This service is no longer available")
      return {
        status: "found",
        item: {
          kind: "service",
          id: service.id,
          title: service.name,
          identifiers: [],
          service,
          resolvedPrice: await price("service", service.id),
        },
      }
    }
    const variant = variantList.find((item) => item.id === suggestion.id)
    if (!variant) throw new Error("This item is no longer available")
    return variantResolution(variant)
  }

  return {
    resolveCode,
    suggest,
    resolveSuggestion,
    resolveDevice,
    catalogPending: variants.isPending || services.isPending,
    catalogError: variants.error ?? services.error,
    refetchCatalog: () =>
      void Promise.all([variants.refetch(), services.refetch()]),
  }
}
