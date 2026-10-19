import { useId, useRef, useState, type FormEvent, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  Add01Icon,
  CheckmarkCircle02Icon,
  Image01Icon,
  InformationCircleIcon,
  Layers01Icon,
  Package01Icon,
  Tag01Icon,
  TextIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
import { InlineField } from "@/components/inline-field"
import { errorMessage } from "@/components/form-utils"
import {
  RecordPage,
  RecordPageDetails,
  RecordPageIdentity,
  RecordPageTabs,
} from "@/components/record-page"
import {
  NotAdded,
  RecordFieldRow,
  RecordFieldSection,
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { FieldDescription, FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { createBrand, updateBrand } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { Brand } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { encodeLogo, logoTypes } from "./catalog-brand-model"
import { CatalogBrandTile, CatalogProductTile } from "./catalog-registers"
import { catalogCollator, type ProductSummary } from "./catalog-register-model"

type BrandSection = "products" | "details"

/** The viewer's Drawer or Full page choice for brands. */
export const BRAND_LAYOUT_STORAGE_KEY = "kawave.catalog.brand-sheet-layout"

type BrandAction = "add" | "logo" | "status"

const BRAND_ACTIONS: readonly RegisterViewDefinition<BrandAction>[] = [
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
  {
    value: "status",
    label: "Status",
    description: "Deactivate or activate the brand",
    icon: CheckmarkCircle02Icon,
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
    ])
  }
}

/**
 * A brand as a record sheet, like a customer: its logo and name in the
 * header, one-tap actions, then Products and Details. With `adding` and no
 * brand yet, the same sheet holds the add form; once saved it becomes that
 * brand's profile without closing. `nested` renders a product profile
 * opened from the Products tab over this sheet. With `presentation="page"`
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
  nested?: ReactNode
}) {
  const addMode = adding && !brandId
  const open = Boolean(brandId) || adding
  const [shownId, setShownId] = useState(brandId)
  if (brandId && brandId !== shownId) setShownId(brandId)
  const [addShown, setAddShown] = useState(addMode)
  if (addMode && !addShown) setAddShown(true)
  if (brandId && addShown) setAddShown(false)
  const viewId = brandId ?? shownId
  const page = presentation === "page" && !addMode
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

  // A double tap sends one change, never two opposite ones.
  const statusChangePending = useRef(false)
  const [statusPending, setStatusPending] = useState(false)
  async function changeStatus() {
    if (!brand || statusChangePending.current) return
    statusChangePending.current = true
    setStatusPending(true)
    try {
      await save(brand, { is_active: !brand.is_active })
      toast.success(brand.is_active ? "Brand deactivated." : "Brand activated.")
    } catch (cause) {
      toast.error(errorMessage(cause))
    } finally {
      statusChangePending.current = false
      setStatusPending(false)
    }
  }

  if (addMode || (addShown && !open))
    return (
      <BrandAddSheet
        open={addMode}
        onClose={onClose}
        onCloseComplete={() => setAddShown(false)}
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
      case "status":
        return (
          <Button
            type="button"
            variant="view-chip"
            size="view-chip"
            aria-label={brand.is_active ? "Deactivate brand" : "Activate brand"}
            disabled={statusPending}
            onClick={() => void changeStatus()}
          >
            <ActionChipLabel
              icon={CheckmarkCircle02Icon}
              label={brand.is_active ? "Deactivate" : "Activate"}
            />
          </Button>
        )
    }
  }

  const details = brand ? (
    <RecordSections>
      <RecordSection title="Brand">
        <InlineField
          icon={TextIcon}
          label="Name"
          value={brand.name}
          addLabel="Add name"
          editor={{ kind: "text", maxLength: 200 }}
          canEdit={canWrite}
          validate={(value) =>
            value.trim() ? undefined : "Enter the brand name."
          }
          onSave={(value) => save(brand, { name: value.trim() })}
        />
        <RecordRow
          icon={Image01Icon}
          label="Logo"
          actions={
            canWrite ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={logoPending}
                onClick={() => logoInput.current?.click()}
              >
                {brand.has_logo ? "Change" : "Upload"}
              </Button>
            ) : null
          }
        >
          {brand.has_logo ? "Uploaded" : <NotAdded />}
        </RecordRow>
        <RecordRow icon={CheckmarkCircle02Icon} label="Status">
          <StatusDot tone={brand.is_active ? "success" : "muted"}>
            {brand.is_active ? "Active" : "Inactive"}
          </StatusDot>
        </RecordRow>
      </RecordSection>
      <RecordSection title="In the catalog">
        <RecordRow icon={Package01Icon} label="Products">
          {owned.length.toLocaleString("en")}
        </RecordRow>
        <RecordRow icon={Layers01Icon} label="Items">
          {itemCount.toLocaleString("en")}
        </RecordRow>
      </RecordSection>
    </RecordSections>
  ) : null

  const productsTable = brand ? (
    <RecordsTable
      density="register"
      dividers
      caption={`${brand.name} products`}
      rows={owned}
      emptyTitle="No products yet"
      emptyAction={
        canWrite && brand.is_active ? (
          <Button type="button" onClick={() => onAddProduct(brand)}>
            Add product
          </Button>
        ) : undefined
      }
      onRowClick={(row) => onOpenProduct(row.id)}
      columns={[
        {
          id: "name",
          header: "Product",
          cell: (row) => (
            <span className="flex min-w-0 items-center gap-2">
              <CatalogProductTile
                product={row.product}
                serialized={row.serialized}
              />
              <Button
                type="button"
                variant="link"
                size="text-link"
                className="max-w-full min-w-0 shrink whitespace-nowrap"
                aria-label={`Show ${row.product.name}`}
                onClick={(event) => {
                  event.stopPropagation()
                  onOpenProduct(row.id)
                }}
              >
                <bdi className="min-w-0 truncate">{row.product.name}</bdi>
              </Button>
            </span>
          ),
        },
        {
          id: "items",
          header: "Items",
          numeric: true,
          cell: (row) => row.items.length.toLocaleString("en"),
        },
        {
          id: "status",
          header: "Status",
          kind: "status",
          hideOnMobile: true,
          cell: (row) => (
            <StatusDot tone={row.product.is_active ? "success" : "muted"}>
              {row.product.is_active ? "Active" : "Archived"}
            </StatusDot>
          ),
        },
      ]}
    />
  ) : null

  const description = brand
    ? [
        `${owned.length.toLocaleString("en")} ${owned.length === 1 ? "product" : "products"}`,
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

  const headerActions = brand ? (
    <>
      {sheetLayout.showMenu ? (
        <SheetLayoutMenu
          layout={page ? "page" : "drawer"}
          onLayoutChange={sheetLayout.setLayout}
        />
      ) : null}
      {canWrite ? (
        <SheetMoreMenu label="More brand actions">
          <DropdownMenuGroup>
            {brand.is_active ? (
              <DropdownMenuItem onClick={() => onAddProduct(brand)}>
                Add product
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onClick={() => logoInput.current?.click()}>
              {brand.has_logo ? "Change logo" : "Upload logo"}
            </DropdownMenuItem>
            {brand.has_logo ? (
              <DropdownMenuItem onClick={() => void removeLogo()}>
                Remove logo
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem
              disabled={statusPending}
              onClick={() => void changeStatus()}
            >
              {brand.is_active ? "Deactivate brand" : "Activate brand"}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </SheetMoreMenu>
      ) : null}
    </>
  ) : undefined

  const missing =
    viewId && loading ? (
      <p role="status" className="text-sm text-foreground/70">
        Loading brand…
      </p>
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
            <BrandSections
              key={brand.id}
              layout="page"
              details={details}
              products={productsTable}
            />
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
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={brand?.name ?? "Brand"}
      headerLayout="record"
      titleLeading={
        brand ? (
          <CatalogBrandTile
            brandId={brand.id}
            hasLogo={brand.has_logo}
            name={brand.name}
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
      {brand ? (
        <BrandSections
          key={brand.id}
          layout="sheet"
          details={details}
          products={productsTable}
        />
      ) : (
        missing
      )}
      {logoFile}
      {nested}
    </FormSheet>
  )
}

/**
 * The brand's tabs: Products, plus Details in the drawer (the full page
 * shows the details in its left column).
 */
function BrandSections({
  layout,
  details,
  products,
}: {
  layout: "sheet" | "page"
  details: ReactNode
  products: ReactNode
}) {
  const fullPage = layout === "page"
  const [section, setSection] = useState<BrandSection>("products")
  return (
    <Tabs
      value={fullPage ? "products" : section}
      onValueChange={(value) => setSection(value as BrandSection)}
      className="min-w-0"
    >
      <RecordPageTabs
        layout={layout}
        list={
          <TabsList variant="bar" aria-label="Brand sections">
            <TabsTrigger value="products">
              <HugeiconsIcon icon={Package01Icon} aria-hidden="true" />
              Products
            </TabsTrigger>
            {fullPage ? null : (
              <TabsTrigger value="details">
                <HugeiconsIcon
                  icon={InformationCircleIcon}
                  aria-hidden="true"
                />
                Details
              </TabsTrigger>
            )}
          </TabsList>
        }
      >
        <TabsContent value="products" className={fullPage ? "mt-0" : "mt-2"}>
          {products}
        </TabsContent>
        {fullPage ? null : (
          <TabsContent value="details" className="mt-2">
            {details}
          </TabsContent>
        )}
      </RecordPageTabs>
    </Tabs>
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
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      onCloseComplete={() => {
        reset()
        onCloseComplete()
      }}
      title="Add brand"
      headerLayout="record"
      titleLeading={
        <Avatar>
          <AvatarFallback>
            <HugeiconsIcon icon={Tag01Icon} aria-hidden="true" />
          </AvatarFallback>
        </Avatar>
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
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
          <RecordFieldRow icon={TextIcon} label="Name" htmlFor={nameId}>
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
          <RecordFieldRow icon={Image01Icon} label="Logo" htmlFor={logoId}>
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
    </FormSheet>
  )
}
