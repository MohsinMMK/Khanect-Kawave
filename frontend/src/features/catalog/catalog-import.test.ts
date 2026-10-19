import { describe, expect, it } from "vite-plus/test"

import {
  catalogImportTemplate,
  parseCatalogImportCsv,
  parseServicesCsv,
} from "./catalog-import"

const catalogHeader =
  "product_name,brand,category,sku,barcode,variant_name,tracking_mode,condition_default,identifier_kind,attributes"

describe("parseCatalogImportCsv", () => {
  it("parses quoted fields, leading-zero barcodes, attributes and physical line numbers", () => {
    const cases: { csv: string; expected: Record<string, unknown> }[] = [
      {
        csv:
          `${catalogHeader}\r\n` +
          '"Phone, Pro",Acme,Phones,P-1,001234,"Black, 128 GB",serialized,new,imei,"Color=Black; Storage=128 GB"\r\n',
        expected: {
          row_number: 2,
          product_name: "Phone, Pro",
          barcode: "001234",
          variant_name: "Black, 128 GB",
          attributes: [
            { name: "Color", value: "Black" },
            { name: "Storage", value: "128 GB" },
          ],
        },
      },
      {
        // Blank lines still count toward the reported line number.
        csv: `${catalogHeader}\n\nPhone,,,P-1,,Default,quantity,new,,\n`,
        expected: { row_number: 3 },
      },
    ]
    for (const { csv, expected } of cases) {
      expect(parseCatalogImportCsv(csv)).toEqual([
        expect.objectContaining(expected),
      ])
    }
  })

  it("parses the downloadable template and precision and complete pack columns while keeping prior headers compatible", () => {
    expect(parseCatalogImportCsv(catalogImportTemplate)).toEqual([
      expect.objectContaining({
        base_unit_symbol: "pc",
        stock_precision_class: "whole",
        pack_name: "Box",
        trim: "Pro",
        base_selling_price: "1999.50",
      }),
    ])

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
      `${catalogHeader}\nRice,,,RICE-3,,Default,quantity,new,,\n`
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

  it("rejects malformed headers and attribute pairs and parses the services template with prices", () => {
    const cases: { parse: () => unknown; error: RegExp }[] = [
      {
        parse: () => parseCatalogImportCsv("name,sku\nPhone,P-1\n"),
        error: /CSV header must be/,
      },
      {
        parse: () =>
          parseCatalogImportCsv(
            `${catalogHeader}\nPhone,,,P-1,,Default,quantity,new,,Color\n`
          ),
        error: /Name=Value/,
      },
      {
        parse: () => parseServicesCsv("name,price\nSetup,50\n"),
        error: /Services CSV header must be/,
      },
    ]
    for (const { parse, error } of cases) {
      expect(parse).toThrow(error)
    }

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
})
