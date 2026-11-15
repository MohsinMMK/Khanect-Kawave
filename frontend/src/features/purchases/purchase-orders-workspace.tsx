import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useNavigate } from "@tanstack/react-router"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ChartLineData01Icon, Task01Icon } from "@hugeicons/core-free-icons"

import { AppSelect } from "@/components/app-select"
import { moveLine } from "@/components/database/database-lines-model"
import {
  customQueryLanes,
  serverRuleColumns,
  useCustomProperties,
} from "@/components/database/database-custom-properties"
import { DatabaseRegisterPage } from "@/components/database/database-register-page"
import type { DatabaseView } from "@/components/database/database-model"
import { MoneyText } from "@/components/money-text"
import { DiscardChangesDialog } from "@/components/leave-guard-dialog"
import { ErrorAlert } from "@/components/query-state"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { AddItemSheet } from "@/features/catalog/add-item-flow"
import { ReceivedLabels } from "@/features/catalog/received-labels"
import { PartyCreateSheet } from "@/features/parties/party-create-sheet"
import { passesServerRules } from "@/components/database/database-server-rules"
import {
  cancelPurchaseOrder,
  confirmPurchaseOrder,
  createPurchaseOrder,
  fetchParties,
  fetchPurchaseOrder,
  fetchPurchaseOrderPage,
  fetchReorderPlanning,
  fetchVariantUnitProfiles,
  fetchVariants,
  updatePurchaseOrder,
  validateCatalogConversion,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { ApiRequestError } from "@/lib/http"
import { useIdempotencyKey } from "@/lib/idempotency"
import { addMoney, parseStaffMoney, quantityPositive } from "@/lib/money"
import { can } from "@/lib/permissions"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import { sessionRuntime } from "@/lib/session-runtime"
import { toast } from "@/lib/toast"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { keepFirstByKey, servedColumnsKey } from "@/lib/utils"
import type {
  PurchaseOrder,
  PurchaseOrderSummary,
  ReorderSuggestion,
} from "@/lib/types"

import {
  DEFAULT_PURCHASE_ORDER_VIEWS,
  PURCHASE_ORDER_DOWNLOAD_NAME,
  PURCHASE_ORDER_VIEWS_STORAGE_KEY,
  purchaseOrderColumns,
  purchaseOrderEmptyWords,
  purchaseOrderFace,
  purchaseOrderFilters,
  purchaseOrderGroups,
  purchaseOrderLaneQueryOf,
  purchaseOrderLegacyRequest,
  purchaseOrderMuted,
  purchaseOrderQueryOf,
  purchaseOrderRowLabel,
  purchaseOrderSupplierOptions,
  type PurchaseOrderQuery,
} from "./purchase-order-database"
import {
  blankLine,
  lineAmount,
  orderDraftSignature,
  orderLineProblem,
  type DraftLine,
  type OrderDraft,
  type ReceivedCount,
} from "./purchase-order-draft"
import { PurchaseOrderLinesTable } from "./purchase-order-lines"
import { PurchaseOrderReceiptSheet } from "./purchase-order-receipt-sheet"
import type { PurchaseOrdersSearch } from "./purchase-order-search"
import {
  PURCHASE_ORDER_LAYOUT_STORAGE_KEY,
  PurchaseOrderSheet,
} from "./purchase-order-sheet"
import { SupplierReturnSheet } from "./purchase-return-sheet"
import { ReorderPlanningPage } from "./reorder-planning-page"
import { useVariantTitle } from "./use-variant-title"
import { PURCHASE_ORDER_LINES_DETAIL } from "./purchase-row-detail-config"

const orderRowId = (row: PurchaseOrderSummary) => row.id

const queryKey = (query: PurchaseOrderQuery, limit: number) =>
  keys.purchaseOrderPages(JSON.stringify({ ...query, limit }))

const fetchPage = (
  query: PurchaseOrderQuery,
  offset: number,
  limit: number,
  signal?: AbortSignal
) => fetchPurchaseOrderPage({ ...query, offset, limit }, signal)

/** The empty words read the view's query; any search counts as one. */
const emptyWords = ({
  searched,
  view,
}: {
  searched: boolean
  view: DatabaseView
}) => purchaseOrderEmptyWords(purchaseOrderQueryOf(view, searched ? "…" : ""))

/** The saved receipt a Return starts from: the latest one. */
function latestReceiptDocument(order: PurchaseOrder): string {
  const latest = [...order.receipts].sort((first, second) =>
    second.posted_at.localeCompare(first.posted_at)
  )[0]
  return latest?.document_id ?? ""
}

function saveFailure(error: unknown) {
  if (
    error instanceof ApiRequestError &&
    error.message === "That supplier is not active. Choose an active supplier."
  ) {
    return {
      title: "Supplier is no longer active",
      recovery:
        "Your draft is still here. Go back, choose an active supplier, then review again.",
      kind: "supplier" as const,
    }
  }
  if (
    error instanceof ApiRequestError &&
    error.code === "conflict" &&
    error.message.includes("purchase order changed")
  ) {
    return {
      title: "Purchase order changed",
      recovery:
        "Your entries are still here. Reload the order, check your changes, then try again.",
      kind: "version" as const,
    }
  }
  return {
    title: "Not saved",
    recovery: undefined,
    kind: "other" as const,
  }
}

/**
 * `/purchase-orders`: the order register on the shared database page
 * (`DatabaseRegisterPage`, definition in `purchase-order-database.tsx`).
 * `order` opens an order's peek or in-place full page, `create` opens a new
 * order and `planning` shows Reorder planning (`reorder-planning-page.tsx`).
 * Creating, editing, receiving and returning stay task sheets over either
 * page.
 */
export function PurchaseOrdersWorkspace({
  search,
  onSearchChange,
  onSearchPush,
}: {
  search: PurchaseOrdersSearch
  onSearchChange: (patch: Partial<PurchaseOrdersSearch>) => void
  /** Opens an order's full page as a new history entry, so Back returns. */
  onSearchPush?: (patch: Partial<PurchaseOrdersSearch>) => void
}) {
  const createRequested = search.create === true
  const { user } = useAuth()
  const navigate = useNavigate()
  // The batched URL writer changes each render; effects read the latest.
  const searchChangeRef = useRef(onSearchChange)
  useEffect(() => {
    searchChangeRef.current = onSearchChange
  })
  // Reading orders and reorder planning follow the role; creating, editing,
  // confirming, cancelling, receiving and returning follow the per-person
  // purchase permission.
  const canWrite = user ? isBooksRole(user.role) : false
  const canRecord = can(user, "purchase_record")
  const canAddParty = can(user, "party_write")
  const canAddItem = can(user, "catalog_write")
  const queryClient = useQueryClient()
  const createKey = useIdempotencyKey("purchase-order")
  const createHandledRef = useRef(false)
  // Creating, editing and receiving open over the register or order page.
  const [task, setTask] = useState<"edit" | "receive" | null>(null)
  const [editing, setEditing] = useState<PurchaseOrder | null>(null)
  const [lastSavedOrder, setLastSavedOrder] = useState<PurchaseOrder | null>(
    null
  )
  const [selected, setSelected] = useState<PurchaseOrder | null>(null)
  // A supplier return started from an order: mounted on first open.
  const [supplierReturn, setSupplierReturn] = useState<{
    originId: string
    open: boolean
  } | null>(null)
  const [supplierId, setSupplierId] = useState("")
  const [quickSupplierOpen, setQuickSupplierOpen] = useState(false)
  const [newItemOpen, setNewItemOpen] = useState(false)
  const [receiptLabels, setReceiptLabels] = useState<{
    orderId: string
    counts: ReceivedCount[]
  } | null>(null)
  const [newItemKey, setNewItemKey] = useState(0)
  const [supplierReference, setSupplierReference] = useState("")
  const [memo, setMemo] = useState("")
  const [lines, setLines] = useState<DraftLine[]>([blankLine()])
  // Whose draft the order form holds: "new" for an unsaved order, or the id
  // of the order being edited. Closing keeps it; reopening the same task
  // continues it, and anything else starts fresh.
  const [draftOwner, setDraftOwner] = useState<string | null>(null)
  // The draft as it started, so closing asks only after a change.
  const [draftStart, setDraftStart] = useState("")
  // Field problems show once Save draft or Confirm order was pressed.
  const [orderSubmitted, setOrderSubmitted] = useState(false)
  // A reorder suggestion waiting on "Discard unsaved changes?" because the
  // order form still holds changes that were not saved.
  const [pendingPlan, setPendingPlan] = useState<ReorderSuggestion | null>(null)

  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: canWrite,
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: canWrite,
  })
  const itemTitle = useVariantTitle(canWrite)
  const reorderPlanning = useQuery({
    queryKey: keys.reorderPlanning,
    queryFn: fetchReorderPlanning,
    enabled: canWrite,
  })
  const unitProfiles = useQuery({
    queryKey: keys.catalogUnitProfiles,
    queryFn: fetchVariantUnitProfiles,
    enabled: canWrite,
  })

  const builtIn = useMemo(() => purchaseOrderColumns(), [])
  // The shop's own properties follow the built-in columns; whoever records
  // purchases sets their values.
  const custom = useCustomProperties({
    kind: "purchase_order",
    columns: builtIn,
    rowId: orderRowId,
    canWrite: canRecord,
    enabled: canWrite,
  })
  const columns = custom.columns
  // Each view's columns, with `serverFilter` on the shop's own columns
  // whose rules the server applies; kept per set of served columns.
  const viewColumns = useMemo(() => {
    const keep = keepFirstByKey<typeof columns>(servedColumnsKey)
    return (view: DatabaseView) => keep(serverRuleColumns(columns, view))
  }, [columns])
  // The status board's lanes and the shop's own select lanes each load
  // their own orders.
  const lanes = useMemo(
    () => ({
      ...customQueryLanes<PurchaseOrderSummary, PurchaseOrderQuery>(
        custom.groups
      ),
      status: (query: PurchaseOrderQuery, option: { value: string }) =>
        purchaseOrderLaneQueryOf(query, option.value),
    }),
    [custom.groups]
  )
  const filters = useMemo(
    () =>
      purchaseOrderFilters(
        purchaseOrderSupplierOptions(parties.data ?? [], [])
      ),
    [parties.data]
  )
  const groups = useMemo(
    () => [...purchaseOrderGroups(), ...custom.groups],
    [custom.groups]
  )

  const suppliers = (parties.data ?? []).filter(
    (party) => party.is_supplier && party.is_active
  )
  const activeVariants = (variants.data ?? []).filter(
    (variant) => variant.is_active
  )
  const variantById = useMemo(
    () => new Map(activeVariants.map((variant) => [variant.id, variant])),
    [activeVariants]
  )
  const profileByVariantId = useMemo(
    () =>
      new Map(
        (unitProfiles.data ?? []).map((profile) => [
          profile.variant_id,
          profile,
        ])
      ),
    [unitProfiles.data]
  )
  const draftValid = Boolean(
    supplierId &&
    lines.length > 0 &&
    lines.every((line) => {
      const variant = variantById.get(line.variant_id)
      const money = parseStaffMoney(line.unit_cost)
      const serializedWhole =
        variant?.tracking_mode !== "serialized" ||
        /^\d+(?:\.0{1,4})?$/.test(line.quantity.trim())
      return (
        variant &&
        quantityPositive(line.quantity) &&
        money &&
        Number(money) > 0 &&
        serializedWhole
      )
    }) &&
    new Set(lines.map((line) => line.variant_id)).size === lines.length
  )
  const supplierProblem =
    orderSubmitted && !supplierId ? "Choose a supplier." : undefined
  const lineProblems = new Map<string, string>()
  if (orderSubmitted) {
    const counts = new Map<string, number>()
    for (const line of lines)
      counts.set(line.variant_id, (counts.get(line.variant_id) ?? 0) + 1)
    for (const line of lines) {
      const problem = orderLineProblem(
        line,
        variantById.get(line.variant_id),
        (counts.get(line.variant_id) ?? 0) > 1
      )
      if (problem) lineProblems.set(line.local_id, problem)
    }
  }
  const draftTotal = lines.reduce((total, line) => {
    const amount = lineAmount(line)
    return amount ? addMoney(total, amount) : total
  }, "0.00")

  const saveMutation = useMutation({
    mutationFn: async ({ confirm }: { confirm: boolean }) => {
      const capture = sessionRuntime.capture()
      await Promise.all(
        lines
          .filter((line) => line.pack_version_id)
          .map((line) =>
            validateCatalogConversion({
              pack_version_id: line.pack_version_id!,
              quantity: line.quantity,
            })
          )
      )
      capture.assertCurrent()
      const bodyLines = lines.map(({ local_id: _localId, ...line }) => line)
      const saved = editing
        ? await updatePurchaseOrder(editing.id, {
            expected_version: editing.version,
            supplier_id: supplierId,
            supplier_reference: supplierReference,
            memo,
            lines: bodyLines,
          })
        : await createPurchaseOrder({
            idempotency_key: createKey.key,
            supplier_id: supplierId,
            supplier_reference: supplierReference,
            memo,
            lines: bodyLines,
          })
      capture.assertCurrent()
      if (!confirm) return saved
      setLastSavedOrder(saved)
      return confirmPurchaseOrder(saved.id, saved.version)
    },
    onSuccess: async (order, { confirm }) => {
      if (confirm) toast.success("Order confirmed.")
      if (!editing) createKey.rotate()
      await queryClient.invalidateQueries({ queryKey: keys.purchaseOrders })
      await queryClient.invalidateQueries({ queryKey: keys.reorderPlanning })
      queryClient.setQueryData(keys.purchaseOrder(order.id), order)
      setSelected(order)
      setEditing(null)
      setLastSavedOrder(null)
      setDraftOwner(null)
      setTask(null)
      onSearchChange({
        order: order.id,
        planning: undefined,
        rule: undefined,
      })
    },
    onError: async (error) => {
      if (saveFailure(error).kind === "supplier") {
        await queryClient.invalidateQueries({ queryKey: keys.parties })
      }
    },
  })
  const cancelMutation = useMutation({
    mutationFn: (order: PurchaseOrder) =>
      cancelPurchaseOrder(order.id, order.version),
    onSuccess: async (order) => {
      await queryClient.invalidateQueries({ queryKey: keys.purchaseOrders })
      await queryClient.invalidateQueries({ queryKey: keys.reorderPlanning })
      queryClient.setQueryData(keys.purchaseOrder(order.id), order)
      setSelected(order)
    },
  })

  const resetSaveMutation = saveMutation.reset
  // Puts a draft in the order form; it is unsaved only once it changes.
  const loadDraft = useCallback(
    (owner: string, draft: OrderDraft, order: PurchaseOrder | null = null) => {
      setEditing(order)
      setLastSavedOrder(null)
      setSupplierId(draft.supplierId)
      setSupplierReference(draft.supplierReference)
      setMemo(draft.memo)
      setLines(draft.lines)
      setDraftStart(orderDraftSignature(draft))
      setDraftOwner(owner)
      setOrderSubmitted(false)
      resetSaveMutation()
    },
    [resetSaveMutation]
  )
  const startNewOrderDraft = useCallback(
    () =>
      loadDraft("new", {
        supplierId: "",
        supplierReference: "",
        memo: "",
        lines: [blankLine()],
      }),
    [loadDraft]
  )

  useEffect(() => {
    if (!createRequested) {
      createHandledRef.current = false
      return
    }
    if (!canRecord || createHandledRef.current) return
    let active = true
    queueMicrotask(() => {
      if (!active || createHandledRef.current) return
      createHandledRef.current = true
      // A closed new order continues where it was left.
      if (draftOwner !== "new") startNewOrderDraft()
      setTask("edit")
      searchChangeRef.current({ create: undefined })
    })
    return () => {
      active = false
    }
  }, [canRecord, createRequested, draftOwner, startNewOrderDraft])

  const beginNew = () => {
    // A closed new order continues where it was left.
    if (draftOwner !== "new") startNewOrderDraft()
    setTask("edit")
  }
  const beginEdit = (order: PurchaseOrder) => {
    // Reopening the same order version continues its unsaved edits.
    if (draftOwner === order.id && editing?.version === order.version) {
      setTask("edit")
      return
    }
    const draft = {
      supplierId: order.supplier_id,
      supplierReference: order.supplier_reference,
      memo: order.memo,
      lines: order.lines.map((line) => ({
        local_id: line.id,
        id: line.id,
        variant_id: line.variant_id,
        quantity: line.pack_version_id
          ? (line.transaction_quantity ?? line.quantity)
          : line.quantity,
        unit_cost: line.pack_version_id
          ? (line.transaction_unit_cost ?? line.unit_cost)
          : line.unit_cost,
        ...(line.pack_version_id
          ? { pack_version_id: line.pack_version_id }
          : {}),
      })),
    }
    loadDraft(order.id, draft, order)
    setTask("edit")
  }
  const draftDirty =
    draftOwner !== null &&
    orderDraftSignature({ supplierId, supplierReference, memo, lines }) !==
      draftStart
  const loadPlannedDraft = (suggestion: ReorderSuggestion) => {
    loadDraft("new", {
      supplierId: suggestion.preferred_supplier_eligible
        ? (suggestion.preferred_supplier_id ?? "")
        : "",
      supplierReference: "",
      memo: `Reorder plan · ${suggestion.sku}`,
      lines: [
        {
          local_id: crypto.randomUUID(),
          variant_id: suggestion.variant_id,
          quantity:
            suggestion.suggested_transaction_quantity ??
            suggestion.suggested_quantity,
          unit_cost: "",
          ...(suggestion.active_pack_version_id &&
          suggestion.suggested_transaction_quantity
            ? { pack_version_id: suggestion.active_pack_version_id }
            : {}),
        },
      ],
    })
    setTask("edit")
  }
  // Plan order replaces the order form's draft, so unsaved changes there
  // (a new order or an edit) ask first, as closing the form does.
  const beginPlannedDraft = (suggestion: ReorderSuggestion) => {
    if (draftDirty) {
      setPendingPlan(suggestion)
      return
    }
    loadPlannedDraft(suggestion)
  }
  const saveOrder = (confirm: boolean) => {
    setOrderSubmitted(true)
    if (!draftValid || saveMutation.isPending) return
    saveMutation.mutate({ confirm })
  }
  const refreshEditingVersion = async () => {
    const orderToRefresh = editing ?? lastSavedOrder
    if (!orderToRefresh) return
    const latest = await fetchPurchaseOrder(orderToRefresh.id)
    setEditing(latest)
    queryClient.setQueryData(keys.purchaseOrder(latest.id), latest)
  }
  const currentSaveFailure = saveMutation.error
    ? saveFailure(saveMutation.error)
    : null

  const receivedLabels =
    search.order && receiptLabels?.orderId === search.order ? (
      <ReceivedLabels
        entries={receiptLabels.counts.flatMap(({ variantId, count }) => {
          const variant = variantById.get(variantId)
          return variant ? [{ variant, count }] : []
        })}
      />
    ) : null

  const page = search.planning ? (
    <ReorderPlanningPage
      search={search}
      onSearchChange={onSearchChange}
      onSearchPush={onSearchPush}
      canRead={canWrite}
      planning={reorderPlanning}
      variants={activeVariants}
      itemTitle={itemTitle}
      suppliers={suppliers}
      onPlan={canRecord ? beginPlannedDraft : undefined}
      onShowOrders={() =>
        onSearchChange({ planning: undefined, rule: undefined, q: undefined })
      }
    />
  ) : (
    <DatabaseRegisterPage
      definition={{
        title: "Purchase orders",
        icon: Task01Icon,
        moreLabel: "More purchase order actions",
        noun: ["purchase order", "purchase orders"],
        label: () => PURCHASE_ORDER_DOWNLOAD_NAME,
        views: {
          storageKey: PURCHASE_ORDER_VIEWS_STORAGE_KEY,
          defaults: DEFAULT_PURCHASE_ORDER_VIEWS,
          firstGroup: "status",
        },
        columns,
        byView: (view) => ({ columns: viewColumns(view) }),
        addProperty: custom.addNew,
        filters,
        groups,
        rowId: orderRowId,
        detail: PURCHASE_ORDER_LINES_DETAIL,
        rowLabel: purchaseOrderRowLabel,
        face: purchaseOrderFace,
        rowMuted: purchaseOrderMuted,
        // A Status rule the query cannot say still holds on the server's rows.
        rowInView: (row, view) => passesServerRules(row, view, columns),
        // Orders keep the server's order.
        reorderable: false,
        search: {
          label: "Search purchase orders",
          placeholder: "Find order, supplier or reference",
        },
        source: {
          kind: "paged",
          queryOf: (view, settled) =>
            purchaseOrderQueryOf(view, settled, viewColumns(view)),
          queryKey,
          fetchPage,
          lanes,
        },
        empty: {
          icon: Task01Icon,
          words: emptyWords,
          // A supplier makes a miss ("No matching orders"), so Clear filters
          // drops it with the search and keeps the view's Status choice.
          keepFilters: (view): Record<string, string[]> =>
            view.filters.status ? { status: view.filters.status } : {},
        },
        loadError: {
          title: "Purchase orders could not be loaded",
          recovery: "Check the connection and try again.",
        },
      }}
      // `create` is handled above: a new order is a task sheet.
      url={{
        search: { ...search, create: undefined },
        onChange: onSearchChange,
        onPush: onSearchPush,
      }}
      access={{ allowed: canWrite, action: "view purchase orders" }}
      legacy={[
        {
          // Older links kept status, supplier, sort and page in the URL; a
          // view keeps them in this browser now.
          when: (current) =>
            Boolean(
              current.status || current.supplier || current.sort || current.page
            ),
          view: (view, current) =>
            view.id === purchaseOrderLegacyRequest(current)?.view,
          filters: (current) =>
            purchaseOrderLegacyRequest(current)?.filters ?? {},
          drop: {
            status: undefined,
            supplier: undefined,
            sort: undefined,
            page: undefined,
          },
        },
      ]}
      record={{
        key: "order",
        layoutStorageKey: PURCHASE_ORDER_LAYOUT_STORAGE_KEY,
        fullPage: "in-place",
        render: (slot) => (
          <PurchaseOrderSheet
            orderId={slot.id}
            row={slot.row}
            onClose={slot.onClose}
            onEdit={canRecord ? beginEdit : undefined}
            onReceive={
              canRecord
                ? (order) => {
                    setSelected(order)
                    setTask("receive")
                  }
                : undefined
            }
            onReturn={
              canRecord
                ? (order) =>
                    setSupplierReturn({
                      originId: latestReceiptDocument(order),
                      open: true,
                    })
                : undefined
            }
            onCancel={
              canRecord ? (order) => cancelMutation.mutate(order) : undefined
            }
            cancelPending={cancelMutation.isPending}
            cancelError={
              cancelMutation.variables?.id === slot.id
                ? cancelMutation.error
                : null
            }
            labels={receivedLabels}
            sheetLayout={slot.sheetLayout}
            presentation={slot.presentation}
            onBack={slot.onBack}
            ids={slot.ids}
            onSwitch={slot.onSwitch}
          />
        ),
      }}
      newRecord={{
        allowed: canRecord,
        label: "New purchase order",
        start: beginNew,
        inLanes: false,
        saved: "Order confirmed.",
      }}
      moreActions={[
        {
          label: "Reorder planning",
          icon: ChartLineData01Icon,
          onSelect: () =>
            onSearchChange({ planning: true, q: undefined, order: undefined }),
        },
      ]}
    />
  )

  return (
    <>
      {page}

      <DiscardChangesDialog
        open={pendingPlan !== null}
        onKeepEditing={() => {
          // Back to the order that holds the changes.
          setPendingPlan(null)
          setTask("edit")
        }}
        onDiscard={() => {
          const suggestion = pendingPlan
          setPendingPlan(null)
          if (suggestion) loadPlannedDraft(suggestion)
        }}
        description={
          editing
            ? `${editing.order_number} has changes that were not saved. Planning this order clears them.`
            : "The new purchase order has changes that were not saved. Planning this order clears them."
        }
      />

      {selected ? (
        <PurchaseOrderReceiptSheet
          key={`${selected.id}-${selected.version}`}
          open={task === "receive"}
          order={selected}
          onOpenChange={(open) => {
            if (!open) setTask(null)
          }}
          onPosted={(order, received) => {
            queryClient.setQueryData(keys.purchaseOrder(order.id), order)
            setReceiptLabels({ orderId: order.id, counts: received })
            setSelected(order)
            setEditing(null)
            setTask(null)
            onSearchChange({ order: order.id })
          }}
        />
      ) : null}

      {supplierReturn ? (
        <SupplierReturnSheet
          key={supplierReturn.originId}
          open={supplierReturn.open}
          onOpenChange={(open) =>
            setSupplierReturn((current) =>
              current ? { ...current, open } : current
            )
          }
          initialOriginalId={supplierReturn.originId}
          onViewReturn={(id) => {
            // A fresh return starts from an empty draft next time.
            setSupplierReturn(null)
            void navigate({ to: "/purchases", search: { bill: id } })
          }}
        />
      ) : null}

      <RecordAddSheet
        icon={Task01Icon}
        open={task === "edit"}
        onOpenChange={(open) => {
          if (!open) setTask(null)
        }}
        title={editing ? `Edit ${editing.order_number}` : "New purchase order"}
        description="Saving or confirming an order does not add stock."
        pending={saveMutation.isPending}
        dirty={draftDirty}
        // The next New or Edit starts from the saved order again.
        onDiscard={() => setDraftOwner(null)}
        form={{
          noValidate: true,
          onSubmit: (event) => {
            event.preventDefault()
            // A quick-add sheet's own form submits through this one in React.
            if (event.target !== event.currentTarget) return
            saveOrder(true)
          },
        }}
        footer={
          <RecordAddFooter
            summary={
              <>
                Total <MoneyText value={draftTotal} />
              </>
            }
          >
            <Button
              type="button"
              variant="outline"
              onClick={() => saveOrder(false)}
              disabled={saveMutation.isPending}
            >
              Save draft
            </Button>
            <Button type="submit" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : null}
              Confirm order
            </Button>
          </RecordAddFooter>
        }
      >
        {/* Nested here so the quick-add sheets layer over this task. */}
        <PartyCreateSheet
          open={quickSupplierOpen}
          onOpenChange={setQuickSupplierOpen}
          origin="purchase"
          kind="supplier"
          existingParties={parties.data ?? []}
          onSelected={setSupplierId}
        />
        {/* Mounted on first use; each New item starts a fresh sheet. */}
        {newItemKey > 0 ? (
          <AddItemSheet
            key={newItemKey}
            purpose="purchase"
            canSetCost={user?.role === "owner"}
            open={newItemOpen}
            onOpenChange={setNewItemOpen}
            onSaved={({ variant }) =>
              // Fill the first empty line, or add one for the new item.
              setLines((current) => {
                const empty = current.find((line) => !line.variant_id)
                return empty
                  ? current.map((line) =>
                      line.local_id === empty.local_id
                        ? {
                            ...line,
                            variant_id: variant.id,
                            pack_version_id: undefined,
                          }
                        : line
                    )
                  : [...current, { ...blankLine(), variant_id: variant.id }]
              })
            }
          />
        ) : null}
        <RecordSections>
          {parties.error || variants.error ? (
            <ErrorAlert
              error={parties.error ?? variants.error}
              title="Could not load order choices"
              onRetry={() => {
                void parties.refetch()
                void variants.refetch()
              }}
              isRetrying={parties.isFetching || variants.isFetching}
            />
          ) : null}
          <RecordFieldSection title="Order">
            <RecordFieldRow
              label="Supplier"
              htmlFor="order-supplier"
              invalid={Boolean(supplierProblem)}
            >
              <div className="flex min-w-0 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <AppSelect
                    id="order-supplier"
                    value={supplierId}
                    onChange={setSupplierId}
                    placeholder="Select supplier"
                    options={suppliers.map((party) => ({
                      value: party.id,
                      label: party.display_name,
                    }))}
                    disabled={parties.isPending || parties.isError}
                    aria-invalid={supplierProblem ? true : undefined}
                    aria-describedby={
                      supplierProblem ? "order-supplier-error" : undefined
                    }
                  />
                </div>
                {canAddParty ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setQuickSupplierOpen(true)}
                  >
                    Add supplier
                  </Button>
                ) : null}
              </div>
              {supplierProblem ? (
                <FieldError id="order-supplier-error">
                  {supplierProblem}
                </FieldError>
              ) : null}
            </RecordFieldRow>
            <RecordFieldRow
              label="Supplier reference"
              htmlFor="order-supplier-reference"
            >
              <Input
                id="order-supplier-reference"
                value={supplierReference}
                maxLength={200}
                autoComplete="off"
                onChange={(event) => setSupplierReference(event.target.value)}
                placeholder="Supplier quote or order reference"
              />
            </RecordFieldRow>
            <RecordFieldRow label="Notes" htmlFor="order-memo">
              <Textarea
                id="order-memo"
                value={memo}
                maxLength={2000}
                onChange={(event) => setMemo(event.target.value)}
                placeholder="Internal purchasing note"
              />
            </RecordFieldRow>
          </RecordFieldSection>
          <RecordFieldSection title="Items">
            <div className="flex min-w-0 flex-col gap-3">
              <PurchaseOrderLinesTable
                lines={lines}
                variants={activeVariants}
                itemTitle={itemTitle}
                variantById={variantById}
                profileByVariantId={profileByVariantId}
                problems={lineProblems}
                itemsDisabled={variants.isPending || variants.isError}
                onChange={(localId, patch) =>
                  setLines((current) =>
                    current.map((item) =>
                      item.local_id === localId ? { ...item, ...patch } : item
                    )
                  )
                }
                onAdd={() => setLines((current) => [...current, blankLine()])}
                onRemove={(localId) =>
                  setLines((current) =>
                    current.filter((item) => item.local_id !== localId)
                  )
                }
                onMove={(localId, to) =>
                  setLines((current) =>
                    moveLine(current, (item) => item.local_id, localId, to)
                  )
                }
              />
              <div className="flex flex-wrap gap-2">
                {canAddItem ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setNewItemKey((value) => value + 1)
                      setNewItemOpen(true)
                    }}
                  >
                    New item
                  </Button>
                ) : null}
              </div>
            </div>
          </RecordFieldSection>
          {saveMutation.error && currentSaveFailure ? (
            <ErrorAlert
              error={saveMutation.error}
              title={currentSaveFailure.title}
              recovery={currentSaveFailure.recovery}
              onRetry={
                currentSaveFailure.kind === "version"
                  ? () => void refreshEditingVersion()
                  : undefined
              }
              retryLabel="Reload order"
            />
          ) : null}
        </RecordSections>
      </RecordAddSheet>
    </>
  )
}
