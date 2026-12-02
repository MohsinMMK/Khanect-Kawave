import { apiRequest } from "./http"

/*
 * Properties a shop adds itself to its customers, suppliers, catalog items,
 * models, brands, services, devices, invoices, bills, quotes and purchase
 * orders (docs/api.md "Custom properties"). A document's properties are
 * the shop's own notes: never printed, never read by posting.
 * Everyone who reads the records reads them; people who may change the
 * shop's setup add, change, reorder and remove them, and people who may
 * change that kind of record set their values.
 */

/** The kinds of record that carry properties, and that a link may target. */
export const CUSTOM_RECORD_KINDS = [
  "customer",
  "supplier",
  "catalog_item",
  "catalog_product",
  "catalog_brand",
  "catalog_category",
  "catalog_service",
  "device",
  "sale",
  "purchase",
  "quote",
  "purchase_order",
] as const

/** The kind of record a property belongs to. */
export type CustomRecordKind = (typeof CUSTOM_RECORD_KINDS)[number]

/** The property types a shop may add; each is a shared property type. */
export const CUSTOM_PROPERTY_TYPES = [
  "text",
  "number",
  "money",
  "select",
  "multi_select",
  "date",
  "checkbox",
  "phone",
  "email",
  "url",
  "relation",
  "status",
  "person",
  "unique_id",
  "lookup",
  "rollup",
] as const

export type CustomPropertyType = (typeof CUSTOM_PROPERTY_TYPES)[number]

/**
 * Types whose values Kawave works out from linked records on every read:
 * nobody types into them, and no view filters or sorts by them yet.
 */
export const COMPUTED_TYPES: readonly CustomPropertyType[] = [
  "lookup",
  "rollup",
]

/** Whether a property's values are worked out from linked records. */
export function isComputedType(type?: string): boolean {
  return type === "lookup" || type === "rollup"
}

/**
 * The types a property may change to: never to or from a lookup or
 * rollup, which keep the type they were made with.
 */
export const RETYPE_TYPES: readonly CustomPropertyType[] =
  CUSTOM_PROPERTY_TYPES.filter((type) => !isComputedType(type))

/**
 * The types a built-in column may become: not a linked record or an ID,
 * which the server refuses, nor a person, which no shop field holds, nor a
 * lookup or rollup.
 */
export const BUILT_IN_TYPES: readonly CustomPropertyType[] =
  RETYPE_TYPES.filter(
    (type) => type !== "relation" && type !== "unique_id" && type !== "person"
  )

/**
 * The type pickers' groups, like Notion's: plain values, the shop's own
 * choices, ways to reach someone, and links, what is read through them
 * and IDs. Every type is in exactly one group.
 */
export const PROPERTY_TYPE_GROUPS: readonly {
  id: string
  label: string
  types: readonly CustomPropertyType[]
}[] = [
  {
    id: "basic",
    label: "Basic",
    types: ["text", "number", "money", "date", "checkbox"],
  },
  {
    id: "choice",
    label: "Choice",
    types: ["select", "multi_select", "status"],
  },
  { id: "contact", label: "Contact", types: ["phone", "email", "url"] },
  {
    id: "advanced",
    label: "Advanced",
    types: ["relation", "lookup", "rollup", "person", "unique_id"],
  },
]

/** The groups holding `types`, in order, with any empty group left out. */
export function propertyTypeGroups(types: readonly CustomPropertyType[]) {
  return PROPERTY_TYPE_GROUPS.map((group) => ({
    ...group,
    types: group.types.filter((type) => types.includes(type)),
  })).filter((group) => group.types.length > 0)
}

/** The custom property type a built-in column shows as, if it is one. */
export function builtInType(type?: string): CustomPropertyType | undefined {
  return CUSTOM_PROPERTY_TYPES.find((known) => known === type)
}

/**
 * A choice's colour: one of the named Badge colours in DESIGN.md, never a
 * free colour. Choices saved before colours existed read as `secondary`.
 */
export const CUSTOM_OPTION_COLORS = [
  "secondary",
  "outline",
  "info",
  "success",
  "warning",
  "destructive",
] as const

export type CustomOptionColor = (typeof CUSTOM_OPTION_COLORS)[number]

