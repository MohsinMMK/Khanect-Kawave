import type { ReactNode } from "react"
import {
  Add01Icon,
  Invoice01Icon,
  PackageAddIcon,
  PrinterIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { Link } from "@tanstack/react-router"

import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import {
  DatabasePageTitle,
  DatabasePeek,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { LoadingBlock } from "@/components/query-state"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
} from "@/components/record-page"
import { RecordSections } from "@/components/record-profile"
import {
  ActionChipLabel,
  PeekMoreMenu,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  useRecordAddMode,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"

import { newInvoiceForItemLink } from "@/features/invoices/invoice-links"
import { useShop } from "@/lib/business-type"

import {
  catalogItemColumns,
  type CatalogItemRow,
} from "./catalog-item-database"
import { CatalogProductTile } from "./catalog-registers"
import { productBrandName, type ProductSummary } from "./catalog-register-model"
import type { CatalogActionDefinition, CatalogPeekNav } from "./catalog-views"
import { ProductEditions } from "./catalog-product-editions"
import { ProductProperties } from "./catalog-properties"
import { useProductSave } from "./product-save"

type ProductAction = "invoice" | "add" | "labels"

const PRODUCT_ACTIONS: readonly CatalogActionDefinition<ProductAction>[] = [
  {
    value: "invoice",
    label: "Invoice",
    description: "Start an invoice with this product on it",
    icon: Invoice01Icon,
  },
  {
    value: "add",
    label: "Add item",
    description: "Add another color or size of this product",
    icon: PackageAddIcon,
  },
  {
    value: "labels",
    label: "Labels",
    description: "Print price and barcode labels",
    icon: PrinterIcon,
  },
]

const DEFAULT_PRODUCT_ACTIONS: readonly ProductAction[] = PRODUCT_ACTIONS.map(
  (action) => action.value
)

/** The viewer's Drawer or Full page choice for products. */
export const PRODUCT_LAYOUT_STORAGE_KEY = "kawave.catalog.product-sheet-layout"

/** The column settings of a product's Items table, in this browser. */
const PRODUCT_ITEMS_TABLE_STORAGE_KEY = "kawave.catalog.product-items.table.v1"

/**
 * A product's items: the Items register's name, code, price, tracking and
 * status columns, read only. A row opens the item.
 */
const PRODUCT_ITEM_COLUMNS = catalogItemColumns({ cost: false })
const PRODUCT_ITEM_COLUMNS_NO_DEVICES = catalogItemColumns({
  cost: false,
  devices: false,
})
  .filter((column) =>
    ["name", "sku", "price", "tracking", "status"].includes(column.id)
  )
  .map((column) => ({ ...column, filter: undefined, group: undefined }))

/**
 * A product (brand and model) as the shared side peek (`DatabasePeek`),
 * laid out like a customer's: the band (close, previous and next, the ⋯
 * menu), then its picture and name, the one-tap actions, its details, its
 * Items table and its editions. `nested` is an item opened from Items: its peek sits
 * over this one (`covered`) and closing it shows this page again. With
 * `presentation="page"` the same record fills the catalog page in place of
 * the register, laid out like the customer's full page (`RecordPage`):
 * details on the left, Items on the right, Back to `onBack`.
 */
export function CatalogProductSheet({
  productId,
  products,
  loading,
  onClose,
  canWrite,
  onOpenItem,
  onAddItem,
  onPrintLabels,
  sheetLayout,
  presentation = "drawer",
  onBack,
  nav,
  covered = false,
  nested,
}: {
  productId: string | undefined
  products: readonly ProductSummary[]
  loading: boolean
  onClose: () => void
  canWrite: boolean
  onOpenItem: (variantId: string) => void
  onAddItem: (productId: string) => void
  onPrintLabels: (productId: string) => void
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; the drawer closes instead. */
  onBack?: () => void
  /** Previous and next among the rows this product was opened from. */
  nav?: CatalogPeekNav
  /** An item opened from this product has its peek over this one. */
  covered?: boolean
  nested?: ReactNode
}) {
  const page = presentation === "page"
  const { open, viewId } = useRecordAddMode({ recordId: productId })
  const exit = useDatabasePeekExit(open && !page)
  const summary = viewId
    ? products.find((entry) => entry.id === viewId)
    : undefined
  const product = summary?.product

  function chip(action: ProductAction): ReactNode {
    if (!product) return null
    switch (action) {
      case "invoice": {
        // A product with one item to sell starts the invoice with it; with
        // several, the item's own page has the action.
        const sellable = (summary?.items ?? []).filter((item) => item.is_active)
        return product.is_active && sellable.length === 1 ? (
          <Link
            {...newInvoiceForItemLink(sellable[0].sku)}
            aria-label={`New invoice with ${product.name}`}
            className={ACTION_CHIP_CLASS}
          >
            <ActionChipLabel icon={Invoice01Icon} label="Invoice" />
          </Link>
        ) : null
      }
      case "add":
        return canWrite && product.is_active ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={`Add item to ${product.name}`}
            onClick={() => onAddItem(product.id)}
          >
            <ActionChipLabel icon={PackageAddIcon} label="Add item" />
          </Button>
        ) : null
      case "labels":
        return summary?.items.length ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Print labels"
            onClick={() => onPrintLabels(product.id)}
          >
            <ActionChipLabel icon={PrinterIcon} label="Labels" />
          </Button>
        ) : null
    }
  }

  function chips(rows: boolean) {
    return product ? (
      <RecordActionChips
        label="Product actions"
        actions={PRODUCT_ACTIONS}
        defaults={DEFAULT_PRODUCT_ACTIONS}
        storageKey="kawave.catalog.product-sheet-actions"
        words={ACTION_PICKER_WORDS}
        chip={chip}
        rows={rows}
      />
    ) : undefined
  }

  const description = product
    ? [
        productBrandName(product),
        product.category_name,
        product.is_active ? "" : "Archived",
      ]
        .filter(Boolean)
        .join(" · ") || undefined
    : undefined

  const menuItems = product ? (
    <DropdownMenuGroup>
      {summary?.items.length ? (
        <DropdownMenuItem onClick={() => onPrintLabels(product.id)}>
          <HugeiconsIcon icon={PrinterIcon} aria-hidden="true" />
          Print labels
        </DropdownMenuItem>
      ) : null}
      {canWrite && product.is_active ? (
        <DropdownMenuItem onClick={() => onAddItem(product.id)}>
          <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
          Add item
        </DropdownMenuItem>
      ) : null}
    </DropdownMenuGroup>
  ) : null

  const headerActions = product ? (
    <>
      {sheetLayout.showMenu ? (
        <SheetLayoutMenu
          layout={page ? "page" : "drawer"}
          onLayoutChange={sheetLayout.setLayout}
        />
      ) : null}
      <SheetMoreMenu label="More product actions">{menuItems}</SheetMoreMenu>
    </>
  ) : undefined

  const missing =
    viewId && loading ? (
      <LoadingBlock label="Loading product" />
    ) : viewId ? (
      <p role="alert" className="text-sm text-foreground/70">
        This product could not be found. It may have been removed.
      </p>
    ) : null

  if (page)
    return (
      <RecordPage
        label="Product"
        onBack={onBack ?? onClose}
        headerActions={headerActions}
        aside={
          summary ? (
            <ProductSections
              key={summary.id}
              summary={summary}

              canWrite={canWrite}
              onOpenItem={onOpenItem}
              onAddItem={onAddItem}
            />
          ) : undefined
        }
      >
        {summary && product ? (
          <>
            <RecordPageIdentity
              leading={
                <CatalogProductTile
                  product={product}
                  serialized={summary.serialized}
                  size="hero"
                />
              }
              title={<bdi dir="auto">{product.name}</bdi>}
              description={description}
            >
              {chips(true)}
            </RecordPageIdentity>
            <RecordPageDetails>
              <ProductProperties summary={summary} canWrite={canWrite} />
            </RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{missing}</div>
        )}
        {nested}
      </RecordPage>
    )

  return (
    <>
      {exit.shown && viewId ? (
        <DatabasePeek
          label={`${product?.name ?? "Product"}, product page`}
          noun="product"
          ids={nav?.ids}
          currentId={nav?.currentId ?? viewId}
          history={{ kind: "catalog_product", id: nav?.currentId ?? viewId }}
          onSwitch={nav?.onSwitch}
          onClose={onClose}
          closing={exit.closing}
          covered={covered}
          actions={
            product ? (
              <PeekMoreMenu
                label="More product actions"
                sheetLayout={sheetLayout}
              >
                {menuItems}
              </PeekMoreMenu>
            ) : null
          }
        >
          {summary ? (
            <ProductPeekPage
              key={summary.id}
              summary={summary}
              canWrite={canWrite}
              chips={chips(true)}
              sections={
                <ProductSections
                  summary={summary}
                  canWrite={canWrite}
                  onOpenItem={onOpenItem}
                  onAddItem={onAddItem}
                />
              }
            />
          ) : (
            missing
          )}
        </DatabasePeek>
      ) : null}
      {nested}
    </>
  )
}

