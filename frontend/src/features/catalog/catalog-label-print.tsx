import { PrinterIcon } from "@hugeicons/core-free-icons"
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
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import type { Product, Variant } from "@/lib/types"

import "./catalog-label-print.css"

type LabelLayout = "sheet" | "single"

type LabelDimensions = {
  width: number
  height: number
  gap: number
  columns: number
}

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

const DEFAULT_DIMENSIONS: LabelDimensions = {
  width: 60,
  height: 40,
  gap: 3,
  columns: 3,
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

const CSS_PIXELS_PER_MM = 96 / 25.4
const LABEL_HORIZONTAL_PADDING_MM = 5
const MIN_BARCODE_MODULE_CSS_PIXELS = 1

type LabelFitError = "barcode-density" | "content" | null
type LabelFitResult = { key: string; error: LabelFitError }

const PRINT_LIMITS = {
  quantity: { min: 1, max: 100 },
  width: { min: 25, max: 120 },
  height: { min: 20, max: 80 },
  gap: { min: 0, max: 20 },
  columns: { min: 1, max: 6 },
} as const

function isCode128Printable(value: string): boolean {
  return value.length > 0 && /^[\x20-\x7e]+$/.test(value)
}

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
      aria-label={`Code 128 barcode ${value}`}
      className="catalog-label-barcode"
    />
  )
}

