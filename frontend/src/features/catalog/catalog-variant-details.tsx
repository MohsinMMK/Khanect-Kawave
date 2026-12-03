import { useMemo, useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  BarCode01Icon,
  CookBookIcon,
  Copy01Icon,
  Image01Icon,
  Invoice01Icon,
  Layers01Icon,
  Money03Icon,
  Package01Icon,
  PackageAddIcon,
  PackageReceiveIcon,
  PencilEdit01Icon,
  PrinterIcon,
  SmartPhone01Icon,
  Store01Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { DatabasePeek } from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { RecordAddSheet } from "@/components/record-add-sheet"
import { RecordPhotoHero } from "@/components/record-photo-hero"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageTabs,
} from "@/components/record-page"
import { RecordRow, RecordSection } from "@/components/record-profile"
import {
  ActionChipLabel,
  RecordActionChips,
  PeekMoreMenu,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  useRecordAddMode,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  brandLogoUrl,
  deleteVariantImage,
  fetchVariantImages,
  fetchVariantSuppliers,
} from "@/lib/api"
import { formatShopPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { Product, Variant } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { newInvoiceForItemLink } from "@/features/invoices/invoice-links"
import { variantTitle } from "@/features/sales-documents/use-item-lookup"
import { type AddItemRequest, type SavedItem } from "./add-item-model"
import { useAddItem } from "./use-add-item"
import { copyCatalogText, shownVariantPhotos } from "./catalog-utils"
import { CatalogVariantRecipe } from "./catalog-variant-recipe"
import { CatalogVariantStock } from "./catalog-variant-stock"
import type { CatalogActionDefinition, CatalogPeekNav } from "./catalog-views"
import { ItemProperties } from "./catalog-properties"
import { VariantEditSheet } from "./variant-edit-sheet"
import { VariantImageGallery } from "./variant-image-gallery"

const NO_ADD_REQUEST: AddItemRequest = { key: 0 }

type ItemSection = "stock" | "recipe" | "suppliers"

type ItemAction =
  | "invoice"
  | "labels"
  | "add"
  | "pricing"
  | "receive"
  | "devices"
  | "copy"

/** The header's one-tap actions, in chip and + Action picker order. */
const ITEM_ACTIONS: readonly CatalogActionDefinition<ItemAction>[] = [
  {
    value: "invoice",
    label: "Invoice",
    description: "Start an invoice with this item on it",
    icon: Invoice01Icon,
  },
  {
    value: "labels",
    label: "Labels",
    description: "Print price and barcode labels",
    icon: PrinterIcon,
  },
  {
    value: "add",
    label: "Add item",
    description: "Add another color or size of this product",
    icon: PackageAddIcon,
  },
  {
    value: "pricing",
    label: "Pricing",
    description: "Set its selling and group prices",
    icon: Money03Icon,
  },
  {
    value: "receive",
    label: "Receive",
    description: "Receive stock in a purchase",
    icon: PackageReceiveIcon,
  },
  {
    value: "devices",
    label: "Devices",
    description: "See its devices by IMEI or serial number",
    icon: SmartPhone01Icon,
  },
  {
    value: "copy",
    label: "Copy code",
    description: "Copy the item code",
    icon: Copy01Icon,
  },
]

const DEFAULT_ITEM_ACTIONS: readonly ItemAction[] = ITEM_ACTIONS.map(
  (action) => action.value
)

const ACTIONS_STORAGE_KEY = "kawave.catalog.sheet-actions"

/** The viewer's Drawer or Full page choice for catalog items. */
export const ITEM_LAYOUT_STORAGE_KEY = "kawave.catalog.sheet-layout"

type ItemEditor = "variant" | "images"

function brandOf(product: Product | undefined): string {
  return product?.brand_name || product?.brand || ""
}

/**
 * Catalog item beside the register (`item=<id>`) as the shared side peek
 * (`DatabasePeek`), laid out like a customer's: the band (close, previous
 * and next, the ⋯ menu), then in one column the small photo with the
 * product's name and the item's name beside it (`RecordPhotoHero`, which
 * stands in for the page title), the one-tap actions (new invoice, labels,
 * add another item, pricing, receive stock, devices, copy code) with
 * + Action, the item's fields as the shared property list
 * (`ItemProperties`), and last the Stock and Suppliers tabs. Fields read as
 * text until pressed and save in place, each by the person's permissions;
 * the photos keep their editor, opened over the page. With `adding` and no
 * item yet, the add sheet holds the form; once saved the item's page
 * opens. With `presentation="page"` the item fills the catalog page in
 * place of the register, laid out like the customer's full page
 * (`RecordPage`): photo, actions and fields on the left, the tabs on the
 * right.
 */
export function CatalogItemSheet({
  itemId,
  variants,
  products,
  loading,
  onClose,
  adding = false,
  addRequest = NO_ADD_REQUEST,
  onAdded,
  onServiceAdded,
  onOpenModelFamily,
  canWrite,
  canViewSuppliers = canWrite,
  canReceiveStock = canWrite,
  canSetCost = false,
  onManagePricing,
  onAddVariant,
  onPrintLabels,
  sheetLayout,
  presentation = "drawer",
  onBack,
  nav,
}: {
  itemId: string | undefined
  variants: readonly Variant[]
  products: readonly Product[]
  /** The catalog is still loading, so a linked item may yet appear. */
  loading: boolean
  onClose: () => void
  /** Open on the add form while no item is shown. */
  adding?: boolean
  addRequest?: AddItemRequest
  /** An item was saved from the add form: show its profile. */
  onAdded?: (saved: SavedItem) => void
  /** A service was saved from the add form: show its record sheet. */
  onServiceAdded?: (serviceId: string) => void
  onOpenModelFamily?: () => void
  /** Catalog edits: the per-person catalog permission. */
  canWrite: boolean
  /** Supplier purchase history: owner and accountant roles. */
  canViewSuppliers?: boolean
  /** Receive stock link: the per-person purchase permission. */
  canReceiveStock?: boolean
  /** The item's reference cost: set and changed by the owner only. */
  canSetCost?: boolean
  onManagePricing: (variantId: string) => void
  onAddVariant: (productId: string) => void
  onPrintLabels: (productId: string, variantId: string) => void
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; the drawer closes instead. */
  onBack?: () => void
  /** Previous and next among the rows this item was opened from. */
  nav?: CatalogPeekNav
}) {
  // A closing sheet keeps what it showed until it has slid away, so the add
  // form or profile never turns into something else on its way out.
  const record = useRecordAddMode({ recordId: itemId, adding })
  const { open, addMode, viewId } = record
  const add = useAddItem({
    active: addMode,
    request: addRequest,
    onOpenModelFamily,
    onSaved: onAdded,
    onServiceSaved: onServiceAdded,
    onDone: onClose,
    canSetCost,
  })
  const page = presentation === "page" && !addMode
  const exit = useDatabasePeekExit(open && !page && !addMode)
  const variant = viewId
    ? variants.find((entry) => entry.id === viewId)
    : undefined
  const product = variant
    ? products.find((entry) => entry.id === variant.product_id)
    : undefined
  const images = useQuery({
    queryKey: keys.variantImages(variant?.id ?? ""),
    queryFn: () => fetchVariantImages(variant?.id ?? ""),
    enabled: open && Boolean(variant),
  })
  const [editor, setEditor] = useState<ItemEditor | null>(null)
  const client = useQueryClient()
  const businessAction = useBusinessAction()

  if (record.showAdd)
    return (
      <RecordAddSheet
        {...add.sheet}
        open={addMode}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        onCloseComplete={() => {
          record.addClosed()
          add.reset()
        }}
      >
        {add.body}
      </RecordAddSheet>
    )

  const brand = brandOf(product)
  const chips = variant ? (
    <ItemActionChips
      variant={variant}
      product={product}
      canWrite={canWrite}
      canReceiveStock={canReceiveStock}
      onManagePricing={onManagePricing}
      onAddVariant={onAddVariant}
      onPrintLabels={onPrintLabels}
    />
  ) : null

  const menuItems = variant ? (
    <>
      <DropdownMenuGroup>
        <DropdownMenuItem onClick={() => void copyCatalogText(variant.sku)}>
          <HugeiconsIcon icon={Copy01Icon} aria-hidden="true" />
          Copy item code
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!variant.barcode}
          onClick={() =>
            variant.barcode && void copyCatalogText(variant.barcode)
          }
        >
          <HugeiconsIcon icon={BarCode01Icon} aria-hidden="true" />
          Copy barcode
        </DropdownMenuItem>
        {product ? (
          <DropdownMenuItem
            onClick={() => onPrintLabels(product.id, variant.id)}
          >
            <HugeiconsIcon icon={PrinterIcon} aria-hidden="true" />
            Print labels
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuGroup>
      {canWrite ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => setEditor("variant")}>
              <HugeiconsIcon icon={PencilEdit01Icon} aria-hidden="true" />
              Edit item
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setEditor("images")}>
              <HugeiconsIcon icon={Image01Icon} aria-hidden="true" />
              Manage photos
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onManagePricing(variant.id)}>
              <HugeiconsIcon icon={Tag01Icon} aria-hidden="true" />
              Manage pricing
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </>
      ) : null}
    </>
  ) : null

  const headerActions = variant ? (
    <>
      {sheetLayout.showMenu ? (
        <SheetLayoutMenu
          layout={page ? "page" : "drawer"}
          onLayoutChange={sheetLayout.setLayout}
        />
      ) : null}
      <SheetMoreMenu label="More item actions">{menuItems}</SheetMoreMenu>
    </>
  ) : undefined

  const missing =
    viewId && loading ? (
      <p role="status" className="text-sm text-foreground/70">
        Loading item…
      </p>
    ) : viewId ? (
      <p role="alert" className="text-sm text-foreground/70">
        This item could not be found. It may have been removed.
      </p>
    ) : null

  const hero = variant ? (
    <RecordPhotoHero
      photos={shownVariantPhotos(variant.id, images.data)}
      status={images.isPending ? "pending" : images.isError ? "error" : "ready"}
      onRetry={() => void images.refetch()}
      alt={`${[brand, product?.name ?? "product"].filter(Boolean).join(" ")} — ${variant.name}`}
      brand={
        brand
          ? {
              name: brand,
              logoUrl:
                product?.brand_id && product.brand_has_logo
                  ? brandLogoUrl(product.brand_id)
                  : undefined,
            }
          : undefined
      }
      title={product?.name ?? variant.name}
      subtitle={
        product && product.name !== variant.name ? variant.name : undefined
      }
      fallbackIcon={
        variant.tracking_mode === "serialized"
          ? SmartPhone01Icon
          : Package01Icon
      }
      onManagePhotos={canWrite ? () => setEditor("images") : undefined}
      onRemovePhoto={
        canWrite
          ? (photo) =>
              void businessAction(() =>
                deleteVariantImage(variant.id, photo.id)
              )
                .catch((error: unknown) => toast.error(errorMessage(error)))
                .finally(() =>
                  client.invalidateQueries({
                    queryKey: keys.variantImages(variant.id),
                  })
                )
          : undefined
      }
    />
  ) : null

  const properties = variant ? (
    <ItemProperties
      variant={variant}
      product={product}
      canWrite={canWrite}
      canSetCost={canSetCost}
    />
  ) : null

  function sections(layout: "sheet" | "page") {
    return variant ? (
      <SheetBody
        key={variant.id}
        variant={variant}
        variants={variants}
        products={products}
        product={product}
        open={open}
        layout={layout}
        canWrite={canWrite}
        canViewSuppliers={canViewSuppliers}
        editor={editor}
        onEditorChange={setEditor}
      />
    ) : null
  }

  if (page)
    return (
      <RecordPage
        label="Item"
        onBack={onBack ?? onClose}
        headerActions={headerActions}
        aside={sections("page") ?? undefined}
      >
        {variant ? (
          // The photo card names the item, so no name band repeats it above
          // (owner decision N8); the page heading stays for screen readers.
          <>
            <h1 className="sr-only">
              <bdi dir="auto">{variant.name}</bdi>
            </h1>
            <RecordPageDetails>
              {hero}
              {chips}
              {properties}
            </RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{missing}</div>
        )}
      </RecordPage>
    )

  if (!exit.shown || !viewId) return null
  return (
    <DatabasePeek
      label={`${variant?.name ?? "Item"}, item page`}
      noun="item"
      ids={nav?.ids}
      currentId={nav?.currentId ?? viewId}
      history={{ kind: "catalog_item", id: nav?.currentId ?? viewId }}
      onSwitch={nav?.onSwitch}
      onClose={onClose}
      closing={exit.closing}
      actions={
        variant ? (
          <PeekMoreMenu label="More item actions" sheetLayout={sheetLayout}>
            {menuItems}
          </PeekMoreMenu>
        ) : null
      }
    >
      {variant ? (
        // The photo card names the item, so no title repeats it (owner
        // decision N8).
        <div className="flex min-w-0 flex-col gap-6">
          <div className="flex flex-col gap-4">
            <div className="ps-6">{hero}</div>
            <div className="ps-6">{chips}</div>
            {properties}
          </div>
          {sections("sheet")}
        </div>
      ) : (
        missing
      )}
    </DatabasePeek>
  )
}

