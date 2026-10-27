import "./export-print.css"

import { printedCell, type ExportColumn } from "@/lib/export-table"

/**
 * PDF through the browser's print path: a hidden table is added to the page,
 * the print stylesheet hides everything else, and the person chooses "Save as
 * PDF" in the print dialog. Text goes in with `textContent`, never as HTML,
 * and `dir="auto"` lets Arabic cells read right to left.
 */

export type PrintTableOptions<T> = {
  shopName: string
  title: string
  /** The date shown under the title, already formatted for the shop. */
  date: string
  columns: readonly ExportColumn<T>[]
  rows: readonly T[]
  /** A line under the date, such as "Showing first 1,000 rows". */
  note?: string
}

export const PRINT_ROOT_CLASS = "export-print-root"

function element<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  text?: string
) {
  const node = doc.createElement(tag)
  if (text !== undefined) node.textContent = text
  return node
}

/** The print-only block: shop name, title, date and the table. */
export function buildPrintTable<T>(
  doc: Document,
  { shopName, title, date, columns, rows, note }: PrintTableOptions<T>
) {
  const root = element(doc, "div")
  root.className = PRINT_ROOT_CLASS
  const heading = element(doc, "header")
  if (shopName) heading.append(element(doc, "p", shopName))
  heading.append(element(doc, "h1", title), element(doc, "p", date))
  if (note) heading.append(element(doc, "p", note))
  root.append(heading)

  const table = element(doc, "table")
  const head = element(doc, "tr")
  for (const column of columns) {
    const cell = element(doc, "th", column.header)
    cell.setAttribute("scope", "col")
    cell.dir = "auto"
    head.append(cell)
  }
  table.append(element(doc, "thead"))
  table.tHead?.append(head)
  const body = element(doc, "tbody")
  for (const row of rows) {
    const line = element(doc, "tr")
    for (const column of columns) {
      const cell = element(doc, "td", printedCell(column, row))
      cell.dir = "auto"
      line.append(cell)
    }
    body.append(line)
  }
  table.append(body)
  root.append(table)
  return root
}

let pendingCleanup: (() => void) | null = null

/** Opens the print dialog for the table; the page returns to normal after. */
export function printTable<T>(
  options: PrintTableOptions<T> & { documentTitle: string },
  target: Window = window
) {
  const doc = target.document
  // A print that never reported its end must not leave a stale block or title.
  pendingCleanup?.()
  const root = buildPrintTable(doc, options)
  // The page size leaves with the table, so later prints keep their own.
  root.append(
    element(doc, "style", "@page { size: A4 landscape; margin: 12mm; }")
  )
  doc.body.append(root)
  const previousTitle = doc.title
  // "Save as PDF" suggests the page title as the file name.
  doc.title = options.documentTitle
  // Some phone browsers never send `afterprint`; leaving print mode also ends it.
  const printing =
    typeof target.matchMedia === "function" ? target.matchMedia("print") : null
  const onPrintChange = (event: MediaQueryListEvent) => {
    if (!event.matches) cleanup()
  }
  const cleanup = () => {
    root.remove()
    doc.title = previousTitle
    target.removeEventListener("afterprint", cleanup)
    printing?.removeEventListener("change", onPrintChange)
    if (pendingCleanup === cleanup) pendingCleanup = null
  }
  pendingCleanup = cleanup
  target.addEventListener("afterprint", cleanup)
  printing?.addEventListener("change", onPrintChange)
  target.print()
}