/**
 * The product's page in the side peek, like a customer's: its picture and
 * large name (changed in place), the one-tap actions, its details, then
 * its items.
 */
function ProductPeekPage({
  summary,
  canWrite,
  chips,
  sections,
}: {
  summary: ProductSummary
  canWrite: boolean
  chips: ReactNode
  sections: ReactNode
}) {
  const product = summary.product
  const save = useProductSave(product.id)
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-4">
        <DatabasePageTitle
          leading={
            <CatalogProductTile
              product={product}
              serialized={summary.serialized}
              size="hero"
            />
          }
          value={product.name}
          label="Product name"
          placeholder="Product name"
          after={
            product.is_active ? null : <Badge variant="outline">Archived</Badge>
          }
          onSave={
            canWrite
              ? (value) => {
                  if (!value) throw new Error("Enter the product name.")
                  return save({ name: value })
                }
              : undefined
          }
        />
        {chips ? <div className="ps-6">{chips}</div> : null}
        <ProductProperties summary={summary} canWrite={canWrite} nameInTitle />
      </div>
      {sections}
    </div>
  )
}

/**
 * The product's Items table, always there, under its details, then its
 * editions when it has any.
 */
function ProductSections({
  summary,
  canWrite,
  onOpenItem,
  onAddItem,
}: {
  summary: ProductSummary
  canWrite: boolean
  onOpenItem: (variantId: string) => void
  onAddItem: (productId: string) => void
}) {
  const devicesOn = useShop().features.device_identity
  const product = summary.product
  // In the order they were added (the server's), so sizes read Small,
  // Medium, Large rather than A to Z.
  const items: CatalogItemRow[] = summary.items.map((variant) => ({
    ...variant,
    product,
  }))

  return (
    <RecordSections>
      <DatabaseInlineTable<CatalogItemRow>
        label={`${product.name} items`}
        title="Items"
        flush
        actions={
          canWrite && product.is_active ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Add item to ${product.name}`}
              onClick={() => onAddItem(product.id)}
            >
              <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
              New
            </Button>
          ) : null
        }
        storageKey={PRODUCT_ITEMS_TABLE_STORAGE_KEY}
        columns={
          devicesOn ? PRODUCT_ITEM_COLUMNS : PRODUCT_ITEM_COLUMNS_NO_DEVICES
        }
        rows={items}
        rowId={(row) => row.id}
        rowLabel={(row) => row.name}
        onOpen={(row) => onOpenItem(row.id)}
        empty="No items yet"
        sortInBrowser
        download={{ noun: ["item", "items"] }}
      />
      <ProductEditions summary={summary} canWrite={canWrite} />
    </RecordSections>
  )
}
