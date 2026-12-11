import { useId, useState, type FormEvent } from "react"
import { Cancel01Icon, PackageAddIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import { errorMessage } from "@/components/form-utils"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import {
  RecordFieldPair,
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { FieldDescription, FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { BrandPicker } from "@/features/catalog/brand-picker"
import {
  commitCatalogImport,
  fetchCatalogCategories,
  fetchProducts,
  fetchVariants,
  previewCatalogImport,
  updateProduct,
} from "@/lib/api"
import { useShop } from "@/lib/business-type"
import { parseStaffMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { shopCurrency } from "@/lib/shop-location"
import type { CatalogImportIssue, CatalogImportRow } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { shopPriceRule } from "./catalog-utils"
import { CategoryPicker } from "./category-picker"
import { nextShopBarcode, suggestItemCode, uniqueItemCode } from "./item-code"
import { marketModelsForBrand } from "./market-models"
import { NewProductSpecsSection } from "./new-product-specs"
import { productSpecKind, suggestedIdentifier } from "./product-spec-templates"
import { useNewProductSpecs } from "./use-new-product-specs"
import { VariationValuesInput } from "./variation-values-input"
import {
  combinations,
  MAX_ITEMS,
  MAX_VARIATIONS,
  newVariation,
  suggestedValues,
  type Variation,
} from "./variations"

/** What staff typed over an item's suggested code, barcode or price. */
type ItemDraft = { sku?: string; barcode?: string; price?: string }

/** How the model's items are counted, as one choice. */
type Tracking = "imei" | "serial" | "quantity"

const TRACKING_CHOICES: { value: Tracking; label: string }[] = [
  { value: "imei", label: "IMEI device" },
  { value: "serial", label: "Serial number device" },
  { value: "quantity", label: "Accessory" },
]

/** "DEM-LIS" and the item's values: "DEM-LIS-M-WHITE". */
function suggestedSku(
  brand: string,
  product: string,
  values: readonly string[]
): string {
  return [suggestItemCode({ brand, product }), ...values]
    .map((part) =>
      part
        .replace(/[^A-Za-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .toUpperCase()
    )
    .filter(Boolean)
    .join("-")
    .slice(0, 100)
}

function repeated(values: string[]) {
  const seen = new Set<string>()
  const twice = new Set<string>()
  for (const value of values) {
    if (!value) continue
    if (seen.has(value)) twice.add(value)
    seen.add(value)
  }
  return twice
}

type ItemProblems = {
  sku?: string
  barcode?: string
  price?: string
}

/**
 * Add several items of one product together: the product, what its items
 * differ by (Size, Color…), then one line for every mix with its price, code
 * and barcode. Save items checks every line with the catalog and saves them
 * together; the catalog's problems show here, and nothing is saved until all
 * pass.
 */
export function ModelFamilySheet({
  open,
  onOpenChange,
  canWrite,
  onCommitted,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  canWrite: boolean
  /** Runs after the save with the model's brand and name, to open it. */
  onCommitted: (saved: {
    brandId: string
    productName: string
  }) => Promise<void>
}) {
  const businessAction = useBusinessAction()

  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
    enabled: open,
  })
  const products = useQuery({
    queryKey: keys.products,
    queryFn: fetchProducts,
    enabled: open,
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: open,
  })
  const [brandId, setBrandId] = useState<string | null>(null)
  const [brandName, setBrandName] = useState("")
  const [modelName, setModelName] = useState("")
  const [categoryId, setCategoryId] = useState("")
  const shop = useShop()
  const devices = shop.features.device_identity
  const { brandOptional, variationNames } = shop.type
  const [chosenTracking, setTracking] = useState<Tracking | null>(null)
  const tracking: Tracking = devices ? (chosenTracking ?? "imei") : "quantity"
  // Until staff change them, the variations a shop like this usually has.
  const [chosenVariations, setVariations] = useState<Variation[] | null>(null)
  const [price, setPrice] = useState("")
  const [drafts, setDrafts] = useState<Record<string, ItemDraft>>({})
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  const [submitted, setSubmitted] = useState(false)
  const [pending, setPending] = useState<"checking" | "saving" | null>(null)
  const [issues, setIssues] = useState<CatalogImportIssue[]>([])
  const [error, setError] = useState<string | null>(null)
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID()
  )
  const specState = useNewProductSpecs()

  const model = modelName.trim()
  const businessModels = brandName.trim()
    ? (products.data ?? []).filter(
        (product) =>
          product.brand_id === brandId ||
          (!product.brand_id &&
            product.brand.toLocaleLowerCase() === brandName.toLocaleLowerCase())
      )
    : []
  const marketModels = marketModelsForBrand(brandName)
  const selectedReference = marketModels.find(
    (reference) =>
      reference.name.toLocaleLowerCase() === model.toLocaleLowerCase()
  )
  const existingProduct = businessModels.find(
    (product) => product.name.toLocaleLowerCase() === model.toLocaleLowerCase()
  )
  const savedItems = existingProduct
    ? (variants.data ?? []).filter(
        (variant) => variant.product_id === existingProduct.id
      )
    : []
  const categoryName =
    (categories.data ?? []).find((category) => category.id === categoryId)
      ?.name ?? ""
  const serialized = tracking !== "quantity"
  // Specifications belong to a new model; an existing one keeps its own.
  const specs = specState.view(
    existingProduct
      ? null
      : productSpecKind({
          kind: serialized ? "device" : "accessory",
          productName: model,
          categoryName,
        })
  )
  // A product keeps the variations it has; only its values are new.
  const savedNames = existingProduct?.variation_names ?? []
  const lockedNames = savedNames.length > 0
  const baseNames = lockedNames ? savedNames : variationNames
  const variations: Variation[] =
    chosenVariations && !lockedNames
      ? chosenVariations
      : baseNames.map((name, index) => ({
          id: `${index}`,
          name,
          values: chosenVariations?.[index]?.values ?? [],
        }))
  const every = combinations(variations)
  const items = every.filter((item) => !removed.has(item.key))
  const takenSkus = new Set((variants.data ?? []).map((item) => item.sku))
  const rows: CatalogImportRow[] = items.map((item, index) => {
    const draft = drafts[item.key] ?? {}
    const sku =
      draft.sku ??
      uniqueItemCode(
        suggestedSku(
          brandName,
          modelName,
          item.values.map(({ value }) => value)
        ) || "ITEM",
        takenSkus
      )
    takenSkus.add(sku)
    return {
      row_number: index + 1,
      product_name: model,
      brand: brandName.trim(),
      category: existingProduct ? "" : categoryName,
      sku: sku.trim(),
      barcode: (draft.barcode ?? "").trim(),
      variant_name: item.name,
      tracking_mode: serialized ? "serialized" : "quantity",
      condition_default: "new",
      required_identifier_kind: serialized ? tracking : "",
      // An edition is kept as the product's own edition too.
      trim:
        item.values.find(({ name }) => name.toLowerCase() === "edition")
          ?.value ?? "",
      base_selling_price: (draft.price ?? price).trim(),
      attributes: existingProduct ? [] : specs.attributes,
      variations: item.values,
    }
  })

  const repeatedSkus = repeated(rows.map((row) => row.sku.toLocaleLowerCase()))
  const repeatedBarcodes = repeated(rows.map((row) => row.barcode))
  const itemProblems = rows.map((row): ItemProblems => {
    const problems: ItemProblems = {}
    if (!row.sku) problems.sku = "Enter an item code."
    else if (repeatedSkus.has(row.sku.toLocaleLowerCase()))
      problems.sku = "Each item needs its own code."
    if (row.barcode && repeatedBarcodes.has(row.barcode))
      problems.barcode = "Each item needs its own barcode."
    if (row.base_selling_price && !parseStaffMoney(row.base_selling_price))
      problems.price = `Enter ${shopPriceRule()}.`
    return problems
  })
  const repeatedNames = repeated(
    variations.map((variation) => variation.name.trim().toLocaleLowerCase())
  )
  const variationProblem = !items.length
    ? "Add at least one value."
    : items.length > MAX_ITEMS
      ? `Add up to ${MAX_ITEMS} items at a time.`
      : variations.some(
            (variation) =>
              variation.values.length &&
              (!variation.name.trim() ||
                repeatedNames.has(variation.name.trim().toLocaleLowerCase()))
          )
        ? "Give each variation its own name."
        : lockedNames &&
            variations.some((variation) => !variation.values.length)
          ? `Add a value for ${savedNames.join(" and ")}.`
          : null
  const brandProblem = brandId || brandOptional ? null : "Choose a brand."
  const modelProblem = model ? null : "Enter the product name."
  const specsProblem = existingProduct ? null : specs.problem
  const ready =
    !brandProblem &&
    !modelProblem &&
    !specsProblem &&
    !variationProblem &&
    itemProblems.every((problems) => Object.keys(problems).length === 0)
  const shown = (problem: string | null | undefined) =>
    submitted ? (problem ?? null) : null

  function edited() {
    setIssues([])
    setError(null)
  }

  function editVariations(next: Variation[]) {
    setVariations(next)
    edited()
  }

  function editVariation(id: string, patch: Partial<Variation>) {
    editVariations(
      variations.map((variation) =>
        variation.id === id ? { ...variation, ...patch } : variation
      )
    )
  }

  function editItem(key: string, patch: ItemDraft) {
    setDrafts((current) => ({
      ...current,
      [key]: { ...current[key], ...patch },
    }))
    edited()
  }

  /** A shop barcode for every item without one, for its label. */
  function fillBarcodes() {
    const taken = [
      ...(variants.data ?? []).map((item) => item.barcode ?? ""),
      ...rows.map((row) => row.barcode),
    ]
    const next = { ...drafts }
    items.forEach((item, index) => {
      if (rows[index].barcode) return
      const barcode = nextShopBarcode(taken)
      taken.push(barcode)
      next[item.key] = { ...next[item.key], barcode }
    })
    setDrafts(next)
    edited()
  }

  function reset() {
    setBrandId(null)
    setBrandName("")
    setModelName("")
    setCategoryId("")
    setTracking(null)
    setVariations(null)
    setPrice("")
    setDrafts({})
    setRemoved(new Set())
    specState.reset()
    setSubmitted(false)
    setIssues([])
    setError(null)
    setIdempotencyKey(crypto.randomUUID())
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
    if (!ready || pending) return
    setError(null)
    setIssues([])
    setPending("checking")
    let committing = false
    try {
      // The catalog checks every line first; nothing saves unless all pass.
      const preview = await previewCatalogImport(rows)
      if (preview.error_count > 0) {
        setIssues(preview.issues)
        return
      }
      committing = true
      setPending("saving")
      const result = await businessAction(() =>
        commitCatalogImport({
          idempotency_key: idempotencyKey,
          preview_token: preview.preview_token,
          rows,
        })
      )
      toast.success(
        result.variants_created === 1
          ? "Item saved."
          : `${result.variants_created} items saved.`
      )
      if (!existingProduct && specs.notes) await saveNotes(specs.notes)
      await onCommitted({ brandId: brandId ?? "", productName: model })
      reset()
      onOpenChange(false)
    } catch (cause) {
      setError(errorMessage(cause))
      if (committing) setIdempotencyKey(crypto.randomUUID())
    } finally {
      setPending(null)
    }
  }

  /** The import has no notes column: they are saved on the new model after. */
  async function saveNotes(notes: string) {
    try {
      const saved = (await fetchProducts()).find(
        (product) =>
          (product.brand_id ?? null) === brandId &&
          product.name.toLocaleLowerCase() === model.toLocaleLowerCase()
      )
      if (!saved) throw new Error("Model not found")
      await businessAction(() => updateProduct(saved.id, { notes }))
    } catch {
      toast.warning(
        "Items saved, but the notes weren’t. Add them on the model."
      )
    }
  }

  const trackingLabel =
    TRACKING_CHOICES.find((choice) => choice.value === tracking)?.label ?? ""

  return (
    <RecordAddSheet
      icon={PackageAddIcon}
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) reset()
        onOpenChange(nextOpen)
      }}
      title="Add several items"
      dirty={Boolean(
        brandId ||
        model ||
        categoryId ||
        (devices && chosenTracking && chosenTracking !== "imei") ||
        specs.dirty ||
        price.trim() ||
        variations.some((variation) => variation.values.length)
      )}
      pending={pending !== null}
      form={{ onSubmit: (event) => void submit(event), noValidate: true }}
      footer={
        <RecordAddFooter
          summary={`${items.length} ${items.length === 1 ? "item" : "items"}${devices ? ` · ${trackingLabel}` : ""} · No stock added`}
        >
          <Button type="submit" disabled={pending !== null}>
            {pending === "checking"
              ? "Checking…"
              : pending === "saving"
                ? "Saving…"
                : "Save items"}
          </Button>
        </RecordAddFooter>
      }
    >
      <RecordSections>
        <RecordFieldSection title="Product">
          <RecordFieldPair>
            <BrandPicker
              id="family-brand"
              brandId={brandId}
              brandName={brandName}
              canWrite={canWrite}
              error={shown(brandProblem) ?? undefined}
              onChange={(id, name) => {
                setBrandId(id)
                setBrandName(name)
                setModelName("")
                edited()
              }}
            />
            {existingProduct ? null : (
              <CategoryPicker
                id="family-category"
                categoryId={categoryId}
                canWrite={canWrite}
                disabled={pending !== null}
                onChange={(id, name) => {
                  setCategoryId(id)
                  // A laptop or watch category: its devices have serial numbers.
                  if (
                    devices &&
                    tracking === "imei" &&
                    suggestedIdentifier(
                      productSpecKind({
                        kind: "device",
                        productName: model,
                        categoryName: name,
                      })
                    ) === "serial"
                  )
                    setTracking("serial")
                  edited()
                }}
              />
            )}
          </RecordFieldPair>
          <RecordFieldPair>
            <RecordFieldRow
              label="Name"
              htmlFor="family-model"
              invalid={Boolean(shown(modelProblem))}
            >
              <Input
                id="family-model"
                value={modelName}
                maxLength={200}
                autoComplete="off"
                placeholder={
                  devices ? "iPhone 16 or USB-C cable" : "Linen shirt"
                }
                aria-invalid={shown(modelProblem) ? true : undefined}
                aria-describedby={
                  shown(modelProblem) ? "family-model-error" : undefined
                }
                disabled={pending !== null}
                onChange={(event) => {
                  setModelName(event.target.value)
                  edited()
                }}
              />
              {shown(modelProblem) ? (
                <FieldError id="family-model-error">{modelProblem}</FieldError>
              ) : existingProduct ? (
                <FieldDescription>
                  {savedItems.length
                    ? `Adds to ${existingProduct.name}. Saved items: ${savedItems
                        .map((variant) => variant.name)
                        .join(", ")}.`
                    : `Adds to ${existingProduct.name}.`}
                </FieldDescription>
              ) : null}
              <ModelSuggestions
                label="Already in this shop"
                names={businessModels.map((product) => product.name)}
                onPick={(name) => {
                  setModelName(name)
                  edited()
                }}
              />
              <ModelSuggestions
                label="Manufacturer models"
                names={marketModels.map((reference) => reference.name)}
                onPick={(name) => {
                  const reference = marketModels.find(
                    (entry) => entry.name === name
                  )
                  setModelName(name)
                  if (reference) setTracking(reference.identifierKind)
                  edited()
                }}
              />
              {selectedReference ? (
                <Button
                  variant="link"
                  size="text-link"
                  className="self-start"
                  render={
                    <a
                      href={selectedReference.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    />
                  }
                  nativeButton={false}
                >
                  View {selectedReference.brand} specifications
                </Button>
              ) : null}
            </RecordFieldRow>
            {devices ? (
              <RecordFieldRow label="Counted as" htmlFor="family-tracking">
                <AppSelect
                  id="family-tracking"
                  value={tracking}
                  disabled={pending !== null}
                  onChange={(next) => {
                    const choice = TRACKING_CHOICES.find(
                      (entry) => entry.value === next
                    )
                    if (choice) setTracking(choice.value)
                    edited()
                  }}
                  placeholder="Counted as"
                  options={TRACKING_CHOICES}
                />
              </RecordFieldRow>
            ) : null}
          </RecordFieldPair>
        </RecordFieldSection>
        <RecordFieldSection title="Variations">
          {variations.map((variation, index) => {
            const valuesId = `family-values-${variation.id}`
            const name = variation.name.trim() || `Variation ${index + 1}`
            const known =
              name === "Storage"
                ? selectedReference?.configurations
                : name === "Color"
                  ? selectedReference?.colors
                  : undefined
            return (
              <RecordFieldRow
                key={variation.id}
                label={lockedNames ? name : `Variation ${index + 1}`}
                htmlFor={lockedNames ? valuesId : `${valuesId}-name`}
                invalid={Boolean(shown(variationProblem))}
              >
                {lockedNames ? null : (
                  <div className="flex min-w-0 items-center gap-1">
                    <Input
                      id={`${valuesId}-name`}
                      value={variation.name}
                      maxLength={40}
                      placeholder="Size, Color…"
                      disabled={pending !== null}
                      onChange={(event) =>
                        editVariation(variation.id, {
                          name: event.target.value,
                        })
                      }
                    />
                    {variations.length > 1 ? (
                      <RemoveButton
                        label={`Remove ${name}`}
                        disabled={pending !== null}
                        onClick={() =>
                          editVariations(
                            variations.filter(
                              (entry) => entry.id !== variation.id
                            )
                          )
                        }
                      />
                    ) : null}
                  </div>
                )}
                <VariationValuesInput
                  id={valuesId}
                  label={name}
                  values={variation.values}
                  suggestions={known ?? suggestedValues(name)}
                  invalid={Boolean(shown(variationProblem))}
                  disabled={pending !== null}
                  onChange={(values) => editVariation(variation.id, { values })}
                />
              </RecordFieldRow>
            )
          })}
          {shown(variationProblem) ? (
            <FieldError>{variationProblem}</FieldError>
          ) : null}
          {!lockedNames && variations.length < MAX_VARIATIONS ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="self-start"
              disabled={pending !== null}
              onClick={() => editVariations([...variations, newVariation()])}
            >
              Add variation
            </Button>
          ) : null}
        </RecordFieldSection>
        {items.length ? (
          <RecordFieldSection title="Items">
            <RecordFieldRow
              label={`Price · ${shopCurrency()}`}
              htmlFor="family-price"
              invalid={Boolean(
                submitted && price.trim() && !parseStaffMoney(price)
              )}
            >
              <Input
                id="family-price"
                value={price}
                inputMode="decimal"
                placeholder="Same price for all"
                disabled={pending !== null}
                onChange={(event) => {
                  setPrice(event.target.value)
                  edited()
                }}
              />
            </RecordFieldRow>
            <div className="flex flex-col gap-3">
              {items.map((item, index) => (
                <ItemLine
                  key={item.key}
                  name={item.name}
                  row={rows[index]}
                  problems={submitted ? itemProblems[index] : {}}
                  disabled={pending !== null}
                  onChange={(patch) => editItem(item.key, patch)}
                  onRemove={
                    items.length > 1
                      ? () => {
                          setRemoved((current) =>
                            new Set(current).add(item.key)
                          )
                          edited()
                        }
                      : undefined
                  }
                />
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              {rows.some((row) => !row.barcode) ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={pending !== null}
                  onClick={fillBarcodes}
                >
                  Give barcodes
                </Button>
              ) : null}
              {items.length < every.length ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={pending !== null}
                  onClick={() => setRemoved(new Set())}
                >
                  Bring back removed
                </Button>
              ) : null}
            </div>
          </RecordFieldSection>
        ) : null}
        {existingProduct ? null : (
          <NewProductSpecsSection
            idPrefix="family"
            fields={specs.fields}
            problem={shown(specsProblem)}
            disabled={pending !== null}
          />
        )}
        {issues.length || error ? (
          <Alert variant="destructive">
            <AlertTitle>Not saved</AlertTitle>
            <AlertDescription>
              {issues.length ? (
                <ul className="flex flex-col gap-1">
                  {issues.map((issue) => (
                    <li key={`${issue.row_number}-${issue.field}`}>
                      Item {issue.row_number}: {issue.message}
                    </li>
                  ))}
                </ul>
              ) : (
                error
              )}
            </AlertDescription>
          </Alert>
        ) : null}
      </RecordSections>
    </RecordAddSheet>
  )
}

/** Model names to pick with one tap: the shop's own, then the maker's. */
function ModelSuggestions({
  label,
  names,
  onPick,
}: {
  label: string
  names: string[]
  onPick: (name: string) => void
}) {
  if (!names.length) return null
  return (
    <div
      role="group"
      aria-label={label}
      className="flex flex-wrap items-center gap-1"
    >
      <span className="text-xs text-muted-foreground">{label}</span>
      {names.map((name) => (
        <Button
          key={name}
          type="button"
          size="xs"
          variant="outline"
          onClick={() => onPick(name)}
        >
          {name}
        </Button>
      ))}
    </div>
  )
}

function RemoveButton({
  label,
  disabled,
  onClick,
}: {
  label: string
  disabled: boolean
  onClick: () => void
}) {
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
    </Button>
  )
}