/**
 * The row under the photo card: one-tap actions as chips, with + Action to
 * choose which show. An action this item or person cannot take leaves its
 * chip out.
 */
function ItemActionChips({
  variant,
  product,
  canWrite,
  canReceiveStock,
  onManagePricing,
  onAddVariant,
  onPrintLabels,
}: {
  variant: Variant
  product: Product | undefined
  canWrite: boolean
  canReceiveStock: boolean
  onManagePricing: (variantId: string) => void
  onAddVariant: (productId: string) => void
  onPrintLabels: (productId: string, variantId: string) => void
}) {
  function chip(action: ItemAction): ReactNode {
    switch (action) {
      case "invoice":
        return variant.is_active ? (
          <Link
            {...newInvoiceForItemLink(variant.sku)}
            aria-label={`New invoice with ${variant.name}`}
            className={ACTION_CHIP_CLASS}
          >
            <ActionChipLabel icon={Invoice01Icon} label="Invoice" />
          </Link>
        ) : null
      case "labels":
        return product ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Print labels"
            onClick={() => onPrintLabels(product.id, variant.id)}
          >
            <ActionChipLabel icon={PrinterIcon} label="Labels" />
          </Button>
        ) : null
      case "add":
        return canWrite && product ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={`Add another item to ${product.name}`}
            onClick={() => onAddVariant(product.id)}
          >
            <ActionChipLabel icon={PackageAddIcon} label="Add item" />
          </Button>
        ) : null
      case "pricing":
        return canWrite ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Manage pricing"
            onClick={() => onManagePricing(variant.id)}
          >
            <ActionChipLabel icon={Money03Icon} label="Pricing" />
          </Button>
        ) : null
      case "receive":
        return canReceiveStock && variant.is_active ? (
          <Link
            to="/purchases"
            search={{ create: true, variant: variant.id }}
            aria-label="Receive stock"
            className={ACTION_CHIP_CLASS}
          >
            <ActionChipLabel icon={PackageReceiveIcon} label="Receive" />
          </Link>
        ) : null
      case "devices":
        return variant.tracking_mode === "serialized" ? (
          <Link
            to="/devices"
            search={{ item: variant.id }}
            aria-label="Browse devices"
            className={ACTION_CHIP_CLASS}
          >
            <ActionChipLabel icon={SmartPhone01Icon} label="Devices" />
          </Link>
        ) : null
      case "copy":
        return (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Copy item code"
            onClick={() => void copyCatalogText(variant.sku)}
          >
            <ActionChipLabel icon={Copy01Icon} label="Copy code" />
          </Button>
        )
    }
  }

  return (
    <RecordActionChips
      label="Item actions"
      actions={ITEM_ACTIONS}
      defaults={DEFAULT_ITEM_ACTIONS}
      storageKey={ACTIONS_STORAGE_KEY}
      words={ACTION_PICKER_WORDS}
      chip={chip}
      rows
    />
  )
}

