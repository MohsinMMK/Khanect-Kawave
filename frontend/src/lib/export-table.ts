/**
 * Shared pieces of the toolbar Download menu: column definitions, the CSV
 * builder, the cell guard and the page-by-page collector. Excel lives in
 * `xlsx-writer.ts` and PDF (browser print) in `export-print.ts`.
 *
 * Exports hold only what the person can already see: rows come from the
 * same role-redacted API responses the screen shows.
 */

export type DownloadFormat = "csv" | "xlsx" | "pdf"

export const DOWNLOAD_FORMATS: readonly DownloadFormat[] = [
  "csv",
  "xlsx",
  "pdf",
]

/** Rows in one CSV or Excel download. */
export const EXPORT_ROW_LIMIT = 5000
/** Console lists and activity allow more. */
export const CONSOLE_EXPORT_ROW_LIMIT = 10000
/** A printed table beyond this is slow and unreadable. */
export const PDF_ROW_LIMIT = 1000
/** Rows asked of the server per request while collecting pages. */
export const EXPORT_PAGE_SIZE = 100

export type ExportCell = string | number

export type ExportColumn<T> = {
  header: string
  value: (row: T) => ExportCell
  /**
   * What the printed PDF shows when it differs from the value, such as
   * "QAR 1,200.50" for the amount 1200.5; defaults to the value.
   */
  text?: (row: T) => string
}

/** A cell as the printed PDF shows it. */
export function printedCell<T>(column: ExportColumn<T>, row: T) {
  return column.text ? column.text(row) : String(column.value(row))
}

/** A number that is safe to write as a number; anything else stays text. */
export function numberCell(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") return ""
  if (typeof value === "number") return Number.isFinite(value) ? value : ""
  const trimmed = value.trim()
  if (!/^-?(0|[1-9]\d*)(\.\d+)?$/.test(trimmed)) return value
  const parsed = Number(trimmed)
  // Beyond 15 digits a number loses digits; keep the exact text instead.
  return Number.isFinite(parsed) &&
    trimmed.replace(/^-|\.|^0+/g, "").length <= 15
    ? parsed
    : value
}

/**
 * Same rule as the backend exports (`domain/csv.rs`): a leading tab or CR,
 * or `= + - @` after leading whitespace, gets a leading apostrophe.
 */
export function spreadsheetSafe(value: string) {
  const trimmed = value.trimStart()
  if (/^[\t\r]/.test(value) || /^[=+\-@]/.test(trimmed)) {
    return `'${value}`
  }
  return value
}

/**
 * A digit run as long as an IMEI or barcode. A spreadsheet opening a CSV
 * turns it into a rounded number and drops leading zeros, so the CSV keeps
 * a leading apostrophe on it (the Excel download stores it as text).
 */
const LONG_DIGITS = /^\d{11,}$/

function csvCell(cell: ExportCell) {
  const text =
    typeof cell === "number"
      ? Number.isFinite(cell)
        ? String(cell)
        : ""
      : LONG_DIGITS.test(cell.trim())
        ? `'${cell}`
        : spreadsheetSafe(cell)
  return `"${text.replaceAll('"', '""')}"`
}

/** CSV text, CRLF rows, every cell quoted and formula-guarded. */
export function buildCsv<T>(
  columns: readonly ExportColumn<T>[],
  rows: readonly T[]
) {
  const header = columns.map((column) => csvCell(column.header)).join(",")
  const body = rows.map((row) =>
    columns.map((column) => csvCell(column.value(row))).join(",")
  )
  return [header, ...body].join("\r\n")
}

/** Data rows in CSV text with a header row; a quoted cell may hold line breaks. */
export function csvRowCount(text: string) {
  let rows = 0
  let quoted = false
  let content = false
  for (const char of text) {
    if (char === '"') quoted = !quoted
    if (char === "\n" && !quoted) {
      if (content) rows += 1
      content = false
    } else if (char !== "\r") {
      content = true
    }
  }
  if (content) rows += 1
  return Math.max(rows - 1, 0)
}

export type CollectedRows<T> = {
  rows: T[]
  /** More rows exist than the bound allowed. */
  truncated: boolean
}

/**
 * Collects a paged source one page at a time, up to `limit` rows.
 * `fetchPage` receives the cursor of the previous page (`null` first) and
 * returns its rows and the next cursor, or `null` after the last page.
 */
export async function collectPages<T, Cursor>({
  fetchPage,
  limit = EXPORT_ROW_LIMIT,
  pageSize = EXPORT_PAGE_SIZE,
}: {
  fetchPage: (
    cursor: Cursor | null,
    pageSize: number
  ) => Promise<{ rows: readonly T[]; next: Cursor | null }>
  limit?: number
  pageSize?: number
}): Promise<CollectedRows<T>> {
  const rows: T[] = []
  let cursor: Cursor | null = null
  for (;;) {
    const page = await fetchPage(
      cursor,
      Math.min(pageSize, limit - rows.length)
    )
    rows.push(...page.rows)
    cursor = page.next
    if (cursor === null || page.rows.length === 0) {
      return { rows, truncated: false }
    }
    if (rows.length >= limit)
      return { rows: rows.slice(0, limit), truncated: true }
  }
}

/**
 * Collects a register's offset pages (`{ rows, has_more }`) in 100-row pages
 * up to the bound. The screen passes the same filters it shows.
 */
export function collectRegisterRows<T>(
  fetchPage: (
    offset: number,
    pageSize: number
  ) => Promise<{ rows: readonly T[]; has_more: boolean }>,
  limit?: number
) {
  return collectPages<T, number>({
    limit,
    fetchPage: async (cursor, pageSize) => {
      const offset = cursor ?? 0
      const page = await fetchPage(offset, pageSize)
      return {
        rows: page.rows,
        next: page.has_more ? offset + page.rows.length : null,
      }
    },
  })
}

/** Bounds an already-loaded list the same way a paged one is bounded. */
export function boundRows<T>(
  rows: readonly T[],
  limit = EXPORT_ROW_LIMIT
): CollectedRows<T> {
  return rows.length > limit
    ? { rows: rows.slice(0, limit), truncated: true }
    : { rows: [...rows], truncated: false }
}

export const downloadMimeTypes = {
  csv: "text/csv;charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
} as const

/** `invoices-2026-10-27.csv`: a lowercase stem, the shop date and the extension. */
export function exportFilename(stem: string, date: string, extension: string) {
  const safeStem =
    stem
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "") || "export"
  return `${safeStem}-${date}.${extension}`
}
