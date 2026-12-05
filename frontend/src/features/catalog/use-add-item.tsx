import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react"
import {
  ArrowDown01Icon,
  Package01Icon,
  PlusSignIcon,
  SmartPhone01Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { cn } from "cn"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import {
  customDraftColumn,
  draftableProperty,
  type CustomDraft,
} from "@/components/database/database-custom-properties"
import { DatabaseNewTitle } from "@/components/database/database-new-record"
import { PROPERTY_TYPES } from "@/components/database/database-property"
import { MoneyText } from "@/components/money-text"
import { propertyIcon } from "@/components/property-icons"
import { RecordAddFooter } from "@/components/record-add-sheet"
import { RecordNewPicture } from "@/components/record-photo-hero"
import {
  RECORD_ROW_VALUE,
  RECORD_ROW_VALUE_ACTION,
  RecordFieldList,
  RecordFieldRow,
  RecordSections,
} from "@/components/record-profile"
import type { ChoiceTile } from "@/components/record-sheet-parts"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  DatabasePropertyLabel,
  DatabasePropertyValue,
} from "@/components/ui/database"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { FieldDescription, FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  createProduct,
  createService,
  createVariant,
  createVariantImage,
  fetchBrands,
  fetchCatalogBaseUnits,
  fetchCatalogCategories,
  fetchLookupPhoto,
  lookupPhotoUrl,
  fetchProductTrims,
  fetchProducts,
  fetchVariants,
  lookupCatalogCode,
  replaceItemPricing,
  updateProduct,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import {
  accessFor,
  fetchCustomProperties,
  setCustomValue,
  type CustomProperty,
  type CustomPropertyValue,
} from "@/lib/custom-properties"
import { compressProductPhoto } from "@/lib/image-compress"
import { moneyPositive, parseStaffMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import { deviceStatusPhrase } from "@/lib/staff-labels"
import type {
  CatalogCategory,
  LookedUpProduct,
  Product,
  Variant,
} from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { BrandPicker } from "./brand-picker"
import { CategoryPicker } from "./category-picker"
import { CatalogLabelSample } from "./catalog-label-print-lazy"
import { canPrintAsBarcode } from "./label-barcode"
import { nextShopBarcode, suggestItemCode, uniqueItemCode } from "./item-code"
import {
  deviceItemName,
  memoryOptions,
  parseStorage,
  splitCapacityName,
  storageOptions,
  storageText,
} from "./storage-capacity"
import { NewProductSpecsSection } from "./new-product-specs"
import { MAX_SPECIFICATIONS, useNewProductSpecs } from "./use-new-product-specs"
import { productSpecKind, suggestedIdentifier } from "./product-spec-templates"
import {
  fieldKey,
  findCatalogItem,
  findImeiMatch,
  isImeiLike,
  isRetailBarcode,
  isValidImei,
  joinWords,
  listedName,
  outsideMatch,
  priceForField,
  sourceAtStart,
  type ImeiMatch,
  type OutsideMatch,
  type SourcedValue,
} from "./add-item-scan"
import { AddItemScanField, SCAN_FIELD_ID } from "./add-item-scan-field"
import {
  AddItemScanResult,
  type ScanFill,
  type ScanFillRow,
  type StillToFill,
} from "./add-item-scan-result"
import {
  productBrand,
  productLabel,
  sameText,
  type AddItemRequest,
  type NewItemKind,
  type SavedItem,
} from "./add-item-model"
import { PriceRow, ProductSearch } from "./add-item-fields"
import { shopPriceRule } from "./catalog-utils"
import { useIsRestaurant, useShopCapabilities } from "@/lib/settings-query"

type BarcodeSource = "shop" | "box"

type ItemCondition = "new" | "used" | "refurbished"

const CONDITION_LABEL: Record<ItemCondition, string> = {
  new: "New",
  used: "Used",
  refurbished: "Refurbished",
}

const CONDITION_OPTIONS = (
  Object.entries(CONDITION_LABEL) as [ItemCondition, string][]
).map(([value, label]) => ({ value, label }))

/** An outside source's answer to a scan, to fill the form with. */
type ArrivedLookup = { match: OutsideMatch; via: "barcode" | "imei" }

const KIND_CHOICES: readonly ChoiceTile<NewItemKind>[] = [
  {
    value: "device",
    icon: SmartPhone01Icon,
    label: "Device",
  },
  {
    value: "accessory",
    icon: Package01Icon,
    label: "Accessory",
  },
  {
    value: "service",
    icon: Wrench01Icon,
    label: "Service",
  },
]

/** A shop property's draft value that says something: not blank or unticked. */
function filledValue(value: CustomPropertyValue | undefined) {
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === "string") return value.trim() !== ""
  return value === true
}

/** "Add a property" key of one of the shop's own properties. */
function customKey(propertyId: string) {
  return `custom:${propertyId}`
}

/** The element id around a shop property's field on the page. */
function customFieldId(propertyId: string) {
  return `new-item-property-${propertyId}`
}

/** What can take the cursor inside an added row. */
const FOCUSABLE =
  "input:not([disabled]), textarea, select, button:not([disabled]), [tabindex]:not([tabindex='-1'])"

const KIND_ICON: Record<NewItemKind, IconSvgElement> = {
  device: SmartPhone01Icon,
  accessory: Package01Icon,
  service: Wrench01Icon,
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
 * Add item inside the item sheet itself, as Customers adds a customer:
 * Device, Accessory or Service as large choices, then the profile's rows
 * (product, item, barcode and label) and one Save. An item is saved with its
 * selling price and barcode, so its label can be printed from the profile
 * the sheet then shows. In `purchase` mode the saved item is chosen for the
 * purchase being entered and the sheet closes.
 */
export function useAddItem({
  active,
  purpose = "catalog",
  request,
  onOpenModelFamily,
  onSaved,
  onServiceSaved,
  onDone,
  canSetCost = false,
}: {
  /** The sheet is open on the add form. */
  active: boolean
  purpose?: "catalog" | "purchase"
  /** The owner sets the item's reference cost; others don't see the field. */
  canSetCost?: boolean
  request: AddItemRequest
  onOpenModelFamily?: () => void
  /** A saved item: the catalog sheet shows its profile next. */
  onSaved?: (saved: SavedItem) => void
  /** A saved service: the catalog opens its record sheet next. */
  onServiceSaved?: (serviceId: string) => void
  /** Closes the sheet after a purchase item or a service is saved. */
  onDone: () => void
}) {
  const businessAction = useBusinessAction()
  const queryClient = useQueryClient()
  const products = useQuery({
    queryKey: keys.products,
    queryFn: fetchProducts,
    enabled: active,
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: active,
  })
  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
    enabled: active,
  })
  const brands = useQuery({
    queryKey: keys.brands,
    queryFn: fetchBrands,
    enabled: active,
  })
  const baseUnits = useQuery({
    queryKey: keys.catalogBaseUnits,
    queryFn: fetchCatalogBaseUnits,
    enabled: active,
  })
  // The shop's own item and product properties, which "Add a property"
  // offers; the same read the registers make for their definitions alone.
  const itemProperties = useQuery({
    queryKey: [...keys.customProperties("catalog_item"), "records", ""],
    queryFn: () => fetchCustomProperties("catalog_item", []),
    enabled: active,
  })
  const productProperties = useQuery({
    queryKey: [...keys.customProperties("catalog_product"), "records", ""],
    queryFn: () => fetchCustomProperties("catalog_product", []),
    enabled: active,
  })
  const role = useAuth().user?.role
  /** The scan field, where the sheet opens so a scanner can type at once. */
  const scanInputRef = useRef<HTMLInputElement>(null)
  const allProducts = useMemo(() => products.data ?? [], [products.data])
  const allVariants = useMemo(() => variants.data ?? [], [variants.data])

  // With IMEI and serial number tracking off, nothing new is a device.
  const devicesOn = useShopCapabilities().device_identity
  // A café's menu item may have no brand (owner decision D5).
  const brandOptional = useIsRestaurant()

  /**
   * The kind a request starts on. Add item opens straight on the form, so a
   * request that names nothing starts as a device; the Type row, or a scan,
   * changes it.
   */
  function startKindFor(next: AddItemRequest): NewItemKind {
    const kind = requestedKind(next)
    return kind === "device" && !devicesOn ? "accessory" : kind
  }

  function requestedKind(next: AddItemRequest): NewItemKind {
    if (next.kind) return next.kind
    if (next.brand || !next.productId) return "device"
    const siblings = (
      queryClient.getQueryData<Variant[]>(keys.variants) ?? []
    ).filter((variant) => variant.product_id === next.productId)
    return siblings.length > 0 &&
      siblings.every((variant) => variant.tracking_mode === "quantity")
      ? "accessory"
      : "device"
  }

  const [startedKey, setStartedKey] = useState(request.key)
  const [kind, setKind] = useState<NewItemKind>(() => startKindFor(request))
  // A scan may still set the type until the viewer, or the request, has.
  const [kindPicked, setKindPicked] = useState(false)
  const isService = kind === "service"
  const contextual = Boolean(request.productId)
  const initialBrand = request.brand ?? null

  // Product
  const [productId, setProductId] = useState(request.productId ?? "")
  const [productQuery, setProductQuery] = useState("")
  // The page's title is a new product's name until an existing product is
  // chosen; then it is the new item's own name.
  const [newProductName, setNewProductName] = useState<string | null>(
    request.productId ? null : ""
  )
  const [brandId, setBrandId] = useState<string | null>(
    initialBrand?.brand_id ?? null
  )
  const [brandName, setBrandName] = useState(
    initialBrand ? productBrand(initialBrand) : ""
  )
  const [categoryId, setCategoryId] = useState("")

  // Item
  const [condition, setCondition] = useState<ItemCondition>("new")
  const [color, setColor] = useState("")
  /** A memory (RAM) choice such as "12 GB", or none. */
  const [memory, setMemory] = useState("")
  /** A size choice such as "256 GB", or none. */
  const [storage, setStorage] = useState("")
  /** An accessory's size or length, such as "2 m". */
  const [size, setSize] = useState("")
  const [itemName, setItemName] = useState("")
  const [price, setPrice] = useState("")
  /** The owner's reference cost, shown to staff when they sell. */
  const [cost, setCost] = useState("")
  /** How devices are recorded, once chosen; until then it follows the product. */
  const [identifierChoice, setIdentifierChoice] = useState<
    "imei" | "serial" | null
  >(null)
  const [trimId, setTrimId] = useState(request.trimId ?? "")
  const [baseUnitId, setBaseUnitId] = useState("")
  /** Rows and shop properties added from "Add a property", by key. */
  const [addedRows, setAddedRows] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  /** The shop's own properties typed before the item exists, by id. */
  const [customDraft, setCustomDraft] = useState<CustomDraft>({})

  // Barcode and label: a shop barcode is made for every item; the box's
  // own barcode is the option.
  const [barcodeSource, setBarcodeSource] = useState<BarcodeSource>("shop")
  const [boxBarcode, setBoxBarcode] = useState("")

  const [serviceName, setServiceName] = useState("")
  const specState = useNewProductSpecs()
  const [submitted, setSubmitted] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A product created by a save whose item then failed is reused on retry.
  const [createdProduct, setCreatedProduct] = useState<Product | null>(null)

  // Scan to fill
  const [scanCode, setScanCode] = useState("")
  const [scanNote, setScanNote] = useState<string | null>(null)
  const [scanPending, setScanPending] = useState(false)
  /** A scanned product's brand the shop doesn't have yet, for New brand. */
  const [suggestedBrand, setSuggestedBrand] = useState("")
  /** What the last outside answer filled, listed under the scan field. */
  const [scanFill, setScanFill] = useState<ScanFill | null>(null)
  /** A source's product photo to save as the new item's first photo. */
  const [photoChoice, setPhotoChoice] = useState<string | null>(null)
  /** A photo picked from the device, saved as the new item's first photo. */
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const photoFileUrl = useMemo(
    () => (photoFile ? URL.createObjectURL(photoFile) : null),
    [photoFile]
  )
  useEffect(
    () => () => {
      if (photoFileUrl) URL.revokeObjectURL(photoFileUrl)
    },
    [photoFileUrl]
  )
  /** Bumped by every scan and reset, so a slow look-up never fills a newer form. */
  const scanRun = useRef(0)
  /** Cancels the running look-up's requests when the form starts over. */
  const scanAbort = useRef<AbortController | null>(null)
  /** Fills the form from an outside answer; set again by every render. */
  const fillArrived = useRef<(answer: ArrivedLookup) => void>(() => undefined)
  /** A scan field that had focus when the type was chosen, and is rebuilt. */
  const refocusScan = useRef(false)
  const formKey = useRef(request.key)
  useEffect(() => {
    formKey.current = startedKey
    scanAbort.current?.abort()
    refocusScan.current = false
  }, [startedKey])
  useEffect(() => () => scanAbort.current?.abort(), [])

  function start(next: AddItemRequest) {
    setKind(startKindFor(next))
    setKindPicked(false)
    setProductId(next.productId ?? "")
    setProductQuery("")
    setNewProductName(next.productId ? null : "")
    setBrandId(next.brand?.brand_id ?? null)
    setBrandName(next.brand ? productBrand(next.brand) : "")
    setCategoryId("")
    setCondition("new")
    setColor("")
    setMemory("")
    setStorage("")
    setSize("")
    setItemName("")
    setPrice("")
    setCost("")
    setIdentifierChoice(null)
    specState.reset()
    setTrimId(next.trimId ?? "")
    setBaseUnitId("")
    setAddedRows(new Set())
    setCustomDraft({})
    setBarcodeSource("shop")
    setBoxBarcode("")
    setServiceName("")
    setSubmitted(false)
    setPending(false)
    setError(null)
    setCreatedProduct(null)
    setScanCode("")
    setScanNote(null)
    setScanPending(false)
    setSuggestedBrand("")
    setScanFill(null)
    setPhotoChoice(null)
    setPhotoFile(null)
  }

  // Each new Add item starts fresh.
  if (startedKey !== request.key) {
    setStartedKey(request.key)
    start(request)
  }
  // Settings that load after the form opened can turn devices off.
  if (kind === "device" && !devicesOn) setKind("accessory")

  const product = allProducts.find((entry) => entry.id === productId)
  // A new item starts as a new product (its name is the page's title) until
  // an existing one is chosen; a service has no product.
  const creatingProduct = !isService && newProductName !== null && !product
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
  // A new product's name already in the catalog, under the chosen brand (or
  // with no brand, in a shop where a brand is optional; or under any brand
  // while none is chosen), offers the existing product instead.
  const duplicateProduct =
    creatingProduct && selectedProductName
      ? activeProducts.find(
          (entry) =>
            (brandId
              ? entry.brand_id === brandId
              : brandOptional
                ? !entry.brand_id
                : true) && sameText(entry.name, selectedProductName)
        )
      : undefined

  const trims = useQuery({
    queryKey: businessQueryKey(["catalog", "trims", productId]),
    queryFn: () => fetchProductTrims(productId),
    enabled: active && Boolean(product) && !isService,
  })
  const activeTrims = (trims.data ?? []).filter((trim) => trim.is_active)
  // Only an edition the select can show is saved: one filled from a scanned
  // item may since have been deactivated.
  const chosenTrimId = activeTrims.some((trim) => trim.id === trimId)
    ? trimId
    : ""
  const editionName = activeTrims.find((trim) => trim.id === trimId)?.name ?? ""
  const unitOptions = (baseUnits.data ?? [])
    .filter((unit) => unit.is_active)
    .map((unit) => ({ value: unit.id, label: `${unit.name} (${unit.symbol})` }))

  // A product without a category can take one here.
  const choosesCategory =
    creatingProduct || Boolean(product && !product.category_id)
  const categoryName =
    product?.category_name ||
    (choosesCategory
      ? ((categories.data ?? []).find((entry) => entry.id === categoryId)
          ?.name ?? "")
      : "")
  const specKind = productSpecKind({
    kind,
    productName: selectedProductName,
    categoryName,
  })
  const identifierKind = identifierChoice ?? suggestedIdentifier(specKind)
  const specs = specState.view(specKind)

  const storageSize = parseStorage(storage)
  const memorySize = parseStorage(memory)
  // Color, RAM, storage and size are all optional; the condition is saved
  // on its own, not in the name. A device reads "Black · 12/256 GB"; an item
  // with nothing to tell it apart is "Standard", shown as the item name's
  // placeholder so typing replaces it.
  const describedName =
    kind === "device"
      ? deviceItemName(color, memory, storage)
      : kind === "accessory"
        ? [size.trim(), color.trim()].filter(Boolean).join(" · ")
        : ""
  const generatedItemName = describedName || (isService ? "" : "Standard")
  const resolvedName = (itemName.trim() || generatedItemName).trim()
  const nameTaken = siblings.some((variant) =>
    sameText(variant.name, resolvedName)
  )
  const canonicalPrice = price.trim() ? parseStaffMoney(price) : null
  const priceError =
    price.trim() && !(canonicalPrice && moneyPositive(canonicalPrice))
      ? `Enter a price above zero, ${shopPriceRule()}.`
      : null
  const canonicalCost = canSetCost && cost.trim() ? parseStaffMoney(cost) : null
  const costError =
    canSetCost &&
    cost.trim() &&
    !(canonicalCost && moneyPositive(canonicalCost))
      ? `Enter a cost above zero, ${shopPriceRule()}.`
      : null

  const takenCodes = useMemo(
    () =>
      allVariants.flatMap((variant) =>
        variant.barcode ? [variant.sku, variant.barcode] : [variant.sku]
      ),
    [allVariants]
  )
  // The item code is always made here; a name with no English letters still
  // gets one.
  const code = uniqueItemCode(
    suggestItemCode({
      brand: selectedBrand,
      product: selectedProductName,
      edition: editionName,
      name: resolvedName,
      memory: kind === "device" ? (memorySize?.amount ?? "") : "",
      storage: kind === "device" ? (storageSize?.amount ?? "") : "",
      storageUnit: storageSize?.unit ?? "GB",
      color: kind === "device" ? color : "",
    }) || "ITEM",
    takenCodes
  )
  const codeOwner = allVariants.find(
    (variant) =>
      sameText(variant.sku, code) ||
      (Boolean(variant.barcode) && sameText(variant.barcode ?? "", code))
  )
  const codeError = codeOwner
    ? `Another item already uses item code ${code} (${codeOwner.name}).`
    : !canPrintAsBarcode(code)
      ? "This item code can’t be printed. Change the product name."
      : null
  // A short number, so the label scans on every roll size.
  const shopBarcode = nextShopBarcode(takenCodes)

  const box = boxBarcode.trim()
  const boxOwner = box
    ? allVariants.find(
        (variant) => variant.barcode === box || variant.sku === box
      )
    : undefined
  const boxError =
    barcodeSource !== "box"
      ? null
      : !box
        ? "Scan or type the barcode on the box."
        : (barcodeFormatError(box) ??
          (boxOwner
            ? `This barcode already belongs to ${boxOwner.name} (${boxOwner.sku}).`
            : null))
  const savedBarcode = barcodeSource === "shop" ? shopBarcode : box

  const problems = {
    product:
      isService || product || creatingProduct
        ? null
        : "Choose a product, or add a new one.",
    productName:
      creatingProduct && !selectedProductName
        ? "Enter the product name."
        : null,
    brand:
      creatingProduct && !brandId && !brandOptional
        ? "Choose its brand."
        : null,
    itemName: isService
      ? null
      : !resolvedName
        ? "Enter the item name."
        : resolvedName.length > 200
          ? "An item name can have at most 200 characters."
          : null,
    serviceName:
      isService && !serviceName.trim() ? "Enter the service name." : null,
    price: priceError,
    cost: isService ? null : costError,
    code: isService ? null : codeError,
    box: isService ? null : boxError,
    specs: creatingProduct && !isService ? specs.problem : null,
  }
  const productStepValid =
    isService ||
    Boolean(product) ||
    Boolean(
      creatingProduct &&
      selectedProductName &&
      (brandId || brandOptional) &&
      !duplicateProduct
    )
  const valid =
    productStepValid && Object.values(problems).every((problem) => !problem)
  const shown = (problem: string | null) => (submitted ? problem : null)

  const dirty = Boolean(
    (!contextual && productId) ||
    (newProductName ?? "").trim() ||
    (!initialBrand && brandId) ||
    categoryId ||
    condition !== "new" ||
    color.trim() ||
    memory ||
    storage ||
    size.trim() ||
    identifierChoice ||
    specs.dirty ||
    itemName.trim() ||
    price.trim() ||
    cost.trim() ||
    box ||
    trimId ||
    baseUnitId ||
    serviceName.trim() ||
    scanCode.trim() ||
    photoFile ||
    Object.values(customDraft).some(filledValue)
  )

  function chooseKind(next: NewItemKind) {
    // Changing the type rebuilds the form around the scan field, which
    // would drop the focus a barcode scanner's next code needs.
    if (next !== kind && document.activeElement?.id === SCAN_FIELD_ID)
      refocusScan.current = true
    setKind(next)
    setError(null)
    if (next !== "accessory") {
      setBaseUnitId("")
      setSize("")
    }
    if (next !== "device") setMemory("")
  }

  function chooseProduct(nextId: string) {
    setProductId(nextId)
    setNewProductName(null)
    setTrimId("")
    setError(null)
  }

  function startNewProduct() {
    const typed = productQuery.trim()
    // The new product's name is the page title.
    focusAdded.current = "new-product-name"
    setProductId("")
    setNewProductName(
      typed && !activeProducts.some((entry) => productLabel(entry) === typed)
        ? typed
        : ""
    )
    setError(null)
  }

  /** A catalog item's name for a note: "Apple · iPhone 16 256 GB · Black". */
  function itemLabel(variant: Variant): string {
    const owner = allProducts.find((entry) => entry.id === variant.product_id)
    return owner ? `${productLabel(owner)} ${variant.name}` : variant.name
  }

  /**
   * Fills the form from an existing catalog item: its product (unless the
   * form is fixed to one), edition, storage and color or name, unit, price
   * and how its devices are recorded. Returns what was filled, in words.
   */
  function fillFromItem(
    variant: Variant,
    fill: "all" | "product" = "all"
  ): string[] {
    const filled: string[] = []
    const itemKind: NewItemKind =
      variant.tracking_mode === "serialized" ? "device" : "accessory"
    const fillKind = contextual ? kind : itemKind
    // An archived product is never chosen: the product list cannot show it,
    // and a new item under it would be hidden from the register.
    const sameProduct = contextual
      ? variant.product_id === productId
      : activeProducts.some((entry) => entry.id === variant.product_id)
    if (!contextual) {
      chooseKind(itemKind)
      if (sameProduct) {
        chooseProduct(variant.product_id)
        filled.push("product")
      }
    }
    if (fill === "product") return filled
    if (sameProduct) setTrimId(variant.trim_id ?? "")
    if (fillKind === "device") {
      const split = splitCapacityName(variant.name)
      if (split) {
        setMemory(split.memory)
        setStorage(split.storage)
        setColor(split.rest)
        setItemName("")
        filled.push(
          [
            split.memory ? "memory" : "",
            split.storage ? "storage" : "",
            split.rest ? "color" : "",
          ]
            .filter(Boolean)
            .join(", ")
        )
      } else {
        setMemory("")
        setStorage("")
        setColor("")
        setItemName(variant.name)
        filled.push("item name")
      }
      setIdentifierChoice(
        variant.required_identifier_kind === "serial" ? "serial" : "imei"
      )
    } else {
      setSize("")
      setColor("")
      setItemName(variant.name)
      filled.push("item name")
      if (fillKind === "accessory") setBaseUnitId(variant.base_unit_id ?? "")
    }
    const itemPrice = priceForField(variant.base_selling_price)
    if (itemPrice) {
      setPrice(itemPrice)
      filled.push("price")
    }
    // A typed item code stays; an automatic one follows the new name.
    return filled
  }

  /** " Its product is archived; choose a product." when that is so. */
  function archivedProductNote(variant: Variant): string {
    if (contextual) return ""
    const owner = allProducts.find((entry) => entry.id === variant.product_id)
    return owner && !owner.is_active
      ? " Its product is archived; choose a product."
      : ""
  }

  /** "product, storage, color and price" */
  function filledWords(filled: readonly string[]): string {
    return joinWords(filled.join(", ").split(", "))
  }

  function imeiNote(
    match: Exclude<ImeiMatch, { kind: "outside" }> | null,
    validImei: boolean
  ): string {
    const recorded = "Record the IMEI itself when the phone is received."
    if (!match) {
      return validImei
        ? `This is an IMEI. No phone of this model is in the shop yet, so enter its details. ${recorded}`
        : `This looks like an IMEI. No phone with it is in the shop, so enter its details. ${recorded}`
    }
    const variant = allVariants.find(
      (entry) =>
        entry.id ===
        (match.kind === "same-device"
          ? match.device.variant_id
          : match.variantIds[0])
    )
    if (!variant) {
      return `This is an IMEI, but its item isn’t in the catalog list. Enter the details. ${recorded}`
    }
    const archived = archivedProductNote(variant)
    if (match.kind === "same-device") {
      const filled = fillFromItem(variant)
      // A sold or written-off phone is recorded but no longer in the shop.
      const recordedAs =
        match.device.status === "available"
          ? `This phone is already in the shop as ${itemLabel(variant)}.`
          : `This phone is recorded as ${itemLabel(variant)} and is ${deviceStatusPhrase(match.device.status)}.`
      return `${recordedAs} Filled the ${filledWords(filled)} from that item; you may not need a new one.${archived}`
    }
    if (match.variantIds.length > 1 && !contextual) {
      const filled = fillFromItem(variant, "product")
      if (filled.length === 0) {
        return `This is an IMEI. Phones of this model are in the shop under different items; enter the details.${archived} ${recorded}`
      }
      return `Filled the product from another phone of this model in the shop. Choose its storage and color. ${recorded}`
    }
    const filled = fillFromItem(variant)
    return `Filled the ${filledWords(filled)} from another phone of this model (${itemLabel(variant)}). Check the storage and color.${archived} ${recorded}`
  }

  /**
   * The shop category for a looked-up product: one with the source's
   * category name, or else the only one that suggests the same
   * specifications (a "Mobile Phones" product files under "Phones"). None
   * is ever created.
   */
  function shopCategoryFor(
    found: LookedUpProduct,
    fillKind: NewItemKind | null
  ): CatalogCategory | undefined {
    const activeCategories = (categories.data ?? []).filter(
      (entry) => entry.is_active
    )
    const sourceCategory = found.category ?? ""
    const named = sourceCategory
      ? activeCategories.find((entry) => sameText(entry.name, sourceCategory))
      : undefined
    if (named) return named
    const wanted = productSpecKind({
      kind: fillKind,
      productName: found.name ?? found.title ?? "",
      categoryName: sourceCategory,
    })
    // "device" and "accessory" say too little to choose a category.
    if (!wanted || wanted === fillKind) return undefined
    const alike = activeCategories.filter(
      (entry) =>
        productSpecKind({
          kind: fillKind,
          productName: "",
          categoryName: entry.name,
        }) === wanted
    )
    return alike.length === 1 ? alike[0] : undefined
  }

  /**
   * Fills the empty fields from outside sources' details: the type, product
   * (an existing one with the same brand and name, or else a new product's
   * name, brand and category), memory, storage, color or size and, for a new
   * product, its specifications. Anything already chosen or typed stays. A
   * brand the shop doesn't have is only suggested; a scan never saves. Lists
   * each filled field with its source under the scan field, with the
   * sources' photos, and returns what was filled, in words, and that brand.
   */
  function fillFromOutside(
    match: OutsideMatch,
    via: ArrivedLookup["via"]
  ): {
    filled: string[]
    newBrand: string
  } {
    const { product: found, filledBy } = match
    const filled: string[] = []
    const rows: ScanFillRow[] = []
    const filledSpecs: ScanFill["specifications"] = []
    let newBrand = ""
    const scanSetsKind =
      !contextual && !request.kind && !request.brand && !kindPicked
    const fillKind = scanSetsKind && found.kind ? found.kind : kind
    if (fillKind === "service") return { filled, newBrand }
    if (scanSetsKind && found.kind && found.kind !== kind)
      chooseKind(found.kind)

    /** Other sources' values for a field, as the form would hold them. */
    function others(
      key: string,
      held: string,
      toHeld: (value: string) => string | null
    ): SourcedValue[] {
      const choices: SourcedValue[] = []
      for (const choice of match.alternatives[key] ?? []) {
        const value = toHeld(choice.value)
        if (!value || sameText(value, held)) continue
        if (choices.some((entry) => sameText(entry.value, value))) continue
        choices.push({ value, sourceName: choice.sourceName })
      }
      return choices
    }
    const asText = (value: string) => value.trim() || null
    const asCapacity = (value: string) => {
      const parsed = parseStorage(value)
      return parsed ? storageText(parsed) : null
    }
    const asMemory = (value: string) => {
      const parsed = parseStorage(value)
      return parsed?.unit === "GB" ? storageText(parsed) : null
    }

    const foundName = found.name ?? ""
    const foundBrand = found.brand ?? ""
    const shopBrand = foundBrand
      ? (brands.data ?? []).find(
          (entry) => entry.is_active && sameText(entry.name, foundBrand)
        )
      : undefined
    let creating = creatingProduct
    const typedName = (newProductName ?? "").trim()
    if (!contextual && !product && !typedName && foundName) {
      const known = foundBrand
        ? activeProducts.find(
            (entry) =>
              sameText(entry.name, foundName) &&
              sameText(productBrand(entry), foundBrand)
          )
        : undefined
      if (known) {
        chooseProduct(known.id)
        filled.push("product")
        rows.push({
          field: "product",
          label: "Product",
          value: productLabel(known),
          held: known.id,
          before: "",
          sourceName: filledBy[fieldKey("name")] ?? null,
          alternatives: [],
        })
        creating = false
      } else {
        rows.push({
          field: "name",
          label: "Product name",
          value: foundName,
          held: foundName,
          before: newProductName,
          sourceName: filledBy[fieldKey("name")] ?? null,
          alternatives: others(fieldKey("name"), foundName, asText),
        })
        setProductId("")
        setNewProductName(foundName)
        filled.push("product name")
        creating = true
      }
    }
    if (creating && !brandId && foundBrand) {
      if (shopBrand) {
        setBrandId(shopBrand.id)
        setBrandName(shopBrand.name)
        filled.unshift("brand")
        rows.unshift({
          field: "brand",
          label: "Brand",
          value: shopBrand.name,
          held: shopBrand.id,
          before: null,
          sourceName: filledBy[fieldKey("brand")] ?? null,
          alternatives: [],
        })
      } else {
        newBrand = foundBrand
        setSuggestedBrand(foundBrand)
      }
    }
    const category =
      creating && !categoryId ? shopCategoryFor(found, fillKind) : undefined
    if (category) {
      setCategoryId(category.id)
      filled.push("category")
      rows.push({
        field: "category",
        label: "Category",
        value: category.name,
        held: category.id,
        before: "",
        sourceName: filledBy[fieldKey("category")] ?? null,
        alternatives: [],
      })
    }

    const foundMemory = found.memory ? asMemory(found.memory) : null
    const foundStorage = found.storage ? asCapacity(found.storage) : null
    if (fillKind === "device" && !memory && foundMemory) {
      setMemory(foundMemory)
      filled.push("memory")
      rows.push({
        field: "memory",
        label: "RAM",
        value: foundMemory,
        held: foundMemory,
        before: "",
        sourceName: filledBy[fieldKey("memory")] ?? null,
        alternatives: others(fieldKey("memory"), foundMemory, asMemory),
      })
    }
    if (fillKind === "device" && !storage && foundStorage) {
      setStorage(foundStorage)
      filled.push("storage")
      rows.push({
        field: "storage",
        label: "Storage",
        value: foundStorage,
        held: foundStorage,
        before: "",
        sourceName: filledBy[fieldKey("storage")] ?? null,
        alternatives: others(fieldKey("storage"), foundStorage, asCapacity),
      })
    }
    if (fillKind === "accessory" && !size.trim() && found.storage) {
      setSize(found.storage)
      filled.push("size")
      rows.push({
        field: "size",
        label: "Size",
        value: found.storage,
        held: found.storage,
        before: "",
        sourceName: filledBy[fieldKey("storage")] ?? null,
        alternatives: others(fieldKey("storage"), found.storage, asText),
      })
    }
    if (!color.trim() && found.color) {
      setColor(found.color)
      filled.push("color")
      rows.push({
        field: "color",
        label: "Color",
        value: found.color,
        held: found.color,
        before: "",
        sourceName: filledBy[fieldKey("color")] ?? null,
        alternatives: others(fieldKey("color"), found.color, asText),
      })
    }

    if (creating) {
      const { values, extras } = specs.fields
      let room = MAX_SPECIFICATIONS - specs.attributes.length
      for (const { name, value } of found.specifications) {
        if (room <= 0) break
        const taken =
          (values[name] ?? "").trim() ||
          extras.some((extra) => sameText(extra.name, name))
        if (taken) continue
        specs.fields.setValue(name, value)
        room -= 1
        filledSpecs.push({
          name,
          value,
          sourceName: filledBy[fieldKey("specification", name)] ?? null,
        })
      }
      const added = filledSpecs.length
      if (added > 0)
        filled.push(added === 1 ? "1 specification" : `${added} specifications`)
    }

    if (rows.length > 0 || filledSpecs.length > 0 || match.photos.length > 0) {
      setScanFill({
        via,
        rows,
        specifications: filledSpecs,
        photos: match.photos,
      })
      // A photo staff picked themselves stays; they can still choose one.
      setPhotoChoice(photoFile ? null : (match.photos[0]?.url ?? null))
    }
    return { filled, newBrand }
  }

  /**
   * Puts every field a scan filled back to what it held before, unless staff
   * have changed it since; the type stays.
   */
  function restoreScanFill(fill: ScanFill) {
    for (const row of fill.rows) {
      const restore = (current: string) =>
        current === row.held ? (row.before ?? "") : current
      switch (row.field) {
        case "brand":
          setBrandId((current) => (current === row.held ? null : current))
          setBrandName((current) => (current === row.value ? "" : current))
          break
        case "product":
          setProductId(restore)
          break
        case "name":
          setNewProductName((current) =>
            current === row.held ? row.before : current
          )
          break
        case "category":
          setCategoryId(restore)
          break
        case "memory":
          setMemory(restore)
          break
        case "storage":
          setStorage(restore)
          break
        case "size":
          setSize(restore)
          break
        case "color":
          setColor(restore)
          break
      }
    }
    for (const spec of fill.specifications)
      specs.fields.clearFilled(spec.name, spec.value)
    setScanFill(null)
    setPhotoChoice(null)
  }

  /** Undo for Scan to fill: see `restoreScanFill`. */
  function undoScanFill() {
    if (!scanFill) return
    restoreScanFill(scanFill)
    setSuggestedBrand("")
    setScanNote(
      scanFill.via === "barcode"
        ? "Removed what the scan filled. The barcode on the box stays."
        : "Removed what the scan filled."
    )
  }

  /** Switches a filled field to another source's value for it. */
  function switchScanValue(row: ScanFillRow, choice: SourcedValue) {
    const value = choice.value
    if (row.field === "name") setNewProductName(value)
    else if (row.field === "memory") setMemory(value)
    else if (row.field === "storage") setStorage(value)
    else if (row.field === "size") setSize(value)
    else if (row.field === "color") setColor(value)
    else return
    setScanFill((current) =>
      current
        ? {
            ...current,
            rows: current.rows.map((entry) =>
              entry.field === row.field
                ? {
                    ...entry,
                    value,
                    held: value,
                    sourceName: choice.sourceName,
                    alternatives: [
                      ...(entry.sourceName
                        ? [{ value: entry.value, sourceName: entry.sourceName }]
                        : []),
                      ...entry.alternatives.filter((other) => other !== choice),
                    ],
                  }
                : entry
            ),
          }
        : current
    )
  }

  /** What an outside answer filled, and from where. */
  function outsideNote(
    match: OutsideMatch,
    { filled, newBrand }: { filled: string[]; newBrand: string },
    via: ArrivedLookup["via"]
  ): string {
    const lead =
      via === "barcode"
        ? "This code is set as the barcode on the box. "
        : "No phone of this model is in the shop yet. "
    const brandHint = newBrand
      ? ` ${newBrand} isn’t one of your brands yet; add it with New brand.`
      : ""
    const tail =
      via === "imei"
        ? " Record the IMEI itself when the phone is received."
        : ""
    if (filled.length === 0) {
      const listed = listedName(match.product)
      return `${lead}${sourceAtStart(match.sourceName)} lists it${listed ? ` as ${listed}` : ""}; the details already entered stay.${brandHint}${tail}`
    }
    return `${lead}Filled the ${filledWords(filled)} from ${match.sourceName}. Check the details before you save.${brandHint}${tail}`
  }

  /** Starts a look-up, cancelling any earlier one. */
  function startLookup(): AbortController {
    setScanPending(true)
    setScanNote(null)
    scanAbort.current?.abort()
    const abort = new AbortController()
    scanAbort.current = abort
    return abort
  }

  /** Ends the running look-up once its answer is in. */
  function finishLookup() {
    scanAbort.current = null
    setScanPending(false)
  }

  /**
   * Scan to fill: a catalog item's barcode or item code fills from that
   * item; a valid IMEI fills from another shop phone of the same model or
   * else from an outside source that knows the model; an IMEI-shaped code
   * is only looked up as a phone; any other code becomes the barcode on the
   * box, and a retail barcode also fills from an outside source that knows
   * it. A box label's IMEI 1 (`labelImei`) fills the model when nobody
   * knows its barcode. Nothing is saved.
   */
  async function scan(raw: string, scannedLabelImei?: string) {
    // Without device tracking an IMEI is only a code on the box.
    const labelImei = devicesOn ? scannedLabelImei : undefined
    const value = raw.trim()
    if (!value || pending || scanPending) return
    scanRun.current += 1
    const run = scanRun.current
    const key = formKey.current
    const stale = (abort: AbortController) =>
      abort.signal.aborted || scanRun.current !== run || formKey.current !== key
    setError(null)
    // The earlier scan's values go back first, or they would pass for staff's
    // and mix two products.
    if (scanFill) restoreScanFill(scanFill)
    setSuggestedBrand("")

    const item = findCatalogItem(value, allVariants)
    if (item) {
      const filled = fillFromItem(item)
      setScanNote(
        `Filled the ${filledWords(filled)} from ${itemLabel(item)} (${item.sku}). That item is already in the catalog, so change what differs.${archivedProductNote(item)}`
      )
      return
    }

    const missed =
      "No item in the catalog uses this code, so it is set as the barcode on the box. Enter the other details."

    /** Fills from the shop's phones of the IMEI's model, or an outside source. */
    async function fillFromImei(imei: string, afterBarcode: boolean) {
      const validImei = isValidImei(imei)
      if (!contextual) chooseKind("device")
      setIdentifierChoice("imei")
      const abort = startLookup()
      let match: ImeiMatch | null = null
      let failed = false
      try {
        match = await findImeiMatch(
          imei,
          { sameModel: validImei },
          abort.signal
        )
      } catch {
        failed = true
      }
      if (stale(abort)) return
      finishLookup()
      if (match?.kind === "outside") {
        fillArrived.current({ match, via: "imei" })
        return
      }
      // The box's barcode is kept; an IMEI nobody knows adds nothing to say.
      if (afterBarcode && (failed || !match)) {
        setScanNote(missed)
        return
      }
      setScanNote(
        failed
          ? "This is an IMEI, but the shop’s phones couldn’t be checked. Enter the details. Record the IMEI itself when the phone is received."
          : imeiNote(match, validImei)
      )
    }

    const digits = value.replace(/\s+/g, "")
    const retail = isRetailBarcode(value)
    if (!retail && devicesOn && isImeiLike(digits)) {
      await fillFromImei(digits, false)
      return
    }
    if (!retail) {
      setBarcodeSource("box")
      setBoxBarcode(value)
      if (labelImei) await fillFromImei(labelImei, true)
      else setScanNote(missed)
      return
    }
    const abort = startLookup()
    let outside: OutsideMatch | null = null
    let shopItem = false
    try {
      const lookup = await lookupCatalogCode({ barcode: value }, abort.signal)
      shopItem = lookup.source === "shop"
      outside = outsideMatch(lookup)
    } catch {
      // Outside sources only add details; the code is still the box's.
    }
    if (stale(abort)) return
    finishLookup()
    if (shopItem) {
      // Added since the catalog list loaded: refresh it for the next scan.
      void queryClient.invalidateQueries({ queryKey: keys.variants })
      setScanNote(
        "An item added since this list loaded uses this barcode. Scan it again to fill from that item."
      )
      return
    }
    setBarcodeSource("box")
    setBoxBarcode(value)
    if (outside) fillArrived.current({ match: outside, via: "barcode" })
    else if (labelImei) await fillFromImei(labelImei, true)
    else setScanNote(missed)
  }

  // An outside answer fills through the newest render's form, not the one the
  // scan started with: anything typed while it was looked up stays.
  useLayoutEffect(() => {
    fillArrived.current = (answer) =>
      setScanNote(
        outsideNote(
          answer.match,
          fillFromOutside(answer.match, answer.via),
          answer.via
        )
      )
  })

  // Choosing the type by a scan rebuilds the scan field: focus the new one.
  useLayoutEffect(() => {
    if (!refocusScan.current) return
    refocusScan.current = false
    document.getElementById(SCAN_FIELD_ID)?.focus()
  }, [kind])

  // The fields a scan's details leave empty, while its result shows.
  const stillToFill: StillToFill[] =
    scanFill && !isService
      ? [
          ...(creatingProduct && !brandId && !brandOptional
            ? [{ label: "Brand", fieldId: "new-product-brand" }]
            : []),
          ...(!product && !creatingProduct
            ? [{ label: "Product", fieldId: "new-item-product" }]
            : []),
          ...(creatingProduct && !selectedProductName
            ? [{ label: "Product name", fieldId: "new-product-name" }]
            : []),
          ...(kind === "device" && !storage
            ? [{ label: "Storage", fieldId: "new-item-storage" }]
            : []),
          ...(kind === "device" && !color.trim()
            ? [{ label: "Color", fieldId: "new-item-color" }]
            : []),
          ...(!price.trim()
            ? [{ label: "Selling price", fieldId: "new-item-price" }]
            : []),
        ]
      : []

  const scanField = (
    <AddItemScanField
      inputRef={scanInputRef}
      value={scanCode}
      onChange={setScanCode}
      onScan={(code, imei) => void scan(code, imei)}
      note={scanNote}
      pending={scanPending}
      disabled={pending}
      result={
        scanFill ? (
          <AddItemScanResult
            // A new answer's photos start with none left out.
            key={scanFill.photos.map((photo) => photo.url).join(" ")}
            fill={scanFill}
            missing={stillToFill}
            photo={photoChoice}
            disabled={pending}
            onPhotoChange={(url) => {
              setPhotoChoice(url)
              if (url) setPhotoFile(null)
            }}
            onSwitch={switchScanValue}
            onUndo={undoScanFill}
          />
        ) : null
      }
    />
  )

  async function invalidateCatalog() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.products }),
      queryClient.invalidateQueries({ queryKey: keys.variants }),
      queryClient.invalidateQueries({ queryKey: keys.catalogUnitProfiles }),
      queryClient.invalidateQueries({ queryKey: keys.sellVariants }),
      // Home's Setup checklist ticks off the first item.
      queryClient.invalidateQueries({ queryKey: keys.readiness }),
    ])
  }

  /**
   * Saves a picked photo, or a source's product photo, as a new item's
   * first photo. The item is saved either way; false means staff add the
   * photo themselves.
   */
  async function saveFirstPhoto(variantId: string, source: File | string) {
    try {
      const photo = await compressProductPhoto(
        typeof source === "string" ? await fetchLookupPhoto(source) : source
      )
      await businessAction(() =>
        createVariantImage(variantId, {
          ...photo,
          position: 0,
          is_primary: true,
        })
      )
      void queryClient.invalidateQueries({
        queryKey: keys.variantImages(variantId),
      })
      return true
    } catch {
      return false
    }
  }

  /**
   * Writes the shop's own properties typed on the page, once the item (and
   * a product this save made) exists. False means some weren't saved.
   */
  async function saveCustomValues(
    variantId: string,
    madeProductId: string | null
  ) {
    const writes = [
      ...shownItemProperties.map((property) => ({
        property,
        recordId: variantId,
      })),
      ...(madeProductId
        ? shownProductProperties.map((property) => ({
            property,
            recordId: madeProductId,
          }))
        : []),
    ].filter(({ property }) => filledValue(customDraft[property.id]))
    if (writes.length === 0) return true
    const results = await Promise.allSettled(
      writes.map(({ property, recordId }) =>
        businessAction(() =>
          setCustomValue(
            property.id,
            recordId,
            customDraft[property.id] ?? null
          )
        )
      )
    )
    void queryClient.invalidateQueries({
      queryKey: keys.customProperties("catalog_item"),
    })
    if (madeProductId)
      void queryClient.invalidateQueries({
        queryKey: keys.customProperties("catalog_product"),
      })
    return results.every((result) => result.status === "fulfilled")
  }

  async function saveItem() {
    if (pending || !valid) return
    setPending(true)
    setError(null)
    // The shop's product properties go on a product this save makes.
    const madeProduct = !product || product.id === createdProduct?.id
    try {
      let target = product ?? createdProduct
      if (!target) {
        const created = await businessAction(() =>
          createProduct({
            name: selectedProductName,
            brand_id: brandId,
            category_id: categoryId || null,
            ...(specs.attributes.length > 0
              ? { attributes: specs.attributes }
              : {}),
            ...(specs.notes ? { notes: specs.notes } : {}),
          })
        )
        setCreatedProduct(created)
        queryClient.setQueryData<Product[]>(keys.products, (current) =>
          current ? [...current, created] : current
        )
        // The product now exists: choose it, so a retry after a failed item
        // save does not report it as a duplicate.
        setProductId(created.id)
        setNewProductName(null)
        target = created
      }
      if (product && target === product && !product.category_id && categoryId) {
        const updated = await businessAction(() =>
          updateProduct(product.id, { category_id: categoryId })
        )
        queryClient.setQueryData<Product[]>(keys.products, (current) =>
          current?.map((entry) => (entry.id === updated.id ? updated : entry))
        )
        target = updated
      }
      const productForItem = target
      const variant = await businessAction(() =>
        createVariant(productForItem.id, {
          sku: code,
          barcode: savedBarcode || null,
          name: resolvedName,
          tracking_mode: kind === "device" ? "serialized" : "quantity",
          condition_default: condition,
          required_identifier_kind: kind === "device" ? identifierKind : null,
          base_unit_id: kind === "accessory" ? baseUnitId || null : null,
          trim_id: chosenTrimId || null,
          // Only the owner may send it; the API refuses it from anyone else.
          ...(canonicalCost ? { reference_cost: canonicalCost } : {}),
          // A restaurant's menu item is made when it sells (owner decision
          // D1); the item's record switches it back to counted stock. An
          // item added while buying is stock the shop receives, so it stays
          // counted.
          ...(brandOptional && kind === "accessory" && purpose !== "purchase"
            ? { stock_mode: "made_to_order" as const }
            : {}),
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
      const photoSource = photoFile ?? photoChoice
      const photoSaved = photoSource
        ? await saveFirstPhoto(variant.id, photoSource)
        : true
      const propertiesSaved = await saveCustomValues(
        variant.id,
        madeProduct ? productForItem.id : null
      )
      setCreatedProduct(null)
      // Pickers, the profile and the label dialog see the item before the
      // refetch lands.
      queryClient.setQueryData<Variant[]>(keys.variants, (current) =>
        current
          ? [
              ...current.filter((entry) => entry.id !== savedVariant.id),
              savedVariant,
            ]
          : current
      )
      void invalidateCatalog()
      const unsaved = [
        ...(priceSaved ? [] : ["price"]),
        ...(photoSaved ? [] : ["photo"]),
        ...(propertiesSaved ? [] : ["properties"]),
      ]
      const plural = unsaved.length > 1 || unsaved[0] === "properties"
      const missed = `its ${joinWords(unsaved)} ${plural ? "weren’t" : "wasn’t"} saved`
      if (purpose === "purchase") {
        toast.success(
          unsaved.length === 0
            ? `${resolvedName} saved to the catalog and chosen for this purchase.`
            : `${resolvedName} saved and chosen, but ${missed}. ${plural ? "Add them" : priceSaved ? "Add it" : "Set it"} in Catalog.`
        )
      } else if (unsaved.length === 0) {
        toast.success("Item saved.")
      } else {
        toast.warning(
          `Item saved, but ${missed}. ${
            plural
              ? "Add them from the item."
              : priceSaved
                ? "Add it from the item."
                : "Set it in Manage pricing."
          }`
        )
      }
      onSaved?.({ variant: savedVariant, product: productForItem, priceSaved })
      if (purpose === "purchase") onDone()
    } catch (err) {
      setError(errorMessage(err, "The item wasn’t saved. Try again."))
    } finally {
      setPending(false)
    }
  }

  async function saveService() {
    if (pending || !valid) return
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
      if (priceSaved) toast.success("Service saved.")
      else
        toast.warning(
          "Service saved, but its price wasn’t saved. Set it in Manage pricing."
        )
      onDone()
      onServiceSaved?.(service.id)
    } catch (err) {
      setError(errorMessage(err, "The service wasn’t saved. Try again."))
    } finally {
      setPending(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    // Save waits while a scan's look-up runs, whatever submitted the form.
    if (!valid || pending || scanPending) return
    void (isService ? saveService() : saveItem())
  }

  const kindChoices = KIND_CHOICES.filter(
    (choice) =>
      !(purpose === "purchase" && choice.value === "service") &&
      !(choice.value === "device" && !devicesOn)
  ).map((choice) =>
    choice.value === "accessory" && !devicesOn
      ? { ...choice, label: "Item" }
      : choice
  )
  const productContext = [selectedBrand, selectedProductName]
    .filter(Boolean)
    .join(" · ")

  /** One text field in the profile's row shape, its problem under it. */
  function textRow(props: {
    id: string
    label: string
    value: string
    onChange: (value: string) => void
    problem?: string | null
    placeholder?: string
    maxLength?: number
  }) {
    const problem = shown(props.problem ?? null)
    return (
      <RecordFieldRow label={props.label} htmlFor={props.id}>
        <Input
          id={props.id}
          value={props.value}
          autoComplete="off"
          dir="auto"
          placeholder={props.placeholder}
          maxLength={props.maxLength}
          disabled={pending}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${props.id}-error` : undefined}
          onChange={(event) => props.onChange(event.target.value)}
        />
        {problem ? (
          <FieldError id={`${props.id}-error`}>{problem}</FieldError>
        ) : null}
      </RecordFieldRow>
    )
  }

  const priceRow = (
    <PriceRow
      value={price}
      onChange={setPrice}
      problem={shown(problems.price)}
      disabled={pending}
    />
  )
  // The owner's cost sits just before the price, so staff selling later can
  // see what the item cost against what they charge.
  const costRow = canSetCost ? (
    <PriceRow
      id="new-item-cost"
      label="Cost price"
      placeholder="Optional"
      value={cost}
      onChange={setCost}
      problem={shown(problems.cost)}
      disabled={pending}
    />
  ) : null

  const modelFamilyLink =
    purpose === "catalog" && !contextual && !isService && onOpenModelFamily ? (
      <p className="text-sm text-foreground/70">
        Several colors or sizes?{" "}
        <Button
          type="button"
          variant="link"
          size="text-link"
          onClick={onOpenModelFamily}
        >
          Add model and items
        </Button>
      </p>
    ) : null

  const failure = error ? (
    <Alert variant="destructive">
      <AlertTitle>Not saved</AlertTitle>
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  ) : null

  const typeRow = (
    <RecordFieldRow label="Type" htmlFor="new-item-kind">
      <AppSelect
        id="new-item-kind"
        value={kind}
        disabled={pending || contextual}
        onChange={(next) => {
          const choice = kindChoices.find((entry) => entry.value === next)
          if (!choice) return
          setKindPicked(true)
          chooseKind(choice.value)
        }}
        placeholder="Type"
        options={kindChoices.map((choice) => ({
          value: choice.value,
          label: choice.label,
        }))}
      />
    </RecordFieldRow>
  )

  // The page's title: a service's name, a new product's name, or (once an
  // existing product is chosen) the new item's own name, whose placeholder
  // is the name it gets if left alone ("Standard", "Black · 256 GB").
  const titleInputRef = useRef<HTMLInputElement>(null)
  const title = isService
    ? {
        id: "new-service-name",
        label: "Service name",
        value: serviceName,
        onChange: setServiceName,
        placeholder: "Untitled",
        required: true,
        problem: shown(problems.serviceName),
      }
    : creatingProduct
      ? {
          id: "new-product-name",
          label: "Product name",
          value: newProductName ?? "",
          onChange: (next: string) => setNewProductName(next),
          placeholder: "Untitled",
          required: true,
          // Shown as soon as it matches, like a possible duplicate customer,
          // so the existing product can be used instead.
          problem: duplicateProduct ? (
            <>
              This product is already in the catalog.{" "}
              <Button
                type="button"
                variant="link"
                size="text-link"
                onClick={() => chooseProduct(duplicateProduct.id)}
              >
                Use {duplicateProduct.name}
              </Button>
            </>
          ) : (
            shown(problems.productName)
          ),
        }
      : {
          id: "new-item-name",
          label: "Item name",
          value: itemName,
          onChange: setItemName,
          placeholder: generatedItemName || "Untitled",
          required: false,
          problem: shown(problems.itemName),
        }
  const head = (
    <DatabaseNewTitle
      id={title.id}
      label={title.label}
      value={title.value}
      onChange={title.onChange}
      placeholder={title.placeholder}
      required={title.required}
      problem={title.problem ?? undefined}
      note={
        nameTaken && !creatingProduct && !isService
          ? "This product already has an item with this name. Check it isn’t the same item."
          : undefined
      }
      inputRef={titleInputRef}
      // The sheet opens on Scan to fill, where a scanner types.
      autoFocus={false}
      disabled={pending}
      align="sheet"
      icon={isService ? KIND_ICON.service : undefined}
      picture={
        isService ? undefined : (
          <RecordNewPicture
            photoUrl={
              photoFileUrl ?? (photoChoice ? lookupPhotoUrl(photoChoice) : null)
            }
            alt={title.value.trim() || title.placeholder}
            fallbackIcon={KIND_ICON[kind]}
            disabled={pending}
            onPick={(file) => {
              setPhotoFile(file)
              setPhotoChoice(null)
            }}
            onRemove={() => {
              setPhotoFile(null)
              setPhotoChoice(null)
            }}
          />
        )
      }
      context={!isService && product ? productContext : undefined}
    />
  )

  const productRows = isService ? null : creatingProduct ? (
    <>
      <BrandPicker
        id="new-product-brand"
        brandId={brandId}
        brandName={brandName}
        canWrite
        error={shown(problems.brand) ?? undefined}
        suggestedName={suggestedBrand}
        onChange={(id, name) => {
          setBrandId(id)
          setBrandName(name)
        }}
      />
      <RecordFieldRow label="Product">
        <div className={RECORD_ROW_VALUE_ACTION}>
          <span className="min-w-0">New product</span>
          <Button
            type="button"
            variant="link"
            size="text-link"
            disabled={pending}
            onClick={() => {
              // The button leaves the page; the product search takes the cursor.
              focusAdded.current = "new-item-product"
              setNewProductName(null)
              if (!initialBrand) {
                setBrandId(null)
                setBrandName("")
              }
            }}
          >
            Choose an existing product
          </Button>
        </div>
      </RecordFieldRow>
    </>
  ) : (
    <>
      <RecordFieldRow label="Product" htmlFor="new-item-product">
        <ProductSearch
          products={activeProducts}
          variants={allVariants}
          value={productId}
          disabled={contextual || pending}
          problem={shown(problems.product)}
          onQueryChange={setProductQuery}
          onSelect={chooseProduct}
          onCreate={startNewProduct}
        />
        {product && siblings.length > 0 ? (
          <FieldDescription>
            Already in the catalog:{" "}
            {siblings
              .slice(0, 4)
              .map((variant) => variant.name)
              .join(", ")}
            {siblings.length > 4 ? ` and ${siblings.length - 4} more` : ""}.
          </FieldDescription>
        ) : null}
      </RecordFieldRow>
    </>
  )

  const colorRow = textRow({
    id: "new-item-color",
    label: "Color",
    value: color,
    onChange: setColor,
    placeholder: "Optional",
  })
  const deviceRows =
    kind === "device" ? (
      <>
        {colorRow}
        <RecordFieldRow label="RAM" htmlFor="new-item-memory">
          <AppSelect
            id="new-item-memory"
            value={memory}
            onChange={setMemory}
            placeholder="Choose RAM"
            clearLabel="No RAM"
            disabled={pending}
            options={memoryOptions(memory)}
          />
        </RecordFieldRow>
        <RecordFieldRow label="Storage" htmlFor="new-item-storage">
          <AppSelect
            id="new-item-storage"
            value={storage}
            onChange={setStorage}
            placeholder="Choose storage"
            clearLabel="No storage"
            disabled={pending}
            options={storageOptions(storage)}
          />
        </RecordFieldRow>
      </>
    ) : null

  const codeProblem = shown(problems.code)
  const boxProblem = shown(problems.box)
  const barcodeRows = isService ? null : (
    <>
      {barcodeSource === "shop" ? (
        <RecordFieldRow label="Shop barcode" htmlFor="new-item-shop-barcode">
          <div className={RECORD_ROW_VALUE_ACTION}>
            <output id="new-item-shop-barcode" className="min-w-0 font-medium">
              <bdi dir="ltr">{shopBarcode}</bdi>
            </output>
            <Button
              type="button"
              variant="link"
              size="text-link"
              disabled={pending}
              onClick={() => setBarcodeSource("box")}
            >
              Use the barcode on the box
            </Button>
          </div>
        </RecordFieldRow>
      ) : (
        <RecordFieldRow
          label="Barcode on the box"
          htmlFor="new-item-box-barcode"
        >
          <Input
            id="new-item-box-barcode"
            value={boxBarcode}
            autoComplete="off"
            spellCheck={false}
            dir="ltr"
            enterKeyHint="done"
            placeholder="Scan it, or type the numbers"
            disabled={pending}
            aria-invalid={boxProblem ? true : undefined}
            aria-describedby={
              boxProblem ? "new-item-box-barcode-error" : undefined
            }
            onChange={(event) => setBoxBarcode(event.target.value)}
            onKeyDown={(event) => {
              // Scanners end with Enter; keep the sheet open.
              if (event.key === "Enter") event.preventDefault()
            }}
          />
          {boxProblem ? (
            <FieldError id="new-item-box-barcode-error">
              {boxProblem}
            </FieldError>
          ) : null}
          <Button
            type="button"
            variant="link"
            size="text-link"
            className="self-start"
            disabled={pending}
            onClick={() => {
              setBarcodeSource("shop")
              setBoxBarcode("")
            }}
          >
            Print a shop barcode instead
          </Button>
        </RecordFieldRow>
      )}
      <RecordFieldRow
        label="Item code"
        htmlFor="new-item-code"
        invalid={Boolean(codeProblem)}
      >
        <div className="flex min-h-9 min-w-0 items-center md:min-h-8">
          <output
            id="new-item-code"
            className={cn(RECORD_ROW_VALUE, "font-medium")}
          >
            <bdi dir="ltr">{code}</bdi>
          </output>
        </div>
        {codeProblem ? <FieldError>{codeProblem}</FieldError> : null}
      </RecordFieldRow>
    </>
  )

  /**
   * The rows a new item rarely needs: "Add a property" adds them, and one
   * that holds a value or a problem stays in view, so nothing typed or
   * filled by a scan is hidden.
   */
  const optionalRows: readonly {
    key: string
    label: string
    /** The field to focus once it is added. */
    fieldId: string
    available: boolean
    held: boolean
    row: () => ReactNode
  }[] = isService
    ? []
    : [
        {
          key: "itemName",
          label: "Item name",
          fieldId: "new-item-name",
          // Once an existing product is chosen the title is the item's name.
          available: creatingProduct,
          held: Boolean(itemName.trim() || shown(problems.itemName)),
          row: () =>
            textRow({
              id: "new-item-name",
              label: "Item name",
              value: itemName,
              onChange: setItemName,
              problem: problems.itemName,
              placeholder:
                generatedItemName ||
                (kind === "device" ? "Black · 256 GB" : "2 m · White"),
            }),
        },
        {
          key: "color",
          label: "Color",
          fieldId: "new-item-color",
          // A device always shows its color with its RAM and storage.
          available: kind === "accessory",
          held: Boolean(color.trim()),
          row: () => colorRow,
        },
        {
          key: "size",
          label: "Size",
          fieldId: "new-item-size",
          available: kind === "accessory",
          held: Boolean(size.trim()),
          row: () =>
            textRow({
              id: "new-item-size",
              label: "Size",
              value: size,
              onChange: setSize,
              placeholder: "2 m",
              maxLength: 60,
            }),
        },
        {
          key: "condition",
          label: "Condition",
          fieldId: "new-item-condition",
          available: true,
          held: condition !== "new",
          row: () => (
            <RecordFieldRow label="Condition" htmlFor="new-item-condition">
              <AppSelect
                id="new-item-condition"
                value={condition}
                disabled={pending}
                onChange={(next) =>
                  setCondition(
                    next === "used" || next === "refurbished" ? next : "new"
                  )
                }
                placeholder="Condition"
                options={CONDITION_OPTIONS}
              />
            </RecordFieldRow>
          ),
        },
        {
          key: "category",
          label: "Category",
          fieldId: creatingProduct
            ? "new-product-category"
            : "new-item-category",
          available: choosesCategory,
          held: Boolean(categoryId),
          row: () => (
            <CategoryPicker
              id={
                creatingProduct ? "new-product-category" : "new-item-category"
              }
              categoryId={categoryId}
              onChange={(id) => setCategoryId(id)}
              canWrite
              disabled={pending}
            />
          ),
        },
        {
          key: "identifier",
          label: "Recorded by",
          fieldId: "new-item-identifier",
          available: kind === "device",
          held: Boolean(identifierChoice),
          row: () => (
            <RecordFieldRow label="Recorded by" htmlFor="new-item-identifier">
              <AppSelect
                id="new-item-identifier"
                value={identifierKind}
                disabled={pending}
                onChange={(next) =>
                  setIdentifierChoice(next === "serial" ? "serial" : "imei")
                }
                placeholder="Recorded by"
                options={[
                  { value: "imei", label: "IMEI" },
                  { value: "serial", label: "Serial number" },
                ]}
              />
            </RecordFieldRow>
          ),
        },
        {
          key: "unit",
          label: "Unit",
          fieldId: "new-item-unit",
          available: kind === "accessory" && unitOptions.length > 0,
          held: Boolean(baseUnitId),
          row: () => (
            <RecordFieldRow label="Unit" htmlFor="new-item-unit">
              <AppSelect
                id="new-item-unit"
                value={baseUnitId}
                onChange={setBaseUnitId}
                placeholder="No unit"
                clearLabel="No unit"
                options={unitOptions}
              />
            </RecordFieldRow>
          ),
        },
        {
          key: "edition",
          label: "Edition",
          fieldId: "new-item-edition",
          available: Boolean(product) && activeTrims.length > 0,
          held: Boolean(trimId),
          row: () => (
            <RecordFieldRow label="Edition" htmlFor="new-item-edition">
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
            </RecordFieldRow>
          ),
        },
        {
          key: "specs",
          label: "Specifications",
          fieldId: "new-product-spec-0",
          available: creatingProduct,
          held: Boolean(specs.dirty || shown(problems.specs)),
          row: () => (
            <NewProductSpecsSection
              layout="rows"
              idPrefix="new-product"
              fields={specs.fields}
              problem={shown(problems.specs)}
              disabled={pending}
            />
          ),
        },
      ]
  const shownOptional = optionalRows.filter(
    (entry) => entry.available && (entry.held || addedRows.has(entry.key))
  )
  const addableOptional = optionalRows.filter(
    (entry) => entry.available && !shownOptional.includes(entry)
  )

  // The shop's own properties ("Add a property" in a register) this viewer
  // may fill in before the item exists; product ones while it makes one.
  const editableProperties = (list: readonly CustomProperty[] | undefined) =>
    (list ?? []).filter(
      (property) =>
        draftableProperty(property) && accessFor(property, role) === "edit"
    )
  const itemPropertyList = isService
    ? []
    : editableProperties(itemProperties.data?.properties)
  // After a save made the product but not the item, that product is chosen;
  // its properties still go on it when the save is tried again.
  const makingProduct =
    creatingProduct || Boolean(product && product.id === createdProduct?.id)
  const productPropertyList =
    isService || !makingProduct
      ? []
      : editableProperties(productProperties.data?.properties)
  const propertyShown = (property: CustomProperty) =>
    addedRows.has(customKey(property.id)) ||
    filledValue(customDraft[property.id])
  const shownItemProperties = itemPropertyList.filter(propertyShown)
  const shownProductProperties = productPropertyList.filter(propertyShown)
  const setDraftValue = (propertyId: string, next: CustomPropertyValue) =>
    setCustomDraft((current) => ({ ...current, [propertyId]: next }))
  const customRow = (property: CustomProperty) => {
    const column = customDraftColumn({ property, onChange: setDraftValue })
    return (
      <RecordFieldRow key={property.id} label={column.label} icon={column.icon}>
        <DatabasePropertyValue inset="field">
          {/* Found by id when "Add a property" adds it, to take the cursor. */}
          <div id={customFieldId(property.id)} className="contents">
            {column.cell(customDraft, true)}
          </div>
        </DatabasePropertyValue>
      </RecordFieldRow>
    )
  }

  /**
   * The field to focus once it is in view: a row "Add a property" added,
   * or the product search or title after switching how Product is chosen.
   */
  const focusAdded = useRef<string | null>(null)
  useLayoutEffect(() => {
    const id = focusAdded.current
    if (!id) return
    focusAdded.current = null
    const field = document.getElementById(id)
    // A shop property's cell is a wrapper; its first control takes the cursor.
    const control = field?.matches(FOCUSABLE)
      ? field
      : field?.querySelector<HTMLElement>(FOCUSABLE)
    control?.focus()
  }, [addedRows, newProductName])
  function addRow(key: string, fieldId: string | null) {
    focusAdded.current = fieldId
    setAddedRows((current) => new Set(current).add(key))
  }

  const addableItemProperties = itemPropertyList.filter(
    (property) => !propertyShown(property)
  )
  const addableProductProperties = productPropertyList.filter(
    (property) => !propertyShown(property)
  )
  const propertyItems = (list: readonly CustomProperty[]) =>
    list.map((property) => (
      <DropdownMenuItem
        key={property.id}
        onClick={() =>
          addRow(customKey(property.id), customFieldId(property.id))
        }
      >
        <HugeiconsIcon
          icon={PROPERTY_TYPES[property.property_type].icon}
          aria-hidden="true"
        />
        {property.name}
      </DropdownMenuItem>
    ))
  const addMenu =
    addableOptional.length ||
    addableItemProperties.length ||
    addableProductProperties.length ? (
      <div className="flex min-w-0">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <DatabasePropertyLabel
                className="w-auto min-w-30 md:min-w-40"
                disabled={pending}
              />
            }
          >
            <HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" />
            <span className="truncate">Add a property</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {addableOptional.length ? (
              <DropdownMenuGroup>
                {addableOptional.map((entry) => (
                  <DropdownMenuItem
                    key={entry.key}
                    onClick={() => addRow(entry.key, entry.fieldId)}
                  >
                    <HugeiconsIcon
                      icon={propertyIcon(entry.label)}
                      aria-hidden="true"
                    />
                    {entry.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            ) : null}
            {addableItemProperties.length ? (
              <>
                {addableOptional.length ? <DropdownMenuSeparator /> : null}
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Item properties</DropdownMenuLabel>
                  {propertyItems(addableItemProperties)}
                </DropdownMenuGroup>
              </>
            ) : null}
            {addableProductProperties.length ? (
              <>
                {addableOptional.length || addableItemProperties.length ? (
                  <DropdownMenuSeparator />
                ) : null}
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Product properties</DropdownMenuLabel>
                  {propertyItems(addableProductProperties)}
                </DropdownMenuGroup>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    ) : null

  // The label sample is a check, not a step, so it stays folded away.
  const labelSection = isService ? null : (
    <Collapsible>
      <CollapsibleTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="group self-start"
          />
        }
      >
        Label preview
        <HugeiconsIcon
          icon={ArrowDown01Icon}
          aria-hidden="true"
          className="group-aria-expanded:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex min-w-0 flex-col gap-2 pt-3">
          <CatalogLabelSample
            brand={selectedBrand}
            productName={selectedProductName}
            variantName={resolvedName}
            sku={code}
            barcode={savedBarcode || null}
            price={canonicalPrice}
          />
          <p className="text-xs text-foreground/70">
            {purpose === "purchase"
              ? "Print labels for what arrives after you save the purchase."
              : "Choose the number of labels when you print."}
          </p>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )

  // A Notion-style page: the photo and the name on top, then one list of
  // properties and "Add a property". Nothing exists until Save, which makes
  // the product, the item, its price, photo and properties in one go.
  const body = (
    <RecordSections key={startedKey}>
      {head}
      <RecordFieldList label={isService ? "Service details" : "Item details"}>
        {isService ? (
          <>
            {typeRow}
            {priceRow}
          </>
        ) : (
          <>
            {scanField}
            {typeRow}
            {productRows}
            {deviceRows}
            {costRow}
            {priceRow}
            {barcodeRows}
            {shownOptional.map((entry) => (
              <Fragment key={entry.key}>{entry.row()}</Fragment>
            ))}
            {shownItemProperties.map(customRow)}
            {shownProductProperties.map(customRow)}
            {addMenu}
          </>
        )}
      </RecordFieldList>
      {modelFamilyLink}
      {labelSection}
      {failure}
    </RecordSections>
  )

  const saveLabel = isService
    ? "Save service"
    : purpose === "purchase"
      ? "Add to purchase"
      : "Save item"
  // What Save makes, in the words of its label line.
  const summaryName = isService
    ? serviceName.trim()
    : [productContext, resolvedName].filter(Boolean).join(" · ")

  return {
    /** The RecordAddSheet settings for the add form. */
    sheet: {
      title: purpose === "purchase" ? "New item" : "Add item",
      description: contextual
        ? `Add an item to ${productContext || "this product"}.`
        : purpose === "purchase"
          ? "It is saved to the catalog and added to this purchase."
          : undefined,
      icon: KIND_ICON[kind],
      dirty,
      pending,
      // A scanner types into Scan to fill as soon as the sheet opens.
      initialFocusRef: isService ? titleInputRef : scanInputRef,
      form: { onSubmit: submit, noValidate: true },
      footer: (
        <RecordAddFooter
          summary={
            summaryName ? (
              <>
                {summaryName}
                {canonicalPrice ? (
                  <>
                    {" · "}
                    <MoneyText value={canonicalPrice} />
                  </>
                ) : null}
              </>
            ) : null
          }
        >
          <Button type="submit" disabled={pending || scanPending}>
            {pending ? "Saving…" : saveLabel}
          </Button>
        </RecordAddFooter>
      ),
    },
    body,
    reset: () => {
      scanRun.current += 1
      scanAbort.current?.abort()
      start(request)
    },
  }
}