/** A colour in the shop's words; each is a named Badge colour. */
export const CUSTOM_OPTION_COLOR_NAMES: Record<CustomOptionColor, string> = {
  secondary: "Grey",
  outline: "Plain",
  info: "Blue",
  success: "Green",
  warning: "Amber",
  destructive: "Red",
}

/** The group a status choice belongs to, in the order they show. */
export const CUSTOM_STATUS_GROUPS = ["todo", "in_progress", "done"] as const

export type CustomStatusGroup = (typeof CUSTOM_STATUS_GROUPS)[number]

export type CustomPropertyOption = {
  id: string
  label: string
  color: CustomOptionColor
  /** A status choice's group; other choices have none. */
  group?: CustomStatusGroup
}

export type CustomProperty = {
  id: string
  record_kind: CustomRecordKind
  name: string
  property_type: CustomPropertyType
  /** The choices of a select, multi_select or status property, in order. */
  options: CustomPropertyOption[]
  /** The kind of record a linked record property links to; else null. */
  target_kind: CustomRecordKind | null
  /** What an ID property shows before its number, such as "INV"; else absent. */
  id_prefix?: string | null
  /** Where a lookup or rollup reads from; null for every other type. */
  source?: PropertySource | null
  position: number
  version: number
  /**
   * What the accountant and the cashier may do with it; the owner always
   * edits. A property hidden from a role never reaches that role.
   */
  access: CustomPropertyAccess
  created_at: string
  updated_at: string
}

/** The links a lookup or rollup reads through. */
export type PropertyVia = { property: string } | { system: string }

/** What a lookup shows, or a rollup sums, of each linked record. */
export type PropertySourceField =
  | { property: string }
  | { built_in: "name" | "total" }

/** How a rollup sums up the linked records. */
export type PropertyAggregate = "count" | "sum" | "average" | "min" | "max"

/**
 * Where a lookup or rollup reads from (docs/api.md "Lookups and rollups").
 * The server works out `target_kind` and `money` on every write.
 */
export type PropertySource = {
  via: PropertyVia
  field?: PropertySourceField
  aggregate?: PropertyAggregate
  target_kind?: CustomRecordKind | null
  money?: boolean
}

/** A source as a request sends it: the server works out the rest. */
export type PropertySourceWrite = Pick<
  PropertySource,
  "via" | "field" | "aggregate"
>

/** What a role may do with one of the shop's own properties. */
export type FieldAccess = "edit" | "read" | "hidden"

export type CustomPropertyAccess = {
  accountant: FieldAccess
  cashier: FieldAccess
}

/** Everyone may change a property until the owner narrows it. */
export const OPEN_ACCESS: CustomPropertyAccess = {
  accountant: "edit",
  cashier: "edit",
}

/** What the signed-in role may do with a property. */
export function accessFor(
  property: Pick<CustomProperty, "access">,
  role: string | undefined
): FieldAccess {
  if (role === "accountant") return property.access?.accountant ?? "edit"
  if (role === "cashier") return property.access?.cashier ?? "edit"
  return "edit"
}

/**
 * Text, a figure as text, a date, a choice id, a tick, several choices,
 * the ids of the linked records or people, or an ID's number as text. A
 * lookup is the linked records' values as text, in link order; a rollup a
 * figure as text.
 */
export type CustomPropertyValue = string | boolean | string[]

export type CustomPropertySet = {
  properties: CustomProperty[]
  /** Record id, then property id; a blank value is left out. */
  values: Record<string, Record<string, CustomPropertyValue>>
  /**
   * The name of every record a link here points to or comes from, and of
   * every person a person property names, by id. A linked id with no name
   * here no longer has a record.
   */
  records: Record<string, string>
  /** The links other records hold to records of this kind. */
  back_links: CustomBackLinks[]
  /**
   * Who made each record and who changed it last, and when, by record id.
   * A person's id names them in `records`; null is Kawave itself or a
   * record from before stamps were kept.
   */
  stamps: Record<string, RecordStamp>
  /** Built-in column names the shop renamed, by field. */
  labels: Record<string, string>
  /**
   * The links the kind's own records keep (a customer's invoices, a
   * model's items), read only, in column order. A linked record's name is
   * in `records`.
   */
  system_links: CustomSystemLinks[]
}

/** When a record was made and last changed, and by whom. */
export type RecordStamp = {
  created_at: string
  created_by: string | null
  edited_at: string
  edited_by: string | null
}

