import { useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Add01Icon,
  CheckmarkCircle02Icon,
  Folder01Icon,
  InformationCircleIcon,
  Layers01Icon,
  Note01Icon,
  PencilEdit02Icon,
  PrinterIcon,
  Tag01Icon,
  TextIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { FormSheet } from "@/components/form-sheet"
import { InlineField } from "@/components/inline-field"
import { MoneyText } from "@/components/money-text"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  RecordPageTabs,
} from "@/components/record-page"
import {
  NotAdded,
  RecordRow,
  RecordSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { RecordsTable } from "@/components/records-table"
import { StatusDot } from "@/components/register-cells"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { fetchCatalogCategories, updateProduct } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"
import type { Product, Variant } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { CatalogProductTile } from "./catalog-registers"
import {
  catalogCollator,
  productBrandName,
  type ProductSummary,
} from "./catalog-register-model"
import { CatalogItemTile } from "./catalog-variant-details"
import { ProductEditSheet } from "./product-edit-sheet"

type ProductSection = "items" | "details"

type ProductAction = "add" | "labels" | "edit" | "status"

const PRODUCT_ACTIONS: readonly RegisterViewDefinition<ProductAction>[] = [
  {
    value: "add",
    label: "Add item",
    description: "Add another color or size of this product",
    icon: Add01Icon,
  },
  {
    value: "labels",
    label: "Labels",
    description: "Print price and barcode labels",
    icon: PrinterIcon,
  },
  {
    value: "edit",
    label: "Edit",
    description: "Edit the brand, category and specifications",
    icon: PencilEdit02Icon,
  },
  {
    value: "status",
    label: "Status",
    description: "Archive or restore the product",
    icon: CheckmarkCircle02Icon,
  },
]

const DEFAULT_PRODUCT_ACTIONS: readonly ProductAction[] = PRODUCT_ACTIONS.map(
  (action) => action.value
)

/** The viewer's Drawer or Full page choice for products. */
export const PRODUCT_LAYOUT_STORAGE_KEY = "kawave.catalog.product-sheet-layout"

/**
 * A product (brand and model) as a record sheet: its items to open, then
 * its details. `nested` renders an item profile opened from Items over
 * this sheet; `layered` sets this sheet over a brand profile. With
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
  onChangeStatus,
  sheetLayout,
  presentation = "drawer",
  onBack,
  layered = false,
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
  onChangeStatus: (product: Product) => void
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; the drawer closes instead. */
  onBack?: () => void
  layered?: boolean
  nested?: ReactNode
}) {
  const client = useQueryClient()
  const page = presentation === "page"
  const open = Boolean(productId)
  const [shownId, setShownId] = useState(productId)
  if (productId && productId !== shownId) setShownId(productId)
  const viewId = productId ?? shownId
  const summary = viewId
    ? products.find((entry) => entry.id === viewId)
    : undefined
  const product = summary?.product
  const [editing, setEditing] = useState(false)
  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
    enabled: open && canWrite,
  })

  function chip(action: ProductAction): ReactNode {
    if (!product) return null
    switch (action) {
      case "add":
        return canWrite && product.is_active ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={`Add item to ${product.name}`}
            onClick={() => onAddItem(product.id)}
          >
            <ActionChipLabel icon={Add01Icon} label="Add item" />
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
      case "edit":
        return canWrite ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={`Edit ${product.name} product`}
            onClick={() => setEditing(true)}
          >
            <ActionChipLabel icon={PencilEdit02Icon} label="Edit" />
          </Button>
        ) : null
      case "status":
        return canWrite ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={
              product.is_active ? "Archive product" : "Restore product"
            }
            onClick={() => onChangeStatus(product)}
          >
            <ActionChipLabel
              icon={CheckmarkCircle02Icon}
              label={product.is_active ? "Archive" : "Restore"}
            />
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

  const headerActions = product ? (
    <>
      {sheetLayout.showMenu ? (
        <SheetLayoutMenu
          layout={page ? "page" : "drawer"}
          onLayoutChange={sheetLayout.setLayout}
        />
      ) : null}
      <SheetMoreMenu label="More product actions">
        <DropdownMenuGroup>
          {summary?.items.length ? (
            <DropdownMenuItem onClick={() => onPrintLabels(product.id)}>
              Print labels
            </DropdownMenuItem>
          ) : null}
          {canWrite && product.is_active ? (
            <DropdownMenuItem onClick={() => onAddItem(product.id)}>
              Add item
            </DropdownMenuItem>
          ) : null}
          {canWrite ? (
            <DropdownMenuItem onClick={() => setEditing(true)}>
              Edit product information
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>
        {canWrite ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => onChangeStatus(product)}>
                {product.is_active ? "Archive product" : "Restore product"}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        ) : null}
      </SheetMoreMenu>
    </>
  ) : undefined

  const missing =
    viewId && loading ? (
      <p role="status" className="text-sm text-foreground/70">
        Loading product…
      </p>
    ) : viewId ? (
      <p role="alert" className="text-sm text-foreground/70">
        This product could not be found. It may have been removed.
      </p>
    ) : null

  const editor =
    canWrite && editing && product ? (
      <ProductEditSheet
        key={product.id}
        product={product}
        canWrite
        categoryOptions={(categories.data ?? []).map((category) => ({
          value: category.id,
          label: category.name,
        }))}
        onOpenChange={(next) => {
          if (!next) setEditing(false)
        }}
        onUpdated={async () => {
          await client.invalidateQueries({ queryKey: keys.products })
        }}
      />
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
              layout="page"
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
              <ProductDetails summary={summary} canWrite={canWrite} />
            </RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{missing}</div>
        )}
        {editor}
        {nested}
      </RecordPage>
    )

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      onCloseComplete={() => setEditing(false)}
      motion={layered ? "layered" : "default"}
      title={product?.name ?? "Product"}
      headerLayout="record"
      titleLeading={
        summary ? (
          <CatalogProductTile
            product={summary.product}
            serialized={summary.serialized}
            size="default"
          />
        ) : undefined
      }
      description={description}
      headerRow={chips(false)}
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      headerActions={headerActions ?? null}
      footer={null}
    >
      {summary ? (
        <ProductSections
          key={summary.id}
          summary={summary}
          layout="sheet"
          canWrite={canWrite}
          onOpenItem={onOpenItem}
          onAddItem={onAddItem}
        />
      ) : (
        missing
      )}
      {editor}
      {nested}
    </FormSheet>
  )
}

