import { useId, useRef, useState, type FormEvent, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  Add01Icon,
  Delete02Icon,
  Image01Icon,
  ImageUpload01Icon,
  Tag01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { toast } from "@/lib/toast"

import { DatabaseInlineTable } from "@/components/database/database-inline-table"
import {
  DatabasePageTitle,
  DatabasePeek,
} from "@/components/database/database-page"
import { useDatabasePeekExit } from "@/components/database/use-database-peek-exit"
import { LoadingBlock } from "@/components/query-state"
import { RecordAddSheet } from "@/components/record-add-sheet"
import { errorMessage } from "@/components/form-utils"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
} from "@/components/record-page"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import {
  ActionChipLabel,
  PeekMoreMenu,
  RecordActionChips,
  SheetLayoutMenu,
  SheetMoreMenu,
} from "@/components/record-sheet-parts"
import {
  ACTION_PICKER_WORDS,
  useRecordAddMode,
  type SheetLayoutChoice,
} from "@/components/record-sheet-model"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { FieldDescription, FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { createBrand, updateBrand } from "@/lib/api"
import { formatCount } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import type { Brand } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { encodeLogo, logoTypes } from "./catalog-brand-model"
import {
  catalogProductColumns,
  catalogRowProduct,
  productRowOf,
  type CatalogProductRow,
} from "./catalog-product-database"
import { BrandProperties } from "./catalog-properties"
import { CatalogBrandTile } from "./catalog-registers"
import { catalogCollator, type ProductSummary } from "./catalog-register-model"
import type { CatalogActionDefinition, CatalogPeekNav } from "./catalog-views"

/** The viewer's Drawer or Full page choice for brands. */
export const BRAND_LAYOUT_STORAGE_KEY = "kawave.catalog.brand-sheet-layout"

/** The column settings of a brand's Products table, in this browser. */
const BRAND_PRODUCTS_TABLE_STORAGE_KEY =
  "kawave.catalog.brand-products.table.v1"

/**
 * A brand's products: the Products register's name, items and status
 * columns, read only. A row opens the product.
 */
const BRAND_PRODUCT_COLUMNS = catalogProductColumns({ cost: false })
  .filter((column) => ["name", "items", "status"].includes(column.id))
  .map((column) => ({ ...column, filter: undefined, group: undefined }))

type BrandAction = "add" | "logo"

const BRAND_ACTIONS: readonly CatalogActionDefinition<BrandAction>[] = [
  {
    value: "add",
    label: "Add product",
    description: "Add a model of this brand and its first item",
    icon: Add01Icon,
  },
  {
    value: "logo",
    label: "Logo",
    description: "Upload or change the brand logo",
    icon: Image01Icon,
  },
]

const DEFAULT_BRAND_ACTIONS: readonly BrandAction[] = BRAND_ACTIONS.map(
  (action) => action.value
)

/** Saves one brand change and refreshes brands and the products naming it. */
function useBrandSave() {
  const businessAction = useBusinessAction()
  const client = useQueryClient()
  return async (brand: Brand, patch: Parameters<typeof updateBrand>[1]) => {
    await businessAction(() => updateBrand(brand.id, patch))
    await Promise.all([
      client.invalidateQueries({ queryKey: keys.brands }),
      client.invalidateQueries({ queryKey: keys.products }),
      // The till shows each item's brand.
      client.invalidateQueries({ queryKey: keys.sellVariants }),
      // A lookup on another record may show the brand's name.
      client.invalidateQueries({ queryKey: keys.allCustomProperties }),
    ])
  }
}

/**
 * A brand as the shared side peek (`DatabasePeek`), laid out like a
 * customer's: the band (close, previous and next, the ⋯ menu), then its
 * logo and name, the one-tap actions, its details and its Products table.
 * With `adding` and no brand yet, the add sheet holds the form; once saved
 * the brand's page opens. `nested` is a product opened from Products: its
 * peek sits over this one (`covered`). With `presentation="page"`
 * the brand fills the catalog page in place of the register, laid out like
 * the customer's full page: details on the left, Products on the right.
 */
export function CatalogBrandSheet({
  brandId,
  brands,
  products,
  loading,
  onClose,
  adding = false,
  onAdded,
  canWrite,
  onOpenProduct,
  onAddProduct,
  sheetLayout,
  presentation = "drawer",
  onBack,
  nav,
  covered = false,
  nested,
}: {
  brandId: string | undefined
  brands: readonly Brand[]
  /** Every product with its items, from the catalog lists. */
  products: readonly ProductSummary[]
  loading: boolean
  onClose: () => void
  adding?: boolean
  onAdded: (brand: Brand) => void
  canWrite: boolean
  onOpenProduct: (productId: string) => void
  onAddProduct: (brand: Brand) => void
  sheetLayout: SheetLayoutChoice
  presentation?: "drawer" | "page"
  /** The full page's Back; the drawer closes instead. */
  onBack?: () => void
  /** Previous and next among the rows this brand was opened from. */
  nav?: CatalogPeekNav
  /** A product or item opened from this brand has its peek over this one. */
  covered?: boolean
  nested?: ReactNode
}) {
  const record = useRecordAddMode({ recordId: brandId, adding })
  const { open, addMode, viewId } = record
  const page = presentation === "page" && !addMode
  const exit = useDatabasePeekExit(open && !page && !addMode)
  const brand = viewId ? brands.find((entry) => entry.id === viewId) : undefined
  const save = useBrandSave()
  const logoInput = useRef<HTMLInputElement>(null)
  const [logoPending, setLogoPending] = useState(false)

  async function changeLogo(file: File | undefined) {
    if (!brand || !file) return
    setLogoPending(true)
    try {
      const logoBase64 = await encodeLogo(file)
      await save(brand, { logo_base64: logoBase64, logo_mime: file.type })
      toast.success("Logo saved.")
    } catch (cause) {
      toast.error(errorMessage(cause))
    } finally {
      setLogoPending(false)
      if (logoInput.current) logoInput.current.value = ""
    }
  }

  async function removeLogo() {
    if (!brand) return
    setLogoPending(true)
    try {
      await save(brand, { logo_base64: null })
      toast.success("Logo removed.")
    } catch (cause) {
      toast.error(errorMessage(cause))
    } finally {
      setLogoPending(false)
    }
  }

  if (record.showAdd)
    return (
      <BrandAddSheet
        open={addMode}
        onClose={onClose}
        onCloseComplete={record.addClosed}
        onAdded={onAdded}
      />
    )

  const owned = brand
    ? products
        .filter((entry) => entry.product.brand_id === brand.id)
        .sort((left, right) =>
          catalogCollator.compare(left.product.name, right.product.name)
        )
    : []
  const itemCount = owned.reduce(
    (total, entry) => total + entry.items.length,
    0
  )

  function chip(action: BrandAction): ReactNode {
    if (!brand || !canWrite) return null
    switch (action) {
      case "add":
        return brand.is_active ? (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={`Add product to ${brand.name}`}
            onClick={() => onAddProduct(brand)}
          >
            <ActionChipLabel icon={Add01Icon} label="Add product" />
          </Button>
        ) : null
      case "logo":
        return (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label="Change logo"
            disabled={logoPending}
            onClick={() => logoInput.current?.click()}
          >
            <ActionChipLabel
              icon={Image01Icon}
              label={logoPending ? "Saving…" : "Logo"}
            />
          </Button>
        )
    }
  }

  const row = brand
    ? { id: brand.id, brand, products: owned.length, items: itemCount }
    : null
  const details = row ? (
    <BrandProperties row={row} canWrite={canWrite} save={save} />
  ) : null

  const productsTable = brand ? (
    <DatabaseInlineTable<CatalogProductRow>
      label={`${brand.name} products`}
      title="Products"
      flush
      actions={
        canWrite && brand.is_active ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Add product to ${brand.name}`}
            onClick={() => onAddProduct(brand)}
          >
            <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
            New
          </Button>
        ) : null
      }
      storageKey={BRAND_PRODUCTS_TABLE_STORAGE_KEY}
      columns={BRAND_PRODUCT_COLUMNS}
      rows={owned.map(productRowOf)}
      rowId={(row) => row.id}
      rowLabel={(row) => catalogRowProduct(row).name}
      onOpen={(row) => onOpenProduct(catalogRowProduct(row).id)}
      empty="No products yet"
      sortInBrowser
      download={{ noun: ["product", "products"] }}
    />
  ) : null

  const description = brand
    ? [
        `${formatCount(owned.length)} ${owned.length === 1 ? "product" : "products"}`,
        brand.is_active ? "" : "Inactive",
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined

  function chips(rows: boolean) {
    return brand && canWrite ? (
      <RecordActionChips
        label="Brand actions"
        actions={BRAND_ACTIONS}
        defaults={DEFAULT_BRAND_ACTIONS}
        storageKey="kawave.catalog.brand-sheet-actions"
        words={ACTION_PICKER_WORDS}
        chip={chip}
        rows={rows}
      />
    ) : undefined
  }

  const menuItems =
    brand && canWrite ? (
      <DropdownMenuGroup>
        {brand.is_active ? (
          <DropdownMenuItem onClick={() => onAddProduct(brand)}>
            <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
            Add product
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onClick={() => logoInput.current?.click()}>
          <HugeiconsIcon icon={ImageUpload01Icon} aria-hidden="true" />
          {brand.has_logo ? "Change logo" : "Upload logo"}
        </DropdownMenuItem>
        {brand.has_logo ? (
          <DropdownMenuItem onClick={() => void removeLogo()}>
            <HugeiconsIcon icon={Delete02Icon} aria-hidden="true" />
            Remove logo
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuGroup>
    ) : null

  const headerActions = brand ? (
    <>
      {sheetLayout.showMenu ? (
        <SheetLayoutMenu
          layout={page ? "page" : "drawer"}
          onLayoutChange={sheetLayout.setLayout}
        />
      ) : null}
      {menuItems ? (
        <SheetMoreMenu label="More brand actions">{menuItems}</SheetMoreMenu>
      ) : null}
    </>
  ) : undefined

  const missing =
    viewId && loading ? (
      <LoadingBlock label="Loading brand" />
    ) : viewId ? (
      <p role="alert" className="text-sm text-foreground/70">
        This brand could not be found. It may have been removed.
      </p>
    ) : null

  const logoFile = canWrite ? (
    <input
      ref={logoInput}
      type="file"
      accept={logoTypes.join(",")}
      aria-label="Brand logo file"
      className="sr-only"
      tabIndex={-1}
      onChange={(event) => void changeLogo(event.target.files?.[0])}
    />
  ) : null

  if (page)
    return (
      <RecordPage
        label="Brand"
        onBack={onBack ?? onClose}
        headerActions={headerActions}
        aside={
          brand ? (
            <RecordSections key={brand.id}>{productsTable}</RecordSections>
          ) : undefined
        }
      >
        {brand ? (
          <>
            <RecordPageIdentity
              leading={
                <CatalogBrandTile
                  brandId={brand.id}
                  hasLogo={brand.has_logo}
                  name={brand.name}
                  size="hero"
                />
              }
              title={<bdi dir="auto">{brand.name}</bdi>}
              description={description}
            >
              {chips(true)}
            </RecordPageIdentity>
            <RecordPageDetails>{details}</RecordPageDetails>
          </>
        ) : (
          <div className="px-4 py-6 sm:px-6">{missing}</div>
        )}
        {logoFile}
        {nested}
      </RecordPage>
    )

  return (
    <>
      {exit.shown && viewId ? (
        <DatabasePeek
          label={`${brand?.name ?? "Brand"}, brand page`}
          noun="brand"
          ids={nav?.ids}
          currentId={nav?.currentId ?? viewId}
          history={{ kind: "catalog_brand", id: nav?.currentId ?? viewId }}
          onSwitch={nav?.onSwitch}
          onClose={onClose}
          closing={exit.closing}
          covered={covered}
          actions={
            brand ? (
              <PeekMoreMenu
                label="More brand actions"
                sheetLayout={sheetLayout}
              >
                {menuItems}
              </PeekMoreMenu>
            ) : null
          }
        >
          {brand && row ? (
            <div key={brand.id} className="flex min-w-0 flex-col gap-6">
              <div className="flex flex-col gap-4">
                <DatabasePageTitle
                  leading={
                    <CatalogBrandTile
                      brandId={brand.id}
                      hasLogo={brand.has_logo}
                      name={brand.name}
                      size="hero"
                    />
                  }
                  value={brand.name}
                  label="Brand name"
                  placeholder="Brand name"
                  after={
                    brand.is_active ? null : (
                      <Badge variant="outline">Inactive</Badge>
                    )
                  }
                  onSave={
                    canWrite
                      ? (value) => {
                          if (!value) throw new Error("Enter the brand name.")
                          return save(brand, { name: value })
                        }
                      : undefined
                  }
                />
                {canWrite ? <div className="ps-6">{chips(true)}</div> : null}
                <BrandProperties
                  row={row}
                  canWrite={canWrite}
                  save={save}
                  nameInTitle
                />
              </div>
              <RecordSections>{productsTable}</RecordSections>
            </div>
          ) : (
            missing
          )}
          {logoFile}
        </DatabasePeek>
      ) : null}
      {nested}
    </>
  )
}

/** Add brand in the brand sheet: name and logo rows, then one Save. */
function BrandAddSheet({
  open,
  onClose,
  onCloseComplete,
  onAdded,
}: {
  open: boolean
  onClose: () => void
  onCloseComplete: () => void
  onAdded: (brand: Brand) => void
}) {
  const businessAction = useBusinessAction()
  const client = useQueryClient()
  const nameId = useId()
  const logoId = useId()
  const nameErrorId = useId()
  const [name, setName] = useState("")
  const [logo, setLogo] = useState<File | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameError = submitted && !name.trim() ? "Enter the brand name." : null

  function reset() {
    setName("")
    setLogo(null)
    setSubmitted(false)
    setPending(false)
    setError(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    setSubmitted(true)
    if (!name.trim()) return
    setPending(true)
    setError(null)
    try {
      const logoBase64 = logo ? await encodeLogo(logo) : undefined
      const brand = await businessAction(() =>
        createBrand({
          name: name.trim(),
          ...(logoBase64 && logo
            ? { logo_base64: logoBase64, logo_mime: logo.type }
            : {}),
        })
      )
      await client.invalidateQueries({ queryKey: keys.brands })
      toast.success("Brand saved.")
      onAdded(brand)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  return (
    <RecordAddSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      onCloseComplete={() => {
        reset()
        onCloseComplete()
      }}
      title="Add brand"
      icon={Tag01Icon}
      dirty={Boolean(name.trim() || logo)}
      pending={pending}
      form={{ onSubmit: (event) => void submit(event), noValidate: true }}
      footer={
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save brand"}
        </Button>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Brand">
          <RecordFieldRow label="Name" htmlFor={nameId}>
            <Input
              id={nameId}
              value={name}
              maxLength={200}
              autoComplete="off"
              placeholder="Apple"
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? nameErrorId : undefined}
              onChange={(event) => setName(event.target.value)}
            />
            {nameError ? (
              <FieldError id={nameErrorId}>{nameError}</FieldError>
            ) : null}
          </RecordFieldRow>
          <RecordFieldRow label="Logo" htmlFor={logoId}>
            <Input
              id={logoId}
              type="file"
              accept={logoTypes.join(",")}
              onChange={(event) => setLogo(event.target.files?.[0] ?? null)}
            />
            <FieldDescription>
              Optional. PNG, WebP, JPEG or SVG under 512 KB.
            </FieldDescription>
          </RecordFieldRow>
        </RecordFieldSection>
        {error ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </RecordSections>
    </RecordAddSheet>
  )
}