/**
 * One linked record property that links to this kind, seen from the linked
 * side: for each linked record's id, the ids of the records linking to it.
 */
export type CustomBackLinks = {
  property: CustomProperty
  links: Record<string, string[]>
}

/**
 * One built-in link column: for each record, the records its own data links
 * to, newest first, at most `SYSTEM_LINKS_SHOWN`. A cashier gets none to
 * purchasing.
 */
export type CustomSystemLinks = {
  key: string
  label: string
  target_kind: CustomRecordKind
  links: Record<string, string[]>
}

/** The most links a built-in link column shows for one record. */
export const SYSTEM_LINKS_SHOWN = 25

/** A record as the link picker lists it. */
export type CustomRecordLabel = { id: string; label: string }

/**
 * A choice to keep (with its id) or to add (without one). Without a colour,
 * a kept choice keeps its colour and a new one is `secondary`.
 */
export type CustomPropertyOptionWrite = {
  id?: string
  label: string
  color?: CustomOptionColor
  /** A status choice's group; `todo` when left out. */
  group?: CustomStatusGroup
}

/** The most records one read of values may name (`record_ids`). */
export const CUSTOM_VALUES_MAX_RECORDS = 500

/**
 * A kind's properties with every record's values, or with only those of
 * `recordIds` (at most `CUSTOM_VALUES_MAX_RECORDS`; an empty list reads the
 * properties alone).
 */
export function fetchCustomProperties(
  kind: CustomRecordKind,
  recordIds?: readonly string[]
) {
  const records =
    recordIds === undefined
      ? ""
      : `&record_ids=${recordIds.map((id) => encodeURIComponent(id)).join(",")}`
  return apiRequest<CustomPropertySet>(
    "GET",
    `/api/custom-properties?record_kind=${kind}${records}`
  )
}

/**
 * A kind's properties with the values of any number of records: one read
 * per `CUSTOM_VALUES_MAX_RECORDS` ids, joined into one set (a download of
 * more rows than the screen loaded).
 */
export async function fetchCustomPropertiesFor(
  kind: CustomRecordKind,
  recordIds: readonly string[]
): Promise<CustomPropertySet> {
  const ids = [...new Set(recordIds)]
  if (!ids.length) return fetchCustomProperties(kind, [])
  let joined: CustomPropertySet | null = null
  for (let start = 0; start < ids.length; start += CUSTOM_VALUES_MAX_RECORDS) {
    const part = await fetchCustomProperties(
      kind,
      ids.slice(start, start + CUSTOM_VALUES_MAX_RECORDS)
    )
    joined = joined ? joinPropertySets(joined, part) : part
  }
  return joined!
}

/** Two reads of one kind for different records, as one set. */
function joinPropertySets(
  first: CustomPropertySet,
  next: CustomPropertySet
): CustomPropertySet {
  const joinLinks = <L extends { links: Record<string, string[]> }>(
    mine: readonly L[],
    theirs: readonly L[],
    same: (one: L, other: L) => boolean
  ) =>
    mine.map((one) => {
      const other = theirs.find((candidate) => same(one, candidate))
      return other ? { ...one, links: { ...one.links, ...other.links } } : one
    })
  return {
    ...first,
    values: { ...first.values, ...next.values },
    records: { ...first.records, ...next.records },
    stamps: { ...first.stamps, ...next.stamps },
    back_links: joinLinks(
      first.back_links,
      next.back_links,
      (one, other) => one.property.id === other.property.id
    ),
    system_links: joinLinks(
      first.system_links,
      next.system_links,
      (one, other) => one.key === other.key
    ),
  }
}

export function createCustomProperty(body: {
  record_kind: CustomRecordKind
  name: string
  property_type: CustomPropertyType
  options?: CustomPropertyOptionWrite[]
  /** What a linked record property links to. */
  target_kind?: CustomRecordKind
  /** An ID property's prefix: letters and figures, at most ten. */
  id_prefix?: string
  /** Where a lookup or rollup reads from; required for those two only. */
  source?: PropertySourceWrite
  /** One key per new property: a retry returns the property already added. */
  idempotency_key: string
}) {
  return apiRequest<CustomProperty>("POST", "/api/custom-properties", { body })
}

