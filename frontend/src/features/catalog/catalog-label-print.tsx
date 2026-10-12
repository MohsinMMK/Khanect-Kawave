import { PrinterIcon } from "@hugeicons/core-free-icons"
import { SectionTitle } from "@/components/workspace-heading"
import { HugeiconsIcon } from "@hugeicons/react"
import JsBarcode from "jsbarcode"
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from "react"
import { createPortal } from "react-dom"

import { AppSelect } from "@/components/app-select"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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
import { RecordPanel } from "@/components/ui/record-panel"
import { formatQar } from "@/lib/money"
import type { Product, Variant } from "@/lib/types"

import {
  CSS_PIXELS_PER_MM,
  DEFAULT_DIMENSIONS,
  LABEL_HORIZONTAL_PADDING_MM,
  MIN_BARCODE_MODULE_CSS_PIXELS,
  isCode128Printable,
  type LabelDimensions,
} from "./label-barcode"

import "./catalog-label-print.css"

type LabelLayout = "sheet" | "single"

type LabelTemplate = {
  value: string
  label: string
  dimensions: LabelDimensions
}

type LabelIdentity = {
  productName: string
  brand: string
  variantName: string
  sku: string
  barcode: string | null
  /** Base selling price as a canonical amount, or null when sold at a manual price. */
  price: string | null
}

type LabelDimensionStyle = CSSProperties & {
  "--catalog-label-width": string
  "--catalog-label-height": string
}

type PreviewFrameStyle = CSSProperties & {
  "--catalog-preview-frame-width": string
  "--catalog-preview-frame-height": string
}

type PreviewScaleStyle = CSSProperties & {
  "--catalog-preview-scale": number
}

const LABEL_TEMPLATES: LabelTemplate[] = [
  {
    value: "compact-25x20",
    label: "Compact — 25 × 20 mm",
    dimensions: { width: 25, height: 20, gap: 2, columns: 3 },
  },
  {
    value: "standard-60x40",
    label: "Standard — 60 × 40 mm",
    dimensions: DEFAULT_DIMENSIONS,
  },
  {
    value: "wide-100x50",
    label: "Wide — 100 × 50 mm",
    dimensions: { width: 100, height: 50, gap: 3, columns: 2 },
  },
]

type LabelFitError = "barcode-density" | "content" | null
type LabelFitResult = {
  key: string
  error: LabelFitError
  /** The item that failed, in a batch. */
  itemName: string | null
}

const PRINT_LIMITS = {
  quantity: { min: 1, max: 100 },
  width: { min: 25, max: 120 },
  height: { min: 20, max: 80 },
  gap: { min: 0, max: 20 },
  columns: { min: 1, max: 6 },
} as const

function integerError(
  value: string,
  label: string,
  limits: { min: number; max: number }
): string | null {
  if (!/^\d+$/.test(value)) {
    return `${label} must be a whole number from ${limits.min} to ${limits.max}`
  }
  const parsed = Number(value)
  return parsed < limits.min || parsed > limits.max
    ? `${label} must be from ${limits.min} to ${limits.max}`
    : null
}

function decimalError(
  value: string,
  label: string,
  limits: { min: number; max: number }
): string | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) {
    return `${label} must be a number with at most 2 decimals`
  }
  const parsed = Number(value)
  return parsed < limits.min || parsed > limits.max
    ? `${label} must be from ${limits.min} to ${limits.max} mm`
    : null
}

function BarcodeSvg({ value }: { value: string }) {
  const barcodeRef = useRef<SVGSVGElement>(null)

  useLayoutEffect(() => {
    if (!barcodeRef.current) return
    JsBarcode(barcodeRef.current, value, {
      format: "CODE128",
      displayValue: false,
      width: 2,
      height: 44,
      margin: 0,
      background: "#ffffff",
      lineColor: "#000000",
    })
  }, [value])

  return (
    <svg
      ref={barcodeRef}
      role="img"
      aria-label={`Barcode ${value}`}
      className="catalog-label-barcode"
    />
  )
}

