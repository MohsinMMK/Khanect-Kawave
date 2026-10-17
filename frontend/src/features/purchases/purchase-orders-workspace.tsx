import { sessionRuntime } from "@/lib/session-runtime"
import { RecordPanel } from "@/components/ui/record-panel"
import { SectionTitle } from "@/components/workspace-heading"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { blockRetainedPosting } from "@/components/command-palette/retained-posting-guard"
import { FormSheet } from "@/components/form-sheet"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { Link, useNavigate } from "@tanstack/react-router"
import {
  Add01Icon,
  Delete02Icon,
  Settings02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import { AppSelect } from "@/components/app-select"
import { DeviceIdentifierInput } from "@/components/device-identifier-input"
import { MoneyText } from "@/components/money-text"
import { WorkspaceToolbar } from "@/components/workspace-toolbar"
import { PeriodField } from "@/components/period-field"
import { PostingReview } from "@/components/posting-review"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { RecordsTable } from "@/components/records-table"
import { SettlementFields } from "@/components/settlement-fields"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  cancelPurchaseOrder,
  confirmPurchaseOrder,
  createPurchaseOrder,
  deleteReorderPolicy,
  fetchParties,
  fetchPurchaseOrder,
  fetchPurchaseOrders,
  fetchReorderPlanning,
  fetchVariantUnitProfiles,
  validateCatalogConversion,
  fetchVariants,
  receivePurchaseOrder,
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
  allocateRemainingReceiptValue,
  displayQuantity,
  multiplyMoneyByQuantity,
  isQuantityString,
  isWholeQuantity,
  parseStaffMoney,
  quantityGreater,
  quantityPositive,
  subMoney,
} from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import type {
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseOrderLineWrite,
  Party,
  ReorderSuggestion,
  Variant,
} from "@/lib/types"
import { PurchaseOrderBrowser } from "./purchase-order-browser"
import {
  ORDER_STATUS_OPTIONS,
  type StatusFilter,
} from "./purchase-order-status"
import { PurchaseWorkflowHeader } from "./purchase-workflow-header"

type DraftLine = PurchaseOrderLineWrite & { local_id: string }
/** Labels to offer after a receipt: one per device, or per unit entered. */
type ReceivedCount = { variantId: string; count: number }
type ReceiptDeviceDraft = {
  local_id: string
  condition: "new" | "used" | "refurbished"
  identifier: string
  second_imei: string
  manufacturer_scope: string
}

function blankLine(): DraftLine {
  return {
    local_id: crypto.randomUUID(),
    variant_id: "",
    quantity: "1",
    unit_cost: "",
  }
}

function orderStatus(status: PurchaseOrder["status"]) {
  return status === "draft"
    ? "Draft"
    : status === "confirmed"
      ? "Confirmed"
      : "Cancelled"
}

function receiptStatus(status: PurchaseOrder["receipt_status"]) {
  return status === "not_received"
    ? "Not received"
    : status === "partially_received"
      ? "Partially received"
      : "Fully received"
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
    title: "Could not save purchase order",
    recovery: undefined,
    kind: "other" as const,
  }
}

function lineAmount(line: DraftLine) {
  const money = parseStaffMoney(line.unit_cost)
  if (!money || !quantityPositive(line.quantity)) return null
  try {
    return multiplyMoneyByQuantity(money, line.quantity)
  } catch {
    return null
  }
}

