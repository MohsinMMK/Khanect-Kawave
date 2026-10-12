import { useEffect, useRef, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import "@/features/documents/sales-invoice.css"
import "./paper-preview.css"

export type PaperPreviewPaper = "a4" | "a5" | "thermal"

/**
 * Screen-only preview of document paper (A4 by default, or A5 or an 80 mm
 * roll) on a muted canvas. The paper keeps its printed width and is scaled to
 * fit the pane (never enlarged); it has a plain border and no decorative
 * shadow, and is hidden when printing.
 */
export function PaperPreview({
  label = "Document preview",
  paper = "a4",
  dir,
  highlight,
  scrollable = false,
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
  className?: string
  children: ReactNode
}) {
  const canvasRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)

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
      const scale = Math.min(1, available / width)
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
  }, [])

  return (
    <div
      ref={canvasRef}
      role="region"
      aria-label={label}
      data-slot="paper-preview"
      data-scrollable={scrollable || undefined}
      tabIndex={scrollable ? 0 : undefined}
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
}