/** The product's name, brand, category, status and specifications. */
function ProductDetails({
  summary,
  canWrite,
}: {
  summary: ProductSummary
  canWrite: boolean
}) {
  const client = useQueryClient()
  const businessAction = useBusinessAction()
  const product = summary.product
  return (
    <RecordSections>
      <RecordSection title="Product">
        <InlineField
          icon={TextIcon}
          label="Name"
          value={product.name}
          addLabel="Add name"
          editor={{ kind: "text", maxLength: 200 }}
          canEdit={canWrite}
          validate={(value) =>
            value.trim() ? undefined : "Enter the product name."
          }
          onSave={async (value) => {
            await businessAction(() =>
              updateProduct(product.id, { name: value.trim() })
            )
            await client.invalidateQueries({ queryKey: keys.products })
          }}
        />
        <RecordRow icon={Tag01Icon} label="Brand">
          {productBrandName(product) || <NotAdded>Needs brand</NotAdded>}
        </RecordRow>
        <RecordRow icon={Folder01Icon} label="Category">
          {product.category_name || <NotAdded>Not set</NotAdded>}
        </RecordRow>
        <RecordRow icon={Layers01Icon} label="Items">
          {summary.items.length.toLocaleString("en")}
        </RecordRow>
        <RecordRow icon={CheckmarkCircle02Icon} label="Status">
          <StatusDot tone={product.is_active ? "success" : "muted"}>
            {product.is_active ? "Active" : "Archived"}
          </StatusDot>
        </RecordRow>
      </RecordSection>
      <RecordSection title="Specifications">
        {product.attributes.length ? (
          product.attributes.map((attribute) => (
            <RecordRow
              key={attribute.name}
              icon={InformationCircleIcon}
              label={attribute.name}
            >
              {attribute.value}
            </RecordRow>
          ))
        ) : (
          <RecordRow icon={InformationCircleIcon} label="Details">
            <NotAdded>No specifications recorded.</NotAdded>
          </RecordRow>
        )}
        {product.notes ? (
          <RecordRow icon={Note01Icon} label="Notes">
            {product.notes}
          </RecordRow>
        ) : null}
      </RecordSection>
    </RecordSections>
  )
}

