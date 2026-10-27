import { pageSearchPatch } from "@/lib/route-search"
import { shopToday } from "@/lib/qatar"
import { useEffect, useRef, useState } from "react"
import { ShoppingBag01Icon } from "@hugeicons/core-free-icons"
import { useQuery } from "@tanstack/react-query"

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { useSheetLayout } from "@/components/record-sheet-model"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { fetchDocumentPage, fetchParties } from "@/lib/api"
import { collectRegisterRows } from "@/lib/export-table"
import { useAuth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { useRegisterPage, useTablePageSize } from "@/lib/register-state"
import { isBooksRole } from "@/lib/roles"
import { PurchaseBillRegister } from "./purchase-bill-browser"
import { purchaseView, type PurchasesSearch } from "./purchase-bill-search"
import {
  PURCHASE_LAYOUT_STORAGE_KEY,
  PurchaseBillSheet,
} from "./purchase-bill-sheet"
import { NewPurchaseSheet } from "./purchase-new-sheet"
import { SupplierReturnSheet } from "./purchase-return-sheet"

/**
 * `/purchases`: the purchase register. Search, filters and sort live in the
 * URL (see `validatePurchasesSearch`); `bill` opens a saved purchase or
 * return in its record sheet, and `create` opens a new purchase. Recording
 * a purchase or a supplier return stays in its task sheet.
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
  const canWrite = user ? isBooksRole(user.role) : false
  const canRecord = can(user, "purchase_record")
  const [activeTask, setActiveTask] = useState<"new" | "return" | null>(null)
  const sheetLayout = useSheetLayout(PURCHASE_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const readerKind = purchaseView(search)
  const readerSearch = search.q?.trim() ?? ""
  const readerDateRange = search.date ?? "all"
  const readerSort = search.sort ?? "newest"
  // Today's Qatar date bounds the default date range on each render.
  const todayInQatar = shopToday()
  const daysBack =
    readerDateRange === "last-7" ? 6 : readerDateRange === "last-30" ? 29 : 0
  const firstDate = new Date(`${todayInQatar}T12:00:00Z`)
  firstDate.setUTCDate(firstDate.getUTCDate() - daysBack)
  const readerScope =
    readerKind === "returns" ? "purchase_return" : (search.type ?? "purchases")
  const readerFilter = JSON.stringify({
    readerScope,
    readerSearch,
    readerDateRange,
    readerSort,
    todayInQatar,
  })
  const billSize = useTablePageSize("kawave.purchases.page-size")
  const {
    query: documentPages,
    error: documentsError,
    rows: readerDocuments,
    settling: documentsSettling,
    pager: documentPager,
  } = useRegisterPage({
    queryKey: keys.documentPages(readerFilter),
    enabled: canWrite,
    page: search.page ?? 1,
    onPageChange: (page) => onSearchChange(pageSearchPatch(page)),
    size: billSize,
    label: "Purchase pages",
    fetchPage: (offset, limit, signal) =>
      fetchDocumentPage(
        {
          scope: readerScope,
          search: readerSearch,
          date_from:
            readerDateRange === "all"
              ? undefined
              : firstDate.toISOString().slice(0, 10),
          date_to: readerDateRange === "all" ? undefined : todayInQatar,
          oldest_first: readerSort === "oldest",
          offset,
          limit,
        },
        signal
      ),
  })
  const [returnOriginId, setReturnOriginId] = useState("")
  const [openedForms, setOpenedForms] = useState({
    newPurchase: false,
    supplierReturn: false,
  })
  // The URL writer changes identity each render; the create effect reads
  // the latest one.
  const searchChangeRef = useRef(onSearchChange)
  useEffect(() => {
    searchChangeRef.current = onSearchChange
  })
  const createRequested = search.create === true
  useEffect(() => {
    if (!createRequested || !canRecord) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setOpenedForms((current) => ({ ...current, newPurchase: true }))
      setActiveTask("new")
      searchChangeRef.current({ create: undefined })
    })
    return () => {
      active = false
    }
  }, [canRecord, createRequested])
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
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: canWrite,
  })

  if (!canWrite) {
    return (
      <div className="flex flex-col gap-6">
        <WorkspaceToolbar title="Purchases" titleIcon={ShoppingBag01Icon} />
        <Empty variant="page" kind="read-only">
          <EmptyHeader>
            <EmptyTitle>Purchases are restricted</EmptyTitle>
            <EmptyDescription>
              An owner or accountant can purchase or buy back stock.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  const shownRow = search.bill
    ? readerDocuments.find((document) => document.id === search.bill)
    : undefined

  return (
    <div className="purchase-browser flex min-w-0 flex-col gap-6">
      <PurchaseBillRegister
        bills={readerDocuments}
        parties={parties.data ?? []}
        search={search}
        onSearchChange={onSearchChange}
        onNew={
          canRecord
            ? () => {
                setOpenedForms((current) => ({
                  ...current,
                  newPurchase: true,
                }))
                setActiveTask("new")
              }
            : undefined
        }
        pending={documentPages.isPending || parties.isPending}
        error={documentsError ?? parties.error}
        onRetry={() => {
          void documentPages.refetch()
          void parties.refetch()
        }}
        retrying={documentPages.isFetching || parties.isFetching}
        settling={documentsSettling}
        pager={documentPager}
        tableArea={billSize.area}
        loadAll={(limit) =>
          collectRegisterRows(
            (offset, pageSize) =>
              fetchDocumentPage({
                scope: readerScope,
                search: readerSearch,
                date_from:
                  readerDateRange === "all"
                    ? undefined
                    : firstDate.toISOString().slice(0, 10),
                date_to: readerDateRange === "all" ? undefined : todayInQatar,
                oldest_first: readerSort === "oldest",
                offset,
                limit: pageSize,
              }),
            limit
          )
        }
      />
      <PurchaseBillSheet
        billId={search.bill}
        row={shownRow}
        parties={parties.data ?? []}
        sheetLayout={sheetLayout}
        onClose={() => onSearchChange({ bill: undefined })}
        onOpenBill={(id) => onSearchChange({ bill: id })}
        onReturn={
          canRecord
            ? (id) => {
                setReturnOriginId(id)
                setOpenedForms((current) => ({
                  ...current,
                  supplierReturn: true,
                }))
                setActiveTask("return")
                onSearchChange({ bill: undefined })
              }
            : undefined
        }
      />
      {/* Drafts stay mounted after the first open, so closing a sheet
          returns to the register without losing entered lines. */}
      {openedForms.newPurchase ? (
        <NewPurchaseSheet
          open={activeTask === "new"}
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
    </div>
  )
}
