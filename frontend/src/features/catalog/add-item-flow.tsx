import { useEffect, useMemo, useRef, useState } from "react"
import { Add01Icon, PrinterIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { MoneyText } from "@/components/money-text"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { TaskActionBar } from "@/components/task-action-bar"
import { SectionTitle } from "@/components/workspace-heading"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { RecordPanel } from "@/components/ui/record-panel"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useStepSheetClose } from "@/hooks/use-step-sheet-close"
import {
  createProduct,
  createService,
  createVariant,
  fetchCatalogBaseUnits,
  fetchCatalogCategories,
  fetchProductTrims,
  fetchProducts,
  fetchVariants,
  replaceItemPricing,
} from "@/lib/api"
import { moneyPositive, parseStaffMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import type { Product, Variant } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { BrandPicker } from "./brand-picker"
import { CatalogLabelSample } from "./catalog-label-print"
import { canPrintAsBarcode, fitsStandardLabel } from "./label-barcode"
import { suggestItemCode, uniqueItemCode } from "./item-code"

export type NewItemKind = "device" | "accessory" | "service"

export type SavedItem = {
  variant: Variant
  product: Product
  /** False when the item saved but its selling price did not. */
  priceSaved: boolean
}

type BarcodeSource = "shop" | "box"

/** Sentinel for the trailing "Add new product" row in the product search. */
const NEW_PRODUCT = "__new_product__"

const KIND_CHOICES: {
  value: NewItemKind
  title: string
  description: string
}[] = [
  {
    value: "device",
    title: "Device",
    description:
      "Phones, tablets and laptops. Each one has an IMEI or serial number.",
  },
  {
    value: "accessory",
    title: "Accessory",
    description: "Cases, cables and chargers. Counted by quantity.",
  },
  {
    value: "service",
    title: "Service",
    description: "A repair or setup fee. No stock.",
  },
]

const BARCODE_CHOICES: {
  value: BarcodeSource
  title: string
  description: string
}[] = [
  {
    value: "shop",
    title: "Print a shop barcode",
    description:
      "Made from the item code. Print labels after saving and stick one on each item.",
  },
  {
    value: "box",
    title: "Use the barcode on the box",
    description:
      "Scan the maker’s barcode so the box itself scans at the counter.",
  },
]

function productBrand(product: Product): string {
  return product.brand_name ?? product.brand
}

function productLabel(product: Product): string {
  const brand = productBrand(product)
  return brand ? `${brand} · ${product.name}` : product.name
}

function sameText(left: string, right: string): boolean {
  return left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase()
}

/** Matches the backend barcode rule: 1–80 characters, no control characters. */
function barcodeFormatError(value: string): string | null {
  if (value.length > 80) return "A barcode can have at most 80 characters."
  // oxlint-disable-next-line no-control-regex -- control characters are exactly what the rule rejects
  if (/[\u0000-\u001f\u007f]/.test(value))
    return "This barcode has characters a scanner can’t send. Scan it again."
  return null
}

/**
 * Add item: one guided sheet for devices, accessories and services. An item
 * is saved with its selling price and barcode, so its label can be printed
 * straight away. In `purchase` mode the sheet adds the saved item to the
 * purchase being entered instead of showing the done screen.
 */
export function AddItemSheet({
  open,
  onOpenChange,
  purpose = "catalog",
  initialProductId,
  initialBrand = null,
  initialKind,
  onOpenModelFamily,
  onSaved,
  onPrintLabels,
  onAddAnother,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  purpose?: "catalog" | "purchase"
  /** Fixes the product, e.g. Add item from a product row. */
  initialProductId?: string
  /** Starts a new product under this product's brand. */
  initialBrand?: Product | null
  initialKind?: Exclude<NewItemKind, "service">
  onOpenModelFamily?: () => void
  onSaved?: (saved: SavedItem) => void
  onPrintLabels?: (variant: Variant) => void
  onAddAnother?: (productId: string) => void
}) {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  const products = useQuery({
    queryKey: keys.products,
    queryFn: fetchProducts,
    enabled: open,
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
    enabled: open,
  })
  const baseUnits = useQuery({
    queryKey: keys.catalogBaseUnits,
    queryFn: fetchCatalogBaseUnits,
    enabled: open,
  })
  const allProducts = useMemo(() => products.data ?? [], [products.data])
  const allVariants = useMemo(() => variants.data ?? [], [variants.data])

  const contextual = Boolean(initialProductId)
  const [startKind] = useState<NewItemKind>(() => {
    if (initialKind) return initialKind
    if (!initialProductId) return "device"
    const siblings = (
      queryClient.getQueryData<Variant[]>(keys.variants) ?? []
    ).filter((variant) => variant.product_id === initialProductId)
    return siblings.length > 0 &&
      siblings.every((variant) => variant.tracking_mode === "quantity")
      ? "accessory"
      : "device"
  })
  const [step, setStep] = useState(contextual ? 1 : 0)
  const [kind, setKind] = useState<NewItemKind>(startKind)
  const isService = kind === "service"

  // What are you adding?
  const [productId, setProductId] = useState(initialProductId ?? "")
  const [productQuery, setProductQuery] = useState("")
  const [newProductName, setNewProductName] = useState<string | null>(
    initialBrand ? "" : null
  )
  const [brandId, setBrandId] = useState<string | null>(
    initialBrand?.brand_id ?? null
  )
  const [brandName, setBrandName] = useState(
    initialBrand ? productBrand(initialBrand) : ""
  )
  const [categoryId, setCategoryId] = useState("")

  // Details and price
  const [color, setColor] = useState("")
  const [storage, setStorage] = useState("")
  const [storageUnit, setStorageUnit] = useState("GB")
  const [itemName, setItemName] = useState("")
  const [price, setPrice] = useState("")
  const [identifierKind, setIdentifierKind] = useState<"imei" | "serial">(
    "imei"
  )
  const [trimId, setTrimId] = useState("")
  const [baseUnitId, setBaseUnitId] = useState("")
  const [moreOpen, setMoreOpen] = useState(false)

  // Barcode and label
  const [itemCode, setItemCode] = useState<string | null>(null)
  const [barcodeSource, setBarcodeSource] = useState<BarcodeSource>(
    purpose === "purchase" ? "box" : "shop"
  )
  const [boxBarcode, setBoxBarcode] = useState("")

  const [serviceName, setServiceName] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<SavedItem | null>(null)
  // A product created by a save whose item then failed is reused on retry.
  const createdProduct = useRef<Product | null>(null)

  const product = allProducts.find((entry) => entry.id === productId)
  const creatingProduct = newProductName !== null && !product
  const selectedBrand = product ? productBrand(product) : brandName
  const selectedProductName = product
    ? product.name
    : (newProductName ?? "").trim()
  const siblings = product
    ? allVariants.filter((variant) => variant.product_id === product.id)
    : []
  const activeProducts = useMemo(
    () => allProducts.filter((entry) => entry.is_active),
    [allProducts]
  )
  const duplicateProduct =
    creatingProduct && brandId && selectedProductName
      ? activeProducts.find(
          (entry) =>
            entry.brand_id === brandId &&
            sameText(entry.name, selectedProductName)
        )
      : undefined

  const trims = useQuery({
    queryKey: businessQueryKey(["catalog", "trims", productId]),
    queryFn: () => fetchProductTrims(productId),
    enabled: open && Boolean(product) && !isService,
  })
  const activeTrims = (trims.data ?? []).filter((trim) => trim.is_active)
  const editionName = activeTrims.find((trim) => trim.id === trimId)?.name ?? ""
  const unitOptions = (baseUnits.data ?? [])
    .filter((unit) => unit.is_active)
    .map((unit) => ({ value: unit.id, label: `${unit.name} (${unit.symbol})` }))

  const storageError =
    storage.trim() &&
    (!/^\d+(\.\d+)?$/.test(storage.trim()) || Number(storage) <= 0)
      ? "Enter the storage as a number, like 256."
      : null
  const generatedName =
    kind === "device"
      ? [storage.trim() ? `${storage.trim()} ${storageUnit}` : "", color.trim()]
          .filter(Boolean)
          .join(" · ")
      : ""
  const resolvedName = (itemName.trim() || generatedName).trim()
  const nameTaken = siblings.some((variant) =>
    sameText(variant.name, resolvedName)
  )
  const canonicalPrice = price.trim() ? parseStaffMoney(price) : null
  const priceError =
    price.trim() && !(canonicalPrice && moneyPositive(canonicalPrice))
      ? "Enter a price above zero with up to 2 decimals, like 3499 or 12.50."
      : null

  const takenCodes = useMemo(
    () =>
      allVariants.flatMap((variant) =>
        variant.barcode ? [variant.sku, variant.barcode] : [variant.sku]
      ),
    [allVariants]
  )
  const suggestedCode = uniqueItemCode(
    suggestItemCode({
      brand: selectedBrand,
      product: selectedProductName,
      edition: editionName,
      name: resolvedName,
      storage: kind === "device" ? storage : "",
      storageUnit,
      color: kind === "device" ? color : "",
    }),
    takenCodes
  )
  const code = (itemCode ?? suggestedCode).trim()
  const codeOwner = allVariants.find(
    (variant) =>
      sameText(variant.sku, code) ||
      (Boolean(variant.barcode) && sameText(variant.barcode ?? "", code))
  )
  const codeError = !code
    ? "Enter an item code."
    : code.length > 200
      ? "An item code can have at most 200 characters."
      : codeOwner
        ? `Another item already uses this code (${codeOwner.name}). Enter a different one.`
        : barcodeSource === "shop" && !canPrintAsBarcode(code)
          ? "Use English letters, numbers and dashes so the code prints as a barcode."
          : null
  const codeTooLong =
    barcodeSource === "shop" && !codeError && !fitsStandardLabel(code)

  const box = boxBarcode.trim()
  const boxOwner = box
    ? allVariants.find(
        (variant) => variant.barcode === box || variant.sku === box
      )
    : undefined
  const boxError =
    barcodeSource !== "box" || !box
      ? null
      : (barcodeFormatError(box) ??
        (boxOwner
          ? `This barcode already belongs to ${boxOwner.name} (${boxOwner.sku}).`
          : null))
  const savedBarcode = barcodeSource === "shop" ? code : box

  const productStepValid = isService
    ? true
    : Boolean(product) ||
      Boolean(
        creatingProduct && selectedProductName && brandId && !duplicateProduct
      )
  const detailsValid = isService
    ? Boolean(serviceName.trim()) && !priceError
    : Boolean(resolvedName) &&
      resolvedName.length <= 200 &&
      !storageError &&
      !priceError
  const barcodeValid =
    !codeError && (barcodeSource === "shop" || (Boolean(box) && !boxError))

  const moreAvailable =
    (Boolean(product) && activeTrims.length > 0) ||
    (kind === "accessory" && unitOptions.length > 0)
  const moreExpanded = moreOpen || Boolean(trimId) || Boolean(baseUnitId)

  const dirty =
    !saved &&
    Boolean(
      kind !== startKind ||
      (!contextual && productId) ||
      (newProductName ?? "").trim() ||
      (!initialBrand && brandId) ||
      categoryId ||
      color.trim() ||
      storage.trim() ||
      itemName.trim() ||
      price.trim() ||
      itemCode !== null ||
      box ||
      trimId ||
      baseUnitId ||
      serviceName.trim()
    )

  function chooseKind(next: NewItemKind) {
    setKind(next)
    setError(null)
    if (next !== "accessory") setBaseUnitId("")
  }

  function chooseProduct(nextId: string) {
    setProductId(nextId)
    setNewProductName(null)
    setTrimId("")
    setError(null)
  }

  function startNewProduct() {
    const typed = productQuery.trim()
    setProductId("")
    setNewProductName(
      typed && !activeProducts.some((entry) => productLabel(entry) === typed)
        ? typed
        : ""
    )
    setError(null)
  }

  async function invalidateCatalog() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.products }),
      queryClient.invalidateQueries({ queryKey: keys.variants }),
      queryClient.invalidateQueries({ queryKey: keys.catalogUnitProfiles }),
      queryClient.invalidateQueries({ queryKey: keys.sellVariants }),
    ])
  }

  async function saveItem() {
    if (pending || !productStepValid || !detailsValid || !barcodeValid) return
    setPending(true)
    setError(null)
    try {
      let target = product ?? createdProduct.current
      if (!target) {
        const created = await businessAction(() =>
          createProduct({
            name: selectedProductName,
            brand_id: brandId,
            category_id: categoryId || null,
          })
        )
        createdProduct.current = created
        queryClient.setQueryData<Product[]>(keys.products, (current) =>
          current ? [...current, created] : current
        )
        // The product now exists: choose it, so a retry after a failed item
        // save does not report it as a duplicate.
        setProductId(created.id)
        setNewProductName(null)
        target = created
      }
      const productForItem = target
      const variant = await businessAction(() =>
        createVariant(productForItem.id, {
          sku: code,
          barcode: savedBarcode || null,
          name: resolvedName,
          tracking_mode: kind === "device" ? "serialized" : "quantity",
          condition_default: "new",
          required_identifier_kind: kind === "device" ? identifierKind : null,
          base_unit_id: kind === "accessory" ? baseUnitId || null : null,
          trim_id: trimId || null,
        })
      )
      let savedVariant = variant
      let priceSaved = true
      if (canonicalPrice) {
        try {
          await businessAction(() =>
            replaceItemPricing("variant", variant.id, {
              base_selling_price: canonicalPrice,
              group_prices: [],
            })
          )
          savedVariant = { ...variant, base_selling_price: canonicalPrice }
        } catch {
          priceSaved = false
        }
      }
      createdProduct.current = null
      // Pickers and the label dialog see the item before the refetch lands.
      queryClient.setQueryData<Variant[]>(keys.variants, (current) =>
        current
          ? [
              ...current.filter((entry) => entry.id !== savedVariant.id),
              savedVariant,
            ]
          : current
      )
      void invalidateCatalog()
      const result = {
        variant: savedVariant,
        product: productForItem,
        priceSaved,
      }
      onSaved?.(result)
      if (purpose === "purchase") {
        toast.success(
          priceSaved
            ? `${resolvedName} saved to the catalog and chosen for this purchase.`
            : `${resolvedName} saved and chosen, but its price wasn’t saved. Set it in Catalog.`
        )
        onOpenChange(false)
      } else {
        setSaved(result)
      }
    } catch (err) {
      setError(errorMessage(err, "The item wasn’t saved. Try again."))
    } finally {
      setPending(false)
    }
  }

  async function saveService() {
    if (pending || !detailsValid) return
    setPending(true)
    setError(null)
    try {
      const service = await businessAction(() =>
        createService({ name: serviceName.trim() })
      )
      let priceSaved = true
      if (canonicalPrice) {
        try {
          await businessAction(() =>
            replaceItemPricing("service", service.id, {
              base_selling_price: canonicalPrice,
              group_prices: [],
            })
          )
        } catch {
          priceSaved = false
        }
      }
      void queryClient.invalidateQueries({ queryKey: keys.services })
      void queryClient.invalidateQueries({ queryKey: keys.sellServices })
      if (priceSaved) toast.success("Service saved")
      else
        toast.warning(
          "Service saved, but its price wasn’t saved. Set it in Manage pricing."
        )
      onOpenChange(false)
    } catch (err) {
      setError(errorMessage(err, "The service wasn’t saved. Try again."))
    } finally {
      setPending(false)
    }
  }

  const kindChoices =
    purpose === "purchase"
      ? KIND_CHOICES.filter((choice) => choice.value !== "service")
      : KIND_CHOICES
  const productContext = [selectedBrand, selectedProductName]
    .filter(Boolean)
    .join(" · ")
  const title = purpose === "purchase" ? "New item" : "Add item"
  const description = saved
    ? undefined
    : contextual
      ? `Add an item to ${productContext || "this product"}.`
      : purpose === "purchase"
        ? "It is saved to the catalog and added to this purchase."
        : "Save it with its price and barcode, then print its labels."

  const steps = isService
    ? [
        {
          title: "What are you adding?",
          description: "Choose the type.",
        },
        {
          title: "Service details",
          description: "Name and price.",
          valid: detailsValid,
          hint: "Enter the service name. A price must be above zero.",
        },
      ]
    : [
        {
          title: "What are you adding?",
          description: "Choose the type and product.",
          valid: productStepValid,
          hint: creatingProduct
            ? "Enter the product name and choose its brand."
            : "Choose a product, or add a new one.",
        },
        {
          title: "Details and price",
          description: "Name the item and set its price.",
          valid: detailsValid,
          hint: "Enter the item name. A price must be above zero.",
        },
        {
          title: "Barcode and label",
          description: "Choose its barcode and check the label.",
          valid: barcodeValid,
          hint:
            barcodeSource === "box" && !box
              ? "Scan or type the barcode on the box."
              : "Fix the item code or barcode to save.",
        },
      ]

  return (
    <FormSheet
      motion="layered"
      open={open}
      stepFooter
      onOpenChange={onOpenChange}
      title={saved ? "Item saved" : title}
      description={description}
      dirty={dirty}
      pending={pending}
      footer={null}
    >
      {saved ? (
        <SavedItemPanel
          saved={saved}
          onPrintLabels={onPrintLabels}
          onAddAnother={onAddAnother}
        />
      ) : (
        <StepFlow
          fill
          pending={pending}
          step={Math.min(step, steps.length - 1)}
          onStepChange={setStep}
          steps={steps}
          finalAction={
            <Button
              type="button"
              disabled={
                pending ||
                (isService
                  ? !detailsValid
                  : !productStepValid || !detailsValid || !barcodeValid)
              }
              onClick={() => void (isService ? saveService() : saveItem())}
            >
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {isService
                ? "Save service"
                : purpose === "purchase"
                  ? "Add to purchase"
                  : "Save item"}
            </Button>
          }
        >
          <StepPanel step={0}>
            <FieldGroup>
              <FieldSet>
                <FieldLegend variant="label">Type</FieldLegend>
                <RadioGroup
                  value={kind}
                  onValueChange={(value) => {
                    const choice = kindChoices.find(
                      (entry) => entry.value === value
                    )
                    if (choice) chooseKind(choice.value)
                  }}
                >
                  {kindChoices.map((choice) => (
                    <FieldLabel
                      key={choice.value}
                      htmlFor={`new-item-kind-${choice.value}`}
                    >
                      <Field orientation="horizontal">
                        <RadioGroupItem
                          value={choice.value}
                          id={`new-item-kind-${choice.value}`}
                        />
                        <FieldContent>
                          <span>{choice.title}</span>
                          <FieldDescription>
                            {choice.description}
                          </FieldDescription>
                        </FieldContent>
                      </Field>
                    </FieldLabel>
                  ))}
                </RadioGroup>
              </FieldSet>

              {isService ? null : creatingProduct ? (
                <FieldSet>
                  <FieldLegend variant="label">New product</FieldLegend>
                  <FieldGroup>
                    <Field
                      data-invalid={Boolean(duplicateProduct) || undefined}
                    >
                      <FieldLabel htmlFor="new-product-name">
                        Product name
                      </FieldLabel>
                      <Input
                        id="new-product-name"
                        value={newProductName ?? ""}
                        autoComplete="off"
                        placeholder={
                          kind === "device" ? "iPhone 15" : "USB-C cable"
                        }
                        aria-invalid={Boolean(duplicateProduct)}
                        onChange={(event) =>
                          setNewProductName(event.target.value)
                        }
                      />
                      {duplicateProduct ? (
                        <FieldError>
                          This product is already in the catalog.{" "}
                          <Button
                            type="button"
                            variant="link"
                            size="text-link"
                            onClick={() => chooseProduct(duplicateProduct.id)}
                          >
                            Use {duplicateProduct.name}
                          </Button>
                        </FieldError>
                      ) : (
                        <FieldDescription>
                          The model or accessory, without color or storage.
                        </FieldDescription>
                      )}
                    </Field>
                    <BrandPicker
                      id="new-product-brand"
                      brandId={brandId}
                      brandName={brandName}
                      canWrite
                      requiredBrand
                      onChange={(id, name) => {
                        setBrandId(id)
                        setBrandName(name)
                      }}
                    />
                    <Field>
                      <FieldLabel htmlFor="new-product-category">
                        Category
                      </FieldLabel>
                      <AppSelect
                        id="new-product-category"
                        value={categoryId}
                        onChange={setCategoryId}
                        placeholder="No category"
                        clearLabel="No category"
                        options={(categories.data ?? []).map((category) => ({
                          value: category.id,
                          label: category.name,
                        }))}
                      />
                      <FieldDescription>Optional.</FieldDescription>
                    </Field>
                  </FieldGroup>
                  <Button
                    type="button"
                    variant="link"
                    size="text-link"
                    className="self-start"
                    onClick={() => {
                      setNewProductName(null)
                      if (!initialBrand) {
                        setBrandId(null)
                        setBrandName("")
                      }
                    }}
                  >
                    Search existing products instead
                  </Button>
                </FieldSet>
              ) : (
                <ProductSearch
                  products={activeProducts}
                  variants={allVariants}
                  value={productId}
                  disabled={contextual}
                  onQueryChange={setProductQuery}
                  onSelect={chooseProduct}
                  onCreate={startNewProduct}
                />
              )}

              {!isService && product && siblings.length > 0 ? (
                <p className="text-sm text-muted-foreground">
                  Already in the catalog:{" "}
                  {siblings
                    .slice(0, 4)
                    .map((variant) => variant.name)
                    .join(", ")}
                  {siblings.length > 4
                    ? ` and ${siblings.length - 4} more`
                    : ""}
                  .
                </p>
              ) : null}

              {purpose === "catalog" &&
              !contextual &&
              !isService &&
              onOpenModelFamily ? (
                <p className="text-sm text-muted-foreground">
                  New model in several colors or sizes?{" "}
                  <Button
                    type="button"
                    variant="link"
                    size="text-link"
                    onClick={onOpenModelFamily}
                  >
                    Add model and items
                  </Button>
                </p>
              ) : null}
            </FieldGroup>
          </StepPanel>

          <StepPanel step={1}>
            {isService ? (
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="new-service-name">
                    Service name
                  </FieldLabel>
                  <Input
                    id="new-service-name"
                    value={serviceName}
                    autoComplete="off"
                    placeholder="Screen replacement"
                    onChange={(event) => setServiceName(event.target.value)}
                  />
                </Field>
                <PriceField
                  value={price}
                  onChange={setPrice}
                  error={priceError}
                  description="Optional. Leave empty to enter the price at each sale."
                />
              </FieldGroup>
            ) : (
              <FieldGroup>
                {productContext ? (
                  <p className="text-sm text-muted-foreground">
                    For <bdi>{productContext}</bdi>
                  </p>
                ) : null}
                {kind === "device" ? (
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-6">
                    <Field className="col-span-2">
                      <FieldLabel htmlFor="new-item-color">Color</FieldLabel>
                      <Input
                        id="new-item-color"
                        value={color}
                        autoComplete="off"
                        placeholder="Black"
                        onChange={(event) => setColor(event.target.value)}
                      />
                    </Field>
                    <Field data-invalid={Boolean(storageError) || undefined}>
                      <FieldLabel htmlFor="new-item-storage">
                        Storage
                      </FieldLabel>
                      <Input
                        id="new-item-storage"
                        inputMode="decimal"
                        value={storage}
                        autoComplete="off"
                        placeholder="256"
                        aria-invalid={Boolean(storageError)}
                        onChange={(event) => setStorage(event.target.value)}
                      />
                      {storageError ? (
                        <FieldError>{storageError}</FieldError>
                      ) : null}
                    </Field>
                    <Field>
                      <FieldLabel id="new-item-storage-unit-label">
                        Unit
                      </FieldLabel>
                      <ToggleGroup
                        variant="outline"
                        aria-labelledby="new-item-storage-unit-label"
                        value={[storageUnit]}
                        onValueChange={(next) => {
                          if (next[0]) setStorageUnit(next[0])
                        }}
                      >
                        <ToggleGroupItem value="GB">GB</ToggleGroupItem>
                        <ToggleGroupItem value="TB">TB</ToggleGroupItem>
                      </ToggleGroup>
                    </Field>
                  </div>
                ) : null}
                <Field>
                  <FieldLabel htmlFor="new-item-name">Item name</FieldLabel>
                  <Input
                    id="new-item-name"
                    value={itemName || generatedName}
                    autoComplete="off"
                    placeholder={
                      kind === "device" ? "256 GB · Black" : "1 m, white"
                    }
                    onChange={(event) => setItemName(event.target.value)}
                  />
                  <FieldDescription>
                    {nameTaken
                      ? "This product already has an item with this name. Check it isn’t the same item."
                      : kind === "device"
                        ? "Filled in from storage and color. You can change it."
                        : "What makes this item different, like length or color."}
                  </FieldDescription>
                </Field>
                <PriceField
                  value={price}
                  onChange={setPrice}
                  error={priceError}
                  description="Optional. Printed on the label. Leave empty to enter the price at each sale."
                />
                {kind === "device" ? (
                  <FieldSet>
                    <FieldLegend variant="label">
                      Each device is recorded by
                    </FieldLegend>
                    <RadioGroup
                      value={identifierKind}
                      onValueChange={(value) => {
                        if (value === "imei" || value === "serial")
                          setIdentifierKind(value)
                      }}
                    >
                      <Field orientation="horizontal">
                        <RadioGroupItem value="imei" id="new-item-id-imei" />
                        <FieldLabel htmlFor="new-item-id-imei">
                          IMEI{" "}
                          <span className="text-muted-foreground">
                            · phones and cellular tablets
                          </span>
                        </FieldLabel>
                      </Field>
                      <Field orientation="horizontal">
                        <RadioGroupItem
                          value="serial"
                          id="new-item-id-serial"
                        />
                        <FieldLabel htmlFor="new-item-id-serial">
                          Serial number{" "}
                          <span className="text-muted-foreground">
                            · laptops, watches and others
                          </span>
                        </FieldLabel>
                      </Field>
                    </RadioGroup>
                  </FieldSet>
                ) : null}
                {moreAvailable ? (
                  <Collapsible open={moreExpanded} onOpenChange={setMoreOpen}>
                    <CollapsibleTrigger
                      render={
                        <Button type="button" variant="ghost" size="sm" />
                      }
                    >
                      More details
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <FieldGroup className="mt-4">
                        {product && activeTrims.length > 0 ? (
                          <Field>
                            <FieldLabel htmlFor="new-item-edition">
                              Edition
                            </FieldLabel>
                            <AppSelect
                              id="new-item-edition"
                              value={trimId}
                              onChange={setTrimId}
                              placeholder="No edition"
                              clearLabel="No edition"
                              options={activeTrims.map((trim) => ({
                                value: trim.id,
                                label: trim.name,
                              }))}
                            />
                            <FieldDescription>
                              Optional. Like Pro or Pro Max.
                            </FieldDescription>
                          </Field>
                        ) : null}
                        {kind === "accessory" && unitOptions.length > 0 ? (
                          <Field>
                            <FieldLabel htmlFor="new-item-unit">
                              Unit
                            </FieldLabel>
                            <AppSelect
                              id="new-item-unit"
                              value={baseUnitId}
                              onChange={setBaseUnitId}
                              placeholder="No unit"
                              clearLabel="No unit"
                              options={unitOptions}
                            />
                            <FieldDescription>
                              Optional. How one is counted, like each or metre.
                            </FieldDescription>
                          </Field>
                        ) : null}
                      </FieldGroup>
                    </CollapsibleContent>
                  </Collapsible>
                ) : null}
              </FieldGroup>
            )}
          </StepPanel>

          {isService ? null : (
            <StepPanel step={2}>
              <FieldGroup>
                <Field data-invalid={Boolean(codeError) || undefined}>
                  <FieldLabel htmlFor="new-item-code">Item code</FieldLabel>
                  <Input
                    id="new-item-code"
                    value={itemCode ?? suggestedCode}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={Boolean(codeError)}
                    onChange={(event) => setItemCode(event.target.value)}
                  />
                  {codeError ? (
                    <FieldError>{codeError}</FieldError>
                  ) : (
                    <FieldDescription>
                      {itemCode === null
                        ? "Suggested from the product. Each item has its own code."
                        : "Each item has its own code."}
                    </FieldDescription>
                  )}
                </Field>
                <FieldSet>
                  <FieldLegend variant="label">Barcode</FieldLegend>
                  <RadioGroup
                    value={barcodeSource}
                    onValueChange={(value) => {
                      if (value === "shop" || value === "box")
                        setBarcodeSource(value)
                    }}
                  >
                    {BARCODE_CHOICES.map((choice) => (
                      <FieldLabel
                        key={choice.value}
                        htmlFor={`new-item-barcode-${choice.value}`}
                      >
                        <Field orientation="horizontal">
                          <RadioGroupItem
                            value={choice.value}
                            id={`new-item-barcode-${choice.value}`}
                          />
                          <FieldContent>
                            <span>{choice.title}</span>
                            <FieldDescription>
                              {choice.description}
                            </FieldDescription>
                          </FieldContent>
                        </Field>
                      </FieldLabel>
                    ))}
                  </RadioGroup>
                </FieldSet>
                {barcodeSource === "box" ? (
                  <Field data-invalid={Boolean(boxError) || undefined}>
                    <FieldLabel htmlFor="new-item-box-barcode">
                      Barcode on the box
                    </FieldLabel>
                    <Input
                      id="new-item-box-barcode"
                      value={boxBarcode}
                      autoComplete="off"
                      spellCheck={false}
                      enterKeyHint="done"
                      aria-invalid={Boolean(boxError)}
                      onChange={(event) => setBoxBarcode(event.target.value)}
                      onKeyDown={(event) => {
                        // Scanners end with Enter; keep the sheet open.
                        if (event.key === "Enter") event.preventDefault()
                      }}
                    />
                    {boxError ? (
                      <FieldError>{boxError}</FieldError>
                    ) : (
                      <FieldDescription>
                        Scan it, or type the numbers under the bars.
                      </FieldDescription>
                    )}
                  </Field>
                ) : null}
                {codeTooLong ? (
                  <Alert variant="warning">
                    <AlertTitle>
                      This code is long for a 60 × 40 mm label
                    </AlertTitle>
                    <AlertDescription>
                      Shorten the item code, or print on the wide label size.
                    </AlertDescription>
                  </Alert>
                ) : null}
                <section
                  aria-labelledby="new-item-label-heading"
                  className="flex flex-col gap-3"
                >
                  <SectionTitle level={3} size="sm" id="new-item-label-heading">
                    Label preview
                  </SectionTitle>
                  <CatalogLabelSample
                    brand={selectedBrand}
                    productName={selectedProductName}
                    variantName={resolvedName}
                    sku={code}
                    barcode={savedBarcode || null}
                    price={canonicalPrice}
                  />
                  <p className="text-xs text-muted-foreground">
                    {purpose === "purchase"
                      ? "Shown at 60 × 40 mm. Print labels for what arrives after you save the purchase."
                      : "Shown at 60 × 40 mm. Choose the size and number of labels when you print."}
                  </p>
                </section>
              </FieldGroup>
            </StepPanel>
          )}

          {error ? (
            <Alert variant="destructive" className="mt-6">
              <AlertTitle>Not saved</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </StepFlow>
      )}
    </FormSheet>
  )
}

function PriceField({
  value,
  onChange,
  error,
  description,
}: {
  value: string
  onChange: (value: string) => void
  error: string | null
  description: string
}) {
  return (
    <Field data-invalid={Boolean(error) || undefined}>
      <FieldLabel htmlFor="new-item-price">Selling price</FieldLabel>
      <InputGroup>
        <InputGroupAddon>
          <InputGroupText>QAR</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          id="new-item-price"
          inputMode="decimal"
          value={value}
          autoComplete="off"
          placeholder="0.00"
          aria-invalid={Boolean(error)}
          onChange={(event) => onChange(event.target.value)}
        />
      </InputGroup>
      {error ? (
        <FieldError>{error}</FieldError>
      ) : (
        <FieldDescription>{description}</FieldDescription>
      )}
    </Field>
  )
}

function ProductSearch({
  products,
  variants,
  value,
  disabled,
  onQueryChange,
  onSelect,
  onCreate,
}: {
  products: Product[]
  variants: Variant[]
  value: string
  disabled: boolean
  onQueryChange: (query: string) => void
  onSelect: (productId: string) => void
  onCreate: () => void
}) {
  const [query, setQuery] = useState("")
  const byId = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products]
  )
  const itemCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const variant of variants) {
      counts.set(variant.product_id, (counts.get(variant.product_id) ?? 0) + 1)
    }
    return counts
  }, [variants])
  const selected = byId.get(value)
  const typed = query.trim()
  // An exact name match is offered as itself, not as a new product.
  const offersTyped =
    Boolean(typed) &&
    typed !== (selected ? productLabel(selected) : "") &&
    !products.some((product) => sameText(product.name, typed))
  const items = useMemo(
    () => [...products.map((product) => product.id), NEW_PRODUCT],
    [products]
  )

  function labelFor(id: string): string {
    if (id === NEW_PRODUCT)
      return offersTyped ? `Add new product “${typed}”` : "Add a new product"
    const product = byId.get(id)
    return product ? productLabel(product) : ""
  }

  useEffect(() => {
    onQueryChange(query)
  }, [onQueryChange, query])

  return (
    <Field>
      <FieldLabel htmlFor="new-item-product">Product</FieldLabel>
      <Combobox<string>
        items={items}
        value={value || null}
        onValueChange={(next) => {
          if (next === NEW_PRODUCT) {
            onCreate()
            return
          }
          if (next) onSelect(next)
        }}
        itemToStringLabel={labelFor}
        filter={(id, search) =>
          id === NEW_PRODUCT ||
          labelFor(id)
            .toLocaleLowerCase()
            .includes(search.trim().toLocaleLowerCase())
        }
        onInputValueChange={setQuery}
        disabled={disabled}
        autoHighlight
      >
        <ComboboxInput
          id="new-item-product"
          placeholder="Search products, like iPhone 15"
          className="w-full"
          disabled={disabled}
          triggerLabel="Show products"
        />
        <ComboboxContent>
          <ComboboxEmpty>No matching products</ComboboxEmpty>
          <ComboboxList>
            {(id: string) =>
              id === NEW_PRODUCT ? (
                <ComboboxItem key={id} value={id}>
                  <HugeiconsIcon icon={Add01Icon} aria-hidden="true" />
                  {labelFor(id)}
                </ComboboxItem>
              ) : (
                <ComboboxItem key={id} value={id}>
                  <span className="flex min-w-0 flex-col">
                    <span dir="auto">{byId.get(id)?.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {[
                        byId.get(id) ? productBrand(byId.get(id)!) : "",
                        `${itemCounts.get(id) ?? 0} ${(itemCounts.get(id) ?? 0) === 1 ? "item" : "items"}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </ComboboxItem>
              )
            }
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      <FieldDescription>
        {disabled
          ? "This item is added to the product you started from."
          : "Not in the list? Type its name and choose Add new product."}
      </FieldDescription>
    </Field>
  )
}

function SavedItemPanel({
  saved,
  onPrintLabels,
  onAddAnother,
}: {
  saved: SavedItem
  onPrintLabels?: (variant: Variant) => void
  onAddAnother?: (productId: string) => void
}) {
  const close = useStepSheetClose()
  const heading = useRef<HTMLHeadingElement>(null)
  const { variant, product, priceSaved } = saved
  const brand = productBrand(product)

  useEffect(() => {
    heading.current?.focus()
  }, [])

  return (
    <section
      aria-labelledby="new-item-saved-heading"
      className="flex min-h-full w-full flex-1 flex-col gap-6"
    >
      <header className="flex flex-col gap-1">
        <SectionTitle
          ref={heading}
          id="new-item-saved-heading"
          tabIndex={-1}
          className="outline-none"
        >
          {variant.name} is in the catalog
        </SectionTitle>
        <p className="text-sm text-muted-foreground">
          Print its labels and stick one on each item. Stock arrives when you
          receive it in Purchases.
        </p>
      </header>
      {priceSaved ? null : (
        <Alert variant="warning">
          <AlertTitle>The price wasn’t saved</AlertTitle>
          <AlertDescription>
            The item is saved. Set its selling price in Manage pricing before
            printing labels with a price.
          </AlertDescription>
        </Alert>
      )}
      <CatalogLabelSample
        brand={brand}
        productName={product.name}
        variantName={variant.name}
        sku={variant.sku}
        barcode={variant.barcode}
        price={variant.base_selling_price}
      />
      <RecordPanel variant="muted" padding="default" render={<dl />}>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2">
          <dt className="text-muted-foreground">Product</dt>
          <dd dir="auto">
            {[brand, product.name].filter(Boolean).join(" · ")}
          </dd>
          <dt className="text-muted-foreground">Item code</dt>
          <dd>
            <bdi>{variant.sku}</bdi>
          </dd>
          <dt className="text-muted-foreground">Barcode</dt>
          <dd>
            {variant.barcode === variant.sku ? (
              "Shop barcode from the item code"
            ) : variant.barcode ? (
              <bdi>{variant.barcode}</bdi>
            ) : (
              "None"
            )}
          </dd>
          <dt className="text-muted-foreground">Selling price</dt>
          <dd>
            {variant.base_selling_price ? (
              <MoneyText value={variant.base_selling_price} />
            ) : (
              "Entered at each sale"
            )}
          </dd>
        </div>
      </RecordPanel>
      {onAddAnother ? (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => onAddAnother(product.id)}
        >
          <HugeiconsIcon
            icon={Add01Icon}
            data-icon="inline-start"
            aria-hidden="true"
          />
          Add another item to {product.name}
        </Button>
      ) : null}
      <TaskActionBar layout={close ? "paired" : "single"} contained>
        {close ? (
          <Button type="button" variant="outline" onClick={close}>
            Done
          </Button>
        ) : null}
        <Button
          type="button"
          disabled={!onPrintLabels}
          onClick={() => onPrintLabels?.(variant)}
        >
          <HugeiconsIcon
            icon={PrinterIcon}
            data-icon="inline-start"
            aria-hidden="true"
          />
          Print labels
        </Button>
      </TaskActionBar>
    </section>
  )
}
