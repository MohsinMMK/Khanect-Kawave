import { useState, type ReactNode } from "react"
import { SectionTitle } from "@/components/workspace-heading"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Add01Icon, Cancel01Icon, Edit02Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"

import { FormSheet } from "@/components/form-sheet"
import { MoneyText } from "@/components/money-text"
import { Button, buttonVariants } from "@/components/ui/button"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu"
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { useDirection } from "@/components/ui/direction"
import { useIsMobile } from "@/hooks/use-mobile"
import { staffLabel } from "@/lib/staff-labels"
import {
  brandLogoUrl,
  fetchCatalogCategories,
  fetchVariantImages,
  fetchVariantSuppliers,
  variantImageUrl,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { formatQatarPostedOn } from "@/lib/posted-on"
import type { Product, Variant } from "@/lib/types"
import { CatalogIconAction, CatalogRowMenu } from "./catalog-actions"
import { copyCatalogText } from "./catalog-utils"
import { CatalogVariantStock } from "./catalog-variant-stock"
import { ProductEditSheet } from "./product-edit-sheet"
import { VariantEditSheet } from "./variant-edit-sheet"
import { VariantImageGallery } from "./variant-image-gallery"

function DetailField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-medium break-words" dir="auto">
        {value}
      </dd>
    </div>
  )
}

