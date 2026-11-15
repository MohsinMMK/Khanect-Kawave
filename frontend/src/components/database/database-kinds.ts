import type { CustomRecordKind } from "@/lib/custom-properties"

import type { DatabaseColumn } from "./database-model"

/**
 * What the shared database shell knows about each kind of record that
 * carries the shop's own properties. One place for every register, so a
 * rule changes for all of them at once.
 */
export type RecordKindDefinition = {
  /** The records, as a sentence names them ("customers"). */
  noun: string
  /**
   * The built-in columns the shop may turn into a property of its own
   * (Change type), by column id, with the server's name for the field
   * (docs/api.md "Custom properties", from-field). The server keeps the
   * same list (`built_in_field_sql`); a test holds the two together.
   * Codes and prices are left out: they identify an item and feed its
   * documents, so they keep their type.
   */
  convertible: Readonly<Record<string, string>>
}

/** Column ids that match the server's field names. */
function sameNames(ids: readonly string[]): Readonly<Record<string, string>> {
  return Object.fromEntries(ids.map((id) => [id, id]))
}

const PARTY_FIELDS = ["phone", "email", "type", "contact", "legal", "address"]

export const RECORD_KINDS: Readonly<
  Record<CustomRecordKind, RecordKindDefinition>
> = {
  customer: {
    noun: "customers",
    convertible: sameNames([...PARTY_FIELDS, "group", "notes"]),
  },
  supplier: {
    noun: "suppliers",
    convertible: sameNames([
      ...PARTY_FIELDS,
      "role",
      "contactPhone",
      "contactEmail",
      "notes",
      "terms",
    ]),
  },
  catalog_item: {
    noun: "items",
    convertible: sameNames([
      "barcode",
      "product",
      "edition",
      "brand",
      "category",
    ]),
  },
  catalog_product: {
    noun: "products",
    convertible: sameNames(["brand", "category", "notes"]),
  },
  catalog_brand: { noun: "brands", convertible: {} },
  catalog_category: { noun: "categories", convertible: {} },
  catalog_service: {
    noun: "services",
    convertible: sameNames(["notes"]),
  },
  device: {
    noun: "devices",
    convertible: sameNames(["condition", "location"]),
  },
}

/** Why a built-in column's type stays, by column id, on every register. */
const TYPE_LOCKS: Readonly<Record<string, string>> = {
  sku: "Item codes identify items on documents and scans, so they keep their type.",
  code: "Item codes identify items on documents and scans, so they keep their type.",
  identifiers:
    "IMEI and serial numbers identify each device, so they keep their type.",
  price: "Prices feed sales and documents, so they stay amounts.",
  cost: "Costs feed stock values and the books, so they stay amounts.",
  balance: "Balances come from the books, so they stay amounts.",
  owed: "Balances come from the books, so they stay amounts.",
  overdue: "Balances come from the books, so they stay amounts.",
  status: "Archiving and restoring set this.",
  archived: "Archiving and restoring set this.",
  inactive: "Archiving and restoring set this.",
  added: "Set when the record was added.",
  activity: "Sales and payments set this.",
  items: "Counted from the catalog.",
  products: "Counted from the catalog.",
  tracking: "Stock is counted this way, so it keeps its type.",
  unit: "Stock is counted in this unit, so it keeps its type.",
}

/** The title column's type is fixed (product.md owner decisions). */
const TITLE_LOCK = "Every record needs a name, so it stays text."

/** Any other built-in field. */
const OTHER_LOCK =
  "Documents and reports read this field, so it keeps its type."

/**
 * Marks a register's built-in columns with what the shell may offer on
 * them for this record kind: `copy` for Change type on a convertible
 * column, and `typeLock`, the reason, on every other one. Other kinds'
 * columns and the shop's own properties stay as they are, so one
 * register may mix rows of several kinds.
 */
export function recordKindColumns<R>(
  kind: CustomRecordKind,
  columns: readonly DatabaseColumn<R>[]
): DatabaseColumn<R>[] {
  const { convertible } = RECORD_KINDS[kind]
  return columns.map((column) => {
    if (column.copy || column.retype || column.typeLock) return column
    const field = convertible[column.id]
    if (field) return { ...column, copy: { kind, field } }
    const typeLock = column.title
      ? TITLE_LOCK
      : (TYPE_LOCKS[column.id] ?? OTHER_LOCK)
    return { ...column, typeLock }
  })
}