export function PurchaseOrdersWorkspace({
  createRequested = false,
}: {
  createRequested?: boolean
}) {
  const { user } = useAuth()
  const navigate = useNavigate()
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
  const [orderSearch, setOrderSearch] = useState("")
  const [orderStatus, setOrderStatus] = useState<StatusFilter>("all")
  const [orderSort, setOrderSort] = useState("updated")
  const [mode, setMode] = useState<"list" | "planning" | "detail">("list")
  // Creating, editing and receiving open over the list or order detail.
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
  const [receiptGuard, setReceiptGuard] = useState<ReceiptGuard>({
    dirty: false,
    pending: false,
  })

  const orders = useQuery({
    queryKey: keys.purchaseOrders,
    queryFn: fetchPurchaseOrders,
    enabled: canWrite,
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
    onSuccess: async (order) => {
      if (!editing) createKey.rotate()
      await queryClient.invalidateQueries({ queryKey: keys.purchaseOrders })
      await queryClient.invalidateQueries({ queryKey: keys.reorderPlanning })
      queryClient.setQueryData(keys.purchaseOrder(order.id), order)
      setSelected(order)
      setEditing(null)
      setLastSavedOrder(null)
      setDraftOwner(null)
      setMode("detail")
      setTask(null)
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
      setSelected(order)
    },
  })

  const resetSaveMutation = saveMutation.reset
  const startNewOrderDraft = useCallback(() => {
    setEditing(null)
    setLastSavedOrder(null)
    setSupplierId("")
    setSupplierReference("")
    setMemo("")
    setLines([blankLine()])
    setDraftOwner("new")
    resetSaveMutation()
  }, [resetSaveMutation])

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
      void navigate({
        to: "/purchase-orders",
        search: { create: undefined },
        replace: true,
      })
    })
    return () => {
      active = false
    }
  }, [canRecord, createRequested, draftOwner, navigate, startNewOrderDraft])

  if (!canWrite) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <WorkspaceToolbar title="Purchase orders" />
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
    setEditing(order)
    setLastSavedOrder(null)
    setSupplierId(order.supplier_id)
    setSupplierReference(order.supplier_reference)
    setMemo(order.memo)
    setLines(
      order.lines.map((line) => ({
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
      }))
    )
    setDraftOwner(order.id)
    saveMutation.reset()
    setTask("edit")
  }
  const beginPlannedDraft = (suggestion: ReorderSuggestion) => {
    setEditing(null)
    setLastSavedOrder(null)
    setSupplierId(
      suggestion.preferred_supplier_eligible
        ? (suggestion.preferred_supplier_id ?? "")
        : ""
    )
    setSupplierReference("")
    setMemo(`Reorder plan · ${suggestion.sku}`)
    setDraftOwner("new")
    setLines([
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
    ])
    saveMutation.reset()
    setTask("edit")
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

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {mode === "list" ? (
        <WorkspaceToolbar
          title="Purchase orders"
          search={{
            label: "Search purchase orders",
            placeholder: "Search orders or suppliers",
            shortPlaceholder: "Search",
            value: orderSearch,
            onValueChange: setOrderSearch,
          }}
          filters={{
            appliedCount: orderStatus !== "all" ? 1 : 0,
            onClear: () => setOrderStatus("all"),
            children: (
              <Field>
                <FieldLabel htmlFor="purchase-order-status">
                  Filter by status
                </FieldLabel>
                <AppSelect
                  id="purchase-order-status"
                  value={orderStatus}
                  onChange={(value) => setOrderStatus(value as StatusFilter)}
                  placeholder="All statuses"
                  options={ORDER_STATUS_OPTIONS}
                />
              </Field>
            ),
          }}
          chips={
            orderStatus !== "all"
              ? [
                  {
                    key: "status",
                    kind: "Status",
                    label:
                      ORDER_STATUS_OPTIONS.find(
                        (option) => option.value === orderStatus
                      )?.label ?? orderStatus,
                    clearLabel: "Clear status filter",
                    onClear: () => setOrderStatus("all"),
                  },
                ]
              : []
          }
          moreLabel="More purchase order actions"
          moreActions={[
            {
              label: "Reorder planning",
              onSelect: () => setMode("planning"),
            },
            {
              label: "Sort newest first",
              disabled: orderSort === "updated",
              onSelect: () => setOrderSort("updated"),
            },
            {
              label: "Sort oldest first",
              disabled: orderSort === "oldest",
              onSelect: () => setOrderSort("oldest"),
            },
          ]}
          primaryAction={
            canRecord
              ? {
                  label: "New purchase order",
                  shortLabel: "New",
                  onClick: beginNew,
                }
              : null
          }
        />
      ) : (
        <PurchaseWorkflowHeader
          title={
            mode === "planning"
              ? "Reorder planning"
              : selected
                ? `Order ${selected.order_number}`
                : "Order details"
          }
          description={
            mode === "planning"
              ? "Set stock thresholds and turn suggestions into draft supplier orders."
              : "Review the order, quantities still to receive, and saved receipts."
          }
          backLabel="Back to orders"
          onBack={() => setMode("list")}
        />
      )}
      {mode === "list" ? (
        <RecordPanel
          render={<p />}
          variant="muted"
          padding="row"
          tone="soft"
          className="hidden md:block"
        >
          Confirming an order does not change stock. Receiving adds the stock
          and creates a linked purchase.{" "}
          <Link
            to="/purchases"
            className="font-medium text-primary underline underline-offset-4"
          >
            View purchases
          </Link>
        </RecordPanel>
      ) : null}

      {mode === "list" ? (
        <QueryGate
          isPending={orders.isPending}
          error={orders.error}
          onRetry={() => orders.refetch()}
          isRetrying={orders.isFetching}
          errorTitle="Could not load purchase orders"
        >
          <PurchaseOrderBrowser
            orders={orders.data ?? []}
            search={orderSearch}
            onSearchChange={setOrderSearch}
            status={orderStatus}
            onStatusChange={setOrderStatus}
            sort={orderSort}
            onOpen={(order) => {
              setSelected(order)
              setMode("detail")
            }}
            onReceive={
              canRecord
                ? (order) => {
                    setSelected(order)
                    setMode("detail")
                    setTask("receive")
                  }
                : undefined
            }
          />
        </QueryGate>
      ) : null}

      {mode === "planning" ? (
        <ReorderPlanning
          suggestions={reorderPlanning.data ?? []}
          variants={activeVariants}
          suppliers={suppliers}
          isPending={reorderPlanning.isPending}
          error={reorderPlanning.error}
          onRetry={() => reorderPlanning.refetch()}
          isRetrying={reorderPlanning.isFetching}
          onPlan={canRecord ? beginPlannedDraft : undefined}
        />
      ) : null}

      {mode === "detail" && selected ? (
        <OrderDetail
          order={selected}
          pending={cancelMutation.isPending}
          error={cancelMutation.error}
          onEdit={canRecord ? () => beginEdit(selected) : undefined}
          onCancel={
            canRecord ? () => cancelMutation.mutate(selected) : undefined
          }
          onReceive={canRecord ? () => setTask("receive") : undefined}
        />
      ) : null}
      {mode === "detail" &&
      selected &&
      receiptLabels?.orderId === selected.id ? (
        <ReceivedLabels
          entries={receiptLabels.counts.flatMap(({ variantId, count }) => {
            const variant = variantById.get(variantId)
            return variant ? [{ variant, count }] : []
          })}
        />
      ) : null}

      <FormSheet
        open={task === "receive" && Boolean(selected)}
        onOpenChange={(open) => {
          if (!open && !blockRetainedPosting()) setTask(null)
        }}
        dirty={receiptGuard.dirty}
        pending={receiptGuard.pending}
        title={`Receive ${selected?.order_number ?? "order"}`}
        description="Record the quantities physically received against this order."
        size="xl"
        mobileClosePlacement="header"
        footer={null}
      >
        {selected ? (
          <div className="flex flex-col gap-6">
            <PurchaseOrderNote>
              Saving this receipt adds the stock and creates a linked purchase.
            </PurchaseOrderNote>
            <ReceiptFlow
              key={`${selected.id}-${selected.version}`}
              order={selected}
              onGuardChange={setReceiptGuard}
              onPosted={(order, received) => {
                setReceiptLabels({ orderId: order.id, counts: received })
                setSelected(order)
                setEditing(null)
                setMode("detail")
                setTask(null)
              }}
            />
          </div>
        ) : null}
      </FormSheet>

      <FormSheet
        open={task === "edit"}
        onOpenChange={(open) => {
          if (!open) setTask(null)
        }}
        title={editing ? `Edit ${editing.order_number}` : "New purchase order"}
        description="Choose a supplier and quantities, then save a draft or confirm the order."
        size="xl"
        pending={saveMutation.isPending}
        mobileClosePlacement="header"
        footer={null}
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
        <div className="flex flex-col gap-6">
          <PurchaseOrderNote>
            An order is a plan. Saving or confirming it does not add stock or
            money owed.
          </PurchaseOrderNote>
          <StepFlow
            key={editing?.id ?? createKey.key}
            pending={saveMutation.isPending}
            steps={[
              {
                title: "Supplier and order lines",
                description:
                  "Choose an active supplier and the quantities to order. IMEI or serial numbers are entered when you receive.",
                valid: draftValid,
                hint: "Choose a supplier and add unique items with positive quantities and costs.",
              },
              {
                title: "Review purchase order",
                description:
                  "Confirm the order or save it as a draft. Neither adds stock.",
              },
            ]}
          >
            <StepPanel step={0}>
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
              <Field className="max-w-xl">
                <FieldLabel htmlFor="order-supplier">Supplier</FieldLabel>
                <div className="flex items-center gap-2">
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
              </Field>
              <div className="flex flex-col gap-3">
                {lines.map((line, index) => {
                  const variant = variantById.get(line.variant_id)
                  return (
                    <RecordPanel
                      key={line.local_id}
                      padding="default"
                      className="grid @2xl/form-sheet:grid-cols-[minmax(0,2fr)_minmax(8rem,1fr)_minmax(8rem,1fr)_auto]"
                      spacing="compact"
                    >
                      <Field>
                        <FieldLabel htmlFor={`order-variant-${line.local_id}`}>
                          Item {index + 1}
                        </FieldLabel>
                        <AppSelect
                          id={`order-variant-${line.local_id}`}
                          value={line.variant_id}
                          onChange={(value) =>
                            setLines((current) =>
                              current.map((item) =>
                                item.local_id === line.local_id
                                  ? {
                                      ...item,
                                      variant_id: value,
                                      pack_version_id: undefined,
                                    }
                                  : item
                              )
                            )
                          }
                          placeholder="Select item"
                          options={activeVariants.map((item) => ({
                            value: item.id,
                            label: `${item.sku} · ${item.name}`,
                          }))}
                          disabled={variants.isPending || variants.isError}
                        />
                        {variant?.tracking_mode === "serialized" ? (
                          <FieldDescription>
                            Order whole devices. IMEI or serial numbers are
                            entered when received.
                          </FieldDescription>
                        ) : variant ? (
                          <FieldDescription>
                            Up to four decimals
                            {variant.base_unit_symbol
                              ? ` · ${variant.base_unit_symbol}`
                              : ""}
                            .
                          </FieldDescription>
                        ) : null}
                      </Field>
                      {variant?.tracking_mode === "quantity" ? (
                        <Field>
                          <FieldLabel htmlFor={`order-unit-${line.local_id}`}>
                            Unit
                          </FieldLabel>
                          <AppSelect
                            id={`order-unit-${line.local_id}`}
                            value={line.pack_version_id ?? ""}
                            placeholder="Unit"
                            onChange={(pack_version_id) =>
                              setLines((current) =>
                                current.map((item) =>
                                  item.local_id === line.local_id
                                    ? {
                                        ...item,
                                        ...(pack_version_id
                                          ? { pack_version_id }
                                          : { pack_version_id: undefined }),
                                      }
                                    : item
                                )
                              )
                            }
                            options={[
                              {
                                value: "",
                                label: variant.base_unit_symbol
                                  ? `Unit (${variant.base_unit_symbol})`
                                  : "Unit",
                              },
                              ...(
                                profileByVariantId.get(variant.id)?.packs ?? []
                              )
                                .filter(
                                  (pack) =>
                                    pack.is_active ||
                                    pack.id === line.pack_version_id
                                )
                                .map((pack) => ({
                                  value: pack.id,
                                  label: `${pack.name} (${pack.symbol}) · ${pack.stock_numerator}/${pack.stock_denominator}`,
                                })),
                            ]}
                          />
                        </Field>
                      ) : null}
                      <Field>
                        <FieldLabel htmlFor={`order-qty-${line.local_id}`}>
                          Quantity
                          {line.pack_version_id
                            ? ` (${
                                profileByVariantId
                                  .get(variant?.id ?? "")
                                  ?.packs.find(
                                    (pack) => pack.id === line.pack_version_id
                                  )?.symbol ?? "pack"
                              })`
                            : ""}
                        </FieldLabel>
                        <Input
                          id={`order-qty-${line.local_id}`}
                          inputMode="decimal"
                          value={line.quantity}
                          onChange={(event) =>
                            setLines((current) =>
                              current.map((item) =>
                                item.local_id === line.local_id
                                  ? { ...item, quantity: event.target.value }
                                  : item
                              )
                            )
                          }
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor={`order-cost-${line.local_id}`}>
                          Unit cost
                        </FieldLabel>
                        <Input
                          id={`order-cost-${line.local_id}`}
                          inputMode="decimal"
                          value={line.unit_cost}
                          onChange={(event) =>
                            setLines((current) =>
                              current.map((item) =>
                                item.local_id === line.local_id
                                  ? { ...item, unit_cost: event.target.value }
                                  : item
                              )
                            )
                          }
                          placeholder="0.00"
                        />
                      </Field>
                      {lines.length > 1 ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove item ${index + 1}`}
                          onClick={() =>
                            setLines((current) =>
                              current.filter(
                                (item) => item.local_id !== line.local_id
                              )
                            )
                          }
                        >
                          <HugeiconsIcon icon={Delete02Icon} />
                        </Button>
                      ) : null}
                    </RecordPanel>
                  )
                })}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      setLines((current) => [...current, blankLine()])
                    }
                  >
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
                      <HugeiconsIcon
                        icon={Add01Icon}
                        data-icon="inline-start"
                        aria-hidden="true"
                      />
                      New item
                    </Button>
                  ) : null}
                </div>
              </div>
              <RecordPanel
                key={editing?.id ?? "new"}
                render={<details open={Boolean(supplierReference || memo)} />}
                padding="row"
                className="max-w-xl"
              >
                <summary className="cursor-pointer text-sm font-medium">
                  Reference and notes (optional)
                </summary>
                <div className="mt-4 flex flex-col gap-4">
                  <Field>
                    <FieldLabel htmlFor="order-supplier-reference">
                      Supplier reference
                    </FieldLabel>
                    <Input
                      id="order-supplier-reference"
                      value={supplierReference}
                      maxLength={200}
                      onChange={(event) =>
                        setSupplierReference(event.target.value)
                      }
                      placeholder="Supplier quote or order reference"
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="order-memo">Memo</FieldLabel>
                    <Textarea
                      id="order-memo"
                      value={memo}
                      maxLength={2000}
                      onChange={(event) => setMemo(event.target.value)}
                      placeholder="Internal purchasing note"
                    />
                  </Field>
                </div>
              </RecordPanel>
            </StepPanel>
            <StepPanel step={1}>
              <OrderReview
                supplier={
                  suppliers.find((party) => party.id === supplierId)
                    ?.display_name ?? "Supplier"
                }
                supplierReference={supplierReference}
                memo={memo}
                lines={lines}
                variants={variantById}
                total={draftTotal}
              />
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
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => saveMutation.mutate({ confirm: false })}
                  disabled={!draftValid || saveMutation.isPending}
                >
                  Save draft
                </Button>
                <Button
                  type="button"
                  onClick={() => saveMutation.mutate({ confirm: true })}
                  disabled={!draftValid || saveMutation.isPending}
                >
                  Confirm order
                </Button>
              </div>
            </StepPanel>
          </StepFlow>
        </div>
      </FormSheet>
    </div>
  )
}

function PurchaseOrderNote({ children }: { children: ReactNode }) {
  return (
    <RecordPanel render={<p />} variant="muted" padding="row" tone="soft">
      {children}{" "}
      <Link
        to="/purchases"
        className="font-medium text-primary underline underline-offset-4"
      >
        View purchases
      </Link>
    </RecordPanel>
  )
}

function ReorderPlanning({
  suggestions,
  variants,
  suppliers,
  isPending,
  error,
  onRetry,
  isRetrying,
  onPlan,
}: {
  suggestions: ReorderSuggestion[]
  variants: Variant[]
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
          <FieldGroup
            density="compact"
            className="grid md:grid-cols-2 xl:grid-cols-4"
          >
            <Field className="md:col-span-2">
              <FieldLabel htmlFor="reorder-variant">Accessory</FieldLabel>
              <AppSelect
                id="reorder-variant"
                value={variantId}
                onChange={setVariantId}
                placeholder="Select accessory"
                options={quantityVariants.map((variant) => ({
                  value: variant.id,
                  label: `${variant.sku} · ${variant.name}`,
                }))}
                disabled={
                  savePolicy.isPending ||
                  Boolean(
                    suggestions.find((item) => item.variant_id === variantId)
                  )
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="reorder-point">Reorder point</FieldLabel>
              <Input
                id="reorder-point"
                inputMode="decimal"
                value={reorderPoint}
                onChange={(event) => setReorderPoint(event.target.value)}
                placeholder="0.0000"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="reorder-target">Target quantity</FieldLabel>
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
            </Field>
            <Field className="md:col-span-2">
              <FieldLabel htmlFor="reorder-supplier">
                Preferred supplier
              </FieldLabel>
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
            </Field>
          </FieldGroup>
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

function OrderReview({
  supplier,
  supplierReference,
  memo,
  lines,
  variants,
  total,
}: {
  supplier: string
  supplierReference: string
  memo: string
  lines: DraftLine[]
  variants: Map<string, { sku: string; name: string; tracking_mode: string }>
  total: string
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="border-y py-3">
        <p className="text-sm text-muted-foreground">Supplier</p>
        <p className="font-medium">{supplier}</p>
        {supplierReference ? (
          <p className="mt-1 text-sm text-muted-foreground">
            Supplier reference {supplierReference}
          </p>
        ) : null}
        {memo ? <p className="mt-2 text-sm">{memo}</p> : null}
      </div>
      <RecordPanel scroll="horizontal">
        <RecordsTable
          rows={lines.map((line) => ({ ...line, id: line.local_id }))}
          emptyTitle="No lines"
          emptyDescription="Return and add an item."
          columns={[
            {
              id: "item",
              header: "Item",
              width: "identity",
              cell: (line) => {
                const variant = variants.get(line.variant_id)
                return (
                  <div>
                    <p>{variant?.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {variant?.sku} · {variant?.tracking_mode}
                    </p>
                  </div>
                )
              },
            },
            {
              id: "qty",
              header: "Quantity",
              numeric: true,
              cell: (line) => line.quantity,
            },
            {
              id: "cost",
              header: "Unit cost",
              numeric: true,
              cell: (line) => (
                <MoneyText value={parseStaffMoney(line.unit_cost) ?? "0.00"} />
              ),
            },
            {
              id: "amount",
              header: "Amount",
              numeric: true,
              cell: (line) => <MoneyText value={lineAmount(line) ?? "0.00"} />,
            },
          ]}
        />
      </RecordPanel>
      <div className="flex justify-between border-y-2 py-3 font-medium">
        <span>Order total</span>
        <MoneyText value={total} />
      </div>
    </div>
  )
}

function OrderDetail({
  order,
  pending,
  error,
  onEdit,
  onCancel,
  onReceive,
}: {
  order: PurchaseOrder
  pending: boolean
  error: unknown
  /** Each action is absent when the person may not record purchases. */
  onEdit?: () => void
  onCancel?: () => void
  onReceive?: () => void
}) {
  const canReceive =
    order.status === "confirmed" && order.receipt_status !== "fully_received"
  const canCancel = order.status !== "cancelled" && order.receipts.length === 0
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <SectionTitle level={2}>{order.supplier_name}</SectionTitle>
            <Badge variant="outline">{orderStatus(order.status)}</Badge>
            {order.status === "confirmed" ? (
              <Badge variant="outline">
                {receiptStatus(order.receipt_status)}
              </Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">
            Version {order.version}
          </p>
          {order.supplier_reference ? (
            <p className="text-sm text-muted-foreground">
              Supplier reference {order.supplier_reference}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {onEdit && order.status === "draft" ? (
            <Button type="button" variant="outline" onClick={onEdit}>
              Edit draft
            </Button>
          ) : null}
          {onReceive && canReceive ? (
            <Button type="button" onClick={onReceive}>
              Receive items
            </Button>
          ) : null}
          {onCancel && canCancel ? (
            <Button
              type="button"
              variant="outline"
              onClick={onCancel}
              disabled={pending}
            >
              {order.status === "draft" ? "Discard draft" : "Cancel order"}
            </Button>
          ) : null}
        </div>
      </div>
      {error ? (
        <ErrorAlert
          error={error}
          title="Could not cancel purchase order"
          recovery="Reload the order before trying again if someone else changed it. Orders with saved receipts cannot be cancelled."
        />
      ) : null}
      {order.memo ? <p className="text-sm">{order.memo}</p> : null}
      <div className="flex flex-col gap-2 md:hidden" aria-label="Order lines">
        {order.lines.map((line) => (
          <RecordPanel key={line.id} padding="sm">
            <p className="font-medium">
              {line.product_name} · {line.variant_name}
            </p>
            <p className="text-xs text-muted-foreground">{line.sku}</p>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <div>
                <dt className="text-muted-foreground">Ordered</dt>
                <dd>{displayQuantity(line.quantity)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Received</dt>
                <dd>{displayQuantity(line.received_quantity)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Remaining</dt>
                <dd>{displayQuantity(line.remaining_quantity)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Unit cost</dt>
                <dd>
                  <MoneyText value={line.unit_cost} />
                </dd>
              </div>
            </dl>
          </RecordPanel>
        ))}
      </div>
      <RecordPanel scroll="horizontal" className="hidden md:block">
        <RecordsTable
          rows={order.lines}
          emptyTitle="No lines"
          emptyDescription="This order has no lines."
          columns={[
            {
              id: "item",
              header: "Item",
              width: "identity",
              cell: (line) => (
                <div>
                  <p>
                    {line.product_name} · {line.variant_name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {line.sku} · {line.tracking_mode}
                    {line.base_unit_symbol ? ` · ${line.base_unit_symbol}` : ""}
                  </p>
                </div>
              ),
            },
            {
              id: "ordered",
              header: "Ordered",
              numeric: true,
              cell: (line) => line.quantity,
            },
            {
              id: "received",
              header: "Received",
              numeric: true,
              cell: (line) => line.received_quantity,
            },
            {
              id: "remaining",
              header: "Remaining",
              numeric: true,
              cell: (line) => line.remaining_quantity,
            },
            {
              id: "cost",
              header: "Unit cost",
              numeric: true,
              cell: (line) => <MoneyText value={line.unit_cost} />,
            },
          ]}
        />
      </RecordPanel>
      <div className="flex justify-between border-y-2 py-3 font-medium">
        <span>Order total</span>
        <MoneyText value={order.total} />
      </div>
      {order.receipts.length > 0 ? (
        <section
          className="flex flex-col gap-2"
          aria-labelledby="posted-receipts-title"
        >
          <SectionTitle level={3} id="posted-receipts-title">
            Saved receipts
          </SectionTitle>
          <RecordPanel divided>
            {order.receipts.map((receipt) => (
              <div
                key={receipt.id}
                className="flex flex-wrap items-center justify-between gap-3 p-3"
              >
                <div>
                  <Link
                    to="/documents/$documentId"
                    params={{ documentId: receipt.document_id }}
                    className="font-medium underline underline-offset-4"
                  >
                    {receipt.document_number}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    Saved purchase · {receipt.posted_at.slice(0, 10)} · stock
                    details on the document
                  </p>
                </div>
                <MoneyText value={receipt.total} />
              </div>
            ))}
          </RecordPanel>
          <p className="text-sm text-muted-foreground">
            Returns to suppliers are separate documents and do not reopen the
            ordered quantity.
          </p>
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">
          No stock has been received for this order yet.
        </p>
      )}
    </section>
  )
}

function blankReceiptDevice(): ReceiptDeviceDraft {
  return {
    local_id: crypto.randomUUID(),
    condition: "new",
    identifier: "",
    second_imei: "",
    manufacturer_scope: "",
  }
}

function receiptDeviceCount(value: string): number {
  if (
    !quantityPositive(value) ||
    !isWholeQuantity(value) ||
    quantityGreater(value, "200")
  )
    return 0
  return Number(value)
}

type ReceiptGuard = { dirty: boolean; pending: boolean }

function ReceiptFlow({
  order,
  onPosted,
  onGuardChange,
}: {
  order: PurchaseOrder
  onPosted: (order: PurchaseOrder, received: ReceivedCount[]) => void
  /** Reports unsaved entries and an in-flight post so the sheet can guard closing. */
  onGuardChange?: (guard: ReceiptGuard) => void
}) {
  const queryClient = useQueryClient()
  const receiptKey = useIdempotencyKey("purchase-order-receipt")
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [lotCodes, setLotCodes] = useState<Record<string, string>>({})
  const [lotExpiries, setLotExpiries] = useState<Record<string, string>>({})
  const [devices, setDevices] = useState<Record<string, ReceiptDeviceDraft[]>>(
    {}
  )
  const [periodId, setPeriodId] = useState("")
  const [memo, setMemo] = useState("")
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)

  const quantityErrors: Record<string, string | null> = {}
  const activeDevices: Record<string, ReceiptDeviceDraft[]> = {}
  for (const line of order.lines) {
    const value = (quantities[line.id] ?? "").trim()
    let error: string | null = null
    if (value) {
      if (!isQuantityString(value) || value.startsWith("-"))
        error = "Enter a quantity of zero or more, with up to 4 decimals."
      else if (quantityGreater(value, line.remaining_quantity))
        error = `Cannot be more than the ${displayQuantity(line.remaining_quantity)} remaining.`
      else if (line.tracking_mode === "serialized") {
        if (!isWholeQuantity(value)) error = "Devices need a whole number."
        else if (quantityGreater(value, "200"))
          error = "Receive at most 200 devices at a time."
      }
    }
    quantityErrors[line.id] = error
    activeDevices[line.id] = (devices[line.id] ?? []).slice(
      0,
      error ? 0 : receiptDeviceCount(value)
    )
  }
  const selectedLines = order.lines.filter(
    (line) =>
      !quantityErrors[line.id] && quantityPositive(quantities[line.id] ?? "")
  )
  const quantitiesValid =
    selectedLines.length > 0 &&
    order.lines.every((line) => !quantityErrors[line.id]) &&
    selectedLines.every((line) => {
      if (line.tracking_mode !== "serialized") return true
      return (
        activeDevices[line.id].length ===
        receiptDeviceCount(quantities[line.id] ?? "")
      )
    })
  const receiptImeis = selectedLines.flatMap((line) =>
    line.tracking_mode === "serialized" &&
    (line.required_identifier_kind ?? "imei") === "imei"
      ? activeDevices[line.id].flatMap((device) =>
          [device.identifier.trim(), device.second_imei.trim()].filter(Boolean)
        )
      : []
  )
  const imeiError = receiptImeis.some((value) => !/^\d{8,16}$/.test(value))
    ? "IMEI must contain 8 to 16 digits. Check the scanned or pasted number."
    : new Set(receiptImeis).size !== receiptImeis.length
      ? "This IMEI is repeated in the receipt. Each physical device needs its own IMEI or serial number."
      : null
  const identifiersValid =
    quantitiesValid &&
    !imeiError &&
    selectedLines.every((line) => {
      if (line.tracking_mode !== "serialized") return true
      const kind = line.required_identifier_kind ?? "imei"
      return activeDevices[line.id].every(
        (device) =>
          device.identifier.trim().length > 0 &&
          (kind !== "serial" || device.manufacturer_scope.trim().length > 0)
      )
    })
  const receiptTotal = selectedLines.reduce((total, line) => {
    try {
      const quantity = quantities[line.id] ?? "0"
      const amount = line.pack_version_id
        ? allocateRemainingReceiptValue(
            subMoney(line.line_amount, line.received_line_amount ?? "0.00"),
            quantity,
            line.remaining_quantity
          )
        : multiplyMoneyByQuantity(line.unit_cost, quantity)
      return addMoney(total, amount)
    } catch {
      return total
    }
  }, "0.00")
  const settlementTotal = settlementsDraftTotal(settlement, true)
  // The cash session fills itself once cash is entered, so it never counts alone.
  const dirty =
    Object.values(quantities).some((value) => value.trim()) ||
    Object.values(lotCodes).some((value) => value.trim()) ||
    Object.values(lotExpiries).some((value) => value.trim()) ||
    Object.values(devices).some((lineDevices) =>
      lineDevices.some(
        (device) =>
          device.identifier.trim() ||
          device.second_imei.trim() ||
          device.manufacturer_scope.trim()
      )
    ) ||
    Boolean(periodId) ||
    Boolean(memo.trim()) ||
    Boolean(
      settlement.cash.trim() ||
      settlement.card.trim() ||
      settlement.terminal_reference.trim() ||
      settlement.bank.trim() ||
      settlement.on_account.trim()
    )
  const settlementValid =
    Boolean(periodId) &&
    hasValidSettlements(settlement, true) &&
    settlementTotal === receiptTotal

  const updateQuantity = (line: PurchaseOrderLine, value: string) => {
    setQuantities((current) => ({ ...current, [line.id]: value }))
    if (line.tracking_mode !== "serialized") return
    const count = receiptDeviceCount(value)
    setDevices((current) => {
      const existing = current[line.id] ?? []
      const next = [...existing]
      while (next.length < count && next.length < 200)
        next.push(blankReceiptDevice())
      return { ...current, [line.id]: next }
    })
  }
  const updateDevice = (
    lineId: string,
    deviceId: string,
    patch: Partial<ReceiptDeviceDraft>
  ) => {
    setDevices((current) => ({
      ...current,
      [lineId]: (current[lineId] ?? []).map((device) =>
        device.local_id === deviceId ? { ...device, ...patch } : device
      ),
    }))
  }

  const mutation = useMutation({
    mutationFn: () =>
      receivePurchaseOrder(order.id, {
        idempotency_key: receiptKey.key,
        expected_version: order.version,
        period_id: periodId,
        memo,
        lines: selectedLines.map((line) => ({
          order_line_id: line.id,
          quantity: quantities[line.id],
          supplier_lot_code: lotCodes[line.id]?.trim() || null,
          expiry_date: lotExpiries[line.id]?.trim() || null,
          devices:
            line.tracking_mode === "serialized"
              ? activeDevices[line.id].map((device) => {
                  const kind = line.required_identifier_kind ?? "imei"
                  return {
                    condition: device.condition,
                    identifiers: [
                      {
                        identifier_type: kind,
                        value: device.identifier.trim(),
                        manufacturer_scope:
                          kind === "serial"
                            ? device.manufacturer_scope.trim()
                            : null,
                      },
                      ...(kind === "imei" && device.second_imei.trim()
                        ? [
                            {
                              identifier_type: "imei",
                              value: device.second_imei.trim(),
                              manufacturer_scope: null,
                            },
                          ]
                        : []),
                    ],
                  }
                })
              : undefined,
        })),
        settlements: buildSettlements(settlement, true),
      }),
    onSuccess: async (result) => {
      receiptKey.rotate()
      queryClient.setQueryData(keys.purchaseOrder(order.id), result.order)
      queryClient.setQueryData(
        keys.document(result.document.id),
        result.document
      )
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.purchaseOrders }),
        queryClient.invalidateQueries({ queryKey: keys.reorderPlanning }),
        queryClient.invalidateQueries({ queryKey: keys.documents() }),
        queryClient.invalidateQueries({ queryKey: keys.reports.stock }),
      ])
      onPosted(
        result.order,
        selectedLines.map((line) => ({
          variantId: line.variant_id,
          count: Math.ceil(Number(quantities[line.id] ?? "0")),
        }))
      )
    },
  })

  const posting = mutation.isPending
  useEffect(() => {
    onGuardChange?.({ dirty, pending: posting })
  }, [dirty, posting, onGuardChange])
  useEffect(
    () => () => onGuardChange?.({ dirty: false, pending: false }),
    [onGuardChange]
  )

  return (
    <StepFlow
      pending={mutation.isPending}
      steps={[
        {
          title: "Received items",
          description:
            "Enter only the quantities you are receiving now. Costs were fixed when the order was confirmed.",
          valid: identifiersValid,
          hint: "Enter a quantity within what remains, and an IMEI or serial number for every device.",
        },
        {
          title: "Payment and accounting period",
          description:
            "Split the exact receipt total between payment and money still owed.",
          valid: settlementValid,
          hint: "Choose an open accounting period and make the payments equal the receipt total.",
        },
        {
          title: "Review receipt",
          description:
            "Saving updates stock, what you owe the supplier and the order progress together.",
        },
      ]}
    >
      <StepPanel step={0}>
        <div className="flex flex-col gap-4">
          {order.lines
            .filter((line) => Number(line.remaining_quantity) > 0)
            .map((line) => (
              <RecordPanel
                key={line.id}
                render={<section />}
                padding="default"
                spacing="compact"
                className="flex flex-col"
              >
                <div>
                  <p className="font-medium">
                    {line.product_name} · {line.variant_name}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {line.sku} · Remaining{" "}
                    {displayQuantity(line.remaining_quantity)}
                    {line.base_unit_symbol ? ` ${line.base_unit_symbol}` : ""}
                    {line.pack_symbol
                      ? ` · Ordered ${displayQuantity(line.transaction_quantity ?? "")} ${line.pack_symbol} at`
                      : " · Confirmed cost"}{" "}
                    <MoneyText value={line.unit_cost} />
                    {line.pack_symbol ? ` per ${line.pack_symbol}` : ""}
                  </p>
                </div>
                <Field
                  className="max-w-xs"
                  data-invalid={Boolean(quantityErrors[line.id])}
                >
                  <FieldLabel htmlFor={`receipt-quantity-${line.id}`}>
                    Receive now
                    {line.base_unit_symbol ? ` (${line.base_unit_symbol})` : ""}
                  </FieldLabel>
                  <Input
                    id={`receipt-quantity-${line.id}`}
                    aria-invalid={Boolean(quantityErrors[line.id])}
                    aria-describedby={`receipt-quantity-help-${line.id}${quantityErrors[line.id] ? ` receipt-quantity-error-${line.id}` : ""}`}
                    inputMode="decimal"
                    value={quantities[line.id] ?? ""}
                    onChange={(event) =>
                      updateQuantity(line, event.target.value)
                    }
                    placeholder="0"
                  />
                  <FieldDescription id={`receipt-quantity-help-${line.id}`}>
                    Cannot be more than{" "}
                    {displayQuantity(line.remaining_quantity)}.{" "}
                    {line.pack_symbol
                      ? "For packs, the confirmed price is shared across the units received."
                      : ""}
                  </FieldDescription>
                  {quantityErrors[line.id] ? (
                    <FieldError id={`receipt-quantity-error-${line.id}`}>
                      {quantityErrors[line.id]}
                    </FieldError>
                  ) : null}
                </Field>
                {line.tracking_mode !== "serialized" ? (
                  <FieldGroup
                    density="compact"
                    layout="responsive-two-column"
                    className="max-w-xl"
                  >
                    <Field>
                      <FieldLabel htmlFor={`receipt-lot-${line.id}`}>
                        Supplier batch number (if the item tracks batches)
                      </FieldLabel>
                      <Input
                        id={`receipt-lot-${line.id}`}
                        value={lotCodes[line.id] ?? ""}
                        onChange={(event) =>
                          setLotCodes((current) => ({
                            ...current,
                            [line.id]: event.target.value,
                          }))
                        }
                        placeholder="Required for items with batch tracking"
                        autoComplete="off"
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`receipt-expiry-${line.id}`}>
                        Expiry YYYY-MM-DD (if expiry-tracked)
                      </FieldLabel>
                      <Input
                        id={`receipt-expiry-${line.id}`}
                        value={lotExpiries[line.id] ?? ""}
                        onChange={(event) =>
                          setLotExpiries((current) => ({
                            ...current,
                            [line.id]: event.target.value,
                          }))
                        }
                        placeholder="YYYY-MM-DD"
                        autoComplete="off"
                      />
                    </Field>
                  </FieldGroup>
                ) : null}
                {line.tracking_mode === "serialized" &&
                  activeDevices[line.id].map((device, index) => {
                    const kind = line.required_identifier_kind ?? "imei"
                    return (
                      <div key={device.local_id} className="border-t pt-3">
                        <FieldGroup
                          density="compact"
                          className="grid xl:grid-cols-3"
                        >
                          <Field>
                            <FieldLabel
                              htmlFor={`receipt-condition-${device.local_id}`}
                            >
                              Unit {index + 1} condition
                            </FieldLabel>
                            <AppSelect
                              id={`receipt-condition-${device.local_id}`}
                              value={device.condition}
                              onChange={(condition) =>
                                updateDevice(line.id, device.local_id, {
                                  condition:
                                    condition as ReceiptDeviceDraft["condition"],
                                })
                              }
                              placeholder="Select condition"
                              options={[
                                { value: "new", label: "New" },
                                { value: "used", label: "Used" },
                                { value: "refurbished", label: "Refurbished" },
                              ]}
                            />
                          </Field>
                          <Field>
                            <FieldLabel
                              htmlFor={`receipt-identifier-${device.local_id}`}
                            >
                              {kind === "serial" ? "Serial" : "IMEI"}
                            </FieldLabel>
                            <DeviceIdentifierInput
                              id={`receipt-identifier-${device.local_id}`}
                              label={kind === "serial" ? "Serial" : "IMEI"}
                              kind={kind === "serial" ? "serial" : "imei"}
                              value={device.identifier}
                              onChange={(identifier) =>
                                updateDevice(line.id, device.local_id, {
                                  identifier,
                                })
                              }
                            />
                          </Field>
                          {kind === "imei" ? (
                            <Field>
                              <FieldLabel
                                htmlFor={`receipt-imei2-${device.local_id}`}
                              >
                                IMEI 2
                              </FieldLabel>
                              <DeviceIdentifierInput
                                id={`receipt-imei2-${device.local_id}`}
                                label="IMEI 2"
                                kind="imei"
                                value={device.second_imei}
                                onChange={(second_imei) =>
                                  updateDevice(line.id, device.local_id, {
                                    second_imei,
                                  })
                                }
                              />
                              <FieldDescription>
                                Optional second IMEI on the same device.
                              </FieldDescription>
                            </Field>
                          ) : null}
                          {kind === "serial" ? (
                            <Field>
                              <FieldLabel
                                htmlFor={`receipt-scope-${device.local_id}`}
                              >
                                Manufacturer
                              </FieldLabel>
                              <Input
                                id={`receipt-scope-${device.local_id}`}
                                value={device.manufacturer_scope}
                                onChange={(event) =>
                                  updateDevice(line.id, device.local_id, {
                                    manufacturer_scope: event.target.value,
                                  })
                                }
                              />
                            </Field>
                          ) : null}
                        </FieldGroup>
                      </div>
                    )
                  })}
              </RecordPanel>
            ))}
          {imeiError ? (
            <p role="alert" className="text-sm text-destructive">
              {imeiError}
            </p>
          ) : null}
          <div className="flex justify-between border-y py-3 font-medium">
            <span>Receipt total</span>
            <MoneyText value={receiptTotal} />
          </div>
        </div>
      </StepPanel>
      <StepPanel step={1}>
        <div className="flex flex-col gap-6">
          <FieldGroup density="compact" layout="responsive-two-column">
            <PeriodField
              id="purchase-order-receipt-period"
              value={periodId}
              onChange={setPeriodId}
            />
            <Field>
              <FieldLabel htmlFor="purchase-order-receipt-memo">
                Receipt memo
              </FieldLabel>
              <Textarea
                id="purchase-order-receipt-memo"
                value={memo}
                maxLength={2000}
                onChange={(event) => setMemo(event.target.value)}
                placeholder="Optional receiving note"
              />
            </Field>
          </FieldGroup>
          <SettlementFields
            idPrefix="purchase-order-receipt"
            value={settlement}
            onChange={setSettlement}
            allowOnAccount
            showCashSession={Boolean(settlement.cash.trim())}
          />
          <div className="flex flex-wrap items-center justify-between gap-3 border-y py-3">
            <p className="text-sm">
              Paid or owed <MoneyText value={settlementTotal ?? "0.00"} /> of{" "}
              <MoneyText value={receiptTotal} />
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setSettlement({ ...EMPTY_SETTLEMENT, on_account: receiptTotal })
              }
            >
              Owe the supplier the full amount
            </Button>
          </div>
        </div>
      </StepPanel>
      <StepPanel step={2}>
        <div className="flex flex-col gap-4">
          <PostingReview
            items={[
              { label: "Supplier", value: order.supplier_name },
              ...(order.supplier_reference
                ? [
                    {
                      label: "Supplier reference",
                      value: order.supplier_reference,
                    },
                  ]
                : []),
              { label: "Order", value: order.order_number },
              { label: "Items received now", value: selectedLines.length },
              {
                label: "Purchase total",
                value: <MoneyText value={receiptTotal} />,
              },
              {
                label: "Payment",
                value: <MoneyText value={settlementTotal ?? "0.00"} />,
              },
              {
                label: "Pricing",
                value: "Prices fixed when the order was confirmed",
              },
            ]}
            warning={
              <p className="text-sm text-muted-foreground">
                This saves the purchase, adds the stock and, if on account,
                records what you owe the supplier — all together.
              </p>
            }
          />
          {mutation.error ? (
            <ErrorAlert
              error={mutation.error}
              title="Could not save receipt"
              recovery="Your entries are still here. Fix the problem shown, or reload the order if the remaining quantity changed."
            />
          ) : null}
          <div className="flex justify-end">
            <Button
              type="button"
              disabled={
                !identifiersValid || !settlementValid || mutation.isPending
              }
              onClick={() => mutation.mutate()}
            >
              Save receipt
            </Button>
          </div>
        </div>
      </StepPanel>
    </StepFlow>
  )
}