/**
 * Renames a property, replaces its choices or ID prefix, or changes its
 * type. A new type keeps each value that fits it and clears the rest
 * (`values_cleared`); ask `checkCustomTypeChange` first and say so.
 */
export function changeCustomProperty(
  id: string,
  body: {
    expected_version: number
    name: string
    options?: CustomPropertyOptionWrite[]
    /** A new type; left out, the type stays. */
    property_type?: CustomPropertyType
    target_kind?: CustomRecordKind
    id_prefix?: string
    /** A lookup's or rollup's new source; left out, the source stays. */
    source?: PropertySourceWrite
  }
) {
  return apiRequest<CustomProperty & { values_cleared: number }>(
    "PUT",
    `/api/custom-properties/${encodeURIComponent(id)}`,
    { body }
  )
}

/**
 * Puts a kind's properties in a new order. List every property of the kind
 * once, each with the version you read; a stale list is a 409 and the
 * screen reloads. Returns the kind's properties in their new order.
 */
export function reorderCustomProperties(
  kind: CustomRecordKind,
  order: { id: string; expected_version: number }[]
) {
  return apiRequest<CustomProperty[]>("PUT", "/api/custom-properties/order", {
    body: { record_kind: kind, order },
  })
}

/**
 * Sets who may see and change a property. Only the owner may; a role
 * with `read` sees it and never changes it, `hidden` never sees it.
 */
export function setCustomPropertyAccess(
  id: string,
  body: { access: CustomPropertyAccess; expected_version: number }
) {
  return apiRequest<CustomProperty>(
    "PUT",
    `/api/custom-properties/${encodeURIComponent(id)}/access`,
    { body }
  )
}

/** Removes a property and every record's value for it. */
export function removeCustomProperty(id: string, expectedVersion: number) {
  return apiRequest<void>(
    "DELETE",
    `/api/custom-properties/${encodeURIComponent(id)}`,
    { body: { expected_version: expectedVersion } }
  )
}

/** Sets one record's value; null, blank, false or no choices clears it. */
export function setCustomValue(
  propertyId: string,
  recordId: string,
  value: CustomPropertyValue | null
) {
  return apiRequest<{
    property_id: string
    record_id: string
    value: CustomPropertyValue | null
  }>(
    "PUT",
    `/api/custom-properties/${encodeURIComponent(propertyId)}/values/${encodeURIComponent(recordId)}`,
    { body: { value } }
  )
}

/** What changing a property's type would clear, before anything changes. */
export type CustomTypeCheck = {
  /** How many records hold a value now. */
  values: number
  /** How many of those the new type cannot keep. */
  unfit: number
  /** A few of the values that would be cleared, as they read now. */
  examples: string[]
}

export function checkCustomTypeChange(
  id: string,
  body: { property_type: CustomPropertyType; target_kind?: CustomRecordKind }
) {
  return apiRequest<CustomTypeCheck>(
    "POST",
    `/api/custom-properties/${encodeURIComponent(id)}/type-check`,
    { body }
  )
}

/**
 * What turning a built-in column (`field`, such as a customer's group)
 * into a property of the type would keep. Changes nothing.
 */
export function checkBuiltInField(body: {
  record_kind: CustomRecordKind
  field: string
  property_type: CustomPropertyType
}) {
  return apiRequest<CustomTypeCheck>(
    "POST",
    "/api/custom-properties/from-field/check",
    { body }
  )
}

/**
 * Change type on a built-in column: a new property of the shop's own,
 * holding each record's value converted to the type. The built-in field
 * itself stays as it is.
 */
export function copyBuiltInField(body: {
  record_kind: CustomRecordKind
  field: string
  name: string
  property_type: CustomPropertyType
  /** One key per change: a retry returns the property already added. */
  idempotency_key: string
}) {
  return apiRequest<CustomProperty & { values_cleared: number }>(
    "POST",
    "/api/custom-properties/from-field",
    { body }
  )
}

/**
 * Renames a built-in column (`field`) for the whole shop, in every view; a
 * null or blank label puts back the column's own name. Returns the kind's
 * renamed columns.
 */
export function setBuiltInLabel(body: {
  record_kind: CustomRecordKind
  field: string
  label: string | null
}) {
  return apiRequest<Record<string, string>>(
    "PUT",
    "/api/custom-properties/labels",
    { body }
  )
}

