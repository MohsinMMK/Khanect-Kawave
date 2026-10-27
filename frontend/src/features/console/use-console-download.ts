import type { RecordsTableColumn } from "@/components/records-table"
import { useRegisterDownload } from "@/hooks/use-register-download"
import {
  CONSOLE_EXPORT_ROW_LIMIT,
  exportColumnsFromTable,
} from "@/lib/export-table"

/**
 * The Download row for a Console list: the rows already loaded, shown in the
 * visible columns, up to 10,000, under the Console's name.
 */
export function useConsoleDownload<T extends { id: string }>({
  name,
  columns,
  rows,
}: {
  name: string
  columns: readonly RecordsTableColumn<T>[]
  rows: readonly T[]
}) {
  return useRegisterDownload({
    name,
    shopName: "Khanect Console",
    columns: exportColumnsFromTable(columns),
    rows,
    limit: CONSOLE_EXPORT_ROW_LIMIT,
  })
}
