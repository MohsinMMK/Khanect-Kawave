import { describe, expect, it } from "vite-plus/test"

import {
  catalogImportTemplate,
  parseCatalogImportCsv,
  parseServicesCsv,
} from "./catalog-import"

describe("parseCatalogImportCsv", () => {
  it("preserves leading-zero barcodes and parses quoted fields and attributes", () => {
    const rows = parseCatalogImportCsv(
      "product_name,brand,category,sku,barcode,variant_name,tracking_mode,condition_default,identifier_kind,attributes\r\n" +
        '"Phone, Pro",Acme,Phones,P-1,001234,"Black, 128 GB",serialized,new,imei,"Color=Black; Storage=128 GB"\r\n'
    )
    expect(rows).toEqual([
      expect.objectContaining({
        row_number: 2,
        product_name: "Phone, Pro",
        barcode: "001234",
        variant_name: "Black, 128 GB",
        attributes: [
          { name: "Color", value: "Black" },
          { name: "Storage", value: "128 GB" },
        ],
      }),
    ])
  })

  it("parses the downloadable template", () => {
    expect(parseCatalogImportCsv(catalogImportTemplate)).toEqual([
      expect.objectContaining({
        base_unit_symbol: "pc",
        stock_precision_class: "whole",
        pack_name: "Box",
        trim: "Pro",
        base_selling_price: "1999.50",
      }),
    ])
  })

  it("parses precision and complete pack columns while keeping prior headers compatible", () => {
    const current = parseCatalogImportCsv(
      "product_name,brand,category,sku,barcode,variant_name,tracking_mode,condition_default,identifier_kind,base_unit_symbol,stock_precision_class,pack_name,pack_symbol,stock_numerator,stock_denominator,trim,base_selling_price,attributes\n" +
        "Rice,,,RICE-1,,Default,quantity,new,,kg,whole,Bag,bag,12,1,,,\n"
    )
    const previous = parseCatalogImportCsv(
      "product_name,brand,category,sku,barcode,variant_name,tracking_mode,condition_default,identifier_kind,base_unit_symbol,stock_precision_class,pack_name,pack_symbol,stock_numerator,stock_denominator,attributes\n" +
        "Rice,,,RICE-1,,Default,quantity,new,,kg,whole,Bag,bag,12,1,\n"
    )
    const baseUnit = parseCatalogImportCsv(
      "product_name,brand,category,sku,barcode,variant_name,tracking_mode,condition_default,identifier_kind,base_unit_symbol,attributes\n" +
        "Rice,,,RICE-2,,Default,quantity,new,,kg,\n"
    )
    const legacy = parseCatalogImportCsv(
      "product_name,brand,category,sku,barcode,variant_name,tracking_mode,condition_default,identifier_kind,attributes\n" +
        "Rice,,,RICE-3,,Default,quantity,new,,\n"
    )

    expect(current[0]).toMatchObject({
      base_unit_symbol: "kg",
      stock_precision_class: "whole",
      pack_name: "Bag",
      stock_numerator: "12",
      trim: "",
      base_selling_price: "",
    })
    expect(previous[0].trim).toBe("")
    expect(baseUnit[0].base_unit_symbol).toBe("kg")
    expect(baseUnit[0].stock_precision_class).toBe("")
    expect(legacy[0].base_unit_symbol).toBe("")
  })

  it("reports physical CSV line numbers after blank lines", () => {
    const rows = parseCatalogImportCsv(
      "product_name,brand,category,sku,barcode,variant_name,tracking_mode,condition_default,identifier_kind,attributes\n\n" +
        "Phone,,,P-1,,Default,quantity,new,,\n"
    )
    expect(rows[0].row_number).toBe(3)
  })

  it("rejects malformed headers and attribute pairs", () => {
    expect(() => parseCatalogImportCsv("name,sku\nPhone,P-1\n")).toThrow(
      /CSV header must be/
    )
    expect(() =>
      parseCatalogImportCsv(
        "product_name,brand,category,sku,barcode,variant_name,tracking_mode,condition_default,identifier_kind,attributes\n" +
          "Phone,,,P-1,,Default,quantity,new,,Color\n"
      )
    ).toThrow(/Name=Value/)
  })

  it("parses the services template with prices", () => {
    const rows = parseServicesCsv(
      "name,notes,base_selling_price\nScreen replacement,Genuine part,450\nSetup,,\n"
    )
    expect(rows).toEqual([
      {
        row_number: 2,
        name: "Screen replacement",
        notes: "Genuine part",
        base_selling_price: "450",
      },
      { row_number: 3, name: "Setup", notes: "", base_selling_price: "" },
    ])
  })

  it("rejects services files with the wrong header", () => {
    expect(() => parseServicesCsv("name,price\nSetup,50\n")).toThrow(
      /Services CSV header must be/
    )
  })
})
