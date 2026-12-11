import type { CustomRecordKind } from "@/lib/custom-properties"

import type { DatabaseColumn, DatabaseView } from "./database-model"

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
  /** Where the register keeps its saved views (`useDatabaseViews`). */
  views: string
  /**
   * Its built-in columns besides the name, by id. A shop set up empty
   * (`starts_empty`) opens the register with all of them hidden, so staff
   * show the ones they want; a test holds the list to the register.
   */
  builtIn: readonly string[]
  /**
   * Why a built-in column keeps its type on this kind, by column id, where
   * the shared reason (`TYPE_LOCKS`) would say the wrong thing.
   */
  locks?: Readonly<Record<string, string>>
}

/**
 * Documents: what they say is posted or sent as it is, so no column turns
 * into a property of the shop's own (their properties are notes beside the
 * document, never printed).
 */
const DOCUMENT_LOCKS: Readonly<Record<string, string>> = {
  status: "The document's progress sets this.",
  payment: "Payments set this.",
  outstanding: "Payments set this, so it stays an amount.",
  total: "The document's lines set this, so it stays an amount.",
  receiving: "Receiving stock sets this.",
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
    views: "kawave.customers.views.v1",
    builtIn: [
      "status",
      "type",
      "phone",
      "email",
      "group",
      "balance",
      "owed",
      "overdue",
      "activity",
      "contact",
      "legal",
      "address",
      "notes",
      "added",
    ],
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
    views: "kawave.suppliers.views.v1",
    builtIn: [
      "status",
      "type",
      "phone",
      "email",
      "contact",
      "role",
      "contactPhone",
      "contactEmail",
      "legal",
      "location",
      "address",
      "notes",
      "terms",
      "added",
    ],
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
    views: "kawave.catalog.items.views.v1",
    builtIn: [
      "sku",
      "product",
      "edition",
      "price",
      "tracking",
      "unit",
      "ident",
      "barcode",
      "brand",
      "category",
      "cost",
      "status",
    ],
  },
  catalog_product: {
    noun: "products",
    convertible: sameNames(["brand", "category", "notes"]),
    views: "kawave.catalog.products.views.v1",
    builtIn: [
      "brand",
      "category",
      "items",
      "price",
      "code",
      "barcode",
      "cost",
      "status",
    ],
  },
  catalog_brand: {
    noun: "brands",
    convertible: {},
    views: "kawave.catalog.brands.views.v1",
    builtIn: ["products", "items", "status"],
  },
  catalog_category: {
    noun: "categories",
    convertible: {},
    views: "kawave.catalog.categories.views.v1",
    builtIn: ["products", "items", "status"],
  },
  catalog_service: {
    noun: "services",
    convertible: sameNames(["notes"]),
    views: "kawave.catalog.services.views.v1",
    builtIn: ["price", "notes", "status"],
  },
  device: {
    noun: "devices",
    convertible: sameNames(["condition", "location"]),
    views: "kawave.devices.views.v1",
    builtIn: ["identifiers", "sku", "condition", "location", "status", "cost"],
  },
  sale: {
    noun: "invoices",
    convertible: {},
    views: "kawave.invoices.views.v1",
    builtIn: [
      "customer",
      "date",
      "due",
      "status",
      "payment",
      "outstanding",
      "total",
    ],
    locks: DOCUMENT_LOCKS,
  },
  purchase: {
    noun: "bills",
    convertible: {},
    views: "kawave.purchases.views.v1",
    builtIn: ["party", "type", "items", "date", "status", "total"],
    locks: { ...DOCUMENT_LOCKS, items: "Counted from the bill's lines." },
  },
  quote: {
    noun: "quotes",
    convertible: {},
    views: "kawave.quotes.views.v1",
    builtIn: [
      "customer",
      "type",
      "status",
      "created",
      "expires",
      "updated",
      "total",
      "title",
      "sent",
      "owner",
    ],
    locks: {
      ...DOCUMENT_LOCKS,
      created: "Set when the quote was made.",
      updated: "Set when the quote last changed.",
      sent: "Set when the quote was sent.",
      owner: "Set to the person who made the quote.",
    },
  },
  purchase_order: {
    noun: "purchase orders",
    convertible: {},
    views: "kawave.purchase-orders.views.v1",
    builtIn: [
      "supplier",
      "status",
      "receiving",
      "lines",
      "reference",
      "updated",
      "total",
    ],
    locks: {
      ...DOCUMENT_LOCKS,
      lines: "Counted from the order's lines.",
      updated: "Set when the order last changed.",
    },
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
  const { convertible, locks } = RECORD_KINDS[kind]
  return columns.map((column) => {
    if (column.copy || column.retype || column.typeLock) return column
    const field = convertible[column.id]
    if (field) return { ...column, copy: { kind, field } }
    const typeLock = column.title
      ? TITLE_LOCK
      : (locks?.[column.id] ?? TYPE_LOCKS[column.id] ?? OTHER_LOCK)
    return { ...column, typeLock }
  })
}

const KIND_BY_VIEWS: ReadonlyMap<string, CustomRecordKind> = new Map(
  (Object.keys(RECORD_KINDS) as CustomRecordKind[]).map((kind) => [
    RECORD_KINDS[kind].views,
    kind,
  ])
)

const emptyStarts = new WeakMap<
  readonly DatabaseView[],
  readonly DatabaseView[]
>()

/**
 * The views a register opens with before the person keeps any of their
 * own. In a shop set up empty (`starts_empty`, product.md owner
 * decisions), a record register's starting views hide every built-in
 * column but the name; staff show the ones they want, and the shop's own
 * properties show as they are added. Other registers, and shops set up
 * before, keep the page's views. The same list comes back for the same
 * page views, so every place showing the register shares one store.
 */
export function startingViews(
  storageKey: string,
  defaults: readonly DatabaseView[],
  startsEmpty: boolean
): readonly DatabaseView[] {
  const kind = startsEmpty ? KIND_BY_VIEWS.get(storageKey) : undefined
  if (!kind) return defaults
  let empty = emptyStarts.get(defaults)
  if (!empty) {
    const { builtIn } = RECORD_KINDS[kind]
    empty = defaults.map((view) => ({
      ...view,
      hidden: [...new Set([...view.hidden, ...builtIn])],
    }))
    emptyStarts.set(defaults, empty)
  }
  return empty
}