function ProductLabel({
  identity,
  includeBarcode,
  dimensions,
  labelRef,
  className,
}: {
  identity: LabelIdentity
  includeBarcode: boolean
  dimensions: Pick<LabelDimensions, "width" | "height">
  labelRef?: Ref<HTMLElement>
  className?: string
}) {
  const style: LabelDimensionStyle = {
    "--catalog-label-width": `${dimensions.width}mm`,
    "--catalog-label-height": `${dimensions.height}mm`,
  }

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
        <p className="catalog-product-label-sku" dir="auto" data-label-fit>
          SKU <bdi>{identity.sku}</bdi>
        </p>
      </div>
      {includeBarcode && identity.barcode ? (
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

export function CatalogLabelPrint({
  open,
  onOpenChange,
  products,
  variants,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  products: Product[]
  variants: Variant[]
}) {
  const productsById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products]
  )
  const [variantId, setVariantId] = useState("")
  const [quantity, setQuantity] = useState("1")
  const [template, setTemplate] = useState("standard-60x40")
  const [width, setWidth] = useState(String(DEFAULT_DIMENSIONS.width))
  const [height, setHeight] = useState(String(DEFAULT_DIMENSIONS.height))
  const [gap, setGap] = useState(String(DEFAULT_DIMENSIONS.gap))
  const [columns, setColumns] = useState(String(DEFAULT_DIMENSIONS.columns))
  const [layout, setLayout] = useState<LabelLayout>("sheet")
  const [includeBarcode, setIncludeBarcode] = useState(false)
  const [previewScale, setPreviewScale] = useState(1)
  const [fitResult, setFitResult] = useState<LabelFitResult | null>(null)
  const previewCanvasRef = useRef<HTMLDivElement>(null)
  const previewLabelRef = useRef<HTMLElement>(null)

  const selectedVariant = variants.find((variant) => variant.id === variantId)
  const selectedProduct = selectedVariant
    ? productsById.get(selectedVariant.product_id)
    : undefined
  const identity = useMemo<LabelIdentity | null>(
    () =>
      selectedVariant && selectedProduct
        ? {
            productName: selectedProduct.name,
            brand: selectedProduct.brand,
            variantName: selectedVariant.name,
            sku: selectedVariant.sku,
            barcode: selectedVariant.barcode,
          }
        : null,
    [selectedProduct, selectedVariant]
  )

  function selectVariant(nextVariantId: string) {
    const nextVariant = variants.find((variant) => variant.id === nextVariantId)
    setVariantId(nextVariantId)
    setIncludeBarcode(Boolean(nextVariant?.barcode))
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

  const quantityError = integerError(
    quantity,
    "Label quantity",
    PRINT_LIMITS.quantity
  )
  const widthError = decimalError(width, "Label width", PRINT_LIMITS.width)
  const heightError = decimalError(height, "Label height", PRINT_LIMITS.height)
  const gapError = decimalError(gap, "Label gap", PRINT_LIMITS.gap)
  const columnsError = integerError(columns, "Columns", PRINT_LIMITS.columns)
  const barcodeError =
    includeBarcode && identity?.barcode && !isCode128Printable(identity.barcode)
      ? "The stored barcode contains characters that Code 128 cannot encode. Turn off Include stored barcode to print identity and SKU only."
      : null
  const dimensionError =
    widthError ||
    heightError ||
    gapError ||
    (layout === "sheet" ? columnsError : null)
  const validationError = quantityError || dimensionError || barcodeError

  const dimensions: LabelDimensions = {
    width: Number(width) || DEFAULT_DIMENSIONS.width,
    height: Number(height) || DEFAULT_DIMENSIONS.height,
    gap: Number(gap) || 0,
    columns: Number(columns) || 1,
  }
  const canMeasureFit = Boolean(
    open && identity && !dimensionError && !barcodeError
  )
  const fitKey = [
    identity?.productName,
    identity?.brand,
    identity?.variantName,
    identity?.sku,
    identity?.barcode,
    includeBarcode,
    dimensions.width,
    dimensions.height,
  ].join("|")
  const isFitChecked = canMeasureFit && fitResult?.key === fitKey
  const fitError = isFitChecked ? fitResult.error : null
  const canPrint = Boolean(
    identity && !validationError && isFitChecked && !fitError
  )
  const labelCount = quantityError ? 0 : Number(quantity)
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
      availableWidth / (dimensions.width * CSS_PIXELS_PER_MM),
      availableHeight / (dimensions.height * CSS_PIXELS_PER_MM)
    )
    setPreviewScale((currentScale) =>
      Math.abs(currentScale - nextScale) > 0.001 ? nextScale : currentScale
    )
  }, [dimensions.height, dimensions.width])

  const measureLabelFit = useCallback(() => {
    const label = previewLabelRef.current
    if (!label || !canMeasureFit) return

    const requiredElements = [
      label,
      ...label.querySelectorAll<HTMLElement>("[data-label-fit]"),
    ]
    const hasClippedContent = requiredElements.some(
      (element) =>
        element.scrollWidth > element.clientWidth + 1 ||
        element.scrollHeight > element.clientHeight + 1
    )

    let barcodeIsTooDense = false
    if (includeBarcode && identity?.barcode) {
      const barcode = label.querySelector<SVGSVGElement>(
        ".catalog-label-barcode"
      )
      const encodedWidth = Number.parseFloat(
        barcode?.getAttribute("width") ?? ""
      )
      if (Number.isFinite(encodedWidth) && encodedWidth > 0) {
        const moduleCount = encodedWidth / 2
        const availableBarcodeWidth =
          Math.max(0, dimensions.width - LABEL_HORIZONTAL_PADDING_MM) *
            CSS_PIXELS_PER_MM -
          2
        barcodeIsTooDense =
          availableBarcodeWidth / moduleCount < MIN_BARCODE_MODULE_CSS_PIXELS
      }
    }

    setFitResult({
      key: fitKey,
      error: barcodeIsTooDense
        ? "barcode-density"
        : hasClippedContent
          ? "content"
          : null,
    })
  }, [
    canMeasureFit,
    dimensions.width,
    fitKey,
    identity?.barcode,
    includeBarcode,
  ])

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
    const label = previewLabelRef.current
    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measureLabelFit)
        : null
    if (label) resizeObserver?.observe(label)

    void document.fonts?.ready.then(() => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(measureLabelFit)
    })

    return () => {
      window.cancelAnimationFrame(frame)
      resizeObserver?.disconnect()
    }
  }, [canMeasureFit, identity, includeBarcode, measureLabelFit])

  const previewFrameStyle: PreviewFrameStyle = {
    "--catalog-preview-frame-width": `${dimensions.width * CSS_PIXELS_PER_MM * previewScale}px`,
    "--catalog-preview-frame-height": `${dimensions.height * CSS_PIXELS_PER_MM * previewScale}px`,
  }
  const previewLabelStyle: PreviewScaleStyle = {
    "--catalog-preview-scale": previewScale,
  }

  const fitErrorMessage =
    fitError === "barcode-density"
      ? "The barcode would be compressed below the readable module limit at this width. Increase the label width or turn off Include stored barcode."
      : fitError === "content"
        ? "Required product identity or SKU does not fit at this label size. Increase the label width or height before printing."
        : null

  async function printLabels() {
    if (!canPrint) return
    await document.fonts?.ready
    window.print()
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent variant="label-print" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Product label preview</DialogTitle>
            <DialogDescription>
              Select an existing variant, size the labels in millimetres, then
              open the browser print dialog.
            </DialogDescription>
          </DialogHeader>

          <div className="catalog-label-dialog-grid">
            <FieldGroup density="comfortable" className="content-start">
              <Field>
                <FieldLabel htmlFor="catalog-label-variant">Variant</FieldLabel>
                <AppSelect
                  id="catalog-label-variant"
                  value={variantId}
                  onChange={selectVariant}
                  placeholder="Select a variant"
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
                <Field>
                  <FieldLabel htmlFor="catalog-label-layout">Layout</FieldLabel>
                  <AppSelect
                    id="catalog-label-layout"
                    value={layout}
                    placeholder="Sheet grid"
                    onChange={(value) =>
                      setLayout(value === "single" ? "single" : "sheet")
                    }
                    options={[
                      { value: "sheet", label: "Sheet grid" },
                      { value: "single", label: "One label per page" },
                    ]}
                  />
                </Field>
              </div>

              <Field>
                <FieldLabel htmlFor="catalog-label-template">
                  Label template
                </FieldLabel>
                <AppSelect
                  id="catalog-label-template"
                  value={template}
                  placeholder="Custom dimensions"
                  onChange={selectTemplate}
                  options={[
                    ...LABEL_TEMPLATES.map((item) => ({
                      value: item.value,
                      label: item.label,
                    })),
                    { value: "custom", label: "Custom dimensions" },
                  ]}
                />
                <FieldDescription>
                  Supported presets: 25 × 20 mm, 60 × 40 mm, and 100 × 50 mm.
                  Custom dimensions stay exact within shown limits.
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
                  disabled={!identity?.barcode}
                  onCheckedChange={(checked) =>
                    setIncludeBarcode(checked === true)
                  }
                />
                <div>
                  <FieldLabel htmlFor="catalog-label-barcode">
                    Include stored barcode
                  </FieldLabel>
                  <FieldDescription>
                    {identity?.barcode
                      ? "Encoded locally as Code 128; the saved value is unchanged."
                      : "This variant has no barcode. The label will contain identity and SKU only."}
                  </FieldDescription>
                </div>
              </Field>
              {barcodeError ? <FieldError>{barcodeError}</FieldError> : null}
            </FieldGroup>

            <section
              className="catalog-label-preview-panel"
              aria-labelledby="catalog-label-preview-heading"
            >
              <div>
                <h3
                  id="catalog-label-preview-heading"
                  className="font-heading font-semibold"
                >
                  Physical label preview
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Uses the same {dimensions.width} × {dimensions.height} mm
                  geometry and type as print, scaled as one unit to fit this
                  pane. Keep browser print scale at 100%.
                </p>
              </div>
              <div
                ref={previewCanvasRef}
                className="catalog-label-preview-canvas"
              >
                {identity && !barcodeError ? (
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
                        dimensions={dimensions}
                        labelRef={previewLabelRef}
                      />
                    </div>
                  </div>
                ) : (
                  <p className="max-w-sm text-center text-sm text-muted-foreground">
                    {barcodeError
                      ? "Turn off the stored barcode to preview an identity-only label."
                      : "Select a variant to preview its product identity and SKU."}
                  </p>
                )}
              </div>
              {fitErrorMessage ? (
                <FieldError aria-live="polite">{fitErrorMessage}</FieldError>
              ) : null}
              <section
                aria-labelledby="catalog-label-calibration-heading"
                className="rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground"
              >
                <h4
                  id="catalog-label-calibration-heading"
                  className="font-medium text-foreground"
                >
                  Print calibration
                </h4>
                <ol className="mt-2 flex list-decimal flex-col gap-1 ps-4">
                  <li>Load media matching selected template.</li>
                  <li>
                    Print one label at 100% browser scale with no fit-to-page
                    option.
                  </li>
                  <li>
                    Measure width and height; correct printer driver media or
                    scale, not these exact app dimensions.
                  </li>
                  <li>
                    Scan printed barcode in Settings → Printer and scanner
                    before large run.
                  </li>
                </ol>
                <p className="mt-2">
                  Browser preview is not printer or scanner certification.
                  Unsupported hardware can still use normal browser print and
                  keyboard entry.
                </p>
              </section>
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

      {open && identity && !validationError && isFitChecked && !fitError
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
                {Array.from({ length: labelCount }, (_, index) => (
                  <ProductLabel
                    key={index}
                    identity={identity}
                    includeBarcode={includeBarcode}
                    dimensions={dimensions}
                  />
                ))}
              </div>
            </>,
            document.body
          )
        : null}
    </>
  )
}
