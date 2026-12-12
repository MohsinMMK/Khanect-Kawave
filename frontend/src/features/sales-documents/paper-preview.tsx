import { useEffect, useRef, useState, type ReactNode } from "react"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import {
  FitToScreenIcon,
  MinusSignIcon,
  PlusSignIcon,
} from "@hugeicons/core-free-icons"
import { Button } from "@/components/ui/button"
import { Group } from "@/components/ui/group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import "@/features/documents/sales-invoice.css"
import "./paper-preview.css"

type PaperPreviewPaper = "a4" | "a5" | "thermal"

/** Zoom steps of the document canvas, as a share of printed size. */
const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const

function nextZoom(current: number, direction: 1 | -1): number {
  if (direction > 0)
    return ZOOM_STEPS.find((step) => step > current + 0.001) ?? 2
  return [...ZOOM_STEPS].reverse().find((step) => step < current - 0.001) ?? 0.5
}

/**
 * Screen-only preview of document paper (A4 by default, or A5 or an 80 mm
 * roll) on a muted canvas. The paper keeps its printed width and is scaled to
 * fit the pane (never enlarged); it has a plain border and no decorative
 * shadow, and is hidden when printing.
 *
 * The document pages pass `canvas="dots"` and `zoomable`: a dotted canvas
 * with zoom in, zoom out and fit at its top start corner. Zooming past the
 * pane's width lets the canvas scroll both ways; Fit returns to the fitted
 * size and keeps following the pane.
 */
export function PaperPreview({
  label = "Document preview",
  paper = "a4",
  dir,
  highlight,
  scrollable = false,
  canvas = "plain",
  zoomable = false,
  className,
  children,
}: {
  label?: string
  paper?: PaperPreviewPaper
  /** Printed documents read left to right; pass "ltr" to keep that in RTL. */
  dir?: "ltr" | "rtl"
  /**
   * Names a region of the paper to outline (`data-highlight`), for example
   * while a setting that prints there has focus. See `paper-preview.css`.
   */
  highlight?: string | null
  /**
   * Lets the canvas scroll inside a height set through `className`; the
   * canvas then takes keyboard focus so it can be scrolled without a mouse.
   */
  scrollable?: boolean
  /** "dots": the document canvas of the invoice and quote pages. */
  canvas?: "plain" | "dots"
  /** Zoom in, zoom out and fit controls; the canvas scrolls both ways. */
  zoomable?: boolean
  className?: string
  children: ReactNode
}) {
  const canvasRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  // null follows the pane (fit); a number is the person's own zoom.
  const [zoom, setZoom] = useState<number | null>(null)
  const [fitScale, setFitScale] = useState(1)

  useEffect(() => {
    const canvas = canvasRef.current
    const sheet = sheetRef.current
    if (!canvas || !sheet) return
    function measure() {
      if (!canvas || !sheet) return
      const style = window.getComputedStyle(canvas)
      const available =
        canvas.clientWidth -
        (Number.parseFloat(style.paddingInlineStart) || 0) -
        (Number.parseFloat(style.paddingInlineEnd) || 0)
      const width = sheet.offsetWidth
      const height = sheet.offsetHeight
      if (!width || !height || available <= 0) return
      const fit = Math.min(1, available / width)
      setFitScale(fit)
      const scale = zoom ?? fit
      canvas.style.setProperty("--paper-preview-scale", String(scale))
      canvas.style.setProperty(
        "--paper-preview-frame-width",
        `${width * scale}px`
      )
      canvas.style.setProperty(
        "--paper-preview-frame-height",
        `${height * scale}px`
      )
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    observer.observe(sheet)
    return () => observer.disconnect()
  }, [zoom])

  const shownScale = zoom ?? fitScale
  const preview = (
    <div
      ref={canvasRef}
      role="region"
      aria-label={label}
      data-slot="paper-preview"
      data-scrollable={scrollable || zoomable || undefined}
      data-canvas={canvas === "dots" ? "dots" : undefined}
      data-zoomed={zoom !== null && zoom > fitScale ? true : undefined}
      tabIndex={scrollable || zoomable ? 0 : undefined}
      className={cn("paper-preview-canvas print:hidden", className)}
    >
      {/* The frame carries the direction too: an over-wide sheet lines up
          with its frame's start edge, which must match the scaling origin. */}
      <div className="paper-preview-frame" dir={dir}>
        <div
          ref={sheetRef}
          data-paper={paper}
          data-highlight={highlight || undefined}
          className={cn(
            "invoice-paper paper-preview-sheet",
            paper !== "a4" && `invoice-paper-${paper}`
          )}
        >
          {children}
        </div>
      </div>
    </div>
  )
  if (!zoomable) return preview
  return (
    <div className="paper-preview-stage print:hidden">
      {preview}
      <div className="paper-preview-zoom flex flex-col items-center gap-1">
        <Group orientation="vertical" aria-label="Zoom">
          <ZoomButton
            label="Zoom in"
            icon={PlusSignIcon}
            disabled={shownScale >= 2}
            onClick={() => setZoom(nextZoom(shownScale, 1))}
          />
          <ZoomButton
            label="Zoom out"
            icon={MinusSignIcon}
            disabled={shownScale <= 0.5}
            onClick={() => setZoom(nextZoom(shownScale, -1))}
          />
          <ZoomButton
            label="Fit to the page"
            icon={FitToScreenIcon}
            pressed={zoom === null}
            onClick={() => setZoom(null)}
          />
        </Group>
        <output
          aria-live="polite"
          className="text-xs text-muted-foreground tabular-nums"
        >
          {Math.round(shownScale * 100)}%
        </output>
      </div>
    </div>
  )
}

/** One zoom control: an icon button named by its tooltip. */
function ZoomButton({
  label,
  icon,
  disabled,
  pressed,
  onClick,
}: {
  label: string
  icon: IconSvgElement
  disabled?: boolean
  pressed?: boolean
  onClick: () => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label={label}
            aria-pressed={pressed}
            disabled={disabled}
            onClick={onClick}
          />
        }
      >
        <HugeiconsIcon icon={icon} aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent side="inline-end">{label}</TooltipContent>
    </Tooltip>
  )
}
