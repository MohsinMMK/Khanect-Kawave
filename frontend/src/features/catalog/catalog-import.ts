import { parseCsvRecords } from "@/lib/import-file"
import type {
  CatalogAttribute,
  CatalogImportRow,
  ServiceImportRow,
} from "@/lib/types"

export const catalogImportHeaders = [
  "product_name",
  "brand",
  "category",
  "sku",
  "barcode",
  "variant_name",
  "tracking_mode",
  "condition_default",
  "identifier_kind",
  "base_unit_symbol",
  "stock_precision_class",
  "pack_name",
  "pack_symbol",
  "stock_numerator",
  "stock_denominator",
  "trim",
  "base_selling_price",
  "attributes",
] as const

const legacyCatalogImportHeaders = [
  ...catalogImportHeaders.slice(0, 9),
  "attributes",
] as const

const baseUnitCatalogImportHeaders = [
  ...catalogImportHeaders.slice(0, 10),
  "attributes",
] as const

const previousCatalogImportHeaders = [
  ...catalogImportHeaders.slice(0, 15),
  "attributes",
] as const

export const catalogImportTemplate = `${catalogImportHeaders.join(",")}\nSample product,Sample brand,,SAMPLE-001,0012345678905,Default,quantity,new,,pc,whole,Box,box,12,1,Pro,1999.50,Color=Black;Size=Medium\n`

export const servicesImportTemplate = `name,notes,base_selling_price\nScreen replacement iPhone,Genuine part 1 hour,450\nDevice setup,Walk-in service,75\n`

export function parseServicesCsv(text: string): ServiceImportRow[] {
  const records = parseCsvRecords(text.replace(/^\uFEFF/, ""))
  if (records.length < 2)
    throw new Error("CSV must include a header and at least one data row")
  const header = records[0].values.map((value) => value.trim())
  if (header.join(",") !== "name,notes,base_selling_price") {
    throw new Error(
      "Services CSV header must be: name,notes,base_selling_price"
    )
  }
  return records.slice(1).map(({ values, line }) => ({
    row_number: line,
    name: values[0]?.trim() ?? "",
    notes: values[1]?.trim() ?? "",
    base_selling_price: values[2]?.trim() ?? "",
  }))
}

function parseAttributes(value: string, rowNumber: number): CatalogAttribute[] {
  if (!value.trim()) return []
  return value.split(";").map((pair) => {
    const separator = pair.indexOf("=")
    if (separator <= 0 || separator === pair.length - 1) {
      throw new Error(
        `Row ${rowNumber}: attributes must use Name=Value pairs separated by semicolons`
      )
    }
    return {
      name: pair.slice(0, separator).trim(),
      value: pair.slice(separator + 1).trim(),
    }
  })
}

export function parseCatalogImportCsv(text: string): CatalogImportRow[] {
  const records = parseCsvRecords(text.replace(/^\uFEFF/, ""))
  if (records.length < 2)
    throw new Error("CSV must include a header and at least one data row")
  const header = records[0].values.map((value) => value.trim())
  const currentHeader =
    header.length === catalogImportHeaders.length &&
    header.every((value, index) => value === catalogImportHeaders[index])
  const legacyHeader =
    header.length === legacyCatalogImportHeaders.length &&
    header.every((value, index) => value === legacyCatalogImportHeaders[index])
  const baseUnitHeader =
    header.length === baseUnitCatalogImportHeaders.length &&
    header.every(
      (value, index) => value === baseUnitCatalogImportHeaders[index]
    )
  const previousHeader =
    header.length === previousCatalogImportHeaders.length &&
    header.every(
      (value, index) => value === previousCatalogImportHeaders[index]
    )
  if (!currentHeader && !previousHeader && !baseUnitHeader && !legacyHeader) {
    throw new Error(`CSV header must be: ${catalogImportHeaders.join(",")}`)
  }
  return records.slice(1).map(({ values, line }) => {
    const rowNumber = line
    if (values.length !== header.length) {
      throw new Error(`Row ${rowNumber}: expected ${header.length} columns`)
    }
    const valueByHeader = new Map(
      header.map((column, index) => [column, values[index]?.trim() ?? ""])
    )
    return {
      row_number: rowNumber,
      product_name: valueByHeader.get("product_name") ?? "",
      brand: valueByHeader.get("brand") ?? "",
      category: valueByHeader.get("category") ?? "",
      sku: valueByHeader.get("sku") ?? "",
      barcode: valueByHeader.get("barcode") ?? "",
      variant_name: valueByHeader.get("variant_name") ?? "",
      tracking_mode: valueByHeader.get("tracking_mode") ?? "",
      condition_default: valueByHeader.get("condition_default") ?? "",
      required_identifier_kind: valueByHeader.get("identifier_kind") ?? "",
      base_unit_symbol: valueByHeader.get("base_unit_symbol") ?? "",
      stock_precision_class: (valueByHeader.get("stock_precision_class") ??
        "") as CatalogImportRow["stock_precision_class"],
      pack_name: valueByHeader.get("pack_name") ?? "",
      pack_symbol: valueByHeader.get("pack_symbol") ?? "",
      stock_numerator: valueByHeader.get("stock_numerator") ?? "",
      stock_denominator: valueByHeader.get("stock_denominator") ?? "",
      trim: valueByHeader.get("trim") ?? "",
      base_selling_price: valueByHeader.get("base_selling_price") ?? "",
      attributes: parseAttributes(
        valueByHeader.get("attributes") ?? "",
        rowNumber
      ),
    }
  })
}
