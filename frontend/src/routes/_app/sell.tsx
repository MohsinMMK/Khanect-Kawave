import { useMemo } from "react"
import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  isTypedFilterChange,
  SELL_CATALOG_SORTS,
  type SellCatalogSort,
  type SellCatalogView,
} from "@/features/sell/sell-catalog"
import { SellPage } from "@/features/sell/sell-page"
import { prefetchSell } from "@/lib/prefetch"
import { optionalSearchText } from "@/lib/route-search"

const optionalString = (value: unknown) =>
  typeof value === "string" && value ? value : undefined

/**
 * A price typed into the filter, kept as typed (even "12." mid-typing); the
 * filter ignores one that is not an amount.
 */
const optionalAmount = (value: unknown) =>
  typeof value === "number" ? String(value) : optionalString(value)

const optionalFlag = (value: unknown) =>
  value === true || value === "true" || value === 1 || value === "1"
    ? true
    : undefined

/** Variation choices from Filter: {"size": "M"}. */
const optionalOptions = (
  value: unknown
): Record<string, string> | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined
  const chosen = Object.entries(value).filter(
    (entry): entry is [string, string] =>
      typeof entry[1] === "string" && entry[1] !== ""
  )
  return chosen.length ? Object.fromEntries(chosen) : undefined
}

const optionalSort = (value: unknown): SellCatalogSort | undefined =>
  SELL_CATALOG_SORTS.find((sort) => sort.value === value && value !== "menu")
    ?.value

type SellSearch = SellCatalogView & {
  replacementFor?: string
  customer?: string
  exchange?: string
  order?: string
  table?: string
}

export const Route = createFileRoute("/_app/sell")({
  validateSearch: (search: Record<string, unknown>): SellSearch => ({
    /** A posted sale this new sale replaces, from its document page. */
    replacementFor: optionalString(search.replacementFor),
    /** A customer chosen before the cart, from Sell to on their page. */
    customer: optionalString(search.customer),
    /** The return an exchange has just saved. */
    exchange: optionalString(search.exchange),
    /** An open order to bring up, from Tables. */
    order: optionalString(search.order),
    /** A free table to start an order at, from Tables (may be a number). */
    table: optionalSearchText(search.table),
    /** A catalog section's id, `all`, `none`, `keys` or `services`. */
    section: optionalString(search.section),
    // A search of digits alone ("128") arrives as a number.
    q: optionalSearchText(search.q),
    brand: optionalString(search.brand),
    options: optionalOptions(search.options),
    stock: optionalFlag(search.stock),
    available: optionalFlag(search.available),
    min: optionalAmount(search.min),
    max: optionalAmount(search.max),
    sort: optionalSort(search.sort),
  }),
  loader: ({ context }) => prefetchSell(context.queryClient),
  component: SellRoute,
})

function SellRoute() {
  const {
    replacementFor,
    customer,
    exchange,
    order,
    table,
    section,
    q,
    brand,
    options,
    stock,
    available,
    min,
    max,
    sort,
  } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const view = useMemo<SellCatalogView>(
    () => ({ section, q, brand, options, stock, available, min, max, sort }),
    [section, q, brand, options, stock, available, min, max, sort]
  )
  return (
    <SellPage
      replacementFor={replacementFor}
      customer={customer}
      exchange={exchange}
      order={order}
      table={table}
      view={view}
      onViewChange={(patch) =>
        void navigate({
          // Only the changed keys are written over the address as it is now.
          // Typing a search or a price replaces the entry; a new section or
          // filter is a step Back can return to.
          search: (current) => ({ ...current, ...patch }),
          replace: isTypedFilterChange(patch),
        })
      }
      onArrived={() =>
        void navigate({
          search: (current) => ({
            ...current,
            replacementFor: undefined,
            customer: undefined,
            exchange: undefined,
            order: undefined,
            table: undefined,
          }),
          replace: true,
        })
      }
    />
  )
}
