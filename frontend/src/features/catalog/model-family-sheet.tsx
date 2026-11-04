import { useState, type FormEvent } from "react"
import { PackageAddIcon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"
import { toast } from "@/lib/toast"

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
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { RecordPanel } from "@/components/ui/record-panel"
import { BrandPicker } from "@/features/catalog/brand-picker"
import {
  commitCatalogImport,
  fetchCatalogCategories,
  fetchProducts,
  fetchVariants,
  previewCatalogImport,
  updateProduct,
} from "@/lib/api"
import { parseStaffMoney } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { shopCurrency } from "@/lib/shop-location"
import type { CatalogImportIssue, CatalogImportRow } from "@/lib/types"
import { useBusinessAction } from "@/lib/use-business-action"

import { shopPriceRule } from "./catalog-utils"
import { CategoryPicker } from "./category-picker"
import { marketModelsForBrand } from "./market-models"
import { NewProductSpecsSection } from "./new-product-specs"
import { productSpecKind, suggestedIdentifier } from "./product-spec-templates"
import { useNewProductSpecs } from "./use-new-product-specs"

type OptionDraft = {
  id: string
  edition: string
  configuration: string
  color: string
  sku: string
  barcode: string
  price: string
}

/** How the model's items are counted, as one choice. */
type Tracking = "imei" | "serial" | "quantity"

const TRACKING_CHOICES: { value: Tracking; label: string }[] = [
  { value: "imei", label: "IMEI device" },
  { value: "serial", label: "Serial number device" },
  { value: "quantity", label: "Accessory" },
]

const MAX_OPTIONS = 30

function newOption(): OptionDraft {
  return {
    id: crypto.randomUUID(),
    edition: "",
    configuration: "",
    color: "",
    sku: "",
    barcode: "",
    price: "",
  }
}

function optionName(option: OptionDraft): string {
  return [option.edition, option.configuration, option.color]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" · ")
}

