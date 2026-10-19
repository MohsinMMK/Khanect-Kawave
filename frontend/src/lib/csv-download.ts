/**
 * Saves CSV text as a file. A UTF-8 byte order mark is added once so
 * spreadsheet apps read Arabic and other non-Latin text correctly; the
 * bytes are otherwise left exactly as the server sent them.
 */
export function downloadCsv(filename: string, text: string) {
  const body = text.startsWith("﻿") ? text : `﻿${text}`
  const blob = new Blob([body], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}
