import { useEffect, useMemo, useRef, useState } from "react"
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query"

import { QuickPartySheet } from "@/features/parties/quick-party-sheet"
import {
  acceptSalesWork,
  cancelSalesWork,
  createSalesWork,
  fetchSalesWorkItem,
  fetchSalesWorkPage,
  fulfillSalesWork,
  issueSalesQuotation,
  updateSalesWork,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { useIdempotencyKey } from "@/lib/idempotency"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  type SettlementDraft,
} from "@/lib/settlement"
import type {
  SalesWorkItem,
  SalesWorkKind,
  SalesWorkPage,
  SalesWorkSummary,
} from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import {
  QuoteDetailView,
  type QuoteTransition,
  type RevisionAvailability,
} from "./quote-detail-view"
import { QuoteDraftView } from "./quote-draft-view"
import {
  blankLine,
  draftLinesFromWork,
  draftLinesPayload,
  draftValid,
  fulfillmentSettlementMatches,
  fulfillmentTotal,
  fulfillmentValid,
  type DraftLine,
} from "./quote-lines"
import { QuoteListView } from "./quote-list-view"
import type { PlanningView, StageFilter } from "./quotes-browser"
import type { QuotesSearch } from "./quote-search"
import { useQuoteCatalog } from "./use-quote-catalog"

/** How the workspace opens: the list, a new draft, or one saved record. */
export type QuotesWorkspaceStart =
  | { mode: "list"; filters?: QuotesSearch }
  | { mode: "new"; kind: SalesWorkKind }
  | { mode: "work"; id: string }

/**
 * Quotes (held carts, quotations and sales orders) mounted at `/quotes`,
 * `/quotes/new` and `/quotes/$workId`: list, draft editor and saved detail.
 */
