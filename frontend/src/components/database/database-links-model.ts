import { useRouter } from "@tanstack/react-router"
import { useCallback } from "react"

import { useRecordPeek } from "@/components/record-peek-model"

/*
 * Linked records (DESIGN.md "Database views"): what a link to another
 * record is, where each kind of record lives and the one way to open it.
 * The chip and the picker are in `database-links.tsx`.
 */

/** The kinds of record a chip can open. */
export type RecordLinkKind =
  | "customer"
  | "supplier"
  | "device"
  | "catalog_item"
  | "catalog_product"
  | "catalog_brand"
  | "catalog_category"
  | "catalog_service"
  | "sale"
  | "purchase"
  | "quote"
  | "purchase_order"

/**
 * One linked record. Without a `kind` there is no record to open, such as
 * a walk-in customer, and the name shows as plain words, not a chip.
 */
export type RecordLink = { kind?: RecordLinkKind; id: string; label: string }

/**
 * A register's link to one record: the record when the row names one by
 * id, the plain words when it does not, nothing when there are no words.
 */
export function recordLink(
  kind: RecordLinkKind,
  id: string | null | undefined,
  label: string | null | undefined
): RecordLink | null {
  if (!label) return null
  return id ? { kind, id, label } : { id: "", label }
}

/**
 * Where each kind of record lives and the search key that opens it. A
 * category has no sheet: it opens as the catalog's Products filtered to it,
 * as a Categories row does.
 */
const RECORD_LINK_ADDRESSES: Record<
  RecordLinkKind,
  { register: string; key: string; view?: string }
> = {
  customer: { register: "/customers", key: "customer" },
  supplier: { register: "/suppliers", key: "supplier" },
  device: { register: "/devices", key: "device" },
  catalog_item: { register: "/catalog", key: "item" },
  catalog_product: { register: "/catalog", key: "product" },
  catalog_brand: { register: "/catalog", key: "brand" },
  catalog_category: { register: "/catalog", key: "category", view: "products" },
  catalog_service: { register: "/catalog", key: "service" },
  sale: { register: "/invoices", key: "invoice" },
  purchase: { register: "/purchases", key: "bill" },
  quote: { register: "/quotes", key: "quote" },
  purchase_order: { register: "/purchase-orders", key: "order" },
}

/** The kinds that open as a drawer over the page in use. */
function isPeekKind(
  kind: RecordLinkKind
): kind is "customer" | "supplier" | "device" {
  return kind === "customer" || kind === "supplier" || kind === "device"
}

/** The address that opens a linked record on its own register. */
export function recordLinkHref(kind: RecordLinkKind, id: string) {
  const address = RECORD_LINK_ADDRESSES[kind]
  const view = address.view ? `view=${address.view}&` : ""
  return `${address.register}?${view}${address.key}=${encodeURIComponent(id)}`
}

/**
 * Opens a linked record. A customer, supplier or device opens as a drawer
 * over the page in use, so closing it comes straight back; a catalog
 * record (item, model, brand or service) opens in the catalog, which is
 * where its sheet lives.
 */
export function useOpenRecordLink(): (link: RecordLink) => void {
  const peek = useRecordPeek()
  // Outside the app shell (a test, a public page) there is no router.
  const router = useRouter({ warn: false }) as
    | ReturnType<typeof useRouter>
    | undefined
  return useCallback(
    (link: RecordLink) => {
      if (!link.kind) return
      if (peek && isPeekKind(link.kind)) {
        peek.open({
          kind: link.kind,
          id: link.id,
          register: RECORD_LINK_ADDRESSES[link.kind].register,
        })
        return
      }
      void router?.navigate({ href: recordLinkHref(link.kind, link.id) })
    },
    [peek, router]
  )
}
