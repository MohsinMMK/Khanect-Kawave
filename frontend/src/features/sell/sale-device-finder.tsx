import { useId, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"

import { AppSelect } from "@/components/app-select"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { CatalogBrandTile } from "@/features/catalog/catalog-registers"
import { fetchAllDevices } from "@/lib/api"
import { locationLabel } from "@/lib/location-label"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"
import type { DeviceView } from "@/lib/types"
import { BrandMark } from "./sale-brand-mark"
import {
  distinctOptions,
  finderSummary,
  LIST_LIMIT,
  matchesTokens,
  searchTokens,
  typeMatches,
  typeOptions as typeChoices,
} from "./sale-finder-filters"
import { FinderSearch, FinderStatus } from "./sale-finder-parts"
import { useBrandLogos } from "./use-brand-logos"

function deviceTitle(device: DeviceView): string {
  const product = device.product_name
    .toLocaleLowerCase()
    .startsWith(device.product_brand.toLocaleLowerCase())
    ? device.product_name
    : [device.product_brand, device.product_name].filter(Boolean).join(" ")
  return [product, device.variant_name].filter(Boolean).join(" · ")
}

function deviceDetails(device: DeviceView): string {
  return [
    staffLabel(device.condition_at_acquisition),
    device.location_name || device.location_code
      ? locationLabel({
          id: device.location_id,
          code: device.location_code,
          name: device.location_name,
        })
      : null,
  ]
    .filter(Boolean)
    .join(" · ")
}

function searchFields(device: DeviceView): string[] {
  return [
    device.product_category ?? "",
    device.product_brand,
    device.product_name,
    device.variant_name,
    device.sku,
    ...device.identifiers.map((item) => item.value),
  ]
}

type DeviceFilters = { type: string; brand: string; condition: string }

const NO_FILTERS: DeviceFilters = { type: "", brand: "", condition: "" }

/** Type, then brand, then condition: each narrows the choices after it. */
function matchesFilters(
  device: DeviceView,
  filters: DeviceFilters,
  upTo: keyof DeviceFilters | "all" = "all"
): boolean {
  if (upTo === "type") return true
  if (!typeMatches(device.product_category, filters.type)) return false
  if (upTo === "brand") return true
  if (filters.brand && device.product_brand !== filters.brand) return false
  if (upTo === "condition") return true
  return (
    !filters.condition || device.condition_at_acquisition === filters.condition
  )
}

/**
 * Finds an in-stock device by model, type (the catalog category: phones,
 * tablets, laptops), brand, condition or part of its IMEI, for when the box
 * has no scannable code. Results drop down under the search with each
 * device's brand logo. Accessories never show; they are not devices.
 * Picking a device fills the IMEI or serial field. Once that field holds a
 * device in stock (picked, scanned or typed), the finder steps aside so the
 * device preview shows alone. Devices already in the cart are left out; the
 * server still checks availability when the device is added.
 */
export function SaleDeviceFinder({
  identifier,
  existingDeviceIds,
  disabled,
  onPick,
  item: unitsOf,
  onShowAll,
}: {
  identifier: string
  existingDeviceIds: readonly string[]
  disabled?: boolean
  onPick: (device: DeviceView) => void
  /**
   * The item whose units to list, when staff tapped its card on the Sell
   * page; `onShowAll` lists every device in stock again.
   */
  item?: { id: string; title: string } | null
  onShowAll?: () => void
}) {
  const searchId = useId()
  const typeId = useId()
  const brandId = useId()
  const conditionId = useId()
  const [query, setQuery] = useState("")
  const [filters, setFilters] = useState<DeviceFilters>(NO_FILTERS)
  const brandLogo = useBrandLogos()
  const available = useQuery({
    queryKey: keys.devices("available"),
    // Read past the old 200-device cap; a list still cut says so in the
    // summary, and a typed full IMEI or serial is looked up exactly.
    queryFn: ({ signal }) =>
      fetchAllDevices({ status: "available" }, { signal }),
  })
  const choices = useMemo(
    () =>
      (available.data?.devices ?? []).filter(
        (device) =>
          !existingDeviceIds.includes(device.id) &&
          (!unitsOf || device.variant_id === unitsOf.id)
      ),
    [available.data, existingDeviceIds, unitsOf]
  )
  const code = identifier.trim().toLocaleLowerCase()
  const matched = code
    ? choices.find((device) =>
        device.identifiers.some(
          (item) => item.value.toLocaleLowerCase() === code
        )
      )
    : undefined

  const typeOptions = useMemo(
    () => typeChoices(choices.map((device) => device.product_category)),
    [choices]
  )
  const brandOptions = useMemo(
    () =>
      distinctOptions(
        choices
          .filter((device) => matchesFilters(device, filters, "brand"))
          .map((device) => device.product_brand)
      ).map((option) => ({
        ...option,
        media: (
          <BrandMark brand={brandLogo(option.value)} name={option.label} />
        ),
      })),
    [choices, filters, brandLogo]
  )
  const conditionOptions = useMemo(
    () =>
      distinctOptions(
        choices
          .filter((device) => matchesFilters(device, filters, "condition"))
          .map((device) => device.condition_at_acquisition)
      ),
    [choices, filters]
  )

  /** Sets one filter and drops later ones the new choice leaves no device for. */
  function changeFilter(key: keyof DeviceFilters, value: string) {
    const next = { ...filters, [key]: value }
    if (
      next.brand &&
      !choices.some(
        (device) =>
          matchesFilters(device, next, "brand") &&
          device.product_brand === next.brand
      )
    )
      next.brand = ""
    if (
      next.condition &&
      !choices.some(
        (device) =>
          matchesFilters(device, next, "condition") &&
          device.condition_at_acquisition === next.condition
      )
    )
      next.condition = ""
    setFilters(next)
  }

  const tokens = useMemo(() => searchTokens(query), [query])
  const results = useMemo(
    () =>
      choices.filter(
        (device) =>
          matchesFilters(device, filters) &&
          matchesTokens(tokens, searchFields(device))
      ),
    [choices, filters, tokens]
  )
  const shown = useMemo(() => results.slice(0, LIST_LIMIT), [results])

  if (matched) return null

  const narrowed = Boolean(
    tokens.length || filters.type || filters.brand || filters.condition
  )
  const unavailable = available.isPending || available.isError

  let summary: string
  if (available.isPending) summary = "Loading devices in stock…"
  else if (available.isError) summary = "Could not load devices in stock."
  else if (!choices.length) summary = "No devices in stock to choose from."
  else
    summary = finderSummary({
      total: choices.length,
      narrowed,
      results: results.length,
      shown: shown.length,
      noun: ["device", "devices"],
      where: " in stock",
    })
  if (available.data && !available.data.complete)
    summary += ` Only the first ${available.data.devices.length} devices in stock are loaded; type the full IMEI or serial number to find another.`

  return (
    <section
      aria-labelledby={`${searchId}-label`}
      className="flex min-w-0 flex-col gap-3"
    >
      {unitsOf ? (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 text-sm" dir="auto">
            Units of <span className="font-medium">{unitsOf.title}</span>
          </p>
          {onShowAll ? (
            <Button type="button" variant="ghost" size="sm" onClick={onShowAll}>
              All devices
            </Button>
          ) : null}
        </div>
      ) : null}
      <FinderSearch
        id={searchId}
        label="Find a device"
        // Short enough for a 360px phone; any part of the IMEI still matches.
        placeholder="Model, brand, type or IMEI"
        triggerLabel="Show devices in stock"
        listLabel="Devices in stock"
        shown={shown}
        query={query}
        onQueryChange={setQuery}
        itemLabel={deviceTitle}
        disabled={Boolean(disabled) || unavailable || !choices.length}
        onChoose={onPick}
        renderItem={(device) => {
          const logo = brandLogo(device.product_brand)
          return (
            <>
              <CatalogBrandTile
                brandId={logo?.id}
                hasLogo={logo?.hasLogo}
                name={device.product_brand || device.product_name}
              />
              <span className="flex min-w-0 flex-col">
                <span dir="auto">{deviceTitle(device)}</span>
                <bdi
                  dir="ltr"
                  className="font-mono text-xs font-normal break-all text-muted-foreground"
                >
                  {device.identifiers.map((item) => item.value).join(" / ")}
                </bdi>
                <span className="text-xs font-normal text-muted-foreground">
                  {deviceDetails(device)}
                </span>
              </span>
            </>
          )
        }}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field>
          <FieldLabel htmlFor={typeId}>Type</FieldLabel>
          <AppSelect
            id={typeId}
            value={filters.type}
            onChange={(next) => changeFilter("type", next)}
            placeholder="All types"
            clearLabel={filters.type ? "All types" : undefined}
            options={typeOptions}
            disabled={disabled || !typeOptions.length}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={brandId}>Brand</FieldLabel>
          <AppSelect
            id={brandId}
            value={filters.brand}
            onChange={(next) => changeFilter("brand", next)}
            placeholder="All brands"
            clearLabel={filters.brand ? "All brands" : undefined}
            options={brandOptions}
            disabled={disabled || !brandOptions.length}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={conditionId}>Condition</FieldLabel>
          <AppSelect
            id={conditionId}
            value={filters.condition}
            onChange={(next) => changeFilter("condition", next)}
            placeholder="Any condition"
            clearLabel={filters.condition ? "Any condition" : undefined}
            options={conditionOptions}
            disabled={disabled || !conditionOptions.length}
          />
        </Field>
      </div>
      <FinderStatus
        summary={summary}
        failed={available.isError}
        narrowed={narrowed}
        disabled={disabled}
        onRetry={() => void available.refetch()}
        onClear={() => {
          setQuery("")
          setFilters(NO_FILTERS)
        }}
      />
    </section>
  )
}