export function CatalogVariantDetails({
  variant,
  product,
  onClose,
  canWrite,
  canViewSuppliers = canWrite,
  canReceiveStock = canWrite,
  onManagePricing,
  onAddVariant,
  onPrintLabels,
}: {
  variant: Variant | null
  product: Product | null
  onClose: () => void
  /** Catalog edits: the per-person catalog permission. */
  canWrite: boolean
  /** Supplier purchase history: owner and accountant roles. */
  canViewSuppliers?: boolean
  /** Receive stock link: the per-person purchase permission. */
  canReceiveStock?: boolean
  onManagePricing: (variantId: string) => void
  onAddVariant: (productId: string) => void
  onPrintLabels: (productId: string, variantId: string) => void
}) {
  const isMobile = useIsMobile()
  const direction = useDirection()
  const client = useQueryClient()
  const [editor, setEditor] = useState<"product" | "variant" | "images" | null>(
    null
  )
  const variantId = variant?.id ?? ""
  const open = Boolean(variant)
  const suppliers = useQuery({
    queryKey: keys.variantSuppliers(variantId),
    queryFn: () => fetchVariantSuppliers(variantId),
    enabled: open && canViewSuppliers,
  })
  const images = useQuery({
    queryKey: keys.variantImages(variantId),
    queryFn: () => fetchVariantImages(variantId),
    enabled: open,
  })
  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
    enabled: open && canWrite,
  })
  const visibleImages = (images.data ?? [])
    .filter((image) => image.is_active)
    .sort(
      (a, b) =>
        Number(b.is_primary) - Number(a.is_primary) || a.position - b.position
    )
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null)
  const selectedImage =
    visibleImages.find((image) => image.id === selectedImageId) ??
    visibleImages[0]
  const brand = product?.brand_name || product?.brand || "Brand not set"
  const Header = isMobile ? DrawerHeader : SheetHeader
  const Title = isMobile ? DrawerTitle : SheetTitle
  const handleClose = () => {
    setEditor(null)
    setSelectedImageId(null)
    onClose()
  }
  // Cashiers only get a footer link where there is something to browse:
  // accessories have no devices, so their read-only profile has no footer.
  const hasFooter =
    canWrite || canReceiveStock || variant?.tracking_mode === "serialized"
  const content = variant ? (
    <>
      <Header className="shrink-0 border-b p-4 text-start sm:px-6">
        <div className="flex min-w-0 items-center gap-3 sm:pe-6">
          {product?.brand_id && product.brand_has_logo ? (
            <img
              src={brandLogoUrl(product.brand_id)}
              alt={`${brand} logo`}
              className="size-10 shrink-0 object-contain"
            />
          ) : (
            <Avatar size="lg">
              <AvatarFallback>{brand.slice(0, 2).toUpperCase()}</AvatarFallback>
            </Avatar>
          )}
          <div className="min-w-0 flex-1">
            <Title dir="auto">{brand}</Title>
            <p className="mt-1 text-sm text-muted-foreground" dir="auto">
              {product?.name}
            </p>
          </div>
          {isMobile ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close"
              onClick={handleClose}
            >
              <HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </Header>
      <div
        className={cn(
          "min-h-0 flex-1 overflow-y-auto px-4 pt-4 text-sm sm:px-6",
          hasFooter ? "pb-4" : "safe-area-footer"
        )}
      >
        <div className="mb-4 flex min-w-0 items-center justify-between gap-2">
          <div className="min-w-0">
            <SectionTitle level={2} className="break-words" dir="auto">
              {variant.name}
            </SectionTitle>
            <p className="mt-1 text-xs text-muted-foreground" dir="auto">
              {variant.sku}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {canWrite && product ? (
              <>
                <CatalogIconAction
                  label="Edit product information"
                  icon={Edit02Icon}
                  onClick={() => setEditor("product")}
                />
                <CatalogIconAction
                  label="Add item"
                  icon={Add01Icon}
                  onClick={() => {
                    handleClose()
                    onAddVariant(product.id)
                  }}
                />
              </>
            ) : null}
            <CatalogRowMenu
              label="Profile actions"
              title={product?.name ?? variant.name}
            >
              <DropdownMenuGroup>
                <DropdownMenuItem
                  onClick={() => void copyCatalogText(variant.sku)}
                >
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
                    onClick={() => {
                      handleClose()
                      onPrintLabels(product.id, variant.id)
                    }}
                  >
                    Print labels
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuLabel>
                  Status: {variant.is_active ? "Active" : "Archived"}
                </DropdownMenuLabel>
                {canWrite ? (
                  <>
                    <DropdownMenuItem onClick={() => setEditor("variant")}>
                      Edit item & IMEI or serial rule
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setEditor("images")}>
                      Manage photos
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => onManagePricing(variant.id)}
                    >
                      Manage pricing
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuGroup>
            </CatalogRowMenu>
          </div>
        </div>
        {images.isPending ? (
          <p role="status" className="py-6 text-muted-foreground">
            Loading product photo…
          </p>
        ) : images.isError ? (
          <div className="flex items-center gap-2 py-6">
            <p role="alert">Photo unavailable.</p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void images.refetch()}
            >
              Retry photo
            </Button>
          </div>
        ) : selectedImage ? (
          <figure className="mb-6 flex flex-col gap-3">
            <img
              src={variantImageUrl(variant.id, selectedImage.id)}
              alt={`${brand} ${product?.name ?? "product"} — ${variant.name}`}
              className="aspect-square max-h-64 w-full object-contain"
            />
            <figcaption className="text-center text-xs text-muted-foreground">
              Model reference · color may differ
            </figcaption>
            {visibleImages.length > 1 ? (
              <div className="flex justify-center gap-2">
                {visibleImages.map((image, index) => (
                  <Button
                    key={image.id}
                    size="icon"
                    variant={
                      image.id === selectedImage.id ? "outline" : "ghost"
                    }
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
          </figure>
        ) : (
          <div className="mb-6 flex items-center justify-between gap-3 py-4">
            <p className="text-muted-foreground">No product photo yet</p>
            {canWrite ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditor("images")}
              >
                Add photo
              </Button>
            ) : null}
          </div>
        )}
        <section aria-label="Item details" className="mb-6">
          <div className="flex items-center justify-between gap-2">
            <SectionTitle level={3} size="sm">
              Item details
            </SectionTitle>
            {canWrite ? (
              <CatalogIconAction
                label="Edit item details"
                icon={Edit02Icon}
                onClick={() => setEditor("variant")}
              />
            ) : null}
          </div>
          <dl className="grid grid-cols-2 gap-x-6">
            <DetailField label="Product" value={product?.name ?? "—"} />
            <DetailField
              label="Category"
              value={product?.category_name || "Not set"}
            />
            {variant.trim_name ? (
              <DetailField label="Edition" value={variant.trim_name} />
            ) : null}
            <DetailField
              label="Base price"
              value={
                variant.base_selling_price ? (
                  <MoneyText value={variant.base_selling_price} />
                ) : (
                  "Manual at sale"
                )
              }
            />
            <DetailField
              label="Condition"
              value={staffLabel(variant.condition_default)}
            />
          </dl>
        </section>
        <section aria-label="Product specifications" className="mb-6">
          <div className="flex items-center justify-between gap-2">
            <SectionTitle level={3} size="sm">
              Specifications
            </SectionTitle>
            {canWrite && product ? (
              <CatalogIconAction
                label="Edit specifications"
                icon={Edit02Icon}
                onClick={() => setEditor("product")}
              />
            ) : null}
          </div>
          {product?.attributes.length ? (
            <dl className="grid grid-cols-2 gap-x-6">
              {product.attributes.map((attribute) => (
                <DetailField
                  key={attribute.name}
                  label={attribute.name}
                  value={attribute.value}
                />
              ))}
            </dl>
          ) : (
            <p className="mt-2 text-muted-foreground">
              No specifications recorded.
            </p>
          )}
          {product?.notes ? (
            <p
              className="mt-3 whitespace-pre-wrap text-muted-foreground"
              dir="auto"
            >
              {product.notes}
            </p>
          ) : null}
        </section>
        <section aria-label="Stock and IMEI or serial numbers" className="mb-6">
          <SectionTitle level={3} size="sm">
            Stock & IMEI or serial numbers
          </SectionTitle>
          <dl className="grid grid-cols-2 gap-x-6">
            <DetailField label="Item code" value={variant.sku} />
            <DetailField label="Barcode" value={variant.barcode || "Not set"} />
            <DetailField
              label="Tracking"
              value={staffLabel(variant.tracking_mode)}
            />
            <DetailField
              label="IMEI or serial number"
              value={
                variant.required_identifier_kind
                  ? staffLabel(variant.required_identifier_kind)
                  : "Not required"
              }
            />
            {variant.tracking_mode === "quantity" ? (
              <DetailField
                label="Unit"
                value={variant.base_unit_name || "Not configured"}
              />
            ) : null}
          </dl>
          {variant.tracking_mode === "quantity" ? (
            <CatalogVariantStock variantId={variant.id} enabled={open} />
          ) : null}
          {variant.tracking_mode === "serialized" ? (
            <a
              href="/devices"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              View devices
            </a>
          ) : null}
        </section>
        {canViewSuppliers ? (
          <section aria-label="Suppliers from purchases">
            <SectionTitle level={3} size="sm">
              Suppliers
            </SectionTitle>
            {suppliers.isPending ? (
              <p role="status" className="mt-2 text-muted-foreground">
                Loading suppliers…
              </p>
            ) : null}
            {suppliers.isError ? (
              <div className="flex items-center gap-2">
                <p role="alert">Could not load suppliers.</p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void suppliers.refetch()}
                >
                  Try again
                </Button>
              </div>
            ) : null}
            {suppliers.isSuccess && !suppliers.data.length ? (
              <p className="mt-2 text-muted-foreground">
                No supplier purchases for this item code yet.
              </p>
            ) : null}
            {suppliers.isSuccess ? (
              <ul className="mt-3 flex flex-col gap-3">
                {suppliers.data.map((supplier) => (
                  <li key={supplier.supplier_id}>
                    <a
                      href={`/parties/${supplier.supplier_id}`}
                      className="font-medium underline underline-offset-4"
                    >
                      <bdi>{supplier.supplier_name}</bdi>
                    </a>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {supplier.receipt_count}{" "}
                      {supplier.receipt_count === 1 ? "purchase" : "purchases"}{" "}
                      · Last received{" "}
                      {formatQatarPostedOn(supplier.last_received_at)}
                    </p>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}
      </div>
      {hasFooter ? (
        <div className="flex shrink-0 gap-2 border-t p-4 safe-area-footer">
          {canWrite || canReceiveStock ? (
            <>
              {canWrite ? (
                <Button className="flex-1" onClick={() => setEditor("variant")}>
                  Edit item
                </Button>
              ) : null}
              {canReceiveStock ? (
                <a
                  href="/purchases?create=true"
                  className={cn(
                    buttonVariants({
                      variant: "outline",
                      className: "flex-1",
                    })
                  )}
                >
                  Receive stock
                </a>
              ) : null}
            </>
          ) : (
            <a
              href="/devices"
              className={cn(
                buttonVariants({
                  variant: "outline",
                  className: "flex-1",
                })
              )}
            >
              Browse devices
            </a>
          )}
        </div>
      ) : null}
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
            if (!next) setEditor(null)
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
          onClose={() => setEditor(null)}
        />
      ) : null}
      {canWrite && editor === "images" ? (
        <FormSheet
          motion="layered"
          open
          onOpenChange={(next) => {
            if (!next) setEditor(null)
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
  ) : null
  return isMobile ? (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose()
      }}
      showSwipeHandle
    >
      <DrawerContent size="tall" fill className="min-h-0">
        {content}
      </DrawerContent>
    </Drawer>
  ) : (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose()
      }}
    >
      <SheetContent
        variant="catalog-profile"
        size="profile"
        side={direction === "rtl" ? "left" : "right"}
      >
        {content}
      </SheetContent>
    </Sheet>
  )
}