export function SalesPlanningWorkspace({
  start = { mode: "list" },
}: {
  start?: QuotesWorkspaceStart
} = {}) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const createKey = useIdempotencyKey("sales-work")
  const fulfillmentKey = useIdempotencyKey("sales-work-fulfillment")
  const canAccept = user ? isBooksRole(user.role) : false
  const startFilters = start.mode === "list" ? start.filters : undefined
  const [view, setView] = useState<"list" | "draft" | "detail">(
    start.mode === "new" ? "draft" : "list"
  )
  const [planningView, setPlanningView] = useState<PlanningView>(
    startFilters?.view ?? "table"
  )
  const [planningSearch, setPlanningSearch] = useState(startFilters?.q ?? "")
  const [settledSearch, setSettledSearch] = useState(
    startFilters?.q?.trim() ?? ""
  )
  const [planningKindFilter, setPlanningKindFilter] = useState<
    SalesWorkKind | "all"
  >(startFilters?.type ?? "all")
  const [planningStageFilter, setPlanningStageFilter] = useState<StageFilter>(
    startFilters?.stage ?? "all"
  )
  const [revisionAvailability, setRevisionAvailability] = useState<{
    id: string
    availability: RevisionAvailability
  } | null>(null)
  const [selected, setSelected] = useState<SalesWorkItem | null>(null)
  const [editing, setEditing] = useState<SalesWorkItem | null>(null)
  const [kind, setKind] = useState<SalesWorkKind>(
    start.mode === "new" ? start.kind : "held_cart"
  )
  const [partyId, setPartyId] = useState("")
  const [quickCustomerOpen, setQuickCustomerOpen] = useState(false)
  const [memo, setMemo] = useState("")
  const [lines, setLines] = useState<DraftLine[]>([blankLine()])
  const [periodId, setPeriodId] = useState("")
  const [fulfillmentLines, setFulfillmentLines] = useState<
    Record<string, string>
  >({})
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const [reviewFulfillment, setReviewFulfillment] = useState(false)
  const [actionError, setActionError] = useState<unknown>(null)
  const detailRequestInFlight = useRef(false)

  useEffect(() => {
    const timeout = window.setTimeout(
      () => setSettledSearch(planningSearch.trim()),
      250
    )
    return () => window.clearTimeout(timeout)
  }, [planningSearch])
  const workFilter = `${settledSearch}|${planningKindFilter}|${planningStageFilter}`
  const work = useInfiniteQuery({
    queryKey: keys.salesWorkPages(workFilter),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage: SalesWorkPage) =>
      lastPage.next_cursor ?? undefined,
    queryFn: ({ pageParam }) =>
      fetchSalesWorkPage({
        search: settledSearch || undefined,
        kind: planningKindFilter === "all" ? undefined : planningKindFilter,
        stage: planningStageFilter === "all" ? undefined : planningStageFilter,
        cursor: pageParam,
      }),
  })
  const visibleWork = useMemo(
    () => work.data?.pages.flatMap((page: SalesWorkPage) => page.items) ?? [],
    [work.data]
  )
  const catalog = useQuoteCatalog({ editingDraft: view === "draft" })

  async function refresh(updated?: SalesWorkItem) {
    await queryClient.invalidateQueries({ queryKey: keys.salesWork })
    if (updated) setSelected(updated)
  }

  async function reloadSelected() {
    if (!selected) throw new Error("Select a saved quotation before reloading")
    const updated = await fetchSalesWorkItem(selected.id)
    setSelected(updated)
    queryClient.setQueryData(keys.salesWorkItem(updated.id), updated)
    setActionError(null)
  }

  async function refreshSelected() {
    try {
      await reloadSelected()
    } catch (error) {
      setActionError(error)
    }
  }

  async function openWorkItem(item: SalesWorkSummary) {
    setActionError(null)
    setReviewFulfillment(false)
    try {
      const full = await fetchSalesWorkItem(item.id)
      setSelected(full)
      setView("detail")
    } catch (error) {
      console.error(`Could not open planned sale ${item.work_number}`, error)
      setActionError(error)
    }
  }

  const startWorkId = start.mode === "work" ? start.id : null
  useEffect(() => {
    if (!startWorkId) return
    let active = true
    fetchSalesWorkItem(startWorkId).then(
      (full) => {
        if (!active) return
        setSelected(full)
        setView("detail")
      },
      (error: unknown) => {
        if (active) setActionError(error)
      }
    )
    return () => {
      active = false
    }
  }, [startWorkId])

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        kind,
        party_id: partyId || null,
        memo,
        warranty_policy_id: null,
        lines: draftLinesPayload(lines),
      }
      return editing
        ? updateSalesWork(editing.id, {
            ...payload,
            expected_version: editing.version,
          })
        : createSalesWork({ ...payload, idempotency_key: createKey.key })
    },
    onSuccess: async (item) => {
      createKey.rotate()
      setSelected(item)
      setEditing(null)
      setView("detail")
      setActionError(null)
      await refresh(item)
    },
    onError: setActionError,
  })

  const transition = useMutation({
    mutationFn: async ({ action, priceAction }: QuoteTransition) => {
      if (!selected) throw new Error("Select a saved sale first")
      if (action === "issue")
        return issueSalesQuotation(selected.id, selected.version)
      if (action === "cancel")
        return cancelSalesWork(selected.id, selected.version)
      const action_price = priceAction ?? "keep"
      return acceptSalesWork(selected.id, {
        expected_version: selected.version,
        revalidation_token:
          action_price === "refresh"
            ? (selected.refresh_revalidation_token ??
              selected.revalidation_token)
            : selected.revalidation_token,
        price_action: action_price,
      })
    },
    onSuccess: async (item) => {
      setActionError(null)
      await refresh(item)
    },
    onError: setActionError,
    onSettled: () => {
      detailRequestInFlight.current = false
    },
  })

  const fulfill = useMutation({
    mutationFn: async () => {
      if (!selected) throw new Error("Select a sales order first")
      return fulfillSalesWork(selected.id, {
        idempotency_key: fulfillmentKey.key,
        expected_version: selected.version,
        period_id: periodId,
        memo: "Sales order fulfillment",
        lines: selected.lines
          .filter((line) => Number(fulfillmentLines[line.id] ?? "0") > 0)
          .map((line) => ({
            work_line_id: line.id,
            quantity: fulfillmentLines[line.id],
          })),
        settlements: buildSettlements(settlement, Boolean(selected.party_id)),
      })
    },
    onSuccess: async (result) => {
      fulfillmentKey.rotate()
      setSettlement(EMPTY_SETTLEMENT)
      setFulfillmentLines({})
      setReviewFulfillment(false)
      setActionError(null)
      await refresh(result.work_item)
    },
    onError: setActionError,
    onSettled: () => {
      detailRequestInFlight.current = false
    },
  })

  const detailBusy = transition.isPending || fulfill.isPending
  const detailLocked = () => detailRequestInFlight.current || detailBusy

  function runTransition(variables: QuoteTransition) {
    if (detailRequestInFlight.current || detailBusy) return
    detailRequestInFlight.current = true
    transition.mutate(variables)
  }

  function runFulfillment() {
    if (detailRequestInFlight.current || detailBusy) return
    detailRequestInFlight.current = true
    fulfill.mutate()
  }

  function startNew() {
    setEditing(null)
    setKind("held_cart")
    setPartyId("")
    setMemo("")
    setLines([blankLine()])
    setActionError(null)
    setView("draft")
  }

  function startEdit(item: SalesWorkItem) {
    if (detailRequestInFlight.current || detailBusy) return
    setEditing(item)
    setKind(item.kind)
    setPartyId(item.party_id ?? "")
    setMemo(item.memo)
    setLines(draftLinesFromWork(item))
    setActionError(null)
    setView("draft")
  }

  const canSaveDraft = draftValid(lines, catalog.stockCatalog)
  const totalToFulfill = fulfillmentTotal(selected, fulfillmentLines)
  const settlementMatches = fulfillmentSettlementMatches(
    selected,
    settlement,
    totalToFulfill
  )
  const canReviewFulfillment = fulfillmentValid({
    selected,
    periodId,
    quantities: fulfillmentLines,
    settlement,
    total: totalToFulfill,
  })

  // The draft view's Add customer opens this sheet, so it renders with the
  // draft as well as the list.
  const quickCustomerSheet = (
    <QuickPartySheet
      open={quickCustomerOpen}
      onOpenChange={setQuickCustomerOpen}
      origin="sale"
      kind="customer"
      existingParties={catalog.parties.data ?? []}
      onSelected={setPartyId}
    />
  )

  if (view === "draft") {
    return (
      <>
        {quickCustomerSheet}
        <QuoteDraftView
          editing={editing}
          kind={kind}
          onKindChange={setKind}
          partyId={partyId}
          onPartyChange={setPartyId}
          onAddCustomer={() => setQuickCustomerOpen(true)}
          memo={memo}
          onMemoChange={setMemo}
          lines={lines}
          onLinesChange={setLines}
          catalog={catalog}
          canSave={canSaveDraft}
          saving={save.isPending}
          onSave={() => save.mutate()}
          onBack={() => setView(editing ? "detail" : "list")}
          actionError={actionError}
        />
      </>
    )
  }

  if (view === "detail" && selected) {
    return (
      <QuoteDetailView
        selected={selected}
        user={user}
        canAccept={canAccept}
        busy={detailBusy}
        isLocked={detailLocked}
        actionError={actionError}
        revisionAvailability={
          revisionAvailability?.id === selected.id
            ? revisionAvailability.availability
            : null
        }
        onRevisionAvailability={(availability) =>
          setRevisionAvailability((current) =>
            current?.id === selected.id && current.availability === availability
              ? current
              : { id: selected.id, availability }
          )
        }
        onBack={() => setView("list")}
        onEdit={() => startEdit(selected)}
        onTransition={runTransition}
        onRefreshSelected={() => void refreshSelected()}
        onReloadSelected={reloadSelected}
        fulfillment={{
          periodId,
          onPeriodChange: setPeriodId,
          quantities: fulfillmentLines,
          onQuantityChange: (lineId, quantity) =>
            setFulfillmentLines((current) => ({
              ...current,
              [lineId]: quantity,
            })),
          settlement,
          onSettlementChange: setSettlement,
          reviewing: reviewFulfillment,
          onReviewingChange: setReviewFulfillment,
          total: totalToFulfill,
          settlementMatches,
          valid: canReviewFulfillment,
          posting: fulfill.isPending,
          onPost: runFulfillment,
        }}
      />
    )
  }

  return (
    <div className="flex min-h-[calc(100dvh-3rem)] min-w-0 flex-col gap-5 sm:min-h-[calc(100dvh-4rem)]">
      {quickCustomerSheet}
      <QuoteListView
        actionError={actionError}
        onNew={startNew}
        browser={{
          items: visibleWork,
          pending: work.isPending || planningSearch.trim() !== settledSearch,
          error: work.isFetchNextPageError ? null : work.error,
          onRetry: () => void work.refetch(),
          onOpen: openWorkItem,
          planningView,
          onPlanningViewChange: setPlanningView,
          search: planningSearch,
          onSearchChange: setPlanningSearch,
          kindFilter: planningKindFilter,
          onKindFilterChange: setPlanningKindFilter,
          stageFilter: planningStageFilter,
          onStageFilterChange: setPlanningStageFilter,
        }}
        hasMore={Boolean(work.hasNextPage)}
        loadingMore={work.isFetchingNextPage}
        loadMoreFailed={work.isFetchNextPageError}
        onLoadMore={() => void work.fetchNextPage()}
      />
    </div>
  )
}
