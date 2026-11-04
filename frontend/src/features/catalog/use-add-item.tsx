import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react"
import {
  ArrowDown01Icon,
  Package01Icon,
  PackageAddIcon,
  PaintBoardIcon,
  SmartPhone01Icon,
  TextIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import {
  RecordFieldPair,
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { ChoiceTiles, type ChoiceTile } from "@/components/record-sheet-parts"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { FieldDescription, FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import {
  createProduct,
  createService,
  createVariant,
  createVariantImage,
  fetchBrands,
  fetchCatalogBaseUnits,
  fetchCatalogCategories,
  fetchLookupPhoto,
  fetchProductTrims,
  fetchProducts,
  fetchVariants,
  lookupCatalogCode,
  replaceItemPricing,
} from "@/lib/api"
import { compressProductPhoto } from "@/lib/image-compress"
import { moneyPositive, parseStaffMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { businessQueryKey } from "@/lib/session-runtime"
import type {
  CatalogCategory,
  LookedUpProduct,
  Product,
  Variant,
} from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { BrandPicker } from "./brand-picker"
import { CategoryPicker } from "./category-picker"
import { CatalogLabelSample } from "./catalog-label-print"
import { canPrintAsBarcode, fitsStandardLabel } from "./label-barcode"
import { suggestItemCode, uniqueItemCode } from "./item-code"
import {
  capacityText,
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

type BarcodeSource = "shop" | "box"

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
}: {
  /** The sheet is open on the add form. */
  active: boolean
  purpose?: "catalog" | "purchase"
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
  const allProducts = useMemo(() => products.data ?? [], [products.data])
  const allVariants = useMemo(() => variants.data ?? [], [variants.data])

  /** The kind a request starts on; none means the choice tiles show first. */
  function startKindFor(next: AddItemRequest): NewItemKind | null {
    if (next.kind) return next.kind
    if (next.brand) return "device"
    if (!next.productId) return null
    const siblings = (
      queryClient.getQueryData<Variant[]>(keys.variants) ?? []
    ).filter((variant) => variant.product_id === next.productId)
    return siblings.length > 0 &&
      siblings.every((variant) => variant.tracking_mode === "quantity")
      ? "accessory"
      : "device"
  }

  const [startedKey, setStartedKey] = useState(request.key)
  const [kind, setKind] = useState<NewItemKind | null>(() =>
    startKindFor(request)
  )
  const isService = kind === "service"
  const contextual = Boolean(request.productId)
  const initialBrand = request.brand ?? null

  // Product
  const [productId, setProductId] = useState(request.productId ?? "")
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

  // Item
  const [color, setColor] = useState("")
  /** A memory (RAM) choice such as "12 GB", or none. */
  const [memory, setMemory] = useState("")
  /** A size choice such as "256 GB", or none. */
  const [storage, setStorage] = useState("")
  /** An accessory's size or length, such as "2 m". */
  const [size, setSize] = useState("")
  const [itemName, setItemName] = useState("")
  const [price, setPrice] = useState("")
  /** How devices are recorded, once chosen; until then it follows the product. */
  const [identifierChoice, setIdentifierChoice] = useState<
    "imei" | "serial" | null
  >(null)
  const [trimId, setTrimId] = useState("")
  const [baseUnitId, setBaseUnitId] = useState("")

  // Barcode and label
  const [itemCode, setItemCode] = useState<string | null>(null)
  const [barcodeSource, setBarcodeSource] = useState<BarcodeSource>(
    purpose === "purchase" ? "box" : "shop"
  )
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
    setProductId(next.productId ?? "")
    setProductQuery("")
    setNewProductName(next.brand ? "" : null)
    setBrandId(next.brand?.brand_id ?? null)
    setBrandName(next.brand ? productBrand(next.brand) : "")
    setCategoryId("")
    setColor("")
    setMemory("")
    setStorage("")
    setSize("")
    setItemName("")
    setPrice("")
    setIdentifierChoice(null)
    specState.reset()
    setTrimId("")
    setBaseUnitId("")
    setItemCode(null)
    setBarcodeSource(purpose === "purchase" ? "box" : "shop")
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
  }

  // Each new Add item starts fresh.
  if (startedKey !== request.key) {
    setStartedKey(request.key)
    start(request)
  }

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
    enabled: active && Boolean(product) && kind !== null && !isService,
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

  const categoryName = product
    ? (product.category_name ?? "")
    : ((categories.data ?? []).find((entry) => entry.id === categoryId)?.name ??
      "")
  const specKind = productSpecKind({
    kind,
    productName: selectedProductName,
    categoryName,
  })
  const identifierKind = identifierChoice ?? suggestedIdentifier(specKind)
  const specs = specState.view(specKind)

  const storageSize = parseStorage(storage)
  const memorySize = parseStorage(memory)
  const generatedName = (
    kind === "device"
      ? [capacityText(memory, storage), color.trim()]
      : kind === "accessory"
        ? [size.trim(), color.trim()]
        : []
  )
    .filter(Boolean)
    .join(" · ")
  const resolvedName = (itemName.trim() || generatedName).trim()
  const nameTaken = siblings.some((variant) =>
    sameText(variant.name, resolvedName)
  )
  const canonicalPrice = price.trim() ? parseStaffMoney(price) : null
  const priceError =
    price.trim() && !(canonicalPrice && moneyPositive(canonicalPrice))
      ? `Enter a price above zero, ${shopPriceRule()}.`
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
      memory: kind === "device" ? (memorySize?.amount ?? "") : "",
      storage: kind === "device" ? (storageSize?.amount ?? "") : "",
      storageUnit: storageSize?.unit ?? "GB",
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
    barcodeSource !== "box"
      ? null
      : !box
        ? "Scan or type the barcode on the box."
        : (barcodeFormatError(box) ??
          (boxOwner
            ? `This barcode already belongs to ${boxOwner.name} (${boxOwner.sku}).`
            : null))
  const savedBarcode = barcodeSource === "shop" ? code : box

  const problems = {
    product:
      isService || product || creatingProduct
        ? null
        : "Choose a product, or add a new one.",
    productName:
      creatingProduct && !selectedProductName
        ? "Enter the product name."
        : null,
    brand: creatingProduct && !brandId ? "Choose its brand." : null,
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
    code: isService ? null : codeError,
    box: isService ? null : boxError,
    specs: creatingProduct && !isService ? specs.problem : null,
  }
  const productStepValid =
    isService ||
    Boolean(product) ||
    Boolean(
      creatingProduct && selectedProductName && brandId && !duplicateProduct
    )
  const valid =
    productStepValid && Object.values(problems).every((problem) => !problem)
  const shown = (problem: string | null) => (submitted ? problem : null)

  const dirty = Boolean(
    (!contextual && productId) ||
    (newProductName ?? "").trim() ||
    (!initialBrand && brandId) ||
    categoryId ||
    color.trim() ||
    memory ||
    storage ||
    size.trim() ||
    identifierChoice ||
    specs.dirty ||
    itemName.trim() ||
    price.trim() ||
    itemCode !== null ||
    box ||
    trimId ||
    baseUnitId ||
    serviceName.trim() ||
    scanCode.trim()
  )

  function chooseKind(next: NewItemKind) {
    // The scan field is rebuilt once there is a type, which would drop the
    // focus a barcode scanner's next code needs.
    if (kind === null && document.activeElement?.id === SCAN_FIELD_ID)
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
      return `This phone is already in the shop as ${itemLabel(variant)}. Filled the ${filledWords(filled)} from that item; you may not need a new one.${archived}`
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
    const fillKind = contextual || kind ? kind : found.kind
    if (fillKind === "service") return { filled, newBrand }
    if (!contextual && kind === null && found.kind) chooseKind(found.kind)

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
      setPhotoChoice(match.photos[0]?.url ?? null)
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
    const choose =
      kind === null && !match.product.kind
        ? " Choose what you are adding to see the details."
        : " Check the details before you save."
    return `${lead}Filled the ${filledWords(filled)} from ${match.sourceName}.${choose}${brandHint}${tail}`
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
  async function scan(raw: string, labelImei?: string) {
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
    if (!retail && isImeiLike(digits)) {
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
    if (kind === null || !refocusScan.current) return
    refocusScan.current = false
    document.getElementById(SCAN_FIELD_ID)?.focus()
  }, [kind])

  // The fields a scan's details leave empty, while its result shows.
  const stillToFill: StillToFill[] =
    scanFill && kind !== null && !isService
      ? [
          ...(creatingProduct && !brandId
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
            onPhotoChange={setPhotoChoice}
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
    ])
  }

  /**
   * Saves a source's product photo as a new item's first photo. The item is
   * saved either way; false means staff add the photo themselves.
   */
  async function saveScanPhoto(variantId: string, url: string) {
    try {
      const photo = await compressProductPhoto(await fetchLookupPhoto(url))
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

  async function saveItem() {
    if (pending || !valid) return
    setPending(true)
    setError(null)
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
          trim_id: chosenTrimId || null,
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
      const photoSaved = photoChoice
        ? await saveScanPhoto(variant.id, photoChoice)
        : true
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
      ]
      const missed = `its ${joinWords(unsaved)} ${unsaved.length > 1 ? "weren’t" : "wasn’t"} saved`
      if (purpose === "purchase") {
        toast.success(
          unsaved.length === 0
            ? `${resolvedName} saved to the catalog and chosen for this purchase.`
            : `${resolvedName} saved and chosen, but ${missed}. ${unsaved.length > 1 ? "Add them" : priceSaved ? "Add it" : "Set it"} in Catalog.`
        )
      } else if (unsaved.length === 0) {
        toast.success("Item saved.")
      } else {
        toast.warning(
          `Item saved, but ${missed}. ${
            unsaved.length > 1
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
    if (kind === null) return
    setSubmitted(true)
    // Save waits while a scan's look-up runs, whatever submitted the form.
    if (!valid || pending || scanPending) return
    void (isService ? saveService() : saveItem())
  }

  const kindChoices =
    purpose === "purchase"
      ? KIND_CHOICES.filter((choice) => choice.value !== "service")
      : KIND_CHOICES
  const productContext = [selectedBrand, selectedProductName]
    .filter(Boolean)
    .join(" · ")

  /** One text field in the profile's row shape, its problem under it. */
  function textRow(props: {
    id: string
    icon: IconSvgElement
    label: string
    value: string
    onChange: (value: string) => void
    problem?: string | null
    placeholder?: string
    inputMode?: "decimal"
    maxLength?: number
    hint?: string
  }) {
    const problem = shown(props.problem ?? null)
    return (
      <RecordFieldRow label={props.label} htmlFor={props.id}>
        <Input
          id={props.id}
          value={props.value}
          autoComplete="off"
          dir="auto"
          inputMode={props.inputMode}
          placeholder={props.placeholder}
          maxLength={props.maxLength}
          disabled={pending}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${props.id}-error` : undefined}
          onChange={(event) => props.onChange(event.target.value)}
        />
        {problem ? (
          <FieldError id={`${props.id}-error`}>{problem}</FieldError>
        ) : props.hint ? (
          <FieldDescription>{props.hint}</FieldDescription>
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

  const typeRow =
    kind === null ? null : (
      <RecordFieldRow label="Type" htmlFor="new-item-kind">
        <NativeSelect
          id="new-item-kind"
          className="w-full"
          value={kind}
          disabled={pending || contextual}
          onChange={(event) => {
            const choice = kindChoices.find(
              (entry) => entry.value === event.target.value
            )
            if (choice) chooseKind(choice.value)
          }}
        >
          {kindChoices.map((choice) => (
            <NativeSelectOption key={choice.value} value={choice.value}>
              {choice.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </RecordFieldRow>
    )

  const productProblem = shown(problems.product)
  const productSection = isService ? null : (
    <RecordFieldSection title="Product">
      {scanField}
      {creatingProduct ? (
        <>
          {/* Brand first, then the model name: Brand → Model → Item. */}
          <RecordFieldPair>
            {typeRow}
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
          </RecordFieldPair>
          <RecordFieldPair>
            <RecordFieldRow label="Product name" htmlFor="new-product-name">
              <Input
                id="new-product-name"
                value={newProductName ?? ""}
                autoComplete="off"
                dir="auto"
                disabled={pending}
                placeholder={kind === "device" ? "iPhone 15" : "USB-C cable"}
                aria-invalid={
                  duplicateProduct || shown(problems.productName)
                    ? true
                    : undefined
                }
                aria-describedby={
                  duplicateProduct || shown(problems.productName)
                    ? "new-product-name-error"
                    : undefined
                }
                onChange={(event) => setNewProductName(event.target.value)}
              />
              {duplicateProduct ? (
                // Shown as soon as it matches, like a possible duplicate
                // customer, so the existing product can be used instead.
                <FieldError id="new-product-name-error">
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
              ) : shown(problems.productName) ? (
                <FieldError id="new-product-name-error">
                  {problems.productName}
                </FieldError>
              ) : null}
            </RecordFieldRow>
            <CategoryPicker
              id="new-product-category"
              categoryId={categoryId}
              onChange={(id) => setCategoryId(id)}
              canWrite
              disabled={pending}
            />
          </RecordFieldPair>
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
        </>
      ) : (
        <RecordFieldPair>
          {typeRow}
          <RecordFieldRow label="Product" htmlFor="new-item-product">
            <ProductSearch
              products={activeProducts}
              variants={allVariants}
              value={productId}
              disabled={contextual || pending}
              problem={productProblem}
              onQueryChange={setProductQuery}
              onSelect={chooseProduct}
              onCreate={startNewProduct}
            />
          </RecordFieldRow>
        </RecordFieldPair>
      )}
      {product && siblings.length > 0 ? (
        <p className="py-1 text-sm text-foreground/70">
          Already in the catalog:{" "}
          {siblings
            .slice(0, 4)
            .map((variant) => variant.name)
            .join(", ")}
          {siblings.length > 4 ? ` and ${siblings.length - 4} more` : ""}.
        </p>
      ) : null}
      {modelFamilyLink}
    </RecordFieldSection>
  )

  const itemSection = isService ? null : (
    <RecordFieldSection title="Item">
      <RecordFieldPair>
        {textRow({
          id: "new-item-color",
          icon: PaintBoardIcon,
          label: "Color",
          value: color,
          onChange: setColor,
          placeholder: kind === "device" ? "Black" : "White",
        })}
        {kind === "accessory"
          ? textRow({
              id: "new-item-size",
              icon: TextIcon,
              label: "Size",
              value: size,
              onChange: setSize,
              placeholder: "2 m",
              maxLength: 60,
            })
          : null}
        {kind === "device" ? (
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
        ) : null}
        {kind === "device" ? (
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
        ) : null}
      </RecordFieldPair>
      {textRow({
        id: "new-item-name",
        icon: TextIcon,
        label: "Item name",
        value: itemName || generatedName,
        onChange: setItemName,
        problem: problems.itemName,
        placeholder: kind === "device" ? "256 GB · Black" : "2 m · White",
        hint: nameTaken
          ? "This product already has an item with this name. Check it isn’t the same item."
          : undefined,
      })}
      <RecordFieldPair>
        {priceRow}
        {kind === "device" ? (
          <RecordFieldRow label="Recorded by" htmlFor="new-item-identifier">
            <NativeSelect
              id="new-item-identifier"
              className="w-full"
              value={identifierKind}
              disabled={pending}
              onChange={(event) =>
                setIdentifierChoice(
                  event.target.value === "serial" ? "serial" : "imei"
                )
              }
            >
              <NativeSelectOption value="imei">IMEI</NativeSelectOption>
              <NativeSelectOption value="serial">
                Serial number
              </NativeSelectOption>
            </NativeSelect>
          </RecordFieldRow>
        ) : null}
        {kind === "accessory" && unitOptions.length > 0 ? (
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
        ) : null}
      </RecordFieldPair>
      {product && activeTrims.length > 0 ? (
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
      ) : null}
    </RecordFieldSection>
  )

  const codeProblem = shown(problems.code)
  const boxProblem = shown(problems.box)
  const barcodeSection = isService ? null : (
    <RecordFieldSection title="Barcode and label">
      <RecordFieldPair>
        <RecordFieldRow label="Item code" htmlFor="new-item-code">
          <Input
            id="new-item-code"
            value={itemCode ?? suggestedCode}
            autoComplete="off"
            spellCheck={false}
            dir="ltr"
            disabled={pending}
            aria-invalid={codeProblem ? true : undefined}
            aria-describedby={codeProblem ? "new-item-code-error" : undefined}
            onChange={(event) => setItemCode(event.target.value)}
          />
          {codeProblem ? (
            <FieldError id="new-item-code-error">{codeProblem}</FieldError>
          ) : null}
        </RecordFieldRow>
        <RecordFieldRow label="Barcode" htmlFor="new-item-barcode">
          <NativeSelect
            id="new-item-barcode"
            className="w-full"
            value={barcodeSource}
            disabled={pending}
            onChange={(event) =>
              setBarcodeSource(event.target.value === "box" ? "box" : "shop")
            }
          >
            <NativeSelectOption value="shop">
              Print a shop barcode
            </NativeSelectOption>
            <NativeSelectOption value="box">
              Use the barcode on the box
            </NativeSelectOption>
          </NativeSelect>
        </RecordFieldRow>
      </RecordFieldPair>
      {barcodeSource === "box" ? (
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
        </RecordFieldRow>
      ) : null}
      {codeTooLong ? (
        <Alert variant="warning">
          <AlertTitle>This code is long for a 60 × 40 mm label</AlertTitle>
          <AlertDescription>
            Shorten the item code, or print on the wide label size.
          </AlertDescription>
        </Alert>
      ) : null}
    </RecordFieldSection>
  )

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
              ? "Shown at 60 × 40 mm. Print labels for what arrives after you save the purchase."
              : "Shown at 60 × 40 mm. Choose the size and number of labels when you print."}
          </p>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )

  const body =
    kind === null ? (
      <div className="flex min-w-0 flex-col gap-4">
        {scanField}
        <ChoiceTiles label="Type" choices={kindChoices} onChoose={chooseKind} />
        {modelFamilyLink}
      </div>
    ) : (
      <RecordSections key={startedKey}>
        {isService ? (
          <RecordFieldSection title="Service">
            <RecordFieldPair>
              {typeRow}
              {textRow({
                id: "new-service-name",
                icon: Wrench01Icon,
                label: "Service name",
                value: serviceName,
                onChange: setServiceName,
                problem: problems.serviceName,
                placeholder: "Screen replacement",
                maxLength: 200,
              })}
            </RecordFieldPair>
            {priceRow}
          </RecordFieldSection>
        ) : (
          <>
            {productSection}
            {itemSection}
            {creatingProduct ? (
              <NewProductSpecsSection
                idPrefix="new-product"
                fields={specs.fields}
                problem={shown(problems.specs)}
                disabled={pending}
              />
            ) : null}
            {barcodeSection}
            {labelSection}
          </>
        )}
        {failure}
      </RecordSections>
    )

  const saveLabel = isService
    ? "Save service"
    : purpose === "purchase"
      ? "Add to purchase"
      : "Save item"

  return {
    /** The RecordAddSheet settings for the add form. */
    sheet: {
      title: purpose === "purchase" ? "New item" : "Add item",
      description: contextual
        ? `Add an item to ${productContext || "this product"}.`
        : purpose === "purchase"
          ? "It is saved to the catalog and added to this purchase."
          : undefined,
      icon: kind === null ? PackageAddIcon : KIND_ICON[kind],
      dirty,
      pending,
      form: { onSubmit: submit, noValidate: true },
      footer:
        kind === null ? null : (
          <Button type="submit" disabled={pending || scanPending}>
            {pending ? "Saving…" : saveLabel}
          </Button>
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
