import {
  useId,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Add01Icon,
  Award01Icon,
  BarCode01Icon,
  BarCode02Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Copy01Icon,
  DeliveryBox01Icon,
  FingerPrintIcon,
  Folder01Icon,
  Image01Icon,
  InformationCircleIcon,
  Layers01Icon,
  Money03Icon,
  Note01Icon,
  Package01Icon,
  PackageReceiveIcon,
  PencilEdit02Icon,
  PrinterIcon,
  RulerIcon,
  SmartPhone01Icon,
  Store01Icon,
  Tag01Icon,
  TextIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { IconTile } from "@/components/icon-tile"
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
  ACTION_CHIP_CLASS,
  ACTION_PICKER_WORDS,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { StatusDot } from "@/components/register-cells"
import type { RegisterViewDefinition } from "@/components/register-view-tabs"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  brandLogoUrl,
  fetchCatalogCategories,
  fetchVariantImages,
  fetchVariantSuppliers,
  updateVariant,
  variantImageUrl,
} from "@/lib/api"
import { formatQatarPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"
import type { Product, Variant, VariantImage } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

import { type AddItemRequest, type SavedItem } from "./add-item-model"
import { useAddItem } from "./use-add-item"
import { copyCatalogText, variantWrite } from "./catalog-utils"
import { CatalogVariantStock } from "./catalog-variant-stock"
import { ProductEditSheet } from "./product-edit-sheet"
import { VariantEditSheet } from "./variant-edit-sheet"
import { VariantImageGallery } from "./variant-image-gallery"

const NO_ADD_REQUEST: AddItemRequest = { key: 0 }

type ItemSection = "details" | "photos" | "stock" | "suppliers"

type ItemAction = "labels" | "add" | "pricing" | "receive" | "devices" | "copy"

/** The header's one-tap actions, in chip and + Action picker order. */
const ITEM_ACTIONS: readonly RegisterViewDefinition<ItemAction>[] = [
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
    icon: Add01Icon,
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

type ItemEditor = "product" | "variant" | "images"

function brandOf(product: Product | undefined): string {
  return product?.brand_name || product?.brand || ""
}

/**
 * The picture beside a catalog item's name, in registers and the sheet
 * header: the brand logo when it has one, else the kind's icon.
 */
export function CatalogItemTile({
  variant,
  product,
  photoUrl,
  size = "sm",
}: {
  variant: Variant
  product: Product | undefined
  /** The item's own photo, when the sheet has loaded it. */
  photoUrl?: string
  size?: "sm" | "default" | "hero"
}) {
  return (
    <IconTile size={size}>
      {photoUrl ? (
        <img src={photoUrl} alt="" className="size-full object-contain" />
      ) : product?.brand_id && product.brand_has_logo ? (
        <img
          src={brandLogoUrl(product.brand_id)}
          alt=""
          className="size-full object-contain p-1"
        />
      ) : (
        <HugeiconsIcon
          icon={
            variant.tracking_mode === "serialized"
              ? SmartPhone01Icon
              : Package01Icon
          }
          aria-hidden="true"
        />
      )}
    </IconTile>
  )
}

/**
 * Catalog item profile beside the register (`item=<id>`), shaped like the
 * customer sheet: its picture and name in the header, one-tap actions
 * (labels, add another item, pricing, receive stock, devices, copy code)
 * with + Action, Drawer or Full page and a More menu, then Details, Photos,
 * Stock and Suppliers tabs. The name, item code and barcode are edited in
 * place; the rest of the item and its product keep their editors, opened
 * over the profile. With `adding` and no item yet, the same sheet holds the
 * add form; once saved it becomes that item's profile without closing.
 * With `presentation="page"` the item fills the catalog page in place of
 * the register, laid out like the customer's full page (`RecordPage`):
 * details on the left, Photos, Stock and Suppliers on the right.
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
  onOpenModelFamily,
  canWrite,
  canViewSuppliers = canWrite,
  canReceiveStock = canWrite,
  onManagePricing,
  onAddVariant,
  onPrintLabels,
  onChangeStatus,
  sheetLayout,
  presentation = "drawer",
  onBack,
  layered = false,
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
  onOpenModelFamily?: () => void
  /** Catalog edits: the per-person catalog permission. */
  canWrite: boolean
  /** Supplier purchase history: owner and accountant roles. */
  canViewSuppliers?: boolean
  /** Receive stock link: the per-person purchase permission. */
  canReceiveStock?: boolean
  onManagePricing: (variantId: string) => void
  onAddVariant: (productId: string) => void
  onPrintLabels: (productId: string, variantId: string) => void
  onChangeStatus: (variant: Variant) => void
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; the drawer closes instead. */
  onBack?: () => void
  /** Opened over another record sheet (a product or brand profile). */
  layered?: boolean
}) {
  const addMode = adding && !itemId
  const add = useAddItem({
    active: addMode,
    request: addRequest,
    onOpenModelFamily,
    onSaved: onAdded,
    onDone: onClose,
  })
  const open = Boolean(itemId) || adding
  // A closing sheet keeps what it showed until it has slid away, so the add
  // form or profile never turns into something else on its way out.
  const [shownId, setShownId] = useState(itemId)
  if (itemId && itemId !== shownId) setShownId(itemId)
  const [addShown, setAddShown] = useState(addMode)
  if (addMode && !addShown) setAddShown(true)
  if (itemId && addShown) setAddShown(false)
  const viewId = itemId ?? shownId
  const page = presentation === "page" && !addMode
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
  const visibleImages = (images.data ?? [])
    .filter((image) => image.is_active)
    .sort(
      (a, b) =>
        Number(b.is_primary) - Number(a.is_primary) || a.position - b.position
    )
  const [editor, setEditor] = useState<ItemEditor | null>(null)

  if (addMode || (addShown && !open))
    return (
      <FormSheet
        {...add.sheet}
        open={addMode}
        onOpenChange={(next) => {
          if (!next) onClose()
        }}
        onCloseComplete={() => {
          setAddShown(false)
          add.reset()
        }}
        size="profile"
        contentSizing="fill"
        mobileDrawerSize="tall"
        mobileClosePlacement="header"
        footerDensity="band"
      >
        {add.body}
      </FormSheet>
    )

  const brand = brandOf(product)
  const primaryImage = visibleImages[0]
  const photoUrl =
    variant && primaryImage
      ? variantImageUrl(variant.id, primaryImage.id)
      : undefined
  const description = variant
    ? [brand, product?.name, variant.is_active ? "" : "Archived"]
        .filter(Boolean)
        .join(" · ") || undefined
    : undefined

  function chips(rows: boolean) {
    return variant ? (
      <ItemActionChips
        variant={variant}
        product={product}
        canWrite={canWrite}
        canReceiveStock={canReceiveStock}
        onManagePricing={onManagePricing}
        onAddVariant={onAddVariant}
        onPrintLabels={onPrintLabels}
        rows={rows}
      />
    ) : undefined
  }

  const headerActions = variant ? (
    <>
      {sheetLayout.showMenu ? (
        <SheetLayoutMenu
          layout={page ? "page" : "drawer"}
          onLayoutChange={sheetLayout.setLayout}
        />
      ) : null}
      <SheetMoreMenu label="More item actions">
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => void copyCatalogText(variant.sku)}>
            Copy item code
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!variant.barcode}
            onClick={() =>
              variant.barcode && void copyCatalogText(variant.barcode)
            }
          >
            Copy barcode
          </DropdownMenuItem>
          {product ? (
            <DropdownMenuItem
              onClick={() => onPrintLabels(product.id, variant.id)}
            >
              Print labels
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>
        {canWrite ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => setEditor("variant")}>
                Edit item & IMEI or serial rule
              </DropdownMenuItem>
              {product ? (
                <DropdownMenuItem onClick={() => setEditor("product")}>
                  Edit product information
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onClick={() => setEditor("images")}>
                Manage photos
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onManagePricing(variant.id)}>
                Manage pricing
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => onChangeStatus(variant)}>
                {variant.is_active ? "Archive item" : "Restore item"}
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
        Loading item…
      </p>
    ) : viewId ? (
      <p role="alert" className="text-sm text-foreground/70">
        This item could not be found. It may have been removed.
      </p>
    ) : null

  function sections(layout: "sheet" | "page") {
    return variant ? (
      <SheetBody
        key={variant.id}
        variant={variant}
        product={product}
        open={open}
        layout={layout}
        canWrite={canWrite}
        canViewSuppliers={canViewSuppliers}
        images={images}
        visibleImages={visibleImages}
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
          <>
            <RecordPageIdentity
              leading={
                <CatalogItemTile
                  variant={variant}
                  product={product}
                  size="hero"
                  photoUrl={photoUrl}
                />
              }
              title={<bdi dir="auto">{variant.name}</bdi>}
              description={description}
            >
              {chips(true)}
            </RecordPageIdentity>
            <RecordPageDetails>
              <ItemDetails
                variant={variant}
                product={product}
                canWrite={canWrite}
              />
            </RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{missing}</div>
        )}
      </RecordPage>
    )

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      onCloseComplete={() => setEditor(null)}
      motion={layered ? "layered" : "default"}
      title={variant?.name ?? "Item"}
      headerLayout="record"
      titleLeading={
        variant ? (
          <CatalogItemTile
            variant={variant}
            product={product}
            size="default"
            photoUrl={photoUrl}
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
      {sections("sheet") ?? missing}
    </FormSheet>
  )
}