function SheetBody({
  variant,
  variants,
  products,
  open,
  layout,
  canWrite,
  canViewSuppliers,
  editor,
  onEditorChange,
}: {
  variant: Variant
  variants: readonly Variant[]
  products: readonly Product[]
  product: Product | undefined
  open: boolean
  layout: "sheet" | "page"
  canWrite: boolean
  canViewSuppliers: boolean
  editor: ItemEditor | null
  onEditorChange: (editor: ItemEditor | null) => void
}) {
  const fullPage = layout === "page"
  const content = fullPage ? "mt-0" : "mt-2"
  const madeToOrder = variant.stock_mode === "made_to_order"
  // A made-to-order item holds no stock, so its recipe opens first.
  const [section, setSection] = useState<ItemSection>(
    madeToOrder ? "recipe" : "stock"
  )
  const productNames = useMemo(
    () => new Map(products.map((entry) => [entry.id, entry.name])),
    [products]
  )
  const itemTitle = useMemo(
    () => (entry: Variant) => variantTitle(entry, productNames),
    [productNames]
  )

  const list = (
    <TabsList variant="scroll" aria-label="Item sections">
      {madeToOrder ? (
        <TabsTrigger value="recipe">
          <HugeiconsIcon icon={CookBookIcon} aria-hidden="true" />
          Recipe
        </TabsTrigger>
      ) : null}
      <TabsTrigger value="stock">
        <HugeiconsIcon icon={Layers01Icon} aria-hidden="true" />
        Stock
      </TabsTrigger>
      {canViewSuppliers ? (
        <TabsTrigger value="suppliers">
          <HugeiconsIcon icon={Store01Icon} aria-hidden="true" />
          Suppliers
        </TabsTrigger>
      ) : null}
    </TabsList>
  )

  const tabs = (
    <Tabs
      value={section}
      onValueChange={(value) => setSection(value as ItemSection)}
      className="min-w-0"
    >
      <RecordPageTabs layout={layout} list={list}>
        <TabsContent value="stock" className={content}>
          {variant.tracking_mode === "quantity" ? (
            <CatalogVariantStock variantId={variant.id} enabled={open} />
          ) : (
            <div className="flex min-w-0 flex-col items-start gap-3 py-2 text-sm">
              <p className="text-foreground/70">
                Each device of this item is kept by its{" "}
                {variant.required_identifier_kind === "serial"
                  ? "serial number"
                  : "IMEI or serial number"}
                .
              </p>
              <Link
                to="/devices"
                search={{ item: variant.id }}
                className={ACTION_CHIP_CLASS}
              >
                <ActionChipLabel icon={SmartPhone01Icon} label="View devices" />
              </Link>
            </div>
          )}
        </TabsContent>
        {madeToOrder ? (
          // Kept mounted so unsaved recipe rows survive a look at another tab.
          <TabsContent value="recipe" className={content} keepMounted>
            <CatalogVariantRecipe
              variant={variant}
              variants={variants}
              itemTitle={itemTitle}
              canWrite={canWrite}
              enabled={open}
            />
          </TabsContent>
        ) : null}
        {canViewSuppliers ? (
          <TabsContent value="suppliers" className={content}>
            <ItemSuppliers variantId={variant.id} enabled={open} />
          </TabsContent>
        ) : null}
      </RecordPageTabs>
    </Tabs>
  )

  return (
    <>
      {tabs}
      {/* Editors open over the profile, so closing one comes back here. */}
      {canWrite && editor === "variant" ? (
        <VariantEditSheet
          key={variant.id}
          variant={variant}
          onClose={() => onEditorChange(null)}
        />
      ) : null}
      {canWrite && editor === "images" ? (
        <FormSheet
          motion="layered"
          open
          onOpenChange={(next) => {
            if (!next) onEditorChange(null)
          }}
          title="Item photos"
          size="lg"
          mobileClosePlacement="header"
          footer={(requestClose) => (
            <Button variant="outline" onClick={requestClose}>
              Back to profile
            </Button>
          )}
        >
          <VariantImageGallery
            key={variant.id}
            variantId={variant.id}
            canWrite
          />
        </FormSheet>
      ) : null}
    </>
  )
}

