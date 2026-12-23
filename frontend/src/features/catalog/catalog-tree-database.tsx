import {
  BarCode01Icon,
  CubeIcon,
  Layers01Icon,
  Money01Icon,
  Money03Icon,
  Package01Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"
import type { QueryClient, QueryKey } from "@tanstack/react-query"

import {
  DatabaseReadCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import {
  customRulesToQuery,
  customSortOf,
  serverRuleColumns,
} from "@/components/database/database-custom-properties"
import {
  activeRules,
  applyViewRules,
} from "@/components/database/database-engine"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  DATABASE_BRANCH_PAGE_SIZE,
  makeView,
  viewRules,
  viewSorts,
  type DatabaseAddLine,
  type DatabaseChildren,
  type DatabaseChildrenPage,
  type DatabaseColumn,
  type DatabaseFilter,
  type DatabaseRule,
  type DatabaseTree,
  type DatabaseView,
} from "@/components/database/database-model"
import type { DatabasePage } from "@/components/database/use-database-pages"
import { MoneyText } from "@/components/money-text"
import { fetchProductTrims, fetchVariants } from "@/lib/api"
import {
  fetchCatalogBrandRegister,
  fetchCatalogModelRegister,
  type CatalogBrandRegisterRow,
  type CatalogModelRegisterRow,
} from "@/lib/api-registers"
import type {
  CustomPropertyFilter,
  CustomPropertySort,
} from "@/lib/custom-properties"
import { formatCount, formatMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import type { ProductTrim, Variant } from "@/lib/types"

import {
  customQueryKey,
  isCustomColumn,
} from "@/components/database/database-custom-query"
import {
  CATALOG_READ_ONLY,
  requiredText,
  type CatalogEditing,
} from "./catalog-editing"
import {
  catalogStatusColumn,
  catalogStatusFilter,
} from "./catalog-database-parts"
import {
  CatalogDatabaseBrandTile,
  CatalogDatabaseCover,
  CatalogDatabaseIconTile,
  CatalogDatabaseKindTile,
} from "./catalog-database-tiles"
import { catalogCollator, productBrandName } from "./catalog-register-model"

/*
 * The Catalog register (13 Nov 2026 owner decision): a tree of brands,
 * their models, the models' editions and the items. Brands page from the
 * server (`GET /api/catalog/brands/register`); a brand's models load page
 * by page when it first unfolds (`/api/catalog/models/register`), with a
 * "No brand" row last for models without a brand; a model loads its
 * editions and items when it unfolds, and an edition holds its items.
 * Nothing loads the whole catalog. The search narrows every level the way
 * the server does (`catalogTreeItemMatches`), so an item's code finds its brand
 * and model and the unfolded branches show only what matched.
 * The shop's own brand properties filter and order the brands on the
 * server (`cp_filter`, `cp_sort`); its model properties do the same for
 * each brand's models when it unfolds (`catalogTreeScope`).
 * Every cell only shows: names, prices and the rest change on the brand's,
 * the product's or the item's record.
 */

export const CATALOG_TREE_VIEWS_STORAGE_KEY = "kawave.catalog.tree.views.v1"

export type CatalogTreeRow =
  | { kind: "brand"; rowId: string; brand: CatalogBrandRegisterRow }
  | { kind: "unbranded"; rowId: string; count: number }
  | { kind: "model"; rowId: string; model: CatalogModelRegisterRow }
  | {
      kind: "edition"
      rowId: string
      trim: ProductTrim
      model: CatalogModelRegisterRow
      items: readonly CatalogTreeItemRow[]
    }
  | CatalogTreeItemRow

export type CatalogTreeItemRow = {
  kind: "item"
  rowId: string
  item: Variant
  model: CatalogModelRegisterRow
}

/** Ids carry the kind, so a brand and a model never share one. */
export function catalogTreeRowId(row: CatalogTreeRow) {
  return row.rowId
}

export const UNBRANDED_ROW_ID = "brand:none"

/**
 * What a tree row id opens: a brand, a model's product sheet (an edition
 * opens its model's), or an item. `brand:none` opens nothing.
 */
export function catalogTreeRecordOf(
  rowId: string
): { brand: string } | { product: string } | { item: string } | null {
  const [kind, id, inner] = rowId.split(":")
  if (!id) return null
  switch (kind) {
    case "brand":
      return id === "none" ? null : { brand: id }
    case "model":
      return { product: id }
    case "edition":
      return inner ? { product: id } : null
    case "item":
      return { item: id }
    default:
      return null
  }
}

function brandRowOf(brand: CatalogBrandRegisterRow): CatalogTreeRow {
  return { kind: "brand", rowId: `brand:${brand.id}`, brand }
}

function modelRowOf(model: CatalogModelRegisterRow): CatalogTreeRow {
  return { kind: "model", rowId: `model:${model.id}`, model }
}

function itemRowOf(
  item: Variant,
  model: CatalogModelRegisterRow
): CatalogTreeItemRow {
  return { kind: "item", rowId: `item:${item.id}`, item, model }
}

// ---------------------------------------------------------------------------
// Search, as the server matches it

/** The search's words, lower case; every word must be found. */
export function catalogTreeTokens(search: string): string[] {
  return search.toLocaleLowerCase().split(/\s+/).filter(Boolean)
}

function textMatches(
  parts: readonly (string | null | undefined)[],
  tokens: readonly string[]
) {
  if (tokens.length === 0) return true
  const text = parts.filter(Boolean).join(" ").toLocaleLowerCase()
  return tokens.every((token) => text.includes(token))
}

/** An item matches on its brand, model, edition, name, code or barcode. */
export function catalogTreeItemMatches(
  item: Variant,
  model: CatalogModelRegisterRow,
  tokens: readonly string[]
) {
  return textMatches(
    [
      productBrandName(model),
      model.name,
      item.trim_name,
      item.name,
      item.sku,
      item.barcode,
    ],
    tokens
  )
}

/**
 * A model's children: its editions (each holding its items), then the
 * items without an edition, all by name. With a search, an item shows when
 * it matches and an edition when its own name matches or any item does,
 * as the server counts them.
 */
export function catalogModelChildren(
  model: CatalogModelRegisterRow,
  trims: readonly ProductTrim[],
  variants: readonly Variant[],
  search: string
): CatalogTreeRow[] {
  const tokens = catalogTreeTokens(search)
  const byName = (left: Variant, right: Variant) =>
    catalogCollator.compare(left.name, right.name)
  const items = variants
    .filter((item) => item.product_id === model.id)
    .filter((item) => catalogTreeItemMatches(item, model, tokens))
    .sort(byName)
  const trimIds = new Set(trims.map((trim) => trim.id))
  const editions = [...trims]
    .sort(
      (left, right) =>
        left.position - right.position ||
        catalogCollator.compare(left.name, right.name)
    )
    .flatMap((trim): CatalogTreeRow[] => {
      const inEdition = items.filter((item) => item.trim_id === trim.id)
      const ownMatch = textMatches(
        [productBrandName(model), model.name, trim.name],
        tokens
      )
      if (!ownMatch && inEdition.length === 0) return []
      return [
        {
          kind: "edition",
          rowId: `edition:${model.id}:${trim.id}`,
          trim,
          model,
          items: inEdition.map((item) => itemRowOf(item, model)),
        },
      ]
    })
  const loose = items
    .filter((item) => !item.trim_id || !trimIds.has(item.trim_id))
    .map((item) => itemRowOf(item, model))
  return [...editions, ...loose]
}

// ---------------------------------------------------------------------------
// Loading

/**
 * Every query of the tree sits under the product list's key, so whatever
 * refreshes products (a saved brand, model or item) refreshes the tree.
 */
export function catalogTreeKey(...parts: readonly unknown[]): QueryKey {
  return [...keys.products, "tree", ...parts]
}

/**
 * The brands' query: the search, and the shop's own brand properties the
 * server filters (`cp_filter`) and orders by (`cp_sort`).
 */
export type CatalogTreeQuery = {
  search: string
  filters?: readonly CustomPropertyFilter[]
  sort?: CustomPropertySort | null
  /** Name or item-count order, after any brand property sort. */
  order?: CatalogTreeOrder
  /** Only active or archived brands; unset keeps both. */
  status?: "active" | "archived"
}

/** The built-in order brands and models share: by name or by item count. */
export type CatalogTreeOrder = `${"name" | "items"}_${"asc" | "desc"}`

const ORDERED = ["name", "items"] as const

/** The view's first sort key as the tree's order, when it is Name or Items. */
export function catalogTreeOrderOf(view: DatabaseView): CatalogTreeOrder {
  const first = viewSorts(view)[0]
  const key = ORDERED.find((column) => column === first?.column)
  return key && first ? `${key}_${first.dir}` : "name_asc"
}

/** The view's Status choice: its chip, or one Status rule. */
export function catalogTreeStatusOf(
  view: DatabaseView
): "active" | "archived" | undefined {
  const chosen = view.filters.status
  if (chosen?.length === 1)
    return chosen[0] === "archived" ? "archived" : "active"
  return undefined
}

/**
 * What a brand's (or No brand's) models load with: the shop's own model
 * properties as the server filters and orders them, and the rules only
 * the loaded models can answer.
 */
export type CatalogTreeModelScope = {
  filters: readonly CustomPropertyFilter[]
  sort: CustomPropertySort | null
  local: readonly DatabaseRule[]
  columns: readonly DatabaseColumn<CatalogTreeRow>[]
  /** Name or item-count order, after any model property sort. */
  order?: CatalogTreeOrder
}

/** Which of the tree's columns are the shop's brand and model properties. */
export type CatalogTreeCustomColumns = {
  brand: ReadonlySet<string>
  model: ReadonlySet<string>
}

/**
 * The tree's columns for one view (the register's `byView`). The built-in
 * columns take no rules. A brand property is `serverFilter` when the
 * brands endpoint can apply each of its rules (`serverRuleColumns`); one
 * it cannot narrows the loaded brands, which the toolbar says. A model
 * property is always `serverFilter`: its rules belong to the models a
 * brand unfolds to (`catalogTreeScope`), never to the brand rows.
 */
export function catalogTreeViewColumns(
  columns: readonly DatabaseColumn<CatalogTreeRow>[],
  view: DatabaseView,
  custom: CatalogTreeCustomColumns
): readonly DatabaseColumn<CatalogTreeRow>[] {
  const served = serverRuleColumns(columns, view, () => false)
  if (!custom.model.size) return served
  return served.map((column) =>
    custom.model.has(column.id) && !column.serverFilter
      ? { ...column, serverFilter: true }
      : column
  )
}

/** The view's working rules on some of the columns. */
function rulesOn(
  view: DatabaseView,
  columns: readonly DatabaseColumn<CatalogTreeRow>[],
  ids: ReadonlySet<string>
): DatabaseRule[] {
  return activeRules(viewRules(view), columns).filter((rule) =>
    ids.has(rule.column)
  )
}

/** The view's `cp_sort` when its first sort key is one of `ids`. */
function sortOn(
  view: DatabaseView,
  columns: readonly DatabaseColumn<CatalogTreeRow>[],
  ids: ReadonlySet<string>
): CustomPropertySort | null {
  const first = viewSorts(view)[0]
  return first && ids.has(first.column) ? customSortOf(view, columns) : null
}

/**
 * The brands' query of a view and the settled search; `columns` are the
 * view's (`catalogTreeViewColumns`).
 */
export function catalogTreeQueryOf(
  view: DatabaseView,
  search: string,
  columns: readonly DatabaseColumn<CatalogTreeRow>[],
  custom: CatalogTreeCustomColumns
): CatalogTreeQuery {
  // Only the brand rules the server takes whole; the rest stay with the
  // loaded brands.
  const served = new Set(
    columns
      .filter((column) => column.serverFilter && custom.brand.has(column.id))
      .map((column) => column.id)
  )
  return {
    search,
    filters: customRulesToQuery(rulesOn(view, columns, served), columns)
      .filters,
    sort: sortOn(view, columns, custom.brand),
    order: catalogTreeOrderOf(view),
    status: catalogTreeStatusOf(view),
  }
}

/** The models' scope of a view (`catalogTree`'s `models`). */
export function catalogTreeScope(
  view: DatabaseView,
  columns: readonly DatabaseColumn<CatalogTreeRow>[],
  custom: CatalogTreeCustomColumns
): CatalogTreeModelScope {
  const { filters, unsupported } = customRulesToQuery(
    rulesOn(view, columns, custom.model),
    columns
  )
  return {
    filters,
    sort: sortOn(view, columns, custom.model),
    local: unsupported,
    columns,
    order: catalogTreeOrderOf(view),
  }
}

/** The custom columns of a tree's columns, split by the hook that added them. */
export function catalogTreeCustomColumns(
  brandColumns: readonly DatabaseColumn<CatalogTreeRow>[],
  allColumns: readonly DatabaseColumn<CatalogTreeRow>[]
): CatalogTreeCustomColumns {
  const brand = new Set(
    brandColumns.filter(isCustomColumn).map((column) => column.id)
  )
  const model = new Set(
    allColumns
      .filter((column) => isCustomColumn(column) && !brand.has(column.id))
      .map((column) => column.id)
  )
  return { brand, model }
}

/**
 * One page of brands; the last page ends with the "No brand" row when
 * matching models have no brand record, and neither a brand property nor
 * Archived filters the view (models without a brand have neither).
 */
export async function fetchCatalogTreePage(
  query: CatalogTreeQuery,
  offset: number,
  limit: number,
  signal?: AbortSignal
): Promise<DatabasePage<CatalogTreeRow>> {
  const page = await fetchCatalogBrandRegister(
    {
      search: query.search || undefined,
      sort: query.order,
      status: query.status,
      offset,
      limit,
      cp_filters: query.filters,
      cp_sort: query.sort,
    },
    signal
  )
  const rows = page.rows.map(brandRowOf)
  const unbranded =
    query.filters?.length || query.status === "archived"
      ? 0
      : page.unbranded_model_count
  if (!page.has_more && unbranded > 0)
    rows.push({ kind: "unbranded", rowId: UNBRANDED_ROW_ID, count: unbranded })
  return {
    rows,
    has_more: page.has_more,
    total: page.total + (unbranded > 0 ? 1 : 0),
  }
}

function offsetOf(cursor: string | null) {
  const offset = cursor === null ? 0 : Number(cursor)
  return Number.isFinite(offset) && offset > 0 ? offset : 0
}

async function fetchModelsPage(
  scope: { brand_id: string } | { unbranded: true },
  search: string,
  models: CatalogTreeModelScope | undefined,
  cursor: string | null,
  signal?: AbortSignal
): Promise<DatabaseChildrenPage<CatalogTreeRow>> {
  const offset = offsetOf(cursor)
  const page = await fetchCatalogModelRegister(
    {
      ...scope,
      search: search || undefined,
      sort: models?.order,
      offset,
      limit: DATABASE_BRANCH_PAGE_SIZE,
      cp_filters: models?.filters,
      cp_sort: models?.sort,
    },
    signal
  )
  const rows = page.rows.map(modelRowOf)
  // Rules the server cannot apply narrow this page's models only.
  const kept = models?.local.length
    ? applyViewRules(rows, models.columns, models.local)
    : rows
  return {
    rows: kept,
    next: page.has_more ? String(offset + page.rows.length) : null,
    total: kept.length === rows.length ? page.total : undefined,
  }
}

async function fetchModelChildren(
  model: CatalogModelRegisterRow,
  search: string,
  queryClient: QueryClient | undefined
): Promise<DatabaseChildrenPage<CatalogTreeRow>> {
  // Editions are always asked for: after New edition the branch reloads
  // before the models page brings the new `trim_count`, so the count on
  // this row may be stale.
  const [trims, variants] = await Promise.all([
    fetchProductTrims(model.id),
    fetchVariants(model.id),
  ])
  queryClient?.setQueryData(modelItemsKey(model.id), variants)
  const rows = catalogModelChildren(model, trims, variants, search)
  return { rows, next: null, total: rows.length }
}

/**
 * An unfolded model's items, for the kind its New item starts on. They sit
 * in the query cache under the business's catalog key (not module state),
 * so another business or a signed-out session never reads them.
 */
function modelItemsKey(modelId: string): QueryKey {
  return catalogTreeKey("items", modelId)
}

/**
 * The kind New item starts on under a model, as Add item picks it from a
 * product's items: an accessory when every item counts by quantity.
 */
export function catalogTreeItemKind(
  items: readonly Variant[] | undefined
): "device" | "accessory" | undefined {
  if (!items?.length) return undefined
  return items.every((item) => item.tracking_mode === "quantity")
    ? "accessory"
    : "device"
}

/** What New offers under each kind of row, when this person may add. */
export type CatalogTreeAdds = {
  newModel: (brand: CatalogBrandRegisterRow | null) => void
  newEdition: (model: CatalogModelRegisterRow) => void
  newItem: (start: {
    model: CatalogModelRegisterRow
    trim?: ProductTrim
    kind?: "device" | "accessory"
  }) => void
}

function addLines(
  lines: readonly (DatabaseAddLine | false)[]
): readonly DatabaseAddLine[] {
  return lines.filter((line): line is DatabaseAddLine => Boolean(line))
}

/**
 * The tree: a brand (or No brand) unfolds to its models, a model to its
 * editions and loose items, an edition to its items. `search` is the
 * settled search, so a branch shows only matches; `adds` is left out for
 * someone who cannot change the catalog.
 */
export function catalogTree(options: {
  search: string
  adds?: CatalogTreeAdds
  /** Keeps each unfolded model's items for its New item's kind. */
  queryClient?: QueryClient
  /** The shop's own model properties the view filters or orders by. */
  models?: CatalogTreeModelScope
}): DatabaseTree<CatalogTreeRow> {
  const { search, adds, queryClient, models } = options
  // A changed model property rule or sort reloads the unfolded branches.
  const modelKey = models
    ? `${customQueryKey(models.filters, models.sort)}${JSON.stringify(models.local)}${models.order ?? ""}`
    : ""
  const loadedItems = (modelId: string) =>
    queryClient?.getQueryData<readonly Variant[]>(modelItemsKey(modelId))
  return {
    childrenOf: (row): DatabaseChildren<CatalogTreeRow> | null => {
      switch (row.kind) {
        case "brand":
          return {
            noun: ["model", "models"],
            count: row.brand.model_count,
            load: {
              queryKey: catalogTreeKey(
                "models",
                row.brand.id,
                search,
                modelKey
              ),
              fetchPage: (cursor, signal) =>
                fetchModelsPage(
                  { brand_id: row.brand.id },
                  search,
                  models,
                  cursor,
                  signal
                ),
            },
            add: adds
              ? [
                  {
                    label: "New model",
                    onSelect: () => adds.newModel(row.brand),
                  },
                ]
              : undefined,
          }
        case "unbranded":
          return {
            noun: ["model", "models"],
            count: row.count,
            load: {
              queryKey: catalogTreeKey("models", null, search, modelKey),
              fetchPage: (cursor, signal) =>
                fetchModelsPage(
                  { unbranded: true },
                  search,
                  models,
                  cursor,
                  signal
                ),
            },
            add: adds
              ? [{ label: "New model", onSelect: () => adds.newModel(null) }]
              : undefined,
          }
        case "model":
          return {
            noun: ["item", "items"],
            count: row.model.item_count,
            load: {
              queryKey: catalogTreeKey("children", row.model.id, search),
              fetchPage: () =>
                fetchModelChildren(row.model, search, queryClient),
            },
            add: adds
              ? addLines([
                  {
                    label: "New edition",
                    onSelect: () => adds.newEdition(row.model),
                  },
                  {
                    label: "New item",
                    onSelect: () =>
                      adds.newItem({
                        model: row.model,
                        kind: catalogTreeItemKind(loadedItems(row.model.id)),
                      }),
                  },
                ])
              : undefined,
          }
        case "edition":
          return {
            noun: ["item", "items"],
            rows: row.items,
            add: adds
              ? [
                  {
                    label: "New item",
                    onSelect: () =>
                      adds.newItem({
                        model: row.model,
                        trim: row.trim,
                        kind: catalogTreeItemKind(loadedItems(row.model.id)),
                      }),
                  },
                ]
              : undefined,
          }
        case "item":
          return null
      }
    },
  }
}

// ---------------------------------------------------------------------------
// Views

export const DEFAULT_CATALOG_TREE_VIEWS: readonly DatabaseView[] = [
  makeView({
    id: "all",
    name: "All brands",
    layout: "table",
    hidden: ["barcode", "cost"],
  }),
  makeView({
    id: "list",
    name: "List",
    layout: "list",
    hidden: ["code", "barcode", "cost", "price"],
  }),
  makeView({
    id: "archived",
    name: "Archived",
    layout: "table",
    filters: { status: ["archived"] },
    hidden: ["barcode", "cost"],
  }),
]

/** Status keeps active or archived brands (`catalogTreeStatusOf`). */
export const CATALOG_TREE_FILTERS: readonly DatabaseFilter[] = [
  catalogStatusFilter("archived"),
]

/**
 * Brands page in the server's order and unfold into mixed rows, so the tree
 * offers no board or gallery.
 */
export const CATALOG_TREE_LAYOUTS = ["table", "list"] as const

// ---------------------------------------------------------------------------
// Columns and face

function rowName(row: CatalogTreeRow) {
  switch (row.kind) {
    case "brand":
      return row.brand.name
    case "unbranded":
      return "No brand"
    case "model":
      return row.model.name
    case "edition":
      // The server asks for an edition name, but an older or imported
      // edition may have none: it reads as its model's edition, not as an
      // empty title.
      return row.trim.name.trim() || `${row.model.name} edition`
    case "item":
      return row.item.name
  }
}

const KIND_LABEL: Record<CatalogTreeRow["kind"], string> = {
  brand: "Brand",
  unbranded: "Brand",
  model: "Model",
  edition: "Edition",
  item: "Item",
}

function rowActive(row: CatalogTreeRow) {
  switch (row.kind) {
    case "brand":
      return row.brand.is_active
    case "unbranded":
      return true
    case "model":
      return row.model.is_active
    case "edition":
      return row.trim.is_active
    case "item":
      return row.item.is_active
  }
}

/**
 * Saves a renamed brand, model, edition or item from its Name cell, for
 * people who may change the catalog, on active records; No brand has no
 * name of its own.
 */
function nameSave(
  row: CatalogTreeRow,
  editing: CatalogEditing
): ((value: string) => Promise<unknown>) | undefined {
  if (!editing.canWrite || !rowActive(row)) return undefined
  switch (row.kind) {
    case "brand":
      return (value) =>
        editing.brand(row.brand.id, {
          name: requiredText(value, "A brand needs a name."),
        })
    case "model":
      return (value) =>
        editing.product(row.model.id, {
          name: requiredText(value, "A model needs a name."),
        })
    case "edition":
      return row.model.is_active
        ? (value) =>
            editing.edition(row.model.id, row.trim.id, {
              name: requiredText(value, "An edition needs a name."),
            })
        : undefined
    case "item":
      return (value) =>
        editing.item(row.item.id, {
          name: requiredText(value, "An item needs a name."),
        })
    default:
      return undefined
  }
}

function rowTile(row: CatalogTreeRow) {
  switch (row.kind) {
    case "brand":
      return (
        <CatalogDatabaseBrandTile
          brandId={row.brand.id}
          hasLogo={row.brand.has_logo}
          name={row.brand.name}
        />
      )
    case "unbranded":
      return <CatalogDatabaseIconTile icon={Tag01Icon} />
    case "model":
      return <CatalogDatabaseKindTile product={row.model} serialized={false} />
    case "edition":
      return <CatalogDatabaseIconTile icon={Layers01Icon} />
    case "item":
      return (
        <CatalogDatabaseKindTile
          product={row.model}
          serialized={row.item.tracking_mode === "serialized"}
        />
      )
  }
}

function itemCount(row: CatalogTreeRow): number | null {
  switch (row.kind) {
    case "brand":
      return row.brand.item_count
    case "model":
      return row.model.item_count
    case "edition":
      return row.items.length
    default:
      return null
  }
}

function money(value: string | null | undefined): number | null {
  const amount = Number(value)
  return value && Number.isFinite(amount) && amount > 0 ? amount : null
}

function priceValue(row: CatalogTreeRow): number | null {
  if (row.kind === "model") return money(row.model.price_min)
  if (row.kind === "item") return money(row.item.base_selling_price)
  return null
}

function priceShown(row: CatalogTreeRow) {
  if (row.kind === "model") {
    const low = money(row.model.price_min)
    const high = money(row.model.price_max)
    if (low === null || high === null)
      return row.model.item_count > 0 ? (
        <span className="text-muted-foreground">Manual at sale</span>
      ) : null
    if (low === high) return <MoneyText value={String(low)} />
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        <MoneyText value={String(low)} />
        <span aria-hidden="true">–</span>
        <span className="sr-only">to</span>
        <MoneyText value={String(high)} />
      </span>
    )
  }
  if (row.kind === "item") {
    const price = money(row.item.base_selling_price)
    return price === null ? (
      <span className="text-muted-foreground">Manual</span>
    ) : (
      <MoneyText value={String(price)} />
    )
  }
  return null
}

function itemCost(row: CatalogTreeRow): number | null {
  if (row.kind !== "item") return null
  const cost = Number(row.item.reference_cost)
  return row.item.reference_cost && Number.isFinite(cost) ? cost : null
}

/**
 * Every column of the tree; a kind fills only what it has (a brand has no
 * price, an edition no item code). A brand's, model's, edition's or item's
 * name saves from its cell (`nameSave`); the other figures only show here and change
 * on the record or the Items tab. `cost` adds the
 * items' Cost price, as on Products.
 *
 * The tree's rows mix kinds, so these take no filter rules (`noRules`).
 * Name and Items sort brands and, within each brand, its models on the
 * server; Status filters brands by its chip (Archived keeps archived
 * brands, and leaves out No brand). The shop's own brand and model
 * properties filter and sort on the server.
 */
export function catalogTreeColumns(
  access: { cost: boolean } = { cost: true },
  editing: CatalogEditing = CATALOG_READ_ONLY
): DatabaseColumn<CatalogTreeRow>[] {
  return [
    {
      id: "name",
      label: "Name",
      icon: Package01Icon,
      width: 300,
      type: "text",
      noRules: true,
      sortable: true,
      title: true,
      value: rowName,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {rowTile(row)}
          <DatabaseTextCell
            title
            value={rowName(row)}
            label={KIND_LABEL[row.kind]}
            wrapped={wrapped}
            onSave={nameSave(row, editing)}
          />
        </span>
      ),
    },
    {
      id: "items",
      label: "Items",
      icon: CubeIcon,
      width: 100,
      type: "quantity",
      noRules: true,
      sortable: true,
      numeric: true,
      format: formatCount,
      value: itemCount,
      preview: (row) => {
        const count = itemCount(row)
        return count === null ? null : formatCount(count)
      },
      cell: (row) => {
        const count = itemCount(row)
        return (
          <DatabaseReadCell numeric>
            {count === null ? null : formatCount(count)}
          </DatabaseReadCell>
        )
      },
    },
    {
      id: "price",
      label: "Price",
      icon: Money03Icon,
      width: 190,
      type: "money",
      noRules: true,
      numeric: true,
      money: true,
      // A model's figure is its items' lowest price, so model and item rows
      // side by side would count prices twice: no Sum or Average.
      noSum: true,
      format: (value) => formatMoney(String(value)),
      hint: "A model shows its items' lowest to highest selling price",
      value: priceValue,
      preview: priceShown,
      cell: (row) => (
        <DatabaseReadCell numeric>{priceShown(row)}</DatabaseReadCell>
      ),
    },
    {
      id: "code",
      label: "Item code",
      icon: BarCode01Icon,
      width: 160,
      type: "identifier",
      noRules: true,
      value: (row) => (row.kind === "item" ? row.item.sku : null),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {row.kind === "item" ? <bdi dir="ltr">{row.item.sku}</bdi> : null}
        </DatabaseReadCell>
      ),
    },
    {
      id: "barcode",
      label: "Barcode",
      icon: BarCode01Icon,
      width: 160,
      type: "identifier",
      noRules: true,
      value: (row) => (row.kind === "item" ? (row.item.barcode ?? "") : null),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {row.kind === "item" && row.item.barcode ? (
            <bdi dir="ltr">{row.item.barcode}</bdi>
          ) : null}
        </DatabaseReadCell>
      ),
    },
    ...(access.cost
      ? [
          {
            id: "cost",
            label: "Cost price",
            icon: Money01Icon,
            width: 140,
            type: "money",
            noRules: true,
            numeric: true,
            money: true,
            format: (value: number) => formatMoney(String(value)),
            hint: "The owner's reference cost; it never posts",
            value: itemCost,
            preview: (row: CatalogTreeRow) =>
              row.kind === "item" && row.item.reference_cost ? (
                <MoneyText value={row.item.reference_cost} />
              ) : null,
            cell: (row: CatalogTreeRow) => (
              <DatabaseReadCell numeric>
                {row.kind === "item" && row.item.reference_cost ? (
                  <MoneyText value={row.item.reference_cost} />
                ) : null}
              </DatabaseReadCell>
            ),
          } satisfies DatabaseColumn<CatalogTreeRow>,
        ]
      : []),
    {
      ...catalogStatusColumn("archived", rowActive),
      sortable: false,
      noRules: true,
    },
  ]
}