/**
 * The header's second row: one-tap actions as chips, with + Action to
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
  rows = false,
}: {
  variant: Variant
  product: Product | undefined
  canWrite: boolean
  canReceiveStock: boolean
  onManagePricing: (variantId: string) => void
  onAddVariant: (productId: string) => void
  onPrintLabels: (productId: string, variantId: string) => void
  /** Wrap in the full page's left column. */
  rows?: boolean
}) {
  function chip(action: ItemAction): ReactNode {
    switch (action) {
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
            <ActionChipLabel icon={Add01Icon} label="Add item" />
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
          <a
            href="/purchases?create=true"
            aria-label="Receive stock"
            className={ACTION_CHIP_CLASS}
          >
            <ActionChipLabel icon={PackageReceiveIcon} label="Receive" />
          </a>
        ) : null
      case "devices":
        return variant.tracking_mode === "serialized" ? (
          <a
            href="/devices"
            aria-label="Browse devices"
            className={ACTION_CHIP_CLASS}
          >
            <ActionChipLabel icon={SmartPhone01Icon} label="Devices" />
          </a>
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
      rows={rows}
    />
  )
}

function SheetBody({
  variant,
  product,
  open,
  layout,
  canWrite,
  canViewSuppliers,
  images,
  visibleImages,
  editor,
  onEditorChange,
}: {
  variant: Variant
  product: Product | undefined
  open: boolean
  layout: "sheet" | "page"
  canWrite: boolean
  canViewSuppliers: boolean
  images: { isPending: boolean; isError: boolean; refetch: () => unknown }
  visibleImages: readonly VariantImage[]
  editor: ItemEditor | null
  onEditorChange: (editor: ItemEditor | null) => void
}) {
  const client = useQueryClient()
  const fullPage = layout === "page"
  const content = fullPage ? "mt-0" : "mt-2"
  const [section, setSection] = useState<ItemSection>("details")
  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
    enabled: open && canWrite,
  })
  // Details sit in the left column on the full page, so its tabs start at
  // Photos.
  const shownSection: ItemSection =
    fullPage && section === "details" ? "photos" : section

  const list = (
    <TabsList variant="bar" aria-label="Item sections">
      {fullPage ? null : (
        <TabsTrigger value="details">
          <HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true" />
          Details
        </TabsTrigger>
      )}
      <TabsTrigger value="photos">
        <HugeiconsIcon icon={Image01Icon} aria-hidden="true" />
        Photos
      </TabsTrigger>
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
      value={shownSection}
      onValueChange={(value) => setSection(value as ItemSection)}
      className="min-w-0"
    >
      <RecordPageTabs layout={layout} list={list}>
        {fullPage ? null : (
          <TabsContent value="details" className="mt-2">
            <ItemDetails
              variant={variant}
              product={product}
              canWrite={canWrite}
            />
          </TabsContent>
        )}
        <TabsContent value="photos" className={content}>
          <ItemPhotos
            variant={variant}
            product={product}
            images={images}
            visibleImages={visibleImages}
            canWrite={canWrite}
            onManage={() => onEditorChange("images")}
          />
        </TabsContent>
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
              <a href="/devices" className={ACTION_CHIP_CLASS}>
                <ActionChipLabel icon={SmartPhone01Icon} label="View devices" />
              </a>
            </div>
          )}
        </TabsContent>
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
      {canWrite && editor === "product" && product ? (
        <ProductEditSheet
          key={product.id}
          product={product}
          canWrite
          categoryOptions={(categories.data ?? []).map((category) => ({
            value: category.id,
            label: category.name,
          }))}
          onOpenChange={(next) => {
            if (!next) onEditorChange(null)
          }}
          onUpdated={async () => {
            await client.invalidateQueries({ queryKey: keys.products })
          }}
        />
      ) : null}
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
          title="Product photos"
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

