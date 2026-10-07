type CsvRecord = { values: string[]; line: number }

// Header plus 500 data rows, matching the single-worksheet cap in readImportFile
// and the party import batch contract. Enforced while parsing so oversized
// input fails before an unbounded record array is built.
const maxImportRecords = 501

export function parseCsvRecords(text: string): CsvRecord[] {
  const source = text.startsWith("\uFEFF") ? text.slice(1) : text
  const records: CsvRecord[] = []
  let record: string[] = []
  let field = ""
  let quoted = false
  let physicalLine = 1
  let recordLine = 1

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    if (character === "\n") physicalLine += 1
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        field += '"'
        index += 1
      } else if (character === '"') {
        const next = source[index + 1]
        // A lone CR is only allowed as the final character (EOF after a
        // quoted last field); elsewhere it must be part of CRLF.
        if (
          next === "\r" &&
          source[index + 2] !== "\n" &&
          index + 2 < source.length
        ) {
          throw new Error(
            `Unexpected content after closing quote on line ${physicalLine}`
          )
        }
        if (
          next !== undefined &&
          next !== "," &&
          next !== "\n" &&
          next !== "\r"
        ) {
          throw new Error(
            `Unexpected content after closing quote on line ${physicalLine}`
          )
        }
        quoted = false
      } else {
        field += character
      }
      continue
    }
    if (character === '"') {
      if (field.length > 0) throw new Error("Unexpected quote in CSV field")
      quoted = true
    } else if (character === ",") {
      record.push(field)
      field = ""
    } else if (character === "\n") {
      record.push(field)
      if (record.some((value) => value.trim())) {
        records.push({ values: record, line: recordLine })
        if (records.length > maxImportRecords)
          throw new Error("Include a header and 1–500 data rows")
      }
      record = []
      field = ""
      recordLine = physicalLine
    } else if (character !== "\r") {
      field += character
    }
  }
  if (quoted) throw new Error("Unclosed quoted CSV field")
  if (field.length > 0 || record.length > 0) {
    record.push(field)
    if (record.some((value) => value.trim())) {
      records.push({ values: record, line: recordLine })
      if (records.length > maxImportRecords)
        throw new Error("Include a header and 1–500 data rows")
    }
  }
  return records
}

export const importFileAccept =
  ".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

export async function readImportFile(file: File): Promise<string> {
  if (file.size > 5 * 1024 * 1024)
    throw new Error("Choose a file smaller than 5 MB")
  const extension = file.name.split(".").pop()?.toLowerCase()
  if (extension === "csv") return file.text()
  if (extension !== "xlsx")
    throw new Error("Choose a CSV or Excel (.xlsx) file")
  const { default: readExcelFile } = await import("read-excel-file/browser")
  const sheets = await readExcelFile(file)
  if (sheets.length !== 1) throw new Error("Use a workbook with one worksheet")
  const rows = sheets[0].data
  if (rows.length > 501) throw new Error("Maximum 500 data rows per import")
  const headers = rows[0]?.map((cell) => String(cell ?? "").trim()) ?? []
  if (rows.some((row) => row.length > headers.length))
    throw new Error("Every Excel column must have a template header")
  return rows
    .map((row, rowIndex) =>
      headers
        .map((header, column) => {
          const cell = row[column]
          if (cell instanceof Date)
            throw new Error(
              `Row ${rowIndex + 1}: use text instead of date cells`
            )
          if (
            rowIndex > 0 &&
            ["barcode", "sku"].includes(header) &&
            typeof cell === "number"
          ) {
            throw new Error(
              `Row ${rowIndex + 1}: format ${header} as text to preserve leading zeroes`
            )
          }
          return `"${String(cell ?? "").replaceAll('"', '""')}"`
        })
        .join(",")
    )
    .join("\n")
}

export function downloadImportTemplate(name: string, contents: string) {
  const url = URL.createObjectURL(
    new Blob([contents], { type: "text/csv;charset=utf-8" })
  )
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}