function ProductLabel({
  identity,
  includeBarcode,
  includePrice,
  dimensions,
  labelRef,
  className,
}: {
  identity: LabelIdentity
  includeBarcode: boolean
  includePrice: boolean
  dimensions: Pick<LabelDimensions, "width" | "height">
  labelRef?: Ref<HTMLElement>
  className?: string
}) {
  const style: LabelDimensionStyle = {
    "--catalog-label-width": `${dimensions.width}mm`,
    "--catalog-label-height": `${dimensions.height}mm`,
  }
  const showsBarcode = includeBarcode && Boolean(identity.barcode)
  // A shop barcode is the item code, and its printed digits already show it.
  const showsItemCode = !(showsBarcode && identity.barcode === identity.sku)

  return (
    <article
      ref={labelRef}
      className={`catalog-product-label${className ? ` ${className}` : ""}`}
      style={style}
    >
      <div className="catalog-product-label-copy" data-label-fit>
        <p className="catalog-product-label-brand" dir="auto" data-label-fit>
          {identity.brand || "Unbranded"}
        </p>
        <h3 dir="auto" data-label-fit>
          {identity.productName}
        </h3>
        <p className="catalog-product-label-variant" dir="auto" data-label-fit>
          {identity.variantName}
        </p>
        {includePrice && identity.price ? (
          <p className="catalog-product-label-price" data-label-fit>
            <bdi dir="ltr">{formatQar(identity.price)}</bdi>
          </p>
        ) : null}
        {showsItemCode ? (
          <p className="catalog-product-label-sku" dir="auto" data-label-fit>
            Item code <bdi>{identity.sku}</bdi>
          </p>
        ) : null}
      </div>
      {showsBarcode && identity.barcode ? (
        <div className="catalog-product-label-code">
          <BarcodeSvg value={identity.barcode} />
          <p data-label-fit>
            <bdi>{identity.barcode}</bdi>
          </p>
        </div>
      ) : null}
    </article>
  )
}

/**
 * One label at its printed 60 × 40 mm size, for flows that show what will be
 * printed before the item exists. Printing still goes through
 * CatalogLabelPrint, which checks fit and scale.
 */
export function CatalogLabelSample(identity: LabelIdentity) {
  return (
    <div className="catalog-label-sample" aria-hidden="true">
      <ProductLabel
        identity={identity}
        includeBarcode={Boolean(
          identity.barcode && isCode128Printable(identity.barcode)
        )}
        includePrice
        dimensions={DEFAULT_DIMENSIONS}
      />
    </div>
  )
}

/**
 * Why a label measured at print size cannot print: a barcode below one CSS
 * pixel per module, or required copy clipped by the label box.
 */
function labelFitError(
  label: HTMLElement,
  includeBarcode: boolean,
  availableBarcodeWidth: number
): LabelFitError {
  const barcode = includeBarcode
    ? label.querySelector<SVGSVGElement>(".catalog-label-barcode")
    : null
  const encodedWidth = Number.parseFloat(barcode?.getAttribute("width") ?? "")
  if (
    Number.isFinite(encodedWidth) &&
    encodedWidth > 0 &&
    availableBarcodeWidth / (encodedWidth / 2) < MIN_BARCODE_MODULE_CSS_PIXELS
  )
    return "barcode-density"
  const clipped = [
    label,
    ...label.querySelectorAll<HTMLElement>("[data-label-fit]"),
  ].some(
    (element) =>
      element.scrollWidth > element.clientWidth + 1 ||
      element.scrollHeight > element.clientHeight + 1
  )
  return clipped ? "content" : null
}

/** One item and how many of its labels to print. */
export type LabelPrintItem = { variantId: string; quantity: number }

type BatchLine = { variantId: string; quantity: string }

type PrintLine = {
  variantId: string
  name: string
  identity: LabelIdentity
  count: number
}

/** Most labels one print run may hold across every item. */
const BATCH_LABEL_LIMIT = 500

function clampQuantity(value: number, min: number): number {
  return Math.min(PRINT_LIMITS.quantity.max, Math.max(min, Math.ceil(value)))
}

/** Sums repeated items, keeps first-seen order and drops empty counts. */
function mergeLabelItems(items: LabelPrintItem[]): BatchLine[] {
  const counts = new Map<string, number>()
  for (const item of items) {
    if (!(item.quantity > 0)) continue
    counts.set(
      item.variantId,
      (counts.get(item.variantId) ?? 0) + item.quantity
    )
  }
  return Array.from(counts, ([variantId, quantity]) => ({
    variantId,
    quantity: String(clampQuantity(quantity, 1)),
  }))
}