function suggestedSku(
  brand: string,
  model: string,
  option: OptionDraft
): string {
  return [brand, model, option.edition, option.configuration, option.color]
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

type OptionProblems = {
  name?: string
  sku?: string
  barcode?: string
  price?: string
}

/**
 * Add model and items as one record sheet, like Add item: the brand and
 * model, how its items are counted, then one line per real color or size.
 * Save items checks every line with the catalog and saves them together;
 * the catalog's problems show here, and nothing is saved until all pass.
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
  const [tracking, setTracking] = useState<Tracking>("imei")
  const [options, setOptions] = useState<OptionDraft[]>([newOption()])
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
  const rows: CatalogImportRow[] = options.map((option, index) => ({
    row_number: index + 1,
    product_name: model,
    brand: brandName.trim(),
    category: existingProduct ? "" : categoryName,
    sku: option.sku.trim(),
    barcode: option.barcode.trim(),
    variant_name: optionName(option),
    tracking_mode: serialized ? "serialized" : "quantity",
    condition_default: "new",
    required_identifier_kind: serialized ? tracking : "",
    trim: option.edition.trim(),
    base_selling_price: option.price.trim(),
    attributes: existingProduct ? [] : specs.attributes,
  }))

  const repeatedNames = repeated(
    rows.map((row) => row.variant_name.toLocaleLowerCase())
  )
  const repeatedSkus = repeated(rows.map((row) => row.sku.toLocaleLowerCase()))
  const repeatedBarcodes = repeated(rows.map((row) => row.barcode))
  const optionProblems = rows.map((row): OptionProblems => {
    const problems: OptionProblems = {}
    if (!row.variant_name)
      problems.name = "Add an edition, memory or color to name it."
    else if (repeatedNames.has(row.variant_name.toLocaleLowerCase()))
      problems.name = "Another item has the same name."
    if (!row.sku) problems.sku = "Enter an item code."
    else if (repeatedSkus.has(row.sku.toLocaleLowerCase()))
      problems.sku = "Each item needs its own code."
    if (row.barcode && repeatedBarcodes.has(row.barcode))
      problems.barcode = "Each item needs its own barcode."
    if (row.base_selling_price && !parseStaffMoney(row.base_selling_price))
      problems.price = `Enter ${shopPriceRule()}.`
    return problems
  })
  const brandProblem = brandId ? null : "Choose a brand."
  const modelProblem = model ? null : "Enter the model name."
  const specsProblem = existingProduct ? null : specs.problem
  const ready =
    !brandProblem &&
    !modelProblem &&
    !specsProblem &&
    optionProblems.every((problems) => Object.keys(problems).length === 0)
  const shown = (problem: string | null | undefined) =>
    submitted ? (problem ?? null) : null

  function edited() {
    setIssues([])
    setError(null)
  }

  function updateOption(id: string, patch: Partial<OptionDraft>) {
    setOptions((current) =>
      current.map((option) =>
        option.id === id ? { ...option, ...patch } : option
      )
    )
    edited()
  }

  function reset() {
    setBrandId(null)
    setBrandName("")
    setModelName("")
    setCategoryId("")
    setTracking("imei")
    setOptions([newOption()])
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
          product.brand_id === brandId &&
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
      title="Add model and items"
      dirty={Boolean(
        brandId ||
        model ||
        categoryId ||
        tracking !== "imei" ||
        specs.dirty ||
        options.length > 1 ||
        options.some(
          (option) =>
            option.edition.trim() ||
            option.configuration.trim() ||
            option.color.trim() ||
            option.sku.trim() ||
            option.barcode.trim() ||
            option.price.trim()
        )
      )}
      pending={pending !== null}
      form={{ onSubmit: (event) => void submit(event), noValidate: true }}
      footer={
        <RecordAddFooter
          summary={`${options.length} ${options.length === 1 ? "item" : "items"} · ${trackingLabel} · No stock added`}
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
        <RecordFieldSection title="Model">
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
              label="Model"
              htmlFor="family-model"
              invalid={Boolean(shown(modelProblem))}
            >
              <Input
                id="family-model"
                value={modelName}
                maxLength={200}
                autoComplete="off"
                placeholder="iPhone 16 or USB-C cable"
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
            <RecordFieldRow label="Counted as" htmlFor="family-tracking">
              <NativeSelect
                id="family-tracking"
                className="w-full"
                value={tracking}
                disabled={pending !== null}
                onChange={(event) => {
                  const choice = TRACKING_CHOICES.find(
                    (entry) => entry.value === event.target.value
                  )
                  if (choice) setTracking(choice.value)
                  edited()
                }}
              >
                {TRACKING_CHOICES.map((choice) => (
                  <NativeSelectOption key={choice.value} value={choice.value}>
                    {choice.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </RecordFieldRow>
          </RecordFieldPair>
        </RecordFieldSection>
        <RecordFieldSection title="Items">
          <div className="flex flex-col gap-3">
            {options.map((option, index) => (
              <OptionLine
                key={option.id}
                index={index}
                option={option}
                problems={submitted ? optionProblems[index] : {}}
                configurations={selectedReference?.configurations}
                colors={selectedReference?.colors}
                disabled={pending !== null}
                canSuggest={Boolean(model && optionName(option))}
                onChange={(patch) => updateOption(option.id, patch)}
                onSuggest={() =>
                  updateOption(option.id, {
                    sku: suggestedSku(brandName, modelName, option),
                  })
                }
                onRemove={
                  options.length > 1
                    ? () => {
                        setOptions((current) =>
                          current.filter((entry) => entry.id !== option.id)
                        )
                        edited()
                      }
                    : undefined
                }
              />
            ))}
          </div>
          {options.length < MAX_OPTIONS ? (
            <Button
              type="button"
              variant="outline"
              className="self-start"
              disabled={pending !== null}
              onClick={() => {
                setOptions((current) => [...current, newOption()])
                edited()
              }}
            >
              Add another item
            </Button>
          ) : null}
        </RecordFieldSection>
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

/** One item line: what makes it different, its code, barcode and price. */
function OptionLine({
  index,
  option,
  problems,
  configurations,
  colors,
  disabled,
  canSuggest,
  onChange,
  onSuggest,
  onRemove,
}: {
  index: number
  option: OptionDraft
  problems: OptionProblems
  configurations?: readonly string[]
  colors?: readonly string[]
  disabled: boolean
  canSuggest: boolean
  onChange: (patch: Partial<OptionDraft>) => void
  onSuggest: () => void
  onRemove?: () => void
}) {
  const id = option.id
  return (
    <RecordPanel
      padding="sm"
      spacing="compact"
      className="flex flex-col"
      role="group"
      aria-label={`Item ${index + 1}`}
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm">
          <span className="font-medium">Item {index + 1}</span>
          {optionName(option) ? (
            <span className="text-muted-foreground">
              {" "}
              · {optionName(option)}
            </span>
          ) : null}
        </p>
        {onRemove ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            aria-label={`Remove item ${index + 1}`}
            onClick={onRemove}
          >
            Remove
          </Button>
        ) : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field>
          <FieldLabel htmlFor={`${id}-edition`}>Edition</FieldLabel>
          <Input
            id={`${id}-edition`}
            value={option.edition}
            placeholder="Pro, Ultra…"
            disabled={disabled}
            onChange={(event) => onChange({ edition: event.target.value })}
          />
        </Field>
        <Field data-invalid={problems.name ? true : undefined}>
          <FieldLabel htmlFor={`${id}-configuration`}>Memory / size</FieldLabel>
          <Input
            id={`${id}-configuration`}
            value={option.configuration}
            list={configurations ? `${id}-configurations` : undefined}
            placeholder="256 GB"
            disabled={disabled}
            aria-invalid={problems.name ? true : undefined}
            onChange={(event) =>
              onChange({ configuration: event.target.value })
            }
          />
          {configurations ? (
            <datalist id={`${id}-configurations`}>
              {configurations.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
          ) : null}
        </Field>
        <Field data-invalid={problems.name ? true : undefined}>
          <FieldLabel htmlFor={`${id}-color`}>Color / finish</FieldLabel>
          <Input
            id={`${id}-color`}
            value={option.color}
            list={colors ? `${id}-colors` : undefined}
            placeholder="Black"
            disabled={disabled}
            aria-invalid={problems.name ? true : undefined}
            onChange={(event) => onChange({ color: event.target.value })}
          />
          {colors ? (
            <datalist id={`${id}-colors`}>
              {colors.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
          ) : null}
        </Field>
      </div>
      {problems.name ? <FieldError>{problems.name}</FieldError> : null}
      {/* Item code takes two columns so Suggest leaves room for the code. */}
      <div className="grid gap-3 sm:grid-cols-4">
        <Field
          data-invalid={problems.sku ? true : undefined}
          className="sm:col-span-2"
        >
          <FieldLabel htmlFor={`${id}-sku`}>Item code</FieldLabel>
          <div className="flex gap-1">
            {/* The input does not shrink on its own; Suggest stays in its column. */}
            <div className="min-w-0 flex-1">
              <Input
                id={`${id}-sku`}
                value={option.sku}
                placeholder="Unique code"
                disabled={disabled}
                aria-invalid={problems.sku ? true : undefined}
                aria-describedby={problems.sku ? `${id}-sku-error` : undefined}
                onChange={(event) => onChange({ sku: event.target.value })}
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled || !canSuggest}
              onClick={onSuggest}
            >
              Suggest
            </Button>
          </div>
          {problems.sku ? (
            <FieldError id={`${id}-sku-error`}>{problems.sku}</FieldError>
          ) : null}
        </Field>
        <Field data-invalid={problems.barcode ? true : undefined}>
          <FieldLabel htmlFor={`${id}-barcode`}>Barcode</FieldLabel>
          <Input
            id={`${id}-barcode`}
            value={option.barcode}
            placeholder="Scan or type"
            disabled={disabled}
            aria-invalid={problems.barcode ? true : undefined}
            aria-describedby={
              problems.barcode ? `${id}-barcode-error` : undefined
            }
            onChange={(event) => onChange({ barcode: event.target.value })}
          />
          {problems.barcode ? (
            <FieldError id={`${id}-barcode-error`}>
              {problems.barcode}
            </FieldError>
          ) : null}
        </Field>
        <Field data-invalid={problems.price ? true : undefined}>
          <FieldLabel htmlFor={`${id}-price`}>
            Price · {shopCurrency()}
          </FieldLabel>
          <Input
            id={`${id}-price`}
            value={option.price}
            inputMode="decimal"
            placeholder="Set later"
            disabled={disabled}
            aria-invalid={problems.price ? true : undefined}
            aria-describedby={problems.price ? `${id}-price-error` : undefined}
            onChange={(event) => onChange({ price: event.target.value })}
          />
          {problems.price ? (
            <FieldError id={`${id}-price-error`}>{problems.price}</FieldError>
          ) : null}
        </Field>
      </div>
    </RecordPanel>
  )
}
