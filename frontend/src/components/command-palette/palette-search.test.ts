import { describe, expect, it } from "vite-plus/test"

import type { Party, Product, Variant } from "@/lib/types"
import {
  filterParties,
  filterProducts,
  filterVariants,
  isFullIdentifier,
  isImeiIdentifier,
} from "./palette-search"

function party(overrides: Partial<Party>): Party {
  return {
    id: "party-1",
    display_name: "Sara Ahmed",
    is_customer: true,
    is_supplier: false,
    notes: "",
    created_at: undefined,
    customer_group_id: null,
    customer_group_name: null,
    customer_payment_terms_days: null,
    customer_credit_limit: null,
    customer_group_credit_limit: null,
    effective_customer_credit_limit: null,
    has_overdue_receivables: false,
    supplier_payment_terms_days: null,
    effective_customer_payment_terms_days: 0,
    effective_supplier_payment_terms_days: 0,
    is_active: true,
    ...overrides,
  } as Party
}

describe("isFullIdentifier", () => {
  it("accepts only long identifier-shaped input", () => {
    expect(isFullIdentifier("355123456789012")).toBe(true)
    expect(isFullIdentifier("SN-88412-Z")).toBe(true)
    expect(isFullIdentifier("INV-12")).toBe(false)
    expect(isFullIdentifier("short")).toBe(false)
    expect(isFullIdentifier("has space 12345")).toBe(false)
    expect(isFullIdentifier("")).toBe(false)
  })
})

describe("isImeiIdentifier", () => {
  it("matches only a full 15-digit IMEI", () => {
    expect(isImeiIdentifier("355123456789012")).toBe(true)
    expect(isImeiIdentifier(" 355123456789012 ")).toBe(true)
    expect(isImeiIdentifier("35512345678901")).toBe(false)
    expect(isImeiIdentifier("3551234567890123")).toBe(false)
    expect(isImeiIdentifier("SN123456")).toBe(false)
    expect(isImeiIdentifier("35512345678901A")).toBe(false)
    expect(isImeiIdentifier("")).toBe(false)
  })
})

describe("filterParties", () => {
  const parties = [
    party({ id: "a", display_name: "Sara Ahmed", phone: "5551234" }),
    party({ id: "b", display_name: "Doha Supplies", email: "hi@doha.qa" }),
  ]
  it("matches name, phone and email", () => {
    expect(filterParties(parties, "sara").map((row) => row.id)).toEqual(["a"])
    expect(filterParties(parties, "5551").map((row) => row.id)).toEqual(["a"])
    expect(filterParties(parties, "doha.qa").map((row) => row.id)).toEqual([
      "b",
    ])
    expect(filterParties(parties, "nobody")).toEqual([])
    expect(filterParties(parties, "")).toEqual([])
  })
})

describe("filterProducts", () => {
  const products = [
    {
      id: "p1",
      name: "Galaxy S24",
      brand: "Samsung",
      category_id: null,
      category_name: null,
      attributes: [],
      notes: "",
      is_active: true,
    } as Product,
  ]
  it("matches product and brand names", () => {
    expect(filterProducts(products, "galaxy")).toHaveLength(1)
    expect(filterProducts(products, "samsung")).toHaveLength(1)
    expect(filterProducts(products, "iphone")).toEqual([])
  })
})

describe("filterVariants", () => {
  const variants = [
    {
      id: "v1",
      product_id: "p1",
      trim_id: null,
      trim_name: null,
      sku: "SAM-S24-128",
      barcode: "6291041500213",
      name: "Galaxy S24 128GB",
      tracking_mode: "serial",
      condition_default: "new",
      required_identifier_kind: null,
      base_selling_price: null,
      is_active: true,
    } as Variant,
  ]
  it("matches name, SKU and barcode", () => {
    expect(filterVariants(variants, "128gb")).toHaveLength(1)
    expect(filterVariants(variants, "sam-s24")).toHaveLength(1)
    expect(filterVariants(variants, "62910415")).toHaveLength(1)
    expect(filterVariants(variants, "pixel")).toEqual([])
  })
})
