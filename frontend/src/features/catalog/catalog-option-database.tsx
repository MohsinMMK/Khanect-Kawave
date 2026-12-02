import {
  CheckListIcon,
  ListSettingIcon,
  Package01Icon,
  PlusMinusIcon,
} from "@hugeicons/core-free-icons"

import {
  DatabaseReadCell,
  DatabaseTextCell,
} from "@/components/database/database-cells"
import type { DatabaseFace } from "@/components/database/database-layouts"
import {
  makeView,
  type DatabaseColumn,
  type DatabaseView,
} from "@/components/database/database-model"
import { formatCount, moneyEqual, zeroMoney } from "@/lib/money"
import type { OptionGroup, Product } from "@/lib/types"

import { groupRule } from "@/features/sell/item-options"

import { CatalogDatabaseIconTile } from "./catalog-database-tiles"

/*
 * A restaurant's option groups (owner decision D3) as a shared database
 * register: Milk, Size or Extras, each with its rule, choices and the menu
 * items that offer it. The list loads whole, so the shared engine searches
 * and sorts it in the browser. A row opens the group's form; option groups
 * have no custom properties.
 */

export const CATALOG_OPTION_VIEWS_STORAGE_KEY =
  "kawave.catalog.options.views.v1"

export type CatalogOptionRow = {
  id: string
  group: OptionGroup
  /** The linked products' names, in the catalog's order. */
  products: string[]
}

/** Each group in the shop's order, with the names of its products. */
export function catalogOptionRows(
  groups: readonly OptionGroup[],
  products: readonly Product[]
): CatalogOptionRow[] {
  const names = new Map(products.map((product) => [product.id, product.name]))
  return groups.map((group) => ({
    id: group.id,
    group,
    products: group.product_ids.flatMap((id) => {
      const name = names.get(id)
      return name ? [name] : []
    }),
  }))
}

/** "Small, Medium +2.00, Large +4.00": the choices as staff see them. */
export function optionChoicesText(group: OptionGroup): string {
  return group.choices
    .map((choice) =>
      moneyEqual(choice.price, zeroMoney())
        ? choice.name
        : `${choice.name} +${choice.price}`
    )
    .join(", ")
}

export function catalogOptionRowId(row: CatalogOptionRow) {
  return row.id
}

export function catalogOptionRowLabel(row: CatalogOptionRow) {
  return row.group.name
}

export const DEFAULT_CATALOG_OPTION_VIEWS: readonly DatabaseView[] = [
  makeView({ id: "all", name: "All option groups", layout: "table" }),
  makeView({ id: "list", name: "List", layout: "list" }),
]

/** The search reads the group, its choices and its products. */
export function catalogOptionSearchText(row: CatalogOptionRow): string {
  return [
    row.group.name,
    ...row.group.choices.map((choice) => choice.name),
    ...row.products,
  ].join(" ")
}

function optionTile() {
  return <CatalogDatabaseIconTile icon={ListSettingIcon} />
}

function productCount(count: number) {
  return `${formatCount(count)} ${count === 1 ? "product" : "products"}`
}

/** Option group, Rule, Choices and Products; the form changes them. */
export function catalogOptionColumns(): DatabaseColumn<CatalogOptionRow>[] {
  return [
    {
      id: "name",
      label: "Option group",
      icon: ListSettingIcon,
      width: 200,
      title: true,
      type: "text",
      sortable: true,
      value: (row) => row.group.name,
      cell: (row, wrapped) => (
        <span className="flex min-w-0 flex-1 items-center gap-2 ps-2">
          {optionTile()}
          <DatabaseTextCell
            title
            value={row.group.name}
            label="Option group"
            wrapped={wrapped}
            readOnly
          />
        </span>
      ),
    },
    {
      id: "rule",
      label: "Rule",
      icon: PlusMinusIcon,
      width: 160,
      type: "text",
      sortable: true,
      value: (row) => groupRule(row.group),
      cell: (row) => (
        <DatabaseReadCell>{groupRule(row.group)}</DatabaseReadCell>
      ),
    },
    {
      id: "choices",
      label: "Choices",
      icon: CheckListIcon,
      width: 300,
      type: "text",
      value: (row) => optionChoicesText(row.group),
      cell: (row, wrapped) => (
        <DatabaseReadCell wrapped={wrapped}>
          {optionChoicesText(row.group)}
        </DatabaseReadCell>
      ),
    },
    {
      id: "products",
      label: "Products",
      icon: Package01Icon,
      width: 110,
      type: "quantity",
      numeric: true,
      sortable: true,
      format: formatCount,
      value: (row) => row.products.length,
      preview: (row) => formatCount(row.products.length),
      cell: (row) => (
        <DatabaseReadCell numeric>
          {formatCount(row.products.length)}
        </DatabaseReadCell>
      ),
    },
  ]
}

export function catalogOptionFace(row: CatalogOptionRow): DatabaseFace {
  return {
    title: row.group.name,
    leading: optionTile(),
    subtitle: `${groupRule(row.group)} · ${productCount(row.products.length)}`,
  }
}
