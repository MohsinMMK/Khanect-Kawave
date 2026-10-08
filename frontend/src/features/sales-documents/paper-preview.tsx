import { useEffect, useRef, type ReactNode } from "react"
import "@/features/documents/sales-invoice.css"
import "./paper-preview.css"

/**
 * Screen-only preview of A4 document paper on a muted canvas. The paper keeps
 * its printed width and is scaled to fit the pane (never enlarged); it has a
 * plain border and no decorative shadow, and is hidden when printing.
 */
export function PaperPreview({
  label = "Document preview",
  children,
}: {
  label?: string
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
      className="paper-preview-canvas print:hidden"
    >
      <div className="paper-preview-frame">
        <div ref={sheetRef} className="invoice-paper paper-preview-sheet">
          {children}
        </div>
      </div>
    </div>
  )
}
