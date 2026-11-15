import { customPropertyIdOf } from "@/components/database/database-custom-properties"
import { columnText } from "@/components/database/database-engine"
import type { DatabaseColumn } from "@/components/database/database-model"
import type {
  CustomPropertyFilter,
  CustomPropertySort,
} from "@/lib/custom-properties"

/*
 * What registers add to the shared custom property helpers
 * (database-custom-properties.tsx): the search text of the shop's own
 * columns on a register that loads whole, and a cache key for the
 * `cp_filter` and `cp_sort` a server-paged register sends.
 */

/** Whether a column shows one of the shop's own properties. */
export function isCustomColumn(column: { id: string }) {
  return Boolean(customPropertyIdOf(column.id))
}

/**
 * The shop's own properties of a row as text, for a register's search:
 * what the search reads besides the register's own fields.
 */
export function customColumnsText<R>(
  columns: readonly DatabaseColumn<R>[],
  row: R
): string {
  return columns
    .filter(isCustomColumn)
    .map((column) => columnText(column, row))
    .filter(Boolean)
    .join(" ")
}

/** A stable text of the custom query, for a register's cache key. */
export function customQueryKey(
  filters: readonly CustomPropertyFilter[],
  sort?: CustomPropertySort | null
): string {
  return JSON.stringify([
    filters.map((filter) => [filter.propertyId, filter.op, filter.value ?? ""]),
    sort ? [sort.propertyId, sort.direction] : null,
  ])
}
