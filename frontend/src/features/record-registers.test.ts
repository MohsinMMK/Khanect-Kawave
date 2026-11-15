import { describe, expect, it } from "vite-plus/test"

import { RECORD_KINDS } from "@/components/database/database-kinds"
import type { DatabaseColumn } from "@/components/database/database-model"
import type { CustomRecordKind } from "@/lib/custom-properties"

import {
  CATALOG_BRAND_VIEWS_STORAGE_KEY,
  catalogBrandColumns,
} from "./catalog/catalog-brand-database"
import {
  CATALOG_CATEGORY_VIEWS_STORAGE_KEY,
  catalogCategoryColumns,
} from "./catalog/catalog-category-database"
import {
  CATALOG_ITEM_VIEWS_STORAGE_KEY,
  catalogItemColumns,
} from "./catalog/catalog-item-database"
import {
  CATALOG_PRODUCT_VIEWS_STORAGE_KEY,
  catalogProductColumns,
} from "./catalog/catalog-product-database"
import {
  CATALOG_SERVICE_VIEWS_STORAGE_KEY,
  catalogServiceColumns,
} from "./catalog/catalog-service-database"
import {
  DEVICE_VIEWS_STORAGE_KEY,
  deviceColumns,
} from "./devices/device-database"
import {
  INVOICE_VIEWS_STORAGE_KEY,
  invoiceColumns,
} from "./invoices/invoice-database"
import {
  CUSTOMER_VIEWS_STORAGE_KEY,
  customerColumns,
} from "./parties/customer-database"
import {
  SUPPLIER_VIEWS_STORAGE_KEY,
  supplierColumns,
} from "./parties/supplier-database"
import {
  PURCHASE_BILL_VIEWS_STORAGE_KEY,
  purchaseBillColumns,
} from "./purchases/purchase-bill-database"
import {
  PURCHASE_ORDER_VIEWS_STORAGE_KEY,
  purchaseOrderColumns,
} from "./purchases/purchase-order-database"
import { QUOTE_VIEWS_STORAGE_KEY, quoteColumns } from "./quotes/quote-database"

const save = async () => undefined

/** Each register's columns with every optional one shown (books, cost, groups). */
const COLUMNS: Record<CustomRecordKind, () => DatabaseColumn<never>[]> = {
  customer: () =>
    customerColumns({ canEdit: true, save, groupOptions: [] }) as never,
  supplier: () =>
    supplierColumns({ canEdit: true, save, books: true }) as never,
  device: () => deviceColumns({ books: true }) as never,
  catalog_item: () => catalogItemColumns() as never,
  catalog_product: () => catalogProductColumns() as never,
  catalog_brand: () => catalogBrandColumns() as never,
  catalog_category: () => catalogCategoryColumns() as never,
  catalog_service: () => catalogServiceColumns() as never,
  sale: () => invoiceColumns() as never,
  purchase: () => purchaseBillColumns() as never,
  quote: () => quoteColumns() as never,
  purchase_order: () => purchaseOrderColumns() as never,
}

/** The key each register keeps its views under, as the page sets it. */
const VIEW_KEYS: Record<CustomRecordKind, string> = {
  customer: CUSTOMER_VIEWS_STORAGE_KEY,
  supplier: SUPPLIER_VIEWS_STORAGE_KEY,
  device: DEVICE_VIEWS_STORAGE_KEY,
  catalog_item: CATALOG_ITEM_VIEWS_STORAGE_KEY,
  catalog_product: CATALOG_PRODUCT_VIEWS_STORAGE_KEY,
  catalog_brand: CATALOG_BRAND_VIEWS_STORAGE_KEY,
  catalog_category: CATALOG_CATEGORY_VIEWS_STORAGE_KEY,
  catalog_service: CATALOG_SERVICE_VIEWS_STORAGE_KEY,
  sale: INVOICE_VIEWS_STORAGE_KEY,
  purchase: PURCHASE_BILL_VIEWS_STORAGE_KEY,
  quote: QUOTE_VIEWS_STORAGE_KEY,
  purchase_order: PURCHASE_ORDER_VIEWS_STORAGE_KEY,
}

describe("record registers", () => {
  it.each(Object.keys(VIEW_KEYS) as CustomRecordKind[])(
    "gives the %s registry entry the register's own views key",
    (kind) => {
      expect(RECORD_KINDS[kind].views).toBe(VIEW_KEYS[kind])
    }
  )

  it.each(Object.keys(COLUMNS) as CustomRecordKind[])(
    "lists every built-in %s column but the name for the empty start",
    (kind) => {
      const columns = COLUMNS[kind]()
      const titles = columns.filter((column) => column.title)
      expect(titles).toHaveLength(1)
      expect(
        columns
          .filter((column) => !column.title && !column.locked)
          .map((column) => column.id)
          .sort()
      ).toEqual([...RECORD_KINDS[kind].builtIn].sort())
    }
  )
})