/** One item: its name, then its price, code and barcode side by side. */
function ItemLine({
  name,
  row,
  problems,
  disabled,
  onChange,
  onRemove,
}: {
  name: string
  row: CatalogImportRow
  problems: ItemProblems
  disabled: boolean
  onChange: (patch: ItemDraft) => void
  onRemove?: () => void
}) {
  const id = useId()
  const problem = problems.price ?? problems.sku ?? problems.barcode
  const field = (
    key: keyof ItemDraft,
    label: string,
    value: string,
    placeholder: string
  ) => (
    <Input
      size="sm"
      value={value}
      inputMode={key === "price" ? "decimal" : undefined}
      aria-label={`${label}, ${name}`}
      aria-invalid={problems[key] ? true : undefined}
      aria-describedby={problems[key] ? `${id}-problem` : undefined}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(event) => onChange({ [key]: event.target.value })}
    />
  )
  return (
    <div role="group" aria-label={name} className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <bdi className="min-w-0 truncate text-sm font-medium">{name}</bdi>
        {onRemove ? (
          <RemoveButton
            label={`Remove ${name}`}
            disabled={disabled}
            onClick={onRemove}
          />
        ) : null}
      </div>
      <div className="grid grid-cols-3 gap-1">
        {field("price", "Price", row.base_selling_price ?? "", "Price later")}
        {field("sku", "Item code", row.sku, "Item code")}
        {field("barcode", "Barcode", row.barcode, "Barcode")}
      </div>
      {problem ? <FieldError id={`${id}-problem`}>{problem}</FieldError> : null}
    </div>
  )
}
