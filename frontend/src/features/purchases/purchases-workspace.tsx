import { useEffect, useMemo, useRef, useState } from "react"
import { Link, useNavigate } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import {
  Calendar03Icon,
  ShoppingBag01Icon,
  ShoppingBasket01Icon,
} from "@hugeicons/core-free-icons"

import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import type { DatabaseView } from "@/components/database/database-model"
import { passesServerRules } from "@/components/database/database-server-rules"
import { fetchDocumentPage, fetchParties } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { shopToday } from "@/lib/shop-time"
import { formatShopPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import type { DocumentListRow } from "@/lib/types"

import {
  DEFAULT_PURCHASE_BILL_VIEWS,
  PURCHASE_BILL_VIEWS_STORAGE_KEY,
  purchaseBillColumns,
  purchaseBillDownloadName,
  purchaseBillExportColumns,
  purchaseBillFace,
  purchaseBillFilters,
  purchaseBillGroups,
  purchaseBillIsReturns,
  purchaseBillMuted,
  purchaseBillQueryOf,
  purchaseBillRowLabel,
  type PurchaseBillQuery,
} from "./purchase-bill-database"
import { PurchaseBillPeek } from "./purchase-bill-peek"
import { PURCHASE_LAYOUT_STORAGE_KEY } from "./purchase-bill-model"
import { isPurchaseBill, type PurchasesSearch } from "./purchase-bill-search"
import { NewPurchaseSheet, type PurchasePreset } from "./purchase-new-sheet"
import { SupplierReturnSheet } from "./purchase-return-sheet"
import { PURCHASE_BILL_LINES_DETAIL } from "./purchase-row-detail-config"

const billId = (row: DocumentListRow) => row.id

const queryKey = (query: PurchaseBillQuery, limit: number) =>
  keys.documentPages(JSON.stringify({ ...query, limit }))

/**
 * One page of purchases or returns. The server already filters by scope;
 * the check keeps any other document out of the register and its download.
 */
async function fetchPage(
  query: PurchaseBillQuery,
  offset: number,
  limit: number,
  signal?: AbortSignal
) {
  const page = await fetchDocumentPage({ ...query, offset, limit }, signal)
  return {
    ...page,
    rows: page.rows.filter((row) =>
      query.scope === "purchase_return"
        ? row.doc_type === "purchase_return"
        : isPurchaseBill(row.doc_type) &&
          (query.scope === "purchases" || row.doc_type === query.scope)
    ),
  }
}

function purchasesEmptyWords({
  searched,
  view,
}: {
  searched: boolean
  view: DatabaseView
}) {
  const returns = purchaseBillIsReturns(view)
  const filtered =
    searched ||
    Boolean(view.filters.date?.length) ||
    (!returns && Boolean(view.filters.type?.length))
  if (filtered)
    return {
      title: returns ? "No matching returns" : "No matching purchases",
      description:
        "Try another purchase number, supplier, IMEI or serial number, type or date.",
      filtered,
    }
  return returns
    ? {
        title: "No returns yet",
        description: "Start a return from a saved purchase.",
        filtered,
      }
    : {
        title: "No purchases yet",
        description:
          "Your first purchase from a supplier or customer will appear here.",
        filtered,
      }
}

/**
 * `/purchases`: the purchase register on the shared database page
 * (`DatabaseRegisterPage`, definition in `purchase-bill-database.tsx`).
 * `bill` opens a saved purchase or return in its peek, `create` opens a
 * new purchase (from `supplier`, with `variant` chosen, when given) and
 * `returnFor` starts a supplier return from a purchase's full page. Saved purchases only show in the register: they change by
 * cancelling or returning from the record.
 */
export function PurchasesWorkspace({
  search,
  onSearchChange,
}: {
  search: PurchasesSearch
  onSearchChange: (patch: Partial<PurchasesSearch>) => void
}) {
  const { user } = useAuth()
  // Reading purchases follows the role; recording purchases and supplier
  // returns follows the per-person permission.
  const canRead = user ? isBooksRole(user.role) : false
  const canRecord = can(user, "purchase_record")
  const navigate = useNavigate()
  const [activeTask, setActiveTask] = useState<"new" | "return" | null>(null)
  const [returnOriginId, setReturnOriginId] = useState("")
  const [purchasePreset, setPurchasePreset] = useState<
    PurchasePreset | undefined
  >(undefined)
  const [openedForms, setOpenedForms] = useState({
    newPurchase: false,
    supplierReturn: false,
  })
  const startPurchase = () => {
    setOpenedForms((current) => ({ ...current, newPurchase: true }))
    setActiveTask("new")
  }
  const startReturn = (id: string) => {
    setReturnOriginId(id)
    setOpenedForms((current) => ({ ...current, supplierReturn: true }))
    setActiveTask("return")
  }

  // The URL writer changes identity each render; the effects read the
  // latest one.
  const searchChangeRef = useRef(onSearchChange)
  useEffect(() => {
    searchChangeRef.current = onSearchChange
  })
  // `create` (the section menu's New, a supplier's Purchase, an item's
  // Receive) opens the new purchase task sheet, which is not the record, so
  // the page handles it here with its `supplier` and `variant` presets.
  const createRequested = search.create === true
  const presetSupplier = search.supplier
  const presetVariant = search.variant
  useEffect(() => {
    if (!createRequested) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      if (canRecord) {
        if (presetSupplier || presetVariant)
          setPurchasePreset({
            partyId: presetSupplier,
            variantId: presetVariant,
          })
        setOpenedForms((current) => ({ ...current, newPurchase: true }))
        setActiveTask("new")
      }
      searchChangeRef.current({
        create: undefined,
        supplier: undefined,
        variant: undefined,
      })
    })
    return () => {
      active = false
    }
  }, [canRecord, createRequested, presetSupplier, presetVariant])
  // A purchase's full page starts its return here (`returnFor`).
  const returnRequested = canRecord ? search.returnFor : undefined
  useEffect(() => {
    if (!returnRequested) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setReturnOriginId(returnRequested)
      setOpenedForms((current) => ({ ...current, supplierReturn: true }))
      setActiveTask("return")
      searchChangeRef.current({ returnFor: undefined })
    })
    return () => {
      active = false
    }
  }, [returnRequested])

  // Register rows carry their party's name; only a purchase opened from its
  // link looks its party up.
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: canRead && Boolean(search.bill),
  })

  const columns = useMemo(() => purchaseBillColumns(), [])
  const filters = useMemo(() => purchaseBillFilters(), [])
  const groups = useMemo(() => purchaseBillGroups(), [])
  // Download keeps "Saved at" and the IMEI or serial numbers recorded at
  // posting, which the table does not show.
  const exportColumns = useMemo(
    () => purchaseBillExportColumns(formatShopPostedOn),
    []
  )

  return (
    <DatabaseRegisterPage
      definition={{
        title: "Purchases",
        icon: ShoppingBag01Icon,
        moreLabel: "More purchase actions",
        noun: ["purchase", "purchases"],
        label: purchaseBillDownloadName,
        views: {
          storageKey: PURCHASE_BILL_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_PURCHASE_BILL_VIEWS,
          firstGroup: "status",
        },
        columns,
        // The shop's own properties follow the built-in columns; whoever
        // records purchases sets their values.
        customProperties: {
          kind: "purchase",
          canWrite: canRecord,
          enabled: canRead,
        },
        exportColumns: () => exportColumns,
        filters,
        groups,
        rowId: billId,
        detail: PURCHASE_BILL_LINES_DETAIL,
        rowLabel: purchaseBillRowLabel,
        face: purchaseBillFace,
        rowMuted: purchaseBillMuted,
        // Type and Date rules the query cannot say still hold on its rows.
        rowInView: (row, view, shown) => passesServerRules(row, view, shown),
        // Saved purchases keep the server's date order.
        reorderable: false,
        search: {
          label: "Search purchase, supplier, IMEI or serial",
          placeholder: "Search purchase, supplier, product or IMEI",
          scan: true,
        },
        source: (columnsOf) => ({
          kind: "paged",
          // Today's shop date bounds the Date filter each time a view is
          // asked.
          queryOf: (view, text) =>
            purchaseBillQueryOf(view, text, shopToday(), columnsOf(view)),
          queryKey,
          fetchPage,
        }),
        empty: { icon: ShoppingBag01Icon, words: purchasesEmptyWords },
        loadError: {
          title: "Purchases could not be loaded",
          recovery: "Check the connection and try again.",
        },
      }}
      // `create` and its presets are handled above: New purchase is a task
      // sheet.
      url={{
        search: {
          ...search,
          create: undefined,
          supplier: undefined,
          variant: undefined,
        },
        onChange: onSearchChange,
      }}
      access={{ allowed: canRead, action: "view purchases" }}
      legacy={[
        {
          // A record's Back to returns, and older links.
          when: (current) => current.view === "returns",
          view: purchaseBillIsReturns,
          drop: { view: undefined },
        },
        {
          // Older links kept type, date, sort and page in the URL; a view
          // keeps them in this browser now. Type and date carry over as the
          // view's filters (their URL values are the filter values).
          when: (current) =>
            Boolean(
              current.type || current.date || current.sort || current.page
            ),
          filters: (current) => ({
            ...(current.type ? { type: [current.type] } : {}),
            ...(current.date ? { date: [current.date] } : {}),
          }),
          drop: {
            type: undefined,
            date: undefined,
            sort: undefined,
            page: undefined,
          },
        },
      ]}
      record={{
        key: "bill",
        layoutStorageKey: PURCHASE_LAYOUT_STORAGE_KEY,
        fullPage: {
          open: (row) =>
            void navigate({
              to: "/documents/$documentId",
              params: { documentId: row.id },
            }),
        },
        render: (slot) => (
          <PurchaseBillPeek
            billId={slot.id}
            row={slot.row}
            parties={parties.data ?? []}
            sheetLayout={slot.sheetLayout}
            ids={slot.ids}
            onSwitch={slot.onSwitch}
            onOpenBill={(id) => onSearchChange({ bill: id })}
            onReturn={
              canRecord
                ? (id) => {
                    startReturn(id)
                    onSearchChange({ bill: undefined })
                  }
                : undefined
            }
            onClose={slot.onClose}
          />
        ),
      }}
      newRecord={{
        allowed: canRecord,
        label: "New purchase",
        start: startPurchase,
        inLanes: false,
        saved: "Purchase saved.",
      }}
      moreActions={[
        {
          label: "Purchase orders",
          icon: ShoppingBasket01Icon,
          render: <Link to="/purchase-orders" />,
        },
        {
          label: "Bill due dates on calendar",
          icon: Calendar03Icon,
          render: (
            <Link
              to="/calendar"
              search={{ view: "month", dates: "bill_due" }}
            />
          ),
        },
      ]}
    >
      {/* Drafts stay mounted after the first open, so closing a sheet
          returns to the register without losing entered lines. */}
      {openedForms.newPurchase ? (
        <NewPurchaseSheet
          open={activeTask === "new"}
          preset={purchasePreset}
          onOpenChange={(open) => {
            if (!open)
              setActiveTask((current) => (current === "new" ? null : current))
          }}
          onViewPurchase={(id) => {
            setActiveTask(null)
            onSearchChange({ bill: id })
          }}
        />
      ) : null}
      {openedForms.supplierReturn ? (
        <SupplierReturnSheet
          key={returnOriginId}
          open={activeTask === "return"}
          onOpenChange={(open) => {
            if (!open)
              setActiveTask((current) =>
                current === "return" ? null : current
              )
          }}
          initialOriginalId={returnOriginId}
          onViewReturn={(id) => {
            // A fresh return starts from an empty draft next time.
            setActiveTask(null)
            setOpenedForms((current) => ({
              ...current,
              supplierReturn: false,
            }))
            onSearchChange({ bill: id })
          }}
        />
      ) : null}
    </DatabaseRegisterPage>
  )
}