/** Archived brands, models, editions and items read quieter. */
export function catalogTreeMuted(row: CatalogTreeRow) {
  return !rowActive(row)
}

function rowContext(row: CatalogTreeRow): string {
  switch (row.kind) {
    case "brand":
    case "unbranded":
      return ""
    case "model":
      return productBrandName(row.model)
    case "edition":
    case "item":
      return [productBrandName(row.model), row.model.name]
        .filter(Boolean)
        .join(" · ")
  }
}

/** How a row reads on a list row or a card. */
export function catalogTreeFace(row: CatalogTreeRow): DatabaseFace {
  const brand =
    row.kind === "brand"
      ? { id: row.brand.id, logo: row.brand.has_logo }
      : row.kind === "unbranded"
        ? { id: null, logo: false }
        : { id: row.model.brand_id, logo: row.model.brand_has_logo }
  return {
    title: rowName(row),
    leading: rowTile(row),
    subtitle: rowContext(row) || undefined,
    cover: (
      <CatalogDatabaseCover
        brandId={brand.id}
        hasLogo={brand.logo}
        serialized={
          row.kind === "item" && row.item.tracking_mode === "serialized"
        }
      />
    ),
    muted: catalogTreeMuted(row),
  }
}

/** The name screen readers give a row ("Select iPhone 16, Apple"). */
export function catalogTreeRowLabel(row: CatalogTreeRow) {
  const context = rowContext(row)
  const name = `${rowName(row)} (${KIND_LABEL[row.kind].toLocaleLowerCase()})`
  return context ? `${name}, ${context}` : name
}
