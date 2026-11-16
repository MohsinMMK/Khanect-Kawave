import { useQuery } from "@tanstack/react-query"

import {
  fetchCustomProperties,
  isComputedType,
  type CustomProperty,
  type CustomRecordKind,
  type PropertyAggregate,
  type PropertySource,
  type PropertySourceField,
  type PropertyVia,
} from "@/lib/custom-properties"
import { keys } from "@/lib/query-keys"

/*
 * Where a lookup or rollup reads from (docs/api.md "Lookups and rollups"),
 * like Notion's: the links it reads through (a linked record property of
 * the kind, or one of the kind's built-in links), then for a lookup the
 * property each linked record shows, and for a rollup how to calculate
 * and, unless it counts, which number or amount. Kawave works the values
 * out on every read; a money rollup reads posted totals only.
 */

/** A built-in link a lookup or rollup may read through. */
export type SourceLink = {
  key: string
  label: string
  target_kind: CustomRecordKind
}

export type ComputedType = "lookup" | "rollup"

/** How a rollup calculates, in the footer's words. */
export const AGGREGATES: { value: PropertyAggregate; label: string }[] = [
  { value: "count", label: "Count" },
  { value: "sum", label: "Sum" },
  { value: "average", label: "Average" },
  { value: "min", label: "Lowest" },
  { value: "max", label: "Highest" },
]

/** The kinds that keep a posted total. */
function hasTotal(kind: CustomRecordKind | null | undefined) {
  return kind === "sale" || kind === "purchase"
}

/** One way through to linked records. */
export type ViaChoice = {
  via: PropertyVia
  label: string
  target: CustomRecordKind
}

/** The links a kind's lookups and rollups may read through, in order. */
export function viaChoices(
  properties: readonly CustomProperty[],
  links: readonly SourceLink[]
): { own: ViaChoice[]; builtIn: ViaChoice[] } {
  return {
    own: [...properties]
      .sort((a, b) => a.position - b.position)
      .flatMap((property) =>
        property.property_type === "relation" && property.target_kind
          ? [
              {
                via: { property: property.id },
                label: property.name,
                target: property.target_kind,
              },
            ]
          : []
      ),
    builtIn: links.map((link) => ({
      via: { system: link.key },
      label: link.label,
      target: link.target_kind,
    })),
  }
}

export function sameVia(
  a: PropertyVia | undefined,
  b: PropertyVia | undefined
) {
  if (!a || !b) return false
  if ("property" in a) return "property" in b && a.property === b.property
  return "system" in b && a.system === b.system
}

export function sameField(
  a: PropertySourceField | undefined,
  b: PropertySourceField | undefined
) {
  if (!a || !b) return false
  if ("property" in a) return "property" in b && a.property === b.property
  return "built_in" in b && a.built_in === b.built_in
}

/** One property of the linked records a source may read. */
export type FieldChoice = { field: PropertySourceField; label: string }

/**
 * What a lookup may show of each linked record (its name, an invoice's or
 * bill's total, or one of the linked kind's properties that is not a link,
 * a lookup or a rollup), or what a rollup may calculate with (a total, or a
 * number or amount property).
 */
export function fieldChoices(
  type: ComputedType,
  target: CustomRecordKind | null | undefined,
  targetProperties: readonly CustomProperty[]
): FieldChoice[] {
  const figure = type === "rollup"
  const builtIn: FieldChoice[] = [
    ...(figure
      ? []
      : [{ field: { built_in: "name" as const }, label: "Name" }]),
    ...(hasTotal(target)
      ? [{ field: { built_in: "total" as const }, label: "Total" }]
      : []),
  ]
  const own = [...targetProperties]
    .sort((a, b) => a.position - b.position)
    .filter((property) =>
      figure
        ? property.property_type === "number" ||
          property.property_type === "money"
        : property.property_type !== "relation" &&
          !isComputedType(property.property_type)
    )
    .map((property) => ({
      field: { property: property.id },
      label: property.name,
    }))
  return [...builtIn, ...own]
}

/** The linked kind's own properties, as this person may read them. */
export function useTargetProperties(
  target: CustomRecordKind | null | undefined
) {
  // The properties alone: no record's values (as `useCustomProperties`
  // keys a read that names no records).
  const { data } = useQuery({
    queryKey: [...keys.customProperties(target ?? "customer"), "records", ""],
    queryFn: () => fetchCustomProperties(target ?? "customer", []),
    enabled: Boolean(target),
  })
  return target ? (data?.properties ?? NO_PROPERTIES) : NO_PROPERTIES
}

const NO_PROPERTIES: CustomProperty[] = []

/** A source's parts in the shop's words, for Edit property's rows. */
export function useSourceLabels(
  type: ComputedType,
  source: PropertySource | null | undefined,
  properties: readonly CustomProperty[],
  links: readonly SourceLink[]
) {
  const { own, builtIn } = viaChoices(properties, links)
  const via = [...own, ...builtIn].find((choice) =>
    sameVia(choice.via, source?.via)
  )
  const targetProperties = useTargetProperties(
    source?.field && "property" in source.field
      ? (source.target_kind ?? via?.target)
      : null
  )
  const field = source?.field
    ? fieldChoices(
        type,
        source.target_kind ?? via?.target,
        targetProperties
      ).find((choice) => sameField(choice.field, source.field))
    : undefined
  const aggregate = AGGREGATES.find(
    (choice) => choice.value === source?.aggregate
  )
  return {
    via: via?.label,
    field: field?.label,
    calculate: aggregate
      ? aggregate.value === "count"
        ? aggregate.label
        : `${aggregate.label} of ${field?.label ?? "…"}`
      : undefined,
  }
}