/** Saves one changed item field with the rest of the item as it is. */
function useItemFieldSave(variant: Variant) {
  const client = useQueryClient()
  return async (patch: Partial<ReturnType<typeof variantWrite>>) => {
    await updateVariant(variant.id, { ...variantWrite(variant), ...patch })
    await client.invalidateQueries({ queryKey: keys.variants })
  }
}

/** Matches the backend barcode rule: 1–80 characters, no control characters. */
function barcodeProblem(value: string): string | undefined {
  if (value.length > 80) return "A barcode can have at most 80 characters."
  // oxlint-disable-next-line no-control-regex -- control characters are exactly what the rule rejects
  if (/[\u0000-\u001f\u007f]/.test(value))
    return "This barcode has characters a scanner can’t send. Scan it again."
  return undefined
}

function ItemDetails({
  variant,
  product,
  canWrite,
}: {
  variant: Variant
  product: Product | undefined
  canWrite: boolean
}) {
  const save = useItemFieldSave(variant)
  const brand = brandOf(product)
  return (
    <RecordSections>
      <RecordSection title="Item">
        <CatalogInlineField
          icon={TextIcon}
          label="Name"
          value={variant.name}
          addLabel="Add name"
          maxLength={200}
          canEdit={canWrite}
          validate={(value) =>
            value.trim() ? undefined : "Enter the item name."
          }
          onSave={(value) => save({ name: value.trim() })}
        />
        <RecordRow icon={Package01Icon} label="Product">
          {product ? (
            <bdi>{[brand, product.name].filter(Boolean).join(" · ")}</bdi>
          ) : (
            <NotAdded />
          )}
        </RecordRow>
        <RecordRow icon={Folder01Icon} label="Category">
          {product?.category_name || <NotAdded>Not set</NotAdded>}
        </RecordRow>
        {variant.trim_name ? (
          <RecordRow icon={Award01Icon} label="Edition">
            {variant.trim_name}
          </RecordRow>
        ) : null}
        <RecordRow icon={Money03Icon} label="Selling price">
          {variant.base_selling_price ? (
            <MoneyText value={variant.base_selling_price} />
          ) : (
            <NotAdded>Manual at sale</NotAdded>
          )}
        </RecordRow>
        <RecordRow icon={Tag01Icon} label="Condition">
          {staffLabel(variant.condition_default)}
        </RecordRow>
        <RecordRow icon={CheckmarkCircle02Icon} label="Status">
          <StatusDot tone={variant.is_active ? "success" : "muted"}>
            {variant.is_active ? "Active" : "Archived"}
          </StatusDot>
        </RecordRow>
      </RecordSection>
      <RecordSection title="Codes and tracking">
        <CatalogInlineField
          icon={BarCode02Icon}
          label="Item code"
          value={variant.sku}
          addLabel="Add item code"
          maxLength={200}
          ltr
          canEdit={canWrite}
          validate={(value) =>
            value.trim() ? undefined : "Enter an item code."
          }
          onSave={(value) => save({ sku: value.trim() })}
        />
        <CatalogInlineField
          icon={BarCode01Icon}
          label="Barcode"
          value={variant.barcode ?? ""}
          addLabel="Add barcode"
          maxLength={80}
          ltr
          canEdit={canWrite}
          validate={(value) => barcodeProblem(value.trim())}
          onSave={(value) => save({ barcode: value.trim() || null })}
        />
        <RecordRow icon={DeliveryBox01Icon} label="Tracking">
          {staffLabel(variant.tracking_mode)}
        </RecordRow>
        <RecordRow icon={FingerPrintIcon} label="IMEI or serial">
          {variant.required_identifier_kind ? (
            staffLabel(variant.required_identifier_kind)
          ) : (
            <NotAdded>Not required</NotAdded>
          )}
        </RecordRow>
        {variant.tracking_mode === "quantity" ? (
          <RecordRow icon={RulerIcon} label="Unit">
            {variant.base_unit_name || <NotAdded>Not configured</NotAdded>}
          </RecordRow>
        ) : null}
      </RecordSection>
      <RecordSection title="Specifications">
        {product?.attributes.length ? (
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
        {product?.notes ? (
          <RecordRow icon={Note01Icon} label="Notes">
            {product.notes}
          </RecordRow>
        ) : null}
      </RecordSection>
    </RecordSections>
  )
}

function ItemPhotos({
  variant,
  product,
  images,
  visibleImages,
  canWrite,
  onManage,
}: {
  variant: Variant
  product: Product | undefined
  images: { isPending: boolean; isError: boolean; refetch: () => unknown }
  visibleImages: readonly VariantImage[]
  canWrite: boolean
  onManage: () => void
}) {
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null)
  const selectedImage =
    visibleImages.find((image) => image.id === selectedImageId) ??
    visibleImages[0]
  const brand = brandOf(product) || "Brand not set"
  const manage = canWrite ? (
    <Button type="button" variant="outline" size="sm" onClick={onManage}>
      {selectedImage ? "Manage photos" : "Add photo"}
    </Button>
  ) : null

  if (images.isPending)
    return (
      <p role="status" className="py-6 text-sm text-foreground/70">
        Loading product photo…
      </p>
    )
  if (images.isError)
    return (
      <div className="flex items-center gap-2 py-6 text-sm">
        <p role="alert">Photo unavailable.</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void images.refetch()}
        >
          Retry photo
        </Button>
      </div>
    )
  if (!selectedImage)
    return (
      <div className="flex items-center justify-between gap-3 py-4 text-sm">
        <p className="text-foreground/70">No product photo yet</p>
        {manage}
      </div>
    )
  return (
    <figure className="flex flex-col gap-3 py-2">
      <img
        src={variantImageUrl(variant.id, selectedImage.id)}
        alt={`${brand} ${product?.name ?? "product"} — ${variant.name}`}
        className="aspect-square max-h-64 w-full object-contain"
      />
      <figcaption className="text-center text-xs text-foreground/70">
        Model reference · color may differ
      </figcaption>
      {visibleImages.length > 1 ? (
        <div className="flex justify-center gap-2">
          {visibleImages.map((image, index) => (
            <Button
              key={image.id}
              type="button"
              size="icon"
              variant={image.id === selectedImage.id ? "outline" : "ghost"}
              aria-label={`Show photo ${index + 1}`}
              aria-pressed={image.id === selectedImage.id}
              onClick={() => setSelectedImageId(image.id)}
            >
              <img
                src={variantImageUrl(variant.id, image.id)}
                alt=""
                className="size-8 object-contain"
              />
            </Button>
          ))}
        </div>
      ) : null}
      {manage ? <div className="flex justify-center">{manage}</div> : null}
    </figure>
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
          icon={Store01Icon}
          label={`${supplier.receipt_count} ${
            supplier.receipt_count === 1 ? "purchase" : "purchases"
          }`}
        >
          <span className="flex min-w-0 flex-col">
            <a
              href={`/suppliers?supplier=${encodeURIComponent(supplier.supplier_id)}`}
              className="underline underline-offset-4"
            >
              <bdi>{supplier.supplier_name}</bdi>
            </a>
            <span className="text-xs text-foreground/70">
              Last received {formatQatarPostedOn(supplier.last_received_at)}
            </span>
          </span>
        </RecordRow>
      ))}
    </RecordSection>
  )
}