function ItemSuppliers({
  variantId,
  enabled,
}: {
  variantId: string
  enabled: boolean
}) {
  const suppliers = useQuery({
    queryKey: keys.variantSuppliers(variantId),
    queryFn: () => fetchVariantSuppliers(variantId),
    enabled,
  })
  if (suppliers.isPending)
    return (
      <p role="status" className="py-2 text-sm text-foreground/70">
        Loading suppliers…
      </p>
    )
  if (suppliers.isError)
    return (
      <div className="flex items-center gap-2 py-2 text-sm">
        <p role="alert">Could not load suppliers.</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void suppliers.refetch()}
        >
          Try again
        </Button>
      </div>
    )
  if (!suppliers.data.length)
    return (
      <p className="py-2 text-sm text-foreground/70">
        No supplier purchases for this item code yet.
      </p>
    )
  return (
    <RecordSection title="Bought from">
      {suppliers.data.map((supplier) => (
        <RecordRow
          key={supplier.supplier_id}
          label={`${supplier.receipt_count} ${
            supplier.receipt_count === 1 ? "purchase" : "purchases"
          }`}
        >
          <span className="flex min-w-0 flex-col">
            <Link
              to="/suppliers"
              search={{ supplier: supplier.supplier_id }}
              className={buttonVariants({
                variant: "link",
                size: "text-link",
                className: "justify-start",
              })}
            >
              <bdi>{supplier.supplier_name}</bdi>
            </Link>
            <span className="text-xs text-foreground/70">
              Last received {formatShopPostedOn(supplier.last_received_at)}
            </span>
          </span>
        </RecordRow>
      ))}
    </RecordSection>
  )
}
