import type {
  Brand,
  CatalogCategory,
  Product,
  Service,
  Variant,
} from "@/lib/types"

/*
 * Small catalog records for the shared-database register tests
 * (`catalog-*-database.test.ts`). Tests only.
 */

export function testProduct(patch: Partial<Product> & { id: string }): Product {
  return {
    name: patch.id,
    brand: "",
    brand_id: null,
    brand_name: null,
    brand_has_logo: false,
    category_id: null,
    category_name: null,
    attributes: [],
    notes: "",
    is_active: true,
    ...patch,
  }
}

export function testVariant(
  patch: Partial<Variant> & { id: string; product_id: string }
): Variant {
  return {
    trim_id: null,
    trim_name: null,
    sku: patch.id.toUpperCase(),
    barcode: null,
    name: patch.id,
    tracking_mode: "quantity",
    condition_default: "new",
    required_identifier_kind: null,
    base_unit_symbol: "pc",
    base_selling_price: null,
    reference_cost: null,
    is_active: true,
    ...patch,
  }
}

export function testBrand(patch: Partial<Brand> & { id: string }): Brand {
  return { name: patch.id, has_logo: false, is_active: true, ...patch }
}

export function testCategory(
  patch: Partial<CatalogCategory> & { id: string }
): CatalogCategory {
  return { name: patch.id, is_active: true, ...patch }
}

export function testService(patch: Partial<Service> & { id: string }): Service {
  return {
    name: patch.id,
    notes: "",
    base_selling_price: null,
    is_active: true,
    ...patch,
  }
}

/** Two brands, two categories, three products and four items. */
export function testCatalog() {
  const brands = [
    testBrand({ id: "b-apple", name: "Apple", has_logo: true }),
    testBrand({ id: "b-samsung", name: "Samsung", is_active: false }),
  ]
  const categories = [
    testCategory({ id: "c-phones", name: "Phones" }),
    testCategory({ id: "c-cases", name: "Cases", is_active: false }),
  ]
  const products = [
    testProduct({
      id: "p-iphone",
      name: "iPhone 15",
      brand: "Apple",
      brand_id: "b-apple",
      brand_name: "Apple",
      brand_has_logo: true,
      category_id: "c-phones",
      category_name: "Phones",
      attributes: [{ name: "Storage", value: "128 GB" }],
    }),
    testProduct({
      id: "p-galaxy",
      name: "Galaxy S24",
      brand: "Samsung",
      brand_id: "b-samsung",
      brand_name: "Samsung",
      category_id: "c-phones",
      category_name: "Phones",
    }),
    testProduct({
      id: "p-case",
      name: "Clear case",
      brand: "Generic",
      category_id: "c-cases",
      category_name: "Cases",
      is_active: false,
    }),
  ]
  const variants = [
    testVariant({
      id: "v-iphone-blue",
      product_id: "p-iphone",
      name: "iPhone 15 Blue",
      sku: "IP15-BLU",
      tracking_mode: "serialized",
      required_identifier_kind: "imei",
      base_selling_price: "3200.00",
      reference_cost: "2800.00",
    }),
    testVariant({
      id: "v-iphone-black",
      product_id: "p-iphone",
      name: "iPhone 15 Black",
      sku: "IP15-BLK",
      tracking_mode: "serialized",
      base_selling_price: "3400.00",
      is_active: false,
    }),
    testVariant({
      id: "v-galaxy",
      product_id: "p-galaxy",
      name: "Galaxy S24 256 GB",
      sku: "GS24-256",
      barcode: "8801234567890",
      base_selling_price: "2900.00",
    }),
    testVariant({
      id: "v-case",
      product_id: "p-case",
      name: "Clear case 6.1",
      sku: "CASE-61",
    }),
  ]
  return { brands, categories, products, variants }
}
