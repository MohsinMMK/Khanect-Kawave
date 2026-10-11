import { useBusinessAction } from "@/lib/use-business-action"
import { RecordPanel } from "@/components/ui/record-panel"
import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { errorMessage } from "@/components/form-utils"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { BrandPicker } from "@/features/catalog/brand-picker"
import {
  commitCatalogImport,
  fetchCatalogCategories,
  fetchProducts,
  fetchVariants,
  previewCatalogImport,
} from "@/lib/api"
import { keys } from "@/lib/query-keys"
import type { CatalogImportPreview, CatalogImportRow } from "@/lib/types"
import { marketModelsForBrand } from "./market-models"

type OptionDraft = {
  id: string
  edition: string
  configuration: string
  color: string
  sku: string
  barcode: string
  price: string
}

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

export function ModelFamilySheet({
  open,
  onOpenChange,
  canWrite,
  onCommitted,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  canWrite: boolean
  onCommitted: () => Promise<void>
}) {
  const businessAction = useBusinessAction()

  const categories = useQuery({
    queryKey: keys.catalogCategories,
    queryFn: fetchCatalogCategories,
  })
  const products = useQuery({ queryKey: keys.products, queryFn: fetchProducts })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  const [brandId, setBrandId] = useState<string | null>(null)
  const [brandName, setBrandName] = useState("")
  const [modelName, setModelName] = useState("")
  const [categoryId, setCategoryId] = useState("")
  const [trackingMode, setTrackingMode] = useState<"serialized" | "quantity">(
    "serialized"
  )
  const [identifierKind, setIdentifierKind] = useState<"imei" | "serial">(
    "imei"
  )
  const [options, setOptions] = useState<OptionDraft[]>([newOption()])
  const [activeStep, setActiveStep] = useState(0)
  const [preview, setPreview] = useState<CatalogImportPreview | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID()
  )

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
      reference.name.toLocaleLowerCase() ===
      modelName.trim().toLocaleLowerCase()
  )
  const existingProduct = businessModels.find(
    (product) =>
      product.name.toLocaleLowerCase() === modelName.trim().toLocaleLowerCase()
  )
  const existingProductId = existingProduct?.id
  const categoryName =
    (categories.data ?? []).find((category) => category.id === categoryId)
      ?.name ?? ""
  const rows: CatalogImportRow[] = options.map((option, index) => ({
    row_number: index + 1,
    product_name: modelName.trim(),
    brand: brandName.trim(),
    category: existingProductId ? "" : categoryName,
    sku: option.sku.trim(),
    barcode: option.barcode.trim(),
    variant_name: optionName(option),
    tracking_mode: trackingMode,
    condition_default: "new",
    required_identifier_kind:
      trackingMode === "serialized" ? identifierKind : "",
    trim: option.edition.trim(),
    base_selling_price: option.price.trim(),
    attributes: [],
  }))
  const previewRowsJson = JSON.stringify(rows)
  const duplicateNames =
    new Set(rows.map((row) => row.variant_name.toLocaleLowerCase())).size !==
    rows.length
  const duplicateSkus =
    new Set(rows.map((row) => row.sku.toLocaleLowerCase())).size !== rows.length
  const barcodes = rows.filter((row) => row.barcode).map((row) => row.barcode)
  const duplicateBarcodes = new Set(barcodes).size !== barcodes.length
  const optionsReady =
    rows.length > 0 &&
    rows.every(
      (row) =>
        row.variant_name &&
        row.sku &&
        (!row.base_selling_price ||
          /^\d+(?:\.\d{1,2})?$/.test(row.base_selling_price))
    ) &&
    !duplicateNames &&
    !duplicateSkus &&
    !duplicateBarcodes

  useEffect(() => {
    if (!open || activeStep !== 2 || !optionsReady || !brandId) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      setPreviewing(true)
      setError(null)
      void previewCatalogImport(
        JSON.parse(previewRowsJson) as CatalogImportRow[]
      )
        .then(
          (result) => {
            if (!cancelled) setPreview(result)
          },
          (cause: unknown) => {
            if (!cancelled) setError(errorMessage(cause))
          }
        )
        .finally(() => {
          if (!cancelled) setPreviewing(false)
        })
    })
    return () => {
      cancelled = true
    }
  }, [activeStep, brandId, open, optionsReady, previewRowsJson])

  function updateOption(id: string, patch: Partial<OptionDraft>) {
    setOptions((current) =>
      current.map((option) =>
        option.id === id ? { ...option, ...patch } : option
      )
    )
    setPreview(null)
  }

  function reset() {
    setBrandId(null)
    setBrandName("")
    setModelName("")
    setCategoryId("")
    setTrackingMode("serialized")
    setIdentifierKind("imei")
    setOptions([newOption()])
    setPreview(null)
    setError(null)
    setActiveStep(0)
    setIdempotencyKey(crypto.randomUUID())
  }

  async function save() {
    if (!preview || preview.error_count > 0 || saving) return
    setSaving(true)
    setError(null)
    try {
      const result = await businessAction(() =>
        commitCatalogImport({
          idempotency_key: idempotencyKey,
          preview_token: preview.preview_token,
          rows,
        })
      )
      toast.success(
        `Saved ${result.variants_created} item${result.variants_created === 1 ? "" : "s"}`
      )
      await onCommitted()
      reset()
      onOpenChange(false)
    } catch (cause) {
      setError(
        `${errorMessage(cause)} Check the items and preview again before trying again.`
      )
      setPreview(null)
      setIdempotencyKey(crypto.randomUUID())
    } finally {
      setSaving(false)
    }
  }

  return (
    <FormSheet
      open={open}
      stepFooter
      onOpenChange={(nextOpen) => {
        if (!nextOpen) reset()
        onOpenChange(nextOpen)
      }}
      title="Add model and items"
      description="Brand → model → items (color, storage). Add only the ones you actually stock."
      size="xl"
      dirty={Boolean(
        brandId ||
        modelName.trim() ||
        options.some(
          (option) => option.sku || option.configuration || option.color
        )
      )}
      pending={saving}
      footer={null}
    >
      <StepFlow
        fill
        pending={saving || previewing}
        onStepChange={setActiveStep}
        finalAction={
          <Button
            type="button"
            disabled={
              !preview || preview.error_count > 0 || previewing || saving
            }
            onClick={() => void save()}
          >
            {saving ? "Saving…" : "Save items"}
          </Button>
        }
        steps={[
          {
            title: "Brand and model",
            description:
              "Use a saved brand, then choose or type the exact model.",
            valid: Boolean(brandId && modelName.trim()),
            hint: "Choose a brand and enter a model.",
          },
          {
            title: "Items",
            description: "One row per real color, capacity or configuration.",
            valid: optionsReady,
            hint: "Give each item a name and a unique item code. Enter a valid QAR amount or leave price blank.",
          },
          {
            title: "Review",
            description:
              "The catalog checks every item before saving them together.",
          },
        ]}
      >
        <StepPanel step={0}>
          <FieldGroup>
            <BrandPicker
              id="family-brand"
              brandId={brandId}
              brandName={brandName}
              canWrite={canWrite}
              requiredBrand
              onChange={(id, name) => {
                setBrandId(id)
                setBrandName(name)
                setModelName("")
                setPreview(null)
              }}
            />
            <Field>
              <FieldLabel htmlFor="family-model">
                Model or accessory name
              </FieldLabel>
              <Input
                id="family-model"
                value={modelName}
                maxLength={200}
                placeholder="e.g. iPhone 16 or USB-C cable"
                onChange={(event) => {
                  setModelName(event.target.value)
                  setPreview(null)
                }}
              />
              <FieldDescription>
                Edition, memory and color belong to the item when they vary.
              </FieldDescription>
            </Field>
            {businessModels.length > 0 ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm font-medium">Already in this shop</p>
                <div className="flex flex-wrap gap-2">
                  {businessModels.map((product) => (
                    <Button
                      key={product.id}
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setModelName(product.name)}
                    >
                      {product.name}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
            {existingProduct ? (
              <div className="text-xs text-muted-foreground">
                {(variants.data ?? []).filter(
                  (variant) => variant.product_id === existingProduct.id
                ).length > 0
                  ? `Saved items: ${(variants.data ?? [])
                      .filter(
                        (variant) => variant.product_id === existingProduct.id
                      )
                      .map((variant) => `${variant.name} (${variant.sku})`)
                      .join(", ")}`
                  : "No items added for this model yet."}
              </div>
            ) : null}
            {marketModels.length > 0 ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm font-medium">Manufacturer examples</p>
                <div className="flex flex-wrap gap-2">
                  {marketModels.map((reference) => (
                    <Button
                      key={reference.name}
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setModelName(reference.name)
                        setTrackingMode("serialized")
                        setIdentifierKind(reference.identifierKind)
                      }}
                    >
                      {reference.name}
                    </Button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  Reference only. Confirm regional availability and the exact
                  box before adding an option.
                </p>
              </div>
            ) : null}
            {selectedReference ? (
              <a
                className="self-start text-sm text-primary underline underline-offset-2"
                href={selectedReference.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                View {selectedReference.brand} specifications
              </a>
            ) : null}
            {!existingProduct ? (
              <Field>
                <FieldLabel htmlFor="family-category">
                  Category (optional)
                </FieldLabel>
                <AppSelect
                  id="family-category"
                  value={categoryId}
                  onChange={setCategoryId}
                  placeholder="Choose category"
                  options={(categories.data ?? [])
                    .filter((category) => category.is_active)
                    .map((category) => ({
                      value: category.id,
                      label: category.name,
                    }))}
                />
              </Field>
            ) : (
              <p className="text-sm text-muted-foreground">
                Adding items to the existing {existingProduct.name} model.
              </p>
            )}
          </FieldGroup>
        </StepPanel>
        <StepPanel step={1}>
          <FieldGroup>
            <Field>
              <FieldLabel>Tracking</FieldLabel>
              <RadioGroup
                value={trackingMode}
                onValueChange={(value) => {
                  if (value === "serialized" || value === "quantity")
                    setTrackingMode(value)
                }}
              >
                <Field orientation="horizontal">
                  <RadioGroupItem value="serialized" id="family-serialized" />
                  <FieldLabel htmlFor="family-serialized">
                    Device · IMEI or serial
                  </FieldLabel>
                </Field>
                <Field orientation="horizontal">
                  <RadioGroupItem value="quantity" id="family-quantity" />
                  <FieldLabel htmlFor="family-quantity">
                    Accessory · quantity
                  </FieldLabel>
                </Field>
              </RadioGroup>
            </Field>
            {trackingMode === "serialized" ? (
              <Field>
                <FieldLabel htmlFor="family-identifier">
                  Recorded when you receive the device
                </FieldLabel>
                <AppSelect
                  id="family-identifier"
                  value={identifierKind}
                  placeholder="IMEI or serial number"
                  onChange={(value) => {
                    if (value === "imei" || value === "serial")
                      setIdentifierKind(value)
                  }}
                  options={[
                    { value: "imei", label: "IMEI" },
                    { value: "serial", label: "Serial number" },
                  ]}
                />
              </Field>
            ) : null}
            {selectedReference ? (
              <p className="text-xs text-muted-foreground">
                {selectedReference.brand} lists{" "}
                {selectedReference.configurations.join(", ")} and{" "}
                {selectedReference.colors.join(", ")}. These are separate
                choices, not guaranteed combinations.
              </p>
            ) : null}
            <div className="flex flex-col gap-3">
              {options.map((option, index) => (
                <RecordPanel
                  key={option.id}
                  padding="sm"
                  className="flex flex-col"
                  spacing="compact"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium">Item {index + 1}</p>
                    {options.length > 1 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setOptions((current) =>
                            current.filter((entry) => entry.id !== option.id)
                          )
                          setPreview(null)
                        }}
                      >
                        Remove
                      </Button>
                    ) : null}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field>
                      <FieldLabel htmlFor={`${option.id}-edition`}>
                        Edition (optional)
                      </FieldLabel>
                      <Input
                        id={`${option.id}-edition`}
                        value={option.edition}
                        placeholder="Pro, Ultra…"
                        onChange={(event) =>
                          updateOption(option.id, {
                            edition: event.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`${option.id}-configuration`}>
                        Memory / size
                      </FieldLabel>
                      <Input
                        id={`${option.id}-configuration`}
                        value={option.configuration}
                        list={
                          selectedReference
                            ? `${option.id}-configurations`
                            : undefined
                        }
                        placeholder="256 GB or 12 GB / 256 GB"
                        onChange={(event) =>
                          updateOption(option.id, {
                            configuration: event.target.value,
                          })
                        }
                      />
                      {selectedReference ? (
                        <datalist id={`${option.id}-configurations`}>
                          {selectedReference.configurations.map((value) => (
                            <option key={value} value={value} />
                          ))}
                        </datalist>
                      ) : null}
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`${option.id}-color`}>
                        Color / finish
                      </FieldLabel>
                      <Input
                        id={`${option.id}-color`}
                        value={option.color}
                        list={
                          selectedReference ? `${option.id}-colors` : undefined
                        }
                        placeholder="Black"
                        onChange={(event) =>
                          updateOption(option.id, { color: event.target.value })
                        }
                      />
                      {selectedReference ? (
                        <datalist id={`${option.id}-colors`}>
                          {selectedReference.colors.map((value) => (
                            <option key={value} value={value} />
                          ))}
                        </datalist>
                      ) : null}
                    </Field>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field>
                      <FieldLabel htmlFor={`${option.id}-sku`}>
                        Item code
                      </FieldLabel>
                      <div className="flex gap-1">
                        <Input
                          id={`${option.id}-sku`}
                          value={option.sku}
                          placeholder="Unique item code"
                          onChange={(event) =>
                            updateOption(option.id, { sku: event.target.value })
                          }
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!modelName.trim() || !optionName(option)}
                          onClick={() =>
                            updateOption(option.id, {
                              sku: suggestedSku(brandName, modelName, option),
                            })
                          }
                        >
                          Suggest
                        </Button>
                      </div>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`${option.id}-barcode`}>
                        Barcode (optional)
                      </FieldLabel>
                      <Input
                        id={`${option.id}-barcode`}
                        value={option.barcode}
                        placeholder="Scan or type"
                        onChange={(event) =>
                          updateOption(option.id, {
                            barcode: event.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`${option.id}-price`}>
                        Base price · QAR (optional)
                      </FieldLabel>
                      <Input
                        id={`${option.id}-price`}
                        value={option.price}
                        inputMode="decimal"
                        placeholder="Set later"
                        onChange={(event) =>
                          updateOption(option.id, { price: event.target.value })
                        }
                      />
                    </Field>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {optionName(option) ||
                      "Add an edition, capacity or color to name this option."}
                  </p>
                </RecordPanel>
              ))}
            </div>
            {options.length < 30 ? (
              <Button
                type="button"
                variant="outline"
                className="self-start"
                onClick={() => {
                  setOptions((current) => [...current, newOption()])
                  setPreview(null)
                }}
              >
                Add another item
              </Button>
            ) : null}
            <p className="text-xs text-muted-foreground">
              Catalog setup does not receive stock. Record IMEI or serial
              numbers when receiving devices in Purchases.
            </p>
          </FieldGroup>
        </StepPanel>
        <StepPanel step={2}>
          <FieldGroup>
            <RecordPanel padding="sm">
              <p className="font-medium">
                {brandName} › {modelName}
              </p>
              <p className="text-muted-foreground">
                {rows.length} item{rows.length === 1 ? "" : "s"} ·{" "}
                {trackingMode === "serialized"
                  ? identifierKind === "imei"
                    ? "Devices with an IMEI"
                    : "Devices with a serial number"
                  : "Accessories counted by quantity"}
              </p>
            </RecordPanel>
            {rows.map((row) => (
              <div
                key={row.row_number}
                className="flex flex-wrap justify-between gap-2 border-b pb-2 text-sm"
              >
                <span>{row.variant_name}</span>
                <span className="text-muted-foreground">
                  {row.sku}
                  {row.base_selling_price
                    ? ` · QAR ${row.base_selling_price}`
                    : " · price later"}
                </span>
              </div>
            ))}
            {previewing ? (
              <p role="status" className="text-sm">
                Checking catalog…
              </p>
            ) : null}
            {preview && preview.error_count === 0 ? (
              <p role="status" className="text-sm text-foreground">
                Ready to save {preview.variant_create_count} item
                {preview.variant_create_count === 1 ? "" : "s"} together.
              </p>
            ) : null}
            {preview?.issues.map((issue) => (
              <p
                key={`${issue.row_number}-${issue.field}`}
                role="alert"
                className="text-sm text-destructive"
              >
                Item {issue.row_number}: {issue.message}
              </p>
            ))}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </FieldGroup>
        </StepPanel>
      </StepFlow>
    </FormSheet>
  )
}
