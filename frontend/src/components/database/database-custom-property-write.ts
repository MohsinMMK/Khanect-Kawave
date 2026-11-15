import type {
  CustomProperty,
  CustomPropertyOption,
  CustomPropertyOptionWrite,
  CustomPropertyType,
  CustomRecordKind,
} from "@/lib/custom-properties"

/*
 * What the property panel and the column menu send to change a shop's
 * own property. The server takes a missing choice list or ID prefix as
 * none, so every change carries them as they are.
 */

/** The types whose values are chosen from a list. */
export const HAS_OPTIONS: ReadonlySet<CustomPropertyType> = new Set([
  "select",
  "multi_select",
  "status",
])

/** The choices as the server takes them. */
export function optionWrites(
  options: readonly CustomPropertyOption[]
): CustomPropertyOptionWrite[] {
  return options.map((option) => ({
    id: option.id,
    label: option.label,
    color: option.color,
    ...(option.group ? { group: option.group } : {}),
  }))
}

/**
 * What a change sends besides what it changes: the name, the choices and
 * the ID prefix as they are, since the server takes a missing list or
 * prefix as none.
 */
export function propertyWrite(property: CustomProperty) {
  return {
    expected_version: property.version,
    name: property.name,
    options: HAS_OPTIONS.has(property.property_type)
      ? optionWrites(property.options)
      : undefined,
    id_prefix:
      property.property_type === "unique_id"
        ? (property.id_prefix ?? undefined)
        : undefined,
  }
}

/**
 * A type change's request: choices carry over between choice types (a
 * group only onto a status, which alone takes one), a choice type made
 * from another takes its choices from what records hold (none sent), and
 * an ID's prefix goes when it stops being an ID.
 */
export function retypePatch(
  property: CustomProperty,
  type: CustomPropertyType,
  target?: CustomRecordKind
) {
  return {
    property_type: type,
    target_kind: type === "relation" ? target : undefined,
    options: HAS_OPTIONS.has(type)
      ? HAS_OPTIONS.has(property.property_type)
        ? optionWrites(property.options).map(({ group, ...option }) =>
            type === "status" && group ? { ...option, group } : option
          )
        : []
      : undefined,
    id_prefix:
      type === "unique_id" ? (property.id_prefix ?? undefined) : undefined,
  }
}
