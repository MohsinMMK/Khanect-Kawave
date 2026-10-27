/**
 * Saves a blob under a file name through a temporary link. The link's URL is
 * released a little later: Safari and Firefox can drop a download whose URL
 * is revoked in the same task as the click.
 */
export function saveBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Saves CSV text as a file. A UTF-8 byte order mark is added once so
 * spreadsheet apps read Arabic and other non-Latin text correctly; the
 * bytes are otherwise left exactly as the server sent them.
 */
export function downloadCsv(filename: string, text: string) {
  const body = text.startsWith("\ufeff") ? text : `\ufeff${text}`
  saveBlob(filename, new Blob([body], { type: "text/csv;charset=utf-8" }))
}
