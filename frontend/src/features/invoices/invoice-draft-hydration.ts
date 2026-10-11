/**
 * Rebuilds editor lines from saved draft content. Drafts save only ids,
 * quantities and prices, so titles, identifiers and the current saved price
 * are read again. A line whose item can no longer be sold stays on the
 * draft, marked as needing attention, instead of being dropped.
 */
import { fetchDevice, resolvePrice } from "@/lib/api"
import { ApiRequestError } from "@/lib/http"
import type { InvoiceDraftLineContent } from "@/lib/invoice-drafts"
import { moneyEqual } from "@/lib/money"
import { deviceStatusPhrase } from "@/lib/staff-labels"
import type {
  DeviceView,
  ResolvedPrice,
  SellService,
  SellVariant,
  Variant,
  VariantUnitProfile,
} from "@/lib/types"
import { transactionUnitPriceSource } from "@/features/sell/sale-lines"
import {
  INACTIVE_PACK_ATTENTION,
  invoiceLineDiscountFields,
  type InvoiceEditorLine,
} from "./invoice-editor-model"

export type DraftCatalog = {
  variants: readonly (SellVariant | Variant)[]
  services: readonly SellService[]
  profiles: readonly VariantUnitProfile[]
  /** Display titles by variant ID (“Product · Variant”); falls back to the variant name. */
  variantTitles?: ReadonlyMap<string, string>
}

export type HydrationDeps = {
  fetchDevice: (id: string) => Promise<DeviceView>
  resolvePrice: (
    kind: "variant" | "service",
    id: string,
    partyId?: string
  ) => Promise<ResolvedPrice>
}

const DEFAULT_DEPS: HydrationDeps = { fetchDevice, resolvePrice }

async function savedPrice(
  deps: HydrationDeps,
  kind: "variant" | "service",
  id: string,
  partyId: string | null
): Promise<ResolvedPrice | null> {
  try {
    return await deps.resolvePrice(kind, id, partyId ?? undefined)
  } catch {
    return null
  }
}

/**
 * Price flags after a reload: a saved price that differs from today's saved
 * price for this customer is an override that needs confirmation again.
 */
function reloadedPriceFlags(
  unitPrice: string,
  source: ResolvedPrice | null
): Pick<InvoiceEditorLine, "price_overridden" | "price_needs_confirmation"> {
  const differs = Boolean(
    source?.price && unitPrice && !moneyEqual(unitPrice, source.price)
  )
  return { price_overridden: differs, price_needs_confirmation: differs }
}

async function hydrateLine(
  line: InvoiceDraftLineContent,
  index: number,
  partyId: string | null,
  catalog: DraftCatalog,
  deps: HydrationDeps
): Promise<InvoiceEditorLine> {
  const unitPrice = line.unit_price ?? ""
  const base: InvoiceEditorLine = {
    key: line.client_line_id || `saved-line-${index + 1}`,
    kind: line.kind,
    device_id: line.device_id ?? null,
    variant_id: line.variant_id ?? null,
    service_id: line.service_id ?? null,
    quantity: line.kind === "accessory" ? (line.quantity ?? "") : "1",
    unit_price: unitPrice,
    pack_version_id: line.pack_version_id ?? null,
    title: "Item",
    identifiers: [],
    base_unit_symbol: null,
    pack_symbol: null,
    stock_precision_class: null,
    price_source: null,
    price_overridden: false,
    price_needs_confirmation: false,
    price_basis: unitPrice,
    attention: null,
    ...invoiceLineDiscountFields(line),
  }

  if (line.kind === "device") {
    if (!line.device_id)
      return { ...base, title: "Device", attention: "Choose a device again." }
    let device: DeviceView
    try {
      device = await deps.fetchDevice(line.device_id)
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 404)
        return {
          ...base,
          title: "Device",
          attention: "This device no longer exists. Remove the line.",
        }
      throw error
    }
    const variant = catalog.variants.find(
      (item) => item.id === device.variant_id
    )
    const source = await savedPrice(deps, "variant", device.variant_id, partyId)
    return {
      ...base,
      variant_id: device.variant_id,
      title: variant
        ? (catalog.variantTitles?.get(variant.id) ?? variant.name)
        : "Device",
      identifiers: device.identifiers.map((item) => item.value),
      price_source: source,
      ...reloadedPriceFlags(unitPrice, source),
      attention:
        device.status === "available"
          ? null
          : device.status === "sold"
            ? "This device is already sold. Remove the line."
            : `This device is ${deviceStatusPhrase(device.status)}, so it can't be sold. Remove the line.`,
    }
  }

  if (line.kind === "service") {
    const service = catalog.services.find((item) => item.id === line.service_id)
    if (!service)
      return {
        ...base,
        title: "Service",
        attention: "This service no longer exists. Remove the line.",
      }
    const source = await savedPrice(deps, "service", service.id, partyId)
    return {
      ...base,
      title: service.name,
      price_source: source,
      ...reloadedPriceFlags(unitPrice, source),
      attention: service.is_active
        ? null
        : "This service is inactive. Remove the line.",
    }
  }

  const variant = catalog.variants.find((item) => item.id === line.variant_id)
  if (!variant)
    return {
      ...base,
      title: "Item",
      attention: "This item no longer exists. Remove the line.",
    }
  const profile = catalog.profiles.find(
    (item) => item.variant_id === variant.id
  )
  const pack = line.pack_version_id
    ? profile?.packs.find((item) => item.id === line.pack_version_id)
    : undefined
  const source = line.pack_version_id
    ? transactionUnitPriceSource
    : await savedPrice(deps, "variant", variant.id, partyId)
  return {
    ...base,
    title: catalog.variantTitles?.get(variant.id) ?? variant.name,
    identifiers: [
      `Item code ${variant.sku}`,
      ...(variant.barcode ? [`Barcode ${variant.barcode}`] : []),
    ],
    base_unit_symbol:
      variant.base_unit_symbol ?? profile?.base_unit_symbol ?? null,
    pack_symbol: pack?.symbol ?? null,
    stock_precision_class: profile?.stock_precision_class ?? null,
    price_source: source,
    ...(line.pack_version_id
      ? { price_overridden: false, price_needs_confirmation: false }
      : reloadedPriceFlags(unitPrice, source)),
    attention: !variant.is_active
      ? "This item is inactive. Remove the line."
      : line.pack_version_id && (!pack || !pack.is_active)
        ? INACTIVE_PACK_ATTENTION
        : null,
  }
}

/**
 * Editor lines for saved content. Device lookups that fail for reasons
 * other than a missing device are thrown so the caller can offer Retry.
 */
export async function hydrateInvoiceDraftLines(
  lines: readonly InvoiceDraftLineContent[],
  partyId: string | null,
  catalog: DraftCatalog,
  deps: HydrationDeps = DEFAULT_DEPS
): Promise<InvoiceEditorLine[]> {
  return Promise.all(
    lines.map((line, index) => hydrateLine(line, index, partyId, catalog, deps))
  )
}
