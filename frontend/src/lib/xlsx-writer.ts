import type { ExportCell, ExportColumn } from "@/lib/export-table"

/**
 * A small Excel (.xlsx) writer with no dependency: one worksheet, a bold
 * frozen header row, text as inline strings and numbers as numbers. Text is
 * never written as a formula, so `=SUM(A1)` stays plain text. The package is
 * a stored (uncompressed) ZIP with CRC32, which is enough for 5,000 rows.
 */

const encoder = new TextEncoder()

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

type ZipEntry = { name: string; data: Uint8Array }

function dosDateTime(date: Date) {
  const year = Math.max(date.getFullYear(), 1980)
  return {
    time:
      (date.getHours() << 11) |
      (date.getMinutes() << 5) |
      Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

/** A ZIP archive whose entries are stored without compression. */
export function buildStoredZip(entries: readonly ZipEntry[], now = new Date()) {
  const stamp = dosDateTime(now)
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const entry of entries) {
    const name = encoder.encode(entry.name)
    const crc = crc32(entry.data)
    const local = new Uint8Array(30 + name.length)
    const localView = new DataView(local.buffer)
    localView.setUint32(0, 0x04034b50, true)
    localView.setUint16(4, 20, true) // version needed
    localView.setUint16(6, 0x0800, true) // UTF-8 names
    localView.setUint16(8, 0, true) // stored
    localView.setUint16(10, stamp.time, true)
    localView.setUint16(12, stamp.date, true)
    localView.setUint32(14, crc, true)
    localView.setUint32(18, entry.data.length, true)
    localView.setUint32(22, entry.data.length, true)
    localView.setUint16(26, name.length, true)
    local.set(name, 30)
    locals.push(local, entry.data)

    const central = new Uint8Array(46 + name.length)
    const centralView = new DataView(central.buffer)
    centralView.setUint32(0, 0x02014b50, true)
    centralView.setUint16(4, 20, true) // version made by
    centralView.setUint16(6, 20, true) // version needed
    centralView.setUint16(8, 0x0800, true)
    centralView.setUint16(10, 0, true)
    centralView.setUint16(12, stamp.time, true)
    centralView.setUint16(14, stamp.date, true)
    centralView.setUint32(16, crc, true)
    centralView.setUint32(20, entry.data.length, true)
    centralView.setUint32(24, entry.data.length, true)
    centralView.setUint16(28, name.length, true)
    centralView.setUint32(42, offset, true)
    central.set(name, 46)
    centrals.push(central)
    offset += local.length + entry.data.length
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0)
  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(8, entries.length, true)
  endView.setUint16(10, entries.length, true)
  endView.setUint32(12, centralSize, true)
  endView.setUint32(16, offset, true)
  const parts = [...locals, ...centrals, end]
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let position = 0
  for (const part of parts) {
    out.set(part, position)
    position += part.length
  }
  return out
}

/** True for characters XML 1.0 cannot carry. */
function isXmlIllegal(code: number) {
  return (
    (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
    code === 0xfffe ||
    code === 0xffff
  )
}

/** Removes characters XML 1.0 cannot carry, then escapes the rest. */
export function xmlText(value: string) {
  let clean = ""
  for (const char of value) {
    if (!isXmlIllegal(char.codePointAt(0) ?? 0)) clean += char
  }
  return clean
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

/** `A`, `B`, … `Z`, `AA`: the column letters of a 0-based index. */
export function columnLetters(index: number) {
  let letters = ""
  let n = index + 1
  while (n > 0) {
    const rest = (n - 1) % 26
    letters = String.fromCharCode(65 + rest) + letters
    n = Math.floor((n - 1) / 26)
  }
  return letters
}

function cellXml(reference: string, cell: ExportCell, style: number) {
  const styleAttribute = style ? ` s="${style}"` : ""
  if (typeof cell === "number") {
    return Number.isFinite(cell)
      ? `<c r="${reference}"${styleAttribute}><v>${cell}</v></c>`
      : `<c r="${reference}"${styleAttribute}/>`
  }
  if (cell === "") return `<c r="${reference}"${styleAttribute}/>`
  return `<c r="${reference}" t="inlineStr"${styleAttribute}><is><t xml:space="preserve">${xmlText(cell)}</t></is></c>`
}

function columnWidth(cells: readonly ExportCell[]) {
  const longest = cells.reduce<number>(
    (max, cell) => Math.max(max, String(cell).length),
    0
  )
  return Math.min(Math.max(longest + 2, 10), 50)
}

/**
 * Worksheet names are at most 31 characters, avoid `[]:*?/\`, cannot start or
 * end with an apostrophe and cannot be "History", which Excel keeps for itself.
 */
export function sheetName(name: string) {
  const cleaned = name
    .replace(/[[\]:*?/\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  // Cut by character, not UTF-16 unit, so an emoji is never split in half.
  const short = Array.from(cleaned)
    .slice(0, 31)
    .join("")
    .replace(/^'+|'+$/g, "")
    .trim()
  return short === "" || short.toLowerCase() === "history" ? "Sheet1" : short
}

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

const CONTENT_TYPES = `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`

const ROOT_RELS = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`

const WORKBOOK_RELS = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`

// Style 0 is plain; style 1 is the bold header.
const STYLES = `${XML_HEADER}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

/** An Excel workbook with one sheet: bold frozen header row, then the rows. */
export function buildXlsx<T>(
  columns: readonly ExportColumn<T>[],
  rows: readonly T[],
  name = "Sheet1",
  now = new Date()
) {
  const values = rows.map((row) => columns.map((column) => column.value(row)))
  const widths = columns.map((column, index) =>
    columnWidth([
      column.header,
      ...values.slice(0, 500).map((row) => row[index]),
    ])
  )
  const headerRow = `<row r="1">${columns
    .map((column, index) =>
      cellXml(`${columnLetters(index)}1`, column.header, 1)
    )
    .join("")}</row>`
  const dataRows = values
    .map(
      (row, rowIndex) =>
        `<row r="${rowIndex + 2}">${row
          .map((cell, index) =>
            cellXml(`${columnLetters(index)}${rowIndex + 2}`, cell, 0)
          )
          .join("")}</row>`
    )
    .join("")
  const lastColumn = columnLetters(Math.max(columns.length - 1, 0))
  const sheet = `${XML_HEADER}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastColumn}${rows.length + 1}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${widths
    .map(
      (width, index) =>
        `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`
    )
    .join("")}</cols><sheetData>${headerRow}${dataRows}</sheetData></worksheet>`
  const workbook = `${XML_HEADER}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlText(sheetName(name))}" sheetId="1" r:id="rId1"/></sheets></workbook>`
  return buildStoredZip(
    [
      { name: "[Content_Types].xml", data: encoder.encode(CONTENT_TYPES) },
      { name: "_rels/.rels", data: encoder.encode(ROOT_RELS) },
      { name: "xl/workbook.xml", data: encoder.encode(workbook) },
      {
        name: "xl/_rels/workbook.xml.rels",
        data: encoder.encode(WORKBOOK_RELS),
      },
      { name: "xl/styles.xml", data: encoder.encode(STYLES) },
      { name: "xl/worksheets/sheet1.xml", data: encoder.encode(sheet) },
    ],
    now
  )
}