/**
 * An item detail that turns into its field with one click, as on the
 * customer profile: Save (or Enter) keeps it, Cancel (or Escape) puts the
 * value back. Without edit rights it is plain text.
 */
export function CatalogInlineField({
  icon,
  label,
  value,
  addLabel,
  maxLength,
  ltr = false,
  canEdit,
  validate,
  onSave,
}: {
  icon: IconSvgElement
  label: string
  value: string
  addLabel: string
  maxLength?: number
  /** Codes read left to right whatever the page direction. */
  ltr?: boolean
  canEdit: boolean
  validate?: (value: string) => string | undefined
  onSave: (value: string) => Promise<unknown>
}) {
  const labelId = useId()
  const errorId = useId()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const [problem, setProblem] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (next: string) => onSave(next),
    onSuccess: () => {
      setEditing(false)
      toast.success(`${label} saved.`)
    },
  })

  function start() {
    setDraft(value)
    setProblem(null)
    save.reset()
    setEditing(true)
  }

  function cancel() {
    setEditing(false)
    setProblem(null)
    save.reset()
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (save.isPending) return
    if (draft.trim() === value.trim()) {
      cancel()
      return
    }
    const issue = validate?.(draft)
    if (issue) {
      setProblem(issue)
      return
    }
    setProblem(null)
    save.mutate(draft)
  }

  // Escape leaves the field without closing the sheet around it.
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape") return
    event.preventDefault()
    event.stopPropagation()
    cancel()
  }

  const failure = problem ?? (save.error ? errorMessage(save.error) : null)
  const blank = !value.trim()

  if (editing)
    return (
      <div className="grid min-h-11 grid-cols-1 gap-1 py-1 @sm:grid-cols-[minmax(0,7rem)_minmax(0,1fr)] @sm:gap-3">
        <dt
          id={labelId}
          className="flex min-w-0 items-center gap-2 text-foreground/70 @sm:h-9"
        >
          <HugeiconsIcon icon={icon} aria-hidden="true" className="shrink-0" />
          <span className="truncate">{label}</span>
        </dt>
        <dd className="min-w-0">
          <form className="flex min-w-0 items-start gap-1" onSubmit={submit}>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <Input
                aria-labelledby={labelId}
                aria-invalid={failure ? true : undefined}
                aria-describedby={failure ? errorId : undefined}
                disabled={save.isPending}
                autoFocus
                onKeyDown={onKeyDown}
                dir={ltr ? "ltr" : "auto"}
                spellCheck={ltr ? false : undefined}
                value={draft}
                maxLength={maxLength}
                onChange={(event) => setDraft(event.target.value)}
              />
              {failure ? <FieldError id={errorId}>{failure}</FieldError> : null}
            </div>
            <Button
              type="submit"
              variant="ghost"
              size="icon"
              aria-label={
                save.isPending ? "Saving" : `Save ${label.toLowerCase()}`
              }
              disabled={save.isPending}
            >
              {save.isPending ? (
                <Spinner aria-hidden="true" />
              ) : (
                <HugeiconsIcon icon={Tick02Icon} aria-hidden="true" />
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Cancel"
              disabled={save.isPending}
              onClick={cancel}
            >
              <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
            </Button>
          </form>
        </dd>
      </div>
    )

  const shown = blank ? null : ltr ? <bdi dir="ltr">{value}</bdi> : value
  return (
    <RecordRow icon={icon} label={label}>
      {canEdit ? (
        <Button
          type="button"
          variant="inline-edit-start"
          size="inline-edit-start"
          aria-label={blank ? addLabel : `Edit ${label.toLowerCase()}`}
          onClick={start}
        >
          <span className={blank ? "min-w-0 text-muted-foreground" : "min-w-0"}>
            {shown ?? addLabel}
          </span>
          <HugeiconsIcon
            icon={PencilEdit02Icon}
            aria-hidden="true"
            data-icon="inline-end"
            className="text-muted-foreground"
          />
        </Button>
      ) : (
        (shown ?? <NotAdded />)
      )}
    </RecordRow>
  )
}
