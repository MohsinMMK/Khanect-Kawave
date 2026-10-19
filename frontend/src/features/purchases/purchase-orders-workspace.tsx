import { sessionRuntime } from "@/lib/session-runtime"
import { RecordPanel } from "@/components/ui/record-panel"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import { useInPlaceRecordPage } from "@/components/record-page-model"
import { useSheetLayout } from "@/components/record-sheet-model"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import {
  Add01Icon,
  ArrowLeft02Icon,
  ChartDecreaseIcon,
  Note01Icon,
  Package01Icon,
  Settings02Icon,
  Store01Icon,
  Tag01Icon,
  Target01Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
import { MoneyText } from "@/components/money-text"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { RecordsTable } from "@/components/records-table"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { FieldDescription, FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import {
  cancelPurchaseOrder,
  confirmPurchaseOrder,
  createPurchaseOrder,
  deleteReorderPolicy,
  fetchParties,
  fetchPurchaseOrder,
  fetchPurchaseOrderPage,
  fetchReorderPlanning,
  fetchVariantUnitProfiles,
  validateCatalogConversion,
  fetchVariants,
  upsertReorderPolicy,
  updatePurchaseOrder,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { PartyCreateSheet } from "@/features/parties/party-create-sheet"
import { AddItemSheet } from "@/features/catalog/add-item-flow"
import { ReceivedLabels } from "@/features/catalog/received-labels"
import { ApiRequestError } from "@/lib/http"
import { useIdempotencyKey } from "@/lib/idempotency"
import {
  addMoney,
  displayQuantity,
  parseStaffMoney,
  quantityPositive,
} from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { REGISTER_PAGE_SIZE, useRegisterPages } from "@/lib/register-state"
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import type {
  PurchaseOrder,
  Party,
  ReorderSuggestion,
  Variant,
} from "@/lib/types"
import { PurchaseOrderRegister } from "./purchase-order-browser"
import {
  blankLine,
  lineAmount,
  orderDraftSignature,
  orderLineProblem,
  type DraftLine,
  type OrderDraft,
  type ReceivedCount,
} from "./purchase-order-draft"
import { PurchaseOrderReceiptSheet } from "./purchase-order-receipt-sheet"
import { PurchaseOrderLinesTable } from "./purchase-order-lines"
import { useVariantTitle, variantOptionLabel } from "./use-variant-title"
import {
  DEFAULT_ORDER_SORT,
  type PurchaseOrdersSearch,
} from "./purchase-order-search"
import {
  PURCHASE_ORDER_LAYOUT_STORAGE_KEY,
  PurchaseOrderSheet,
} from "./purchase-order-sheet"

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
 * `/purchase-orders`: the order register with its search, filter, sort and
 * open order kept in the URL. A row opens the order sheet; creating,
 * editing and receiving stay task sheets over the register.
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
  const orderLayout = useSheetLayout(PURCHASE_ORDER_LAYOUT_STORAGE_KEY, {
    onPhones: true,
  })
  const orderPage = useInPlaceRecordPage(search.order)
  // With Full page chosen, the open order replaces the register.
  const pageOpen = orderLayout.fullPage && Boolean(search.order)
  const openOrder = (id: string) => {
    if (orderLayout.fullPage && onSearchPush) {
      orderPage.opened(id)
      onSearchPush({ order: id })
    } else onSearchChange({ order: id })
  }
  const closeOrder = () => onSearchChange({ order: undefined })
  // The batched URL writer changes each render; effects read the latest.
  const searchChangeRef = useRef(onSearchChange)
  useEffect(() => {
    searchChangeRef.current = onSearchChange
  })
  // Reading orders and reorder planning follow the role; creating, editing,
  // confirming, cancelling and receiving orders follow the per-person
  // purchase permission.
  const canWrite = user ? isBooksRole(user.role) : false
  const canRecord = can(user, "purchase_record")
  const canAddParty = can(user, "party_write")
  const canAddItem = can(user, "catalog_write")
  const queryClient = useQueryClient()
  const createKey = useIdempotencyKey("purchase-order")
  const createHandledRef = useRef(false)
  const [mode, setMode] = useState<"list" | "planning">("list")
  // Creating, editing and receiving open over the register or order sheet.
  const [task, setTask] = useState<"edit" | "receive" | null>(null)
  const [editing, setEditing] = useState<PurchaseOrder | null>(null)
  const [lastSavedOrder, setLastSavedOrder] = useState<PurchaseOrder | null>(
    null
  )
  const [selected, setSelected] = useState<PurchaseOrder | null>(null)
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

  // The server filters, searches, sorts and counts the register; Load more
  // fetches the next 50 orders.
  const orderFilter = {
    status: search.status,
    supplier_id: search.supplier,
    search: search.q?.trim() || undefined,
    sort: search.sort ?? DEFAULT_ORDER_SORT,
  }
  const {
    pages: orders,
    rows: orderRows,
    total: orderTotal,
  } = useRegisterPages({
    queryKey: keys.purchaseOrderPages(JSON.stringify(orderFilter)),
    enabled: canWrite,
    keepRows: false,
    fetchPage: (offset, signal) =>
      fetchPurchaseOrderPage(
        { ...orderFilter, offset, limit: REGISTER_PAGE_SIZE },
        signal
      ),
  })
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
      onSearchChange({ order: order.id })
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

  if (!canWrite) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <WorkspaceToolbar title="Purchase orders" titleIcon={Task01Icon} />
        <Empty kind="read-only">
          <EmptyHeader>
            <EmptyTitle>Purchase orders are restricted</EmptyTitle>
            <EmptyDescription>
              An owner or accountant can view or manage orders from suppliers.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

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
  const beginPlannedDraft = (suggestion: ReorderSuggestion) => {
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

  const shownRow = search.order
    ? orderRows.find((order) => order.id === search.order)
    : undefined
  const receivedLabels =
    search.order && receiptLabels?.orderId === search.order ? (
      <ReceivedLabels
        entries={receiptLabels.counts.flatMap(({ variantId, count }) => {
          const variant = variantById.get(variantId)
          return variant ? [{ variant, count }] : []
        })}
      />
    ) : null

  const orderSheet = (
    <PurchaseOrderSheet
      orderId={search.order}
      row={shownRow}
      onClose={closeOrder}
      onEdit={canRecord ? beginEdit : undefined}
      onReceive={
        canRecord
          ? (order) => {
              setSelected(order)
              setTask("receive")
            }
          : undefined
      }
      onCancel={canRecord ? (order) => cancelMutation.mutate(order) : undefined}
      cancelPending={cancelMutation.isPending}
      cancelError={
        cancelMutation.variables?.id === search.order
          ? cancelMutation.error
          : null
      }
      labels={receivedLabels}
      sheetLayout={orderLayout}
      presentation={pageOpen ? "page" : "drawer"}
      onBack={() => orderPage.back(closeOrder)}
    />
  )

  return (
    <>
      {pageOpen ? orderSheet : null}
      <div hidden={pageOpen} className="flex min-w-0 flex-col gap-6">
        {mode === "list" ? (
          <PurchaseOrderRegister
            orders={orderRows}
            total={orderTotal}
            parties={parties.data ?? []}
            search={search}
            onSearchChange={onSearchChange}
            onOpenOrder={openOrder}
            onNew={canRecord ? beginNew : undefined}
            onPlanning={() => setMode("planning")}
            pending={orders.isPending}
            error={orders.isFetchNextPageError ? null : orders.error}
            onRetry={() => void orders.refetch()}
            retrying={orders.isFetching}
            hasMore={Boolean(orders.hasNextPage)}
            onLoadMore={() => void orders.fetchNextPage()}
            loadingMore={orders.isFetchingNextPage}
            loadMoreError={orders.isFetchNextPageError}
          />
        ) : (
          <>
            <WorkspaceToolbar
              title="Reorder planning"
              titleIcon={Task01Icon}
              description="Set stock thresholds and turn suggestions into draft supplier orders."
              leading={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Back to orders"
                  onClick={() => setMode("list")}
                >
                  <HugeiconsIcon
                    icon={ArrowLeft02Icon}
                    aria-hidden="true"
                    className="rtl:rotate-180"
                  />
                </Button>
              }
            />
            <ReorderPlanning
              suggestions={reorderPlanning.data ?? []}
              variants={activeVariants}
              itemTitle={itemTitle}
              suppliers={suppliers}
              isPending={reorderPlanning.isPending}
              error={reorderPlanning.error}
              onRetry={() => reorderPlanning.refetch()}
              isRetrying={reorderPlanning.isFetching}
              onPlan={canRecord ? beginPlannedDraft : undefined}
            />
          </>
        )}

        {pageOpen ? null : orderSheet}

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

        <RecordAddSheet
          icon={Task01Icon}
          open={task === "edit"}
          onOpenChange={(open) => {
            if (!open) setTask(null)
          }}
          title={
            editing ? `Edit ${editing.order_number}` : "New purchase order"
          }
          description="Saving or confirming an order does not add stock."
          pending={saveMutation.isPending}
          dirty={
            orderDraftSignature({
              supplierId,
              supplierReference,
              memo,
              lines,
            }) !== draftStart
          }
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
                icon={Store01Icon}
                label="Supplier"
                htmlFor="order-supplier"
                labelWidth="wide"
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
                icon={Tag01Icon}
                label="Supplier reference"
                htmlFor="order-supplier-reference"
                labelWidth="wide"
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
              <RecordFieldRow
                icon={Note01Icon}
                label="Notes"
                htmlFor="order-memo"
                labelWidth="wide"
              >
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
                  onRemove={(localId) =>
                    setLines((current) =>
                      current.filter((item) => item.local_id !== localId)
                    )
                  }
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      setLines((current) => [...current, blankLine()])
                    }
                  >
                    <HugeiconsIcon
                      icon={Add01Icon}
                      data-icon="inline-start"
                      aria-hidden="true"
                    />
                    Add line
                  </Button>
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
      </div>
    </>
  )
}

function ReorderPlanning({
  suggestions,
  variants,
  itemTitle,
  suppliers,
  isPending,
  error,
  onRetry,
  isRetrying,
  onPlan,
}: {
  suggestions: ReorderSuggestion[]
  variants: Variant[]
  /** A variant's name with its product. */
  itemTitle: (variant: Variant) => string
  suppliers: Party[]
  isPending: boolean
  error: Error | null
  onRetry: () => unknown
  isRetrying: boolean
  /** Absent when the person may not record purchases. */
  onPlan?: (suggestion: ReorderSuggestion) => void
}) {
  const queryClient = useQueryClient()
  const [variantId, setVariantId] = useState("")
  const [reorderPoint, setReorderPoint] = useState("")
  const [targetQuantity, setTargetQuantity] = useState("")
  const [preferredSupplierId, setPreferredSupplierId] = useState("")
  const [configuring, setConfiguring] = useState(false)
  const quantityVariants = variants.filter(
    (variant) => variant.tracking_mode === "quantity" && variant.base_unit_id
  )
  const quantityPattern = /^\d+(?:\.\d{1,4})?$/
  const formValid = Boolean(
    variantId &&
    quantityPattern.test(reorderPoint.trim()) &&
    quantityPattern.test(targetQuantity.trim()) &&
    Number(targetQuantity) >= Number(reorderPoint)
  )

  const resetForm = () => {
    setVariantId("")
    setReorderPoint("")
    setTargetQuantity("")
    setPreferredSupplierId("")
    setConfiguring(false)
  }
  const editPolicy = (suggestion: ReorderSuggestion) => {
    setVariantId(suggestion.variant_id)
    setReorderPoint(suggestion.reorder_point)
    setTargetQuantity(suggestion.target_quantity)
    setPreferredSupplierId(
      suggestion.preferred_supplier_eligible
        ? (suggestion.preferred_supplier_id ?? "")
        : ""
    )
    setConfiguring(true)
  }
  const savePolicy = useMutation({
    mutationFn: () =>
      upsertReorderPolicy(variantId, {
        reorder_point: reorderPoint,
        target_quantity: targetQuantity,
        preferred_supplier_id: preferredSupplierId || null,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.reorderPlanning })
      resetForm()
    },
  })
  const removePolicy = useMutation({
    mutationFn: deleteReorderPolicy,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.reorderPlanning })
      resetForm()
    },
  })

  return (
    <section className="flex flex-col gap-6" aria-label="Reorder suggestions">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Suggestions use the stock you have now and confirmed orders still to
          arrive. Drafts, cancelled orders and devices with an IMEI or serial
          number are left out.
        </p>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            resetForm()
            setConfiguring(true)
          }}
        >
          <HugeiconsIcon icon={Settings02Icon} data-icon="inline-start" />
          Configure item
        </Button>
      </div>

      {configuring ? (
        <RecordPanel
          padding="default"
          className="flex flex-col"
          spacing="default"
        >
          <div>
            <h3 className="font-medium">Reorder rule</h3>
            <p className="text-sm text-muted-foreground">
              Limits are counted in units and can have up to four decimals. A
              plan uses a pack only when its exact size is known.
            </p>
          </div>
          {savePolicy.error || removePolicy.error ? (
            <ErrorAlert
              error={savePolicy.error ?? removePolicy.error}
              title="Could not save reorder rule"
              recovery="Review the threshold and active supplier, then try again."
            />
          ) : null}
          <div className="@container text-sm">
            <RecordFieldRow
              icon={Package01Icon}
              label="Accessory"
              htmlFor="reorder-variant"
              labelWidth="wide"
            >
              <AppSelect
                id="reorder-variant"
                value={variantId}
                onChange={setVariantId}
                placeholder="Select accessory"
                options={quantityVariants.map((variant) => ({
                  value: variant.id,
                  label: variantOptionLabel(itemTitle(variant), variant),
                }))}
                disabled={
                  savePolicy.isPending ||
                  Boolean(
                    suggestions.find((item) => item.variant_id === variantId)
                  )
                }
              />
            </RecordFieldRow>
            <RecordFieldRow
              icon={ChartDecreaseIcon}
              label="Reorder point"
              htmlFor="reorder-point"
              labelWidth="wide"
            >
              <Input
                id="reorder-point"
                inputMode="decimal"
                value={reorderPoint}
                onChange={(event) => setReorderPoint(event.target.value)}
                placeholder="0.0000"
              />
            </RecordFieldRow>
            <RecordFieldRow
              icon={Target01Icon}
              label="Target quantity"
              htmlFor="reorder-target"
              labelWidth="wide"
            >
              <Input
                id="reorder-target"
                inputMode="decimal"
                value={targetQuantity}
                onChange={(event) => setTargetQuantity(event.target.value)}
                placeholder="0.0000"
              />
              <FieldDescription>
                Must be at least the reorder point.
              </FieldDescription>
            </RecordFieldRow>
            <RecordFieldRow
              icon={Store01Icon}
              label="Preferred supplier"
              htmlFor="reorder-supplier"
              labelWidth="wide"
            >
              <AppSelect
                id="reorder-supplier"
                value={preferredSupplierId}
                onChange={setPreferredSupplierId}
                placeholder="No preferred supplier"
                options={[
                  { value: "", label: "No preferred supplier" },
                  ...suppliers.map((supplier) => ({
                    value: supplier.id,
                    label: supplier.display_name,
                  })),
                ]}
              />
              <FieldDescription>
                Optional. Cost is never copied into a draft.
              </FieldDescription>
            </RecordFieldRow>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {suggestions.some((item) => item.variant_id === variantId) ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => removePolicy.mutate(variantId)}
                disabled={removePolicy.isPending}
              >
                Remove rule
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={resetForm}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => savePolicy.mutate()}
              disabled={!formValid || savePolicy.isPending}
            >
              Save rule
            </Button>
          </div>
        </RecordPanel>
      ) : null}

      <QueryGate
        isPending={isPending}
        error={error}
        onRetry={onRetry}
        isRetrying={isRetrying}
        errorTitle="Could not load reorder planning"
      >
        {suggestions.length === 0 ? (
          <Empty kind="nothing-yet" className="min-h-64">
            <EmptyHeader>
              <EmptyTitle>No reorder rules yet</EmptyTitle>
              <EmptyDescription>
                Set up an accessory to see when it needs reordering.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <RecordPanel scroll="horizontal" className="hidden md:block">
              <RecordsTable
                rows={suggestions.map((item) => ({
                  ...item,
                  id: item.variant_id,
                }))}
                caption="Reorder rules"
                emptyTitle="No reorder rules yet"
                emptyDescription="Set up an accessory to see when it needs reordering."
                columns={[
                  {
                    id: "item",
                    header: "Item",
                    width: "identity",
                    cell: (item) => (
                      <div>
                        <p className="font-medium">
                          {item.product_name} · {item.variant_name}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {item.sku} · {item.base_unit_symbol}
                        </p>
                        {!item.item_eligible ? (
                          <p className="text-xs font-medium text-destructive">
                            {item.item_unavailable_reason ??
                              "Item is unavailable"}
                          </p>
                        ) : null}
                      </div>
                    ),
                  },
                  {
                    id: "on-hand",
                    header: "On hand",
                    numeric: true,
                    cell: (item) => item.on_hand,
                  },
                  {
                    id: "outstanding",
                    header: "On order",
                    numeric: true,
                    cell: (item) => item.outstanding_quantity,
                  },
                  {
                    id: "position",
                    header: "Position",
                    numeric: true,
                    cell: (item) => item.inventory_position,
                  },
                  {
                    id: "threshold",
                    header: "Point / target",
                    numeric: true,
                    cell: (item) =>
                      `${displayQuantity(item.reorder_point)} / ${displayQuantity(item.target_quantity)}`,
                  },
                  {
                    id: "suggested",
                    header: "Suggested",
                    numeric: true,
                    cell: (item) => (
                      <span
                        className={
                          item.needs_reorder
                            ? "font-medium text-foreground"
                            : "text-muted-foreground"
                        }
                      >
                        {displayQuantity(item.suggested_quantity)}
                        {item.suggested_transaction_quantity &&
                        item.active_pack_symbol
                          ? ` · ${displayQuantity(item.suggested_transaction_quantity)} ${item.active_pack_symbol}`
                          : ""}
                      </span>
                    ),
                  },
                ]}
                rowActions={(item) => (
                  <div className="flex justify-end gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => editPolicy(item)}
                    >
                      Configure
                    </Button>
                    {onPlan && item.needs_reorder && item.item_eligible ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => onPlan(item)}
                      >
                        Plan order
                      </Button>
                    ) : null}
                  </div>
                )}
              />
            </RecordPanel>
            <div className="flex flex-col gap-3 md:hidden">
              {suggestions.map((item) => (
                <RecordPanel
                  key={item.variant_id}
                  render={<article />}
                  padding="default"
                  spacing="compact"
                  className="flex flex-col"
                >
                  <div>
                    <p className="font-medium">
                      {item.product_name} · {item.variant_name}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {item.sku} · {item.base_unit_symbol}
                    </p>
                    {!item.item_eligible ? (
                      <p className="mt-1 text-xs font-medium text-destructive">
                        {item.item_unavailable_reason ?? "Item is unavailable"}
                      </p>
                    ) : null}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm tabular-nums">
                    <div>
                      <dt className="text-muted-foreground">On hand</dt>
                      <dd>{item.on_hand}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">On order</dt>
                      <dd>{displayQuantity(item.outstanding_quantity)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Point / target</dt>
                      <dd>
                        {displayQuantity(item.reorder_point)} /{" "}
                        {displayQuantity(item.target_quantity)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Suggested</dt>
                      <dd className="font-medium">
                        {displayQuantity(item.suggested_quantity)}
                        {item.suggested_transaction_quantity &&
                        item.active_pack_symbol
                          ? ` · ${displayQuantity(item.suggested_transaction_quantity)} ${item.active_pack_symbol}`
                          : ""}
                      </dd>
                    </div>
                  </dl>
                  <p className="text-xs text-muted-foreground">
                    {item.preferred_supplier_name
                      ? `${item.preferred_supplier_name}${item.preferred_supplier_eligible ? "" : " · unavailable"}`
                      : "No preferred supplier"}
                  </p>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => editPolicy(item)}
                    >
                      Configure
                    </Button>
                    {onPlan && item.needs_reorder && item.item_eligible ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => onPlan(item)}
                      >
                        Plan order
                      </Button>
                    ) : null}
                  </div>
                </RecordPanel>
              ))}
            </div>
            {suggestions.some(
              (item) =>
                item.preferred_supplier_id && !item.preferred_supplier_eligible
            ) ? (
              <p className="text-sm text-muted-foreground">
                Inactive suppliers, and customers who are not suppliers, stay
                visible but are not chosen automatically in new drafts.
              </p>
            ) : null}
          </>
        )}
      </QueryGate>
    </section>
  )
}
