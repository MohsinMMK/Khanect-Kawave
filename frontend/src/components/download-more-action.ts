import { Download01Icon } from "@hugeicons/core-free-icons"

import type { WorkspaceToolbarMoreAction } from "@/components/workspace-toolbar"
import { DOWNLOAD_FORMATS, type DownloadFormat } from "@/lib/export-table"
import type { Translate } from "@/lib/i18n/i18n"

const FORMAT_LABEL_KEYS = {
  csv: "download.csv",
  xlsx: "download.excel",
  pdf: "download.pdf",
} as const

/**
 * The More menu's Download row: an arrow and "Download" that opens CSV, Excel
 * and PDF beside it on hover. While a file is being prepared (`pending`) the
 * row is unavailable and says so. Pages usually get this from
 * `useRegisterDownload`.
 */
export function downloadMoreAction({
  t,
  formats = DOWNLOAD_FORMATS,
  onDownload,
  disabled = false,
  pending = false,
}: {
  t: Translate
  formats?: readonly DownloadFormat[]
  onDownload: (format: DownloadFormat) => void
  disabled?: boolean
  pending?: boolean
}): WorkspaceToolbarMoreAction {
  return {
    label: pending ? t("download.preparing") : t("download.label"),
    icon: Download01Icon,
    disabled: disabled || pending,
    submenu: formats.map((format) => ({
      label: t(FORMAT_LABEL_KEYS[format]),
      onSelect: () => onDownload(format),
    })),
  }
}