/** One field a history entry changed, as it read before and after. */
export type RecordFieldChange = {
  field: string
  before: unknown
  after: unknown
}

/** One entry in a record's history, newest first. */
export type RecordActivity = {
  id: string
  occurred_at: string
  /** Who did it; null is Kawave itself. */
  actor: { id: string; name: string } | null
  /** What was done, such as `party.update` or `custom_property.set_value`. */
  action: string
  /** The shop's own property a value edit changed. */
  property_id?: string
  property?: string
  changes: RecordFieldChange[]
}

/** A record's history, newest first: at most the last hundred entries. */
export function fetchRecordActivity(kind: CustomRecordKind, id: string) {
  return apiRequest<RecordActivity[]>(
    "GET",
    `/api/records/${kind}/${encodeURIComponent(id)}/activity`
  )
}

/** The shop's staff in use whose name holds the text, for a person property. */
export function searchCustomPeople(text: string) {
  const query = new URLSearchParams({ q: text })
  return apiRequest<CustomRecordLabel[]>(
    "GET",
    `/api/custom-properties/people?${query.toString()}`
  )
}

/** Records in use of one kind whose name holds the text, to link to. */
export function searchCustomRecords(kind: CustomRecordKind, text: string) {
  const query = new URLSearchParams({ record_kind: kind, q: text })
  return apiRequest<CustomRecordLabel[]>(
    "GET",
    `/api/custom-properties/records?${query.toString()}`
  )
}

/**
 * Filter operations by property type. Every type also takes `empty` and
 * `not_empty`, which need no value.
 * - text, phone, email, url: `is` (any case), `contains`
 * - number, money, unique_id: `eq`, `lt`, `lte`, `gt`, `gte` (a figure)
 * - date: `eq`, `before`, `on_or_before`, `after`, `on_or_after` (YYYY-MM-DD)
 * - select, status: `is` (an option id)
 * - multi_select: `has` (an option id)
 * - relation: `has` (a linked record id)
 * - person: `has` (a person's id)
 * - checkbox: `is` with `true` or `false`
 */
export type CustomPropertyFilterOp =
  | "empty"
  | "not_empty"
  | "is"
  | "contains"
  | "eq"
  | "lt"
  | "lte"
  | "gt"
  | "gte"
  | "before"
  | "on_or_before"
  | "after"
  | "on_or_after"
  | "has"

/** One custom property filter on a server-paged list; every filter holds. */
export type CustomPropertyFilter = {
  propertyId: string
  op: CustomPropertyFilterOp
  value?: string | boolean
}

/**
 * A sort by one custom property, ahead of the list's own order. Not for
 * multi_select, relation, person, lookup or rollup properties, nor the
 * devices list.
 */
export type CustomPropertySort = {
  propertyId: string
  direction: "asc" | "desc"
}

/**
 * The custom property filters and sort a list fetcher takes beside its own
 * parameters; left out, the request sends neither.
 */
export type CustomPropertyQuery = {
  cp_filters?: readonly CustomPropertyFilter[]
  cp_sort?: CustomPropertySort | null
}

/** At most this many filters on one request, as the server allows. */
export const CUSTOM_PROPERTY_FILTERS_MAX = 10

/**
 * The `cp_filter` (repeated) and `cp_sort` query parameters for a list
 * request: `cp_filter=<property_id>:<op>:<value>` and
 * `cp_sort=<property_id>:<asc|desc>`. URLSearchParams encodes them.
 */
export function encodeCustomPropertyQuery(
  filters: readonly CustomPropertyFilter[] = [],
  sort?: CustomPropertySort | null
): [string, string][] {
  const params: [string, string][] = filters.map((filter) => [
    "cp_filter",
    `${filter.propertyId}:${filter.op}:${filter.value === undefined ? "" : String(filter.value)}`,
  ])
  if (sort) {
    params.push(["cp_sort", `${sort.propertyId}:${sort.direction}`])
  }
  return params
}

/** Adds the custom property filters and sort to a list request's query. */
export function appendCustomPropertyQuery(
  query: URLSearchParams,
  filters: readonly CustomPropertyFilter[] = [],
  sort?: CustomPropertySort | null
): URLSearchParams {
  for (const [key, value] of encodeCustomPropertyQuery(filters, sort)) {
    query.append(key, value)
  }
  return query
}