function labelIdentity(
  variant: Variant | undefined,
  product: Product | undefined
): LabelIdentity | null {
  return variant && product
    ? {
        productName: product.name,
        brand: product.brand,
        variantName: variant.name,
        sku: variant.sku,
        barcode: variant.barcode,
        price: variant.base_selling_price,
      }
    : null
}

function itemName(identity: LabelIdentity): string {
  return `${identity.productName} · ${identity.variantName}`
}

function identityKey(identity: LabelIdentity): string {
  return [
    identity.productName,
    identity.brand,
    identity.variantName,
    identity.sku,
    identity.barcode,
    identity.price,
  ].join("|")
}

export function CatalogLabelPrint({
  open,
  onOpenChange,
  products,
  variants,
  initialVariantId = "",
  initialQuantity = 1,
  items,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  products: Product[]
  variants: Variant[]
  /** Preselects an item, e.g. one just saved or just received. */
  initialVariantId?: string
  /** Prefills how many labels to print, clamped to the print limits. */
  initialQuantity?: number
  /**
   * Prints several items in one run, each with its own label count, e.g.
   * everything a purchase received. Replaces the single item choice.
   */
  items?: LabelPrintItem[]
}) {
  const productsById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products]
  )
  const variantsById = useMemo(
    () => new Map(variants.map((variant) => [variant.id, variant])),
    [variants]
  )
  const batch = items !== undefined
  const [batchLines, setBatchLines] = useState<BatchLine[]>(() =>
    items ? mergeLabelItems(items) : []
  )
  const initialVariants = batch
    ? batchLines.flatMap((line) => variantsById.get(line.variantId) ?? [])
    : [variantsById.get(initialVariantId)].filter(
        (variant): variant is Variant => variant !== undefined
      )
  const [variantId, setVariantId] = useState(initialVariants[0]?.id ?? "")
  const [quantity, setQuantity] = useState(() =>
    String(clampQuantity(initialQuantity, PRINT_LIMITS.quantity.min))
  )
  const [template, setTemplate] = useState("standard-60x40")
  const [width, setWidth] = useState(String(DEFAULT_DIMENSIONS.width))
  const [height, setHeight] = useState(String(DEFAULT_DIMENSIONS.height))
  const [gap, setGap] = useState(String(DEFAULT_DIMENSIONS.gap))
  const [columns, setColumns] = useState(String(DEFAULT_DIMENSIONS.columns))
  const [layout, setLayout] = useState<LabelLayout>("sheet")
  const [includeBarcode, setIncludeBarcode] = useState(() =>
    initialVariants.some((variant) => Boolean(variant.barcode))
  )
  const [includePrice, setIncludePrice] = useState(() =>
    initialVariants.some((variant) => Boolean(variant.base_selling_price))
  )
  const [previewScale, setPreviewScale] = useState(1)
  const [fitResult, setFitResult] = useState<LabelFitResult | null>(null)
  const previewCanvasRef = useRef<HTMLDivElement>(null)
  const previewLabelRef = useRef<HTMLElement>(null)
  const measureRootRef = useRef<HTMLDivElement>(null)

  function identityFor(id: string): LabelIdentity | null {
    const variant = variantsById.get(id)
    return labelIdentity(
      variant,
      variant ? productsById.get(variant.product_id) : undefined
    )
  }

  // In a batch, variantId is the item shown in the preview.
  const selectedVariant = variantsById.get(variantId)
  const selectedProduct = selectedVariant
    ? productsById.get(selectedVariant.product_id)
    : undefined
  const identity = useMemo(
    () => labelIdentity(selectedVariant, selectedProduct),
    [selectedProduct, selectedVariant]
  )

  function selectVariant(nextVariantId: string) {
    const nextVariant = variantsById.get(nextVariantId)
    setVariantId(nextVariantId)
    setIncludeBarcode(Boolean(nextVariant?.barcode))
    setIncludePrice(Boolean(nextVariant?.base_selling_price))
  }

  function selectTemplate(nextTemplate: string) {
    if (nextTemplate === "custom") {
      setTemplate(nextTemplate)
      return
    }
    const selectedTemplate = LABEL_TEMPLATES.find(
      (item) => item.value === nextTemplate
    )
    if (!selectedTemplate) return
    setTemplate(nextTemplate)
    setWidth(String(selectedTemplate.dimensions.width))
    setHeight(String(selectedTemplate.dimensions.height))
    setGap(String(selectedTemplate.dimensions.gap))
    setColumns(String(selectedTemplate.dimensions.columns))
  }

  function markCustomTemplate() {
    setTemplate("custom")
  }

  const batchRows = batchLines.flatMap((line) => {
    const lineIdentity = identityFor(line.variantId)
    if (!lineIdentity) return []
    const name = itemName(lineIdentity)
    const error = integerError(line.quantity, `Labels for ${name}`, {
      min: 0,
      max: PRINT_LIMITS.quantity.max,
    })
    return [
      {
        ...line,
        name,
        identity: lineIdentity,
        error,
        count: error ? 0 : Number(line.quantity),
      },
    ]
  })
  const singleQuantityError = integerError(
    quantity,
    "Label quantity",
    PRINT_LIMITS.quantity
  )
  const batchTotal = batchRows.reduce((total, row) => total + row.count, 0)
  const quantityError = batch
    ? (batchRows.find((row) => row.error)?.error ??
      (batchTotal === 0
        ? "Enter at least one label."
        : batchTotal > BATCH_LABEL_LIMIT
          ? `Print at most ${BATCH_LABEL_LIMIT} labels at once.`
          : null))
    : singleQuantityError
  const printLines: PrintLine[] = batch
    ? batchRows
        .filter((row) => row.count > 0)
        .map(({ variantId: id, name, identity: lineIdentity, count }) => ({
          variantId: id,
          name,
          identity: lineIdentity,
          count,
        }))
    : identity
      ? [
          {
            variantId,
            name: itemName(identity),
            identity,
            count: singleQuantityError ? 0 : Number(quantity),
          },
        ]
      : []
  const anyBarcode = batch
    ? batchRows.some((row) => Boolean(row.identity.barcode))
    : Boolean(identity?.barcode)
  const anyPrice = batch
    ? batchRows.some((row) => Boolean(row.identity.price))
    : Boolean(identity?.price)

  const widthError = decimalError(width, "Label width", PRINT_LIMITS.width)
  const heightError = decimalError(height, "Label height", PRINT_LIMITS.height)
  const gapError = decimalError(gap, "Label gap", PRINT_LIMITS.gap)
  const columnsError = integerError(columns, "Columns", PRINT_LIMITS.columns)
  const unprintableBarcodes = includeBarcode
    ? printLines.filter(
        (line) =>
          line.identity.barcode && !isCode128Printable(line.identity.barcode)
      )
    : []
  const barcodeError =
    unprintableBarcodes.length === 0
      ? null
      : batch
        ? `${unprintableBarcodes.map((line) => line.name).join(", ")} ${unprintableBarcodes.length === 1 ? "has a barcode" : "have barcodes"} with characters that can't be printed on a label. Turn off Include stored barcode to print names and item codes only.`
        : "This barcode has characters that can't be printed on a label. Turn off Include stored barcode to print the name and item code only."
  const previewBarcodeBlocked = Boolean(
    includeBarcode && identity?.barcode && !isCode128Printable(identity.barcode)
  )
  const dimensionError =
    widthError ||
    heightError ||
    gapError ||
    (layout === "sheet" ? columnsError : null)
  const validationError = quantityError || dimensionError || barcodeError

  const labelWidth = Number(width) || DEFAULT_DIMENSIONS.width
  const labelHeight = Number(height) || DEFAULT_DIMENSIONS.height
  const dimensions: LabelDimensions = {
    width: labelWidth,
    height: labelHeight,
    gap: Number(gap) || 0,
    columns: Number(columns) || 1,
  }
  // Every distinct label in the run is measured, not only the one previewed.
  const measuredLines = batch
    ? printLines
    : identity
      ? [{ variantId, name: itemName(identity), identity, count: 1 }]
      : []
  const canMeasureFit = Boolean(
    open && measuredLines.length > 0 && !dimensionError && !barcodeError
  )
  const fitKey = [
    ...measuredLines.map((line) => identityKey(line.identity)),
    includeBarcode,
    includePrice,
    dimensions.width,
    dimensions.height,
  ].join("|")
  const isFitChecked = canMeasureFit && fitResult?.key === fitKey
  const fitError = isFitChecked ? fitResult.error : null
  const fitItemName = isFitChecked ? fitResult.itemName : null
  const canPrint = Boolean(
    printLines.length > 0 && !validationError && isFitChecked && !fitError
  )
  const labelCount = quantityError
    ? 0
    : printLines.reduce((total, line) => total + line.count, 0)
  const printButtonLabel = quantityError
    ? "Print labels"
    : `Print ${labelCount} ${labelCount === 1 ? "label" : "labels"}`
  const printGridStyle = {
    "--catalog-label-width": `${dimensions.width}mm`,
    "--catalog-label-height": `${dimensions.height}mm`,
    "--catalog-label-gap": `${dimensions.gap}mm`,
    "--catalog-label-columns": dimensions.columns,
  } as CSSProperties
  const pageRule =
    layout === "single"
      ? `@page { size: ${dimensions.width}mm ${dimensions.height}mm; margin: 0; }`
      : "@page { size: auto; margin: 4mm; }"

  const updatePreviewScale = useCallback(() => {
    const canvas = previewCanvasRef.current
    if (!canvas) return

    const canvasStyles = window.getComputedStyle(canvas)
    const availableWidth =
      canvas.clientWidth -
      Number.parseFloat(canvasStyles.paddingLeft) -
      Number.parseFloat(canvasStyles.paddingRight)
    const availableHeight =
      canvas.clientHeight -
      Number.parseFloat(canvasStyles.paddingTop) -
      Number.parseFloat(canvasStyles.paddingBottom)

    if (availableWidth <= 0 || availableHeight <= 0) return

    const nextScale = Math.min(
      availableWidth / (labelWidth * CSS_PIXELS_PER_MM),
      availableHeight / (labelHeight * CSS_PIXELS_PER_MM)
    )
    setPreviewScale((currentScale) =>
      Math.abs(currentScale - nextScale) > 0.001 ? nextScale : currentScale
    )
  }, [labelHeight, labelWidth])

  const measureLabelFit = useCallback(() => {
    if (!canMeasureFit) return
    const labels: { label: HTMLElement; name: string | null }[] = batch
      ? Array.from(
          measureRootRef.current?.querySelectorAll<HTMLElement>(
            "[data-label-item]"
          ) ?? [],
          (wrapper) => ({
            label:
              wrapper.querySelector<HTMLElement>(".catalog-product-label") ??
              wrapper,
            name: wrapper.dataset.labelItem ?? null,
          })
        )
      : previewLabelRef.current
        ? [{ label: previewLabelRef.current, name: null }]
        : []
    if (labels.length === 0) return

    const availableBarcodeWidth =
      Math.max(0, labelWidth - LABEL_HORIZONTAL_PADDING_MM) *
        CSS_PIXELS_PER_MM -
      2
    const failure = labels
      .map(({ label, name }) => ({
        name,
        error: labelFitError(label, includeBarcode, availableBarcodeWidth),
      }))
      .find((entry) => entry.error !== null)
    setFitResult({
      key: fitKey,
      error: failure?.error ?? null,
      itemName: failure?.name ?? null,
    })
  }, [batch, canMeasureFit, labelWidth, fitKey, includeBarcode])

  useLayoutEffect(() => {
    if (!open) return
    updatePreviewScale()
    const canvas = previewCanvasRef.current
    if (!canvas || typeof ResizeObserver === "undefined") return

    const observer = new ResizeObserver(updatePreviewScale)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [open, updatePreviewScale])

  useLayoutEffect(() => {
    if (!canMeasureFit) return

    let frame = window.requestAnimationFrame(measureLabelFit)
    const measured = batch ? measureRootRef.current : previewLabelRef.current
    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measureLabelFit)
        : null
    if (measured) resizeObserver?.observe(measured)

    void document.fonts?.ready.then(() => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(measureLabelFit)
    })

    return () => {
      window.cancelAnimationFrame(frame)
      resizeObserver?.disconnect()
    }
  }, [batch, canMeasureFit, identity, measureLabelFit])

  const previewFrameStyle: PreviewFrameStyle = {
    "--catalog-preview-frame-width": `${dimensions.width * CSS_PIXELS_PER_MM * previewScale}px`,
    "--catalog-preview-frame-height": `${dimensions.height * CSS_PIXELS_PER_MM * previewScale}px`,
  }
  const previewLabelStyle: PreviewScaleStyle = {
    "--catalog-preview-scale": previewScale,
  }

  const fitErrorMessage =
    fitError === "barcode-density"
      ? fitItemName
        ? `The barcode for ${fitItemName} would be too narrow to scan at this width. Make the label wider or turn off Include stored barcode.`
        : "The barcode would be too narrow to scan at this width. Make the label wider or turn off Include stored barcode."
      : fitError === "content"
        ? fitItemName
          ? `The name, price or item code of ${fitItemName} does not fit at this label size. Increase the label width or height, or leave the price off.`
          : "The product name, price or item code does not fit at this label size. Increase the label width or height, or leave the price off."
        : null

  async function printLabels() {
    if (!canPrint) return
    await document.fonts?.ready
    window.print()
  }

  const layoutField = (
    <Field>
      <FieldLabel htmlFor="catalog-label-layout">Layout</FieldLabel>
      <AppSelect
        id="catalog-label-layout"
        value={layout}
        placeholder="Sheet grid"
        onChange={(value) => setLayout(value === "single" ? "single" : "sheet")}
        options={[
          { value: "sheet", label: "Sheet grid" },
          { value: "single", label: "One label per page" },
        ]}
      />
    </Field>
  )

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent variant="label-print" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              {batch ? "Print labels" : "Product label preview"}
            </DialogTitle>
            <DialogDescription>
              {batch
                ? "Check how many labels each item needs and the label size, then print them all at once."
                : "Select an existing item, size the labels in millimetres, then open the browser print dialog."}
            </DialogDescription>
          </DialogHeader>

          <div className="catalog-label-dialog-grid">
            <FieldGroup density="comfortable" className="content-start">
              {batch ? (
                <>
                  <FieldSet>
                    <FieldLegend variant="label">Labels per item</FieldLegend>
                    <FieldDescription>
                      Set 0 to skip an item. Printing does not create stock or
                      assign a new barcode.
                    </FieldDescription>
                    <FieldGroup density="compact">
                      {batchRows.map((row) => (
                        <Field
                          key={row.variantId}
                          orientation="horizontal"
                          data-invalid={Boolean(row.error) || undefined}
                        >
                          <FieldContent>
                            <FieldLabel
                              htmlFor={`catalog-label-count-${row.variantId}`}
                            >
                              <span dir="auto">{row.name}</span>
                            </FieldLabel>
                            <FieldDescription>
                              <bdi>{row.identity.sku}</bdi>
                            </FieldDescription>
                          </FieldContent>
                          <Input
                            id={`catalog-label-count-${row.variantId}`}
                            inputMode="numeric"
                            className="w-20 shrink-0"
                            value={row.quantity}
                            aria-invalid={Boolean(row.error)}
                            onChange={(event) => {
                              const next = event.target.value
                              setBatchLines((current) =>
                                current.map((line) =>
                                  line.variantId === row.variantId
                                    ? { ...line, quantity: next }
                                    : line
                                )
                              )
                            }}
                          />
                        </Field>
                      ))}
                    </FieldGroup>
                    {quantityError ? (
                      <FieldError>{quantityError}</FieldError>
                    ) : null}
                  </FieldSet>
                  {layoutField}
                </>
              ) : (
                <>
                  <Field>
                    <FieldLabel htmlFor="catalog-label-variant">
                      Item
                    </FieldLabel>
                    <AppSelect
                      id="catalog-label-variant"
                      value={variantId}
                      onChange={selectVariant}
                      placeholder="Select an item"
                      options={variants.map((variant) => {
                        const product = productsById.get(variant.product_id)
                        return {
                          value: variant.id,
                          label: `${product?.name ?? "Unknown product"} · ${variant.name} · ${variant.sku}`,
                        }
                      })}
                    />
                    <FieldDescription>
                      Printing does not create stock or assign a new barcode.
                    </FieldDescription>
                  </Field>

                  <div className="grid grid-cols-2 gap-4">
                    <Field data-invalid={Boolean(quantityError)}>
                      <FieldLabel htmlFor="catalog-label-quantity">
                        Quantity
                      </FieldLabel>
                      <Input
                        id="catalog-label-quantity"
                        inputMode="numeric"
                        value={quantity}
                        aria-invalid={Boolean(quantityError)}
                        onChange={(event) => setQuantity(event.target.value)}
                      />
                      {quantityError ? (
                        <FieldError>{quantityError}</FieldError>
                      ) : null}
                    </Field>
                    {layoutField}
                  </div>
                </>
              )}

              <Field>
                <FieldLabel htmlFor="catalog-label-template">
                  Label size
                </FieldLabel>
                <AppSelect
                  id="catalog-label-template"
                  value={template}
                  placeholder="Custom size"
                  onChange={selectTemplate}
                  options={[
                    ...LABEL_TEMPLATES.map((item) => ({
                      value: item.value,
                      label: item.label,
                    })),
                    { value: "custom", label: "Custom size" },
                  ]}
                />
                <FieldDescription>
                  Ready-made sizes: 25 × 20 mm, 60 × 40 mm and 100 × 50 mm. A
                  custom size prints exactly as entered, within the limits
                  shown.
                </FieldDescription>
              </Field>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <Field data-invalid={Boolean(widthError)}>
                  <FieldLabel htmlFor="catalog-label-width">
                    Width mm
                  </FieldLabel>
                  <Input
                    id="catalog-label-width"
                    inputMode="decimal"
                    value={width}
                    aria-invalid={Boolean(widthError)}
                    onChange={(event) => {
                      markCustomTemplate()
                      setWidth(event.target.value)
                    }}
                  />
                </Field>
                <Field data-invalid={Boolean(heightError)}>
                  <FieldLabel htmlFor="catalog-label-height">
                    Height mm
                  </FieldLabel>
                  <Input
                    id="catalog-label-height"
                    inputMode="decimal"
                    value={height}
                    aria-invalid={Boolean(heightError)}
                    onChange={(event) => {
                      markCustomTemplate()
                      setHeight(event.target.value)
                    }}
                  />
                </Field>
                <Field data-invalid={Boolean(gapError)}>
                  <FieldLabel htmlFor="catalog-label-gap">Gap mm</FieldLabel>
                  <Input
                    id="catalog-label-gap"
                    inputMode="decimal"
                    value={gap}
                    aria-invalid={Boolean(gapError)}
                    onChange={(event) => {
                      markCustomTemplate()
                      setGap(event.target.value)
                    }}
                  />
                </Field>
                <Field
                  data-invalid={layout === "sheet" && Boolean(columnsError)}
                >
                  <FieldLabel htmlFor="catalog-label-columns">
                    Columns
                  </FieldLabel>
                  <Input
                    id="catalog-label-columns"
                    inputMode="numeric"
                    value={columns}
                    aria-invalid={layout === "sheet" && Boolean(columnsError)}
                    disabled={layout === "single"}
                    onChange={(event) => {
                      markCustomTemplate()
                      setColumns(event.target.value)
                    }}
                  />
                </Field>
              </div>
              {dimensionError ? (
                <FieldError>{dimensionError}</FieldError>
              ) : null}

              <Field orientation="horizontal">
                <Checkbox
                  id="catalog-label-barcode"
                  checked={includeBarcode}
                  disabled={!anyBarcode}
                  onCheckedChange={(checked) =>
                    setIncludeBarcode(checked === true)
                  }
                />
                <div>
                  <FieldLabel htmlFor="catalog-label-barcode">
                    Include stored barcode
                  </FieldLabel>
                  <FieldDescription>
                    {batch
                      ? anyBarcode
                        ? "Printed as a standard barcode on items that have one. Saved barcodes do not change."
                        : "These items have no barcode. Labels show the name and item code only."
                      : identity?.barcode
                        ? "Printed as a standard barcode. The saved barcode does not change."
                        : "This item has no barcode. The label will show the name and item code only."}
                  </FieldDescription>
                </div>
              </Field>
              {barcodeError ? <FieldError>{barcodeError}</FieldError> : null}

              <Field orientation="horizontal">
                <Checkbox
                  id="catalog-label-price"
                  checked={includePrice}
                  disabled={!anyPrice}
                  onCheckedChange={(checked) =>
                    setIncludePrice(checked === true)
                  }
                />
                <div>
                  <FieldLabel htmlFor="catalog-label-price">
                    Include price
                  </FieldLabel>
                  <FieldDescription>
                    {batch
                      ? anyPrice
                        ? "Prints the selling price on items that have one. Reprint the labels when a price changes."
                        : "These items have no selling price. Set prices in Manage pricing to print them."
                      : identity?.price
                        ? "Prints the selling price. Reprint the labels when the price changes."
                        : "This item has no selling price. Set one in Manage pricing to print it."}
                  </FieldDescription>
                </div>
              </Field>
            </FieldGroup>

            <section
              className="catalog-label-preview-panel"
              aria-labelledby="catalog-label-preview-heading"
            >
              <div>
                <SectionTitle
                  level={3}
                  size="sm"
                  id="catalog-label-preview-heading"
                >
                  Label preview
                </SectionTitle>
                <p className="mt-1 text-xs text-muted-foreground">
                  Shown at the printed size ({dimensions.width} ×{" "}
                  {dimensions.height} mm), shrunk to fit here. Keep the browser
                  print scale at 100%.
                </p>
              </div>
              {batch && batchRows.length > 1 ? (
                <Field>
                  <FieldLabel htmlFor="catalog-label-preview-item">
                    Previewing
                  </FieldLabel>
                  <AppSelect
                    id="catalog-label-preview-item"
                    value={variantId}
                    onChange={setVariantId}
                    placeholder="Select an item"
                    options={batchRows.map((row) => ({
                      value: row.variantId,
                      label: row.name,
                    }))}
                  />
                  <FieldDescription>
                    Every item is checked to fit before printing.
                  </FieldDescription>
                </Field>
              ) : null}
              <div
                ref={previewCanvasRef}
                className="catalog-label-preview-canvas"
              >
                {identity && !previewBarcodeBlocked ? (
                  <div
                    className="catalog-label-preview-frame"
                    style={previewFrameStyle}
                  >
                    <div
                      className="catalog-label-preview-physical"
                      style={previewLabelStyle}
                    >
                      <ProductLabel
                        identity={identity}
                        includeBarcode={includeBarcode}
                        includePrice={includePrice}
                        dimensions={dimensions}
                        labelRef={previewLabelRef}
                      />
                    </div>
                  </div>
                ) : (
                  <p className="max-w-sm text-center text-sm text-muted-foreground">
                    {previewBarcodeBlocked
                      ? "Turn off the stored barcode to preview a label with the name and item code only."
                      : "Select an item to preview its name and item code."}
                  </p>
                )}
              </div>
              {fitErrorMessage ? (
                <FieldError aria-live="polite">{fitErrorMessage}</FieldError>
              ) : null}
              {batch && canMeasureFit ? (
                <div
                  ref={measureRootRef}
                  className="catalog-label-measure"
                  aria-hidden="true"
                  inert
                >
                  {printLines.map((line) => (
                    <div key={line.variantId} data-label-item={line.name}>
                      <ProductLabel
                        identity={line.identity}
                        includeBarcode={includeBarcode}
                        includePrice={includePrice}
                        dimensions={dimensions}
                      />
                    </div>
                  ))}
                </div>
              ) : null}
              <RecordPanel
                render={<section />}
                variant="muted"
                padding="sm"
                aria-labelledby="catalog-label-calibration-heading"
                className="text-xs text-muted-foreground"
              >
                <h4
                  id="catalog-label-calibration-heading"
                  className="font-medium text-foreground"
                >
                  Before a large print run
                </h4>
                <ol className="mt-2 flex list-decimal flex-col gap-1 ps-4">
                  <li>Load labels that match the size you chose.</li>
                  <li>
                    Print one label at 100% scale with “Fit to page” turned off.
                  </li>
                  <li>
                    Measure it. If the size is wrong, fix the paper size or
                    scale in the printer settings, not the sizes here.
                  </li>
                  <li>
                    Scan the printed barcode in Settings → Printer and scanner.
                  </li>
                </ol>
                <p className="mt-2">
                  This preview can&apos;t promise how your printer or scanner
                  will behave. Any printer works through normal browser
                  printing, and codes can always be typed in.
                </p>
              </RecordPanel>
            </section>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Close preview
            </Button>
            <Button type="button" disabled={!canPrint} onClick={printLabels}>
              <HugeiconsIcon icon={PrinterIcon} data-icon="inline-start" />
              {printButtonLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {open && canPrint
        ? createPortal(
            <>
              {/* oxlint-disable-next-line shadcn/no-inline-styles -- Exact custom label media needs a runtime @page size. */}
              <style>{pageRule}</style>
              <div
                className="catalog-label-print-root"
                data-layout={layout}
                data-label-width={`${dimensions.width}mm`}
                data-label-height={`${dimensions.height}mm`}
                style={printGridStyle}
                aria-hidden="true"
                inert
              >
                {printLines.flatMap((line) =>
                  Array.from({ length: line.count }, (_, index) => (
                    <ProductLabel
                      key={`${line.variantId}-${index}`}
                      identity={line.identity}
                      includeBarcode={includeBarcode}
                      includePrice={includePrice}
                      dimensions={dimensions}
                    />
                  ))
                )}
              </div>
            </>,
            document.body
          )
        : null}
    </>
  )
}