/**
 * The product's section tabs. The sheet has Items and Details; the full
 * page keeps details in its left column, so only Items is left.
 */
function ProductSections({
  summary,
  layout,
  canWrite,
  onOpenItem,
  onAddItem,
}: {
  summary: ProductSummary
  layout: "sheet" | "page"
  canWrite: boolean
  onOpenItem: (variantId: string) => void
  onAddItem: (productId: string) => void
}) {
  const fullPage = layout === "page"
  const product = summary.product
  const [section, setSection] = useState<ProductSection>("items")
  const items = [...summary.items].sort((left, right) =>
    catalogCollator.compare(left.name, right.name)
  )

  const itemsTable = (
    <RecordsTable<Variant>
      density="register"
      dividers
      caption={`${product.name} items`}
      rows={items}
      emptyTitle="No items yet"
      emptyDescription=""
      emptyAction={
        canWrite && product.is_active ? (
          <Button type="button" onClick={() => onAddItem(product.id)}>
            Add item
          </Button>
        ) : undefined
      }
      onRowClick={(row) => onOpenItem(row.id)}
      columns={[
        {
          id: "name",
          header: "Item",
          cell: (row) => (
            <span className="flex min-w-0 items-center gap-2">
              <CatalogItemTile variant={row} product={product} />
              <Button
                type="button"
                variant="link"
                size="text-link"
                className="max-w-full min-w-0 shrink whitespace-nowrap"
                aria-label={`Show ${row.name}`}
                onClick={(event) => {
                  event.stopPropagation()
                  onOpenItem(row.id)
                }}
              >
                <bdi className="min-w-0 truncate">{row.name}</bdi>
              </Button>
            </span>
          ),
        },
        {
          id: "sku",
          header: "Item code",
          hideOnMobile: true,
          cell: (row) => <bdi dir="ltr">{row.sku}</bdi>,
        },
        {
          id: "price",
          header: "Price",
          numeric: true,
          cell: (row) =>
            row.base_selling_price ? (
              <MoneyText value={row.base_selling_price} />
            ) : (
              <span className="text-foreground/70">Manual</span>
            ),
        },
        {
          id: "tracking",
          header: "Tracking",
          hideOnMobile: true,
          cell: (row) => staffLabel(row.tracking_mode),
        },
        {
          id: "status",
          header: "Status",
          kind: "status",
          hideOnMobile: true,
          cell: (row) => (
            <StatusDot tone={row.is_active ? "success" : "muted"}>
              {row.is_active ? "Active" : "Archived"}
            </StatusDot>
          ),
        },
      ]}
    />
  )

  const list = (
    <TabsList variant="bar" aria-label="Product sections">
      <TabsTrigger value="items">
        <HugeiconsIcon icon={Layers01Icon} aria-hidden="true" />
        Items
      </TabsTrigger>
      {fullPage ? null : (
        <TabsTrigger value="details">
          <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
          Details
        </TabsTrigger>
      )}
    </TabsList>
  )

  return (
    <Tabs
      value={fullPage ? "items" : section}
      onValueChange={(value) => setSection(value as ProductSection)}
      className="min-w-0"
    >
      <RecordPageTabs layout={layout} list={list}>
        <TabsContent value="items" className={fullPage ? "mt-0" : "mt-2"}>
          {itemsTable}
        </TabsContent>
        {fullPage ? null : (
          <TabsContent value="details" className="mt-2">
            <ProductDetails summary={summary} canWrite={canWrite} />
          </TabsContent>
        )}
      </RecordPageTabs>
    </Tabs>
  )
}
