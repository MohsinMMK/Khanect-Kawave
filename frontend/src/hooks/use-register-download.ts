import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "@/lib/toast"

import { downloadCsv, saveBlob } from "@/lib/csv-download"
import { downloadMoreAction } from "@/components/download-more-action"
import type { WorkspaceToolbarMoreAction } from "@/components/workspace-toolbar"
import {
  boundRows,
  buildCsv,
  csvRowCount,
  downloadMimeTypes,
  DOWNLOAD_FORMATS,
  EXPORT_ROW_LIMIT,
  exportFilename,
  PDF_ROW_LIMIT,
  type CollectedRows,
  type DownloadFormat,
  type ExportColumn,
} from "@/lib/export-table"
import { ApiRequestError } from "@/lib/http"
import { useT } from "@/lib/i18n/i18n"
import { shopToday } from "@/lib/shop-time"
import { sessionRuntime } from "@/lib/session-runtime"

function isTooLarge(error: unknown) {
  return error instanceof ApiRequestError && error.code === "conflict"
}

function columnsOf<T>(
  columns: readonly ExportColumn<T>[] | (() => readonly ExportColumn<T>[])
) {
  return typeof columns === "function" ? columns() : columns
}

type RegisterDownloadOptions<T> = {
  /** Plain title: the PDF heading and the start of the file name ("Invoices"). */
  name: string
  /** A function when the screen builds its columns after an early return. */
  columns: readonly ExportColumn<T>[] | (() => readonly ExportColumn<T>[])
  /**
   * Rows already loaded on the screen; a function when they are built after
   * an early return (then pass `disabled` for the empty case).
   */
  rows?: readonly T[] | (() => readonly T[])
  /**
   * Collects rows from the server when the screen holds only a page: up to
   * `limit` rows, `truncated` when more exist.
   */
  load?: (limit: number) => Promise<CollectedRows<T>>
  /**
   * The screen's own server CSV (reports, stock history, Console activity).
   * CSV uses it, up to `limit` rows; Excel and PDF still come from the rows,
   * and so does CSV when the server finds the result too large.
   */
  serverCsv?: (limit: number) => Promise<{ text: string; truncated: boolean }>
  formats?: readonly DownloadFormat[]
  /** Rows per CSV or Excel download; Console lists allow more. */
  limit?: number
  disabled?: boolean
  /** Heading shop name; defaults to the signed-in shop. */
  shopName?: string
  /**
   * A failed download passes here first; return true when the screen has
   * dealt with it (such as an ended Console session) to skip the toast.
   */
  onError?: (error: unknown) => boolean
}

/**
 * The Download row for a screen's More menu. It builds CSV, Excel or PDF from
 * the columns the screen shows, bounded (5,000 rows, 1,000 for PDF) with a
 * "Showing first …" toast when more exist, and is unavailable while busy.
 */
export function useRegisterDownload<T>({
  name,
  columns,
  rows,
  load,
  serverCsv,
  formats = DOWNLOAD_FORMATS,
  limit = EXPORT_ROW_LIMIT,
  disabled = false,
  shopName,
  onError,
}: RegisterDownloadOptions<T>): WorkspaceToolbarMoreAction {
  const t = useT()
  const [pending, setPending] = useState(false)
  const busy = useRef(false)
  const latest = useRef({
    name,
    columns,
    rows,
    load,
    serverCsv,
    limit,
    onError,
  })
  // The newest options, read when a choice is made (never during render).
  useEffect(() => {
    latest.current = { name, columns, rows, load, serverCsv, limit, onError }
  })

  const onDownload = useCallback(
    async (format: DownloadFormat) => {
      if (busy.current) return
      busy.current = true
      setPending(true)
      const current = latest.current
      const bound =
        format === "pdf"
          ? Math.min(current.limit, PDF_ROW_LIMIT)
          : current.limit
      const progress =
        current.load || (format === "csv" && current.serverCsv)
          ? toast.loading(t("download.preparing"))
          : undefined
      try {
        const date = shopToday()
        const server =
          format === "csv" && current.serverCsv
            ? await current.serverCsv(bound).catch((error: unknown) => {
                // Too many rows for the server's export: the rows are
                // collected here instead, up to the bound.
                if (isTooLarge(error) && current.load) return null
                throw error
              })
            : null
        if (server && csvRowCount(server.text) === 0) {
          toast.info(t("download.empty"))
          return
        }
        if (server) {
          downloadCsv(exportFilename(current.name, date, "csv"), server.text)
          if (server.truncated) {
            toast.info(
              t("download.truncated", { count: bound.toLocaleString("en-US") })
            )
          }
          return
        }
        const collected = current.load
          ? await current.load(bound)
          : boundRows(
              (typeof current.rows === "function"
                ? current.rows()
                : current.rows) ?? [],
              bound
            )
        // A filter that matches nothing gives a toast, not an empty file.
        if (collected.rows.length === 0) {
          toast.info(t("download.empty"))
          return
        }
        if (format === "csv") {
          downloadCsv(
            exportFilename(current.name, date, "csv"),
            buildCsv(columnsOf(current.columns), collected.rows)
          )
        } else if (format === "xlsx") {
          const { buildXlsx } = await import("@/lib/xlsx-writer")
          saveBlob(
            exportFilename(current.name, date, "xlsx"),
            new Blob(
              [
                buildXlsx(
                  columnsOf(current.columns),
                  collected.rows,
                  current.name
                ),
              ],
              { type: downloadMimeTypes.xlsx }
            )
          )
        } else {
          const { printTable } = await import("@/lib/export-print")
          const note = collected.truncated
            ? t("download.truncated", { count: bound.toLocaleString("en-US") })
            : undefined
          printTable({
            shopName:
              shopName ??
              sessionRuntime.getSnapshot().user?.current_business
                ?.display_name ??
              "",
            title: current.name,
            date: t("download.printed", { date }),
            note,
            documentTitle: exportFilename(current.name, date, "pdf").replace(
              /\.pdf$/,
              ""
            ),
            columns: columnsOf(current.columns),
            rows: collected.rows,
          })
        }
        if (collected.truncated) {
          toast.info(
            t("download.truncated", { count: bound.toLocaleString("en-US") })
          )
        }
      } catch (error) {
        if (!current.onError?.(error)) toast.error(t("download.failed"))
      } finally {
        if (progress !== undefined) toast.dismiss(progress)
        busy.current = false
        setPending(false)
      }
    },
    [shopName, t]
  )

  const unavailable =
    disabled || (Array.isArray(rows) && rows.length === 0 && load === undefined)
  // One object until the label or availability changes, so a page that
  // hands the row to a parent's toolbar does not update on every render.
  return useMemo(
    () =>
      // oxlint-disable-next-line react/refs -- The handler runs when a format is chosen, never during render.
      downloadMoreAction({
        t,
        formats,
        onDownload: (format) => void onDownload(format),
        disabled: unavailable,
        pending,
      }),
    [t, formats, onDownload, unavailable, pending]
  )
}
