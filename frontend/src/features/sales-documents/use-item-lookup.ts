import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  fetchProducts,
  fetchServices,
  fetchVariants,
  resolvePrice,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type {
  DeviceView,
  ResolvedPrice,
  SellService,
  SellVariant,
  Variant,
} from "@/lib/types"
import {
  lookupSellableDevice,
  lookupVariantByBarcode,
} from "@/features/sell/sale-item-lookup"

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

/** An autocomplete suggestion from cached catalog data (not yet priced). */
export type ItemSuggestion = {
  value: string
  kind: "variant" | "service"
  id: string
  title: string
  detail: string | null
}

export type ExactLookupOutcome =
  | { status: "found"; item: ResolvedItem }
  | { status: "rejected"; message: string }
  /** No exact identifier or barcode; the caller may offer suggestions. */
  | { status: "not_found" }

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

/** Every token must match the product or item name, SKU or barcode. */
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
        variant.tracking_mode === "quantity" &&
        matches(
          `${productNameOf(variant, productNames) ?? ""} ${variant.name} ${variant.sku} ${variant.barcode ?? ""}`
        )
    )
    .map((variant) => ({
      value: `variant:${variant.id}`,
      kind: "variant",
      id: variant.id,
      title: variantTitle(variant, productNames),
      detail: variant.sku,
    }))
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

/**
 * Item lookup for document editors, built on the Sell lookup helpers, the
 * catalog `keys.variants` / `keys.products` caches (variants carry their
 * product, so suggestions read “iPhone case · White”) and the
 * `keys.sellServices` cache warmed by Sell.
 *
 * - `resolveCode`: exact device IMEI/serial, then catalog barcode.
 * - `suggest`: autocomplete over cached active quantity items and services.
 * - `resolveSuggestion`: prices a chosen suggestion for the customer.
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

  async function resolveCode(rawCode: string): Promise<ExactLookupOutcome> {
    const code = rawCode.trim()
    if (!code) return { status: "rejected", message: "Scan or type an item" }
    const device = await lookupSellableDevice(code, existingDeviceIds)
    if (device.status === "found") {
      const found = device.value
      const variant = variantList.find((item) => item.id === found.variant_id)
      return {
        status: "found",
        item: {
          kind: "device",
          id: found.id,
          variantId: found.variant_id,
          title: variant ? variantTitle(variant, productNames) : "Device",
          identifiers: found.identifiers.map((item) => item.value),
          device: found,
          resolvedPrice: await price("variant", found.variant_id),
        },
      }
    }
    if (device.reason !== "not_found")
      return { status: "rejected", message: device.message }
    const barcode = await lookupVariantByBarcode(code)
    if (barcode.status === "found") {
      const variant = barcode.value
      return {
        status: "found",
        item: {
          kind: "variant",
          id: variant.id,
          title: variantTitle(variant, productNames),
          identifiers: variantIdentifiers(variant),
          baseUnitSymbol: variant.base_unit_symbol ?? null,
          variant,
          resolvedPrice: await price("variant", variant.id),
        },
      }
    }
    if (barcode.reason !== "not_found")
      return { status: "rejected", message: barcode.message }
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
  ): Promise<ResolvedItem> {
    if (suggestion.kind === "service") {
      const service = serviceList.find((item) => item.id === suggestion.id)
      if (!service) throw new Error("This service is no longer available")
      return {
        kind: "service",
        id: service.id,
        title: service.name,
        identifiers: [],
        service,
        resolvedPrice: await price("service", service.id),
      }
    }
    const variant = variantList.find((item) => item.id === suggestion.id)
    if (!variant) throw new Error("This item is no longer available")
    return {
      kind: "variant",
      id: variant.id,
      title: variantTitle(variant, productNames),
      identifiers: variantIdentifiers(variant),
      baseUnitSymbol: variant.base_unit_symbol ?? null,
      variant,
      resolvedPrice: await price("variant", variant.id),
    }
  }

  return {
    resolveCode,
    suggest,
    resolveSuggestion,
    catalogPending: variants.isPending || services.isPending,
    catalogError: variants.error ?? services.error,
    refetchCatalog: () =>
      void Promise.all([variants.refetch(), services.refetch()]),
  }
}
