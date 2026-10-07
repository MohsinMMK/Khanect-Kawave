import { QuoteRevisionPanel } from "./quote-revision-panel"
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table"
import { LoadMoreRecords } from "@/components/load-more-records"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { Link } from "@tanstack/react-router"

import { AppSelect } from "@/components/app-select"
import { MoneyText } from "@/components/money-text"
import { PeriodField } from "@/components/period-field"
import { ErrorAlert } from "@/components/query-state"
import { SettlementFields } from "@/components/settlement-fields"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Textarea } from "@/components/ui/textarea"
import {
  acceptSalesWork,
  cancelSalesWork,
  createSalesWork,
  fetchCatalogBaseUnits,
  fetchDevices,
  fetchParties,
  fetchSalesWorkPage,
  fetchSalesWorkItem,
  fetchServices,
  fetchVariantUnitProfiles,
  fetchVariants,
  fulfillSalesWork,
  issueSalesQuotation,
  updateSalesWork,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { QuickPartySheet } from "@/features/parties/quick-party-sheet"
import { useIdempotencyKey } from "@/lib/idempotency"
import {
  addMoney,
  allocateRemainingReceiptValue,
  multiplyMoneyByQuantity,
} from "@/lib/money"
import { keys } from "@/lib/query-keys"
import { isBooksRole } from "@/lib/roles"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import { SalesReservationsPanel } from "./sales-reservations-panel"
import {
  SalesPlanningBrowser,
  type PlanningView,
  type StageFilter,
} from "./sales-planning-browser"
import type {
  DeviceView,
  SalesWorkItem,
  SalesWorkSummary,
  SalesWorkPage,
  SalesWorkKind,
  SalesWorkLineWrite,
} from "@/lib/types"

type DraftLine = SalesWorkLineWrite & { local_id: string }

function blankLine(): DraftLine {
  return {
    local_id: crypto.randomUUID(),
    kind: "accessory",
    variant_id: "",
    quantity: "1",
    unit_price: "",
  }
}

function kindLabel(kind: SalesWorkKind) {
  return kind === "held_cart"
    ? "Held cart"
    : kind === "quotation"
      ? "Quotation"
      : "Sales order"
}

function statusLabel(status: SalesWorkItem["status"]) {
  return status
    .replaceAll("_", " ")
    .replace(/^./, (value) => value.toUpperCase())
}

function deviceLabel(device: DeviceView, variantNames: Map<string, string>) {
  const identifier = device.identifiers[0]?.value ?? device.id.slice(0, 8)
  return `${variantNames.get(device.variant_id) ?? "Device"} · ${identifier}`
}

function PlanningHeader({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action: ReactNode
}) {
  return (
    <CenteredWorkspaceHeader
      title={title}
      description={description}
      leading={<SidebarTrigger className="relative z-10 size-11 shrink-0" />}
      trailing={<div className="relative z-10 ms-auto shrink-0">{action}</div>}
    />
  )
}

export function SalesPlanningWorkspace() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const createKey = useIdempotencyKey("sales-work")
  const fulfillmentKey = useIdempotencyKey("sales-work-fulfillment")
  const canAccept = user ? isBooksRole(user.role) : false
  const [view, setView] = useState<"list" | "draft" | "detail">("list")
  const [planningView, setPlanningView] = useState<PlanningView>("table")
  const [planningSearch, setPlanningSearch] = useState("")
  const [settledSearch, setSettledSearch] = useState("")
  const [planningKindFilter, setPlanningKindFilter] = useState<
    SalesWorkKind | "all"
  >("all")
  const [planningStageFilter, setPlanningStageFilter] =
    useState<StageFilter>("all")
  const [revisionAvailability, setRevisionAvailability] = useState<{
    id: string
    availability: "frozen" | "legacy" | "unknown"
  } | null>(null)
  const [selected, setSelected] = useState<SalesWorkItem | null>(null)
  const [editing, setEditing] = useState<SalesWorkItem | null>(null)
  const [kind, setKind] = useState<SalesWorkKind>("held_cart")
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
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  const services = useQuery({ queryKey: keys.services, queryFn: fetchServices })
  const unitProfiles = useQuery({
    queryKey: keys.catalogUnitProfiles,
    queryFn: fetchVariantUnitProfiles,
  })
  const baseUnits = useQuery({
    queryKey: keys.catalogBaseUnits,
    queryFn: fetchCatalogBaseUnits,
    enabled: view === "draft",
  })
  const devices = useQuery({
    queryKey: keys.devices("available"),
    queryFn: () => fetchDevices({ status: "available" }),
  })

  const activeVariants = (variants.data ?? []).filter((item) => item.is_active)
  const activeServices = (services.data ?? []).filter((item) => item.is_active)
  const variantById = useMemo(
    () => new Map(activeVariants.map((item) => [item.id, item])),
    [activeVariants]
  )
  const variantNames = useMemo(
    () => new Map(activeVariants.map((item) => [item.id, item.name])),
    [activeVariants]
  )
  const customers = (parties.data ?? []).filter(
    (item) => item.is_customer && item.is_active
  )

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

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        kind,
        party_id: partyId || null,
        memo,
        warranty_policy_id: null,
        lines: lines.map(({ local_id: _localId, ...line }) => line),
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
    mutationFn: async ({
      action,
      priceAction,
    }: {
      action: "issue" | "accept" | "cancel"
      priceAction?: "refresh" | "keep"
    }) => {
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

  function runTransition(variables: Parameters<typeof transition.mutate>[0]) {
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
    setLines(
      item.lines.map((line) => ({
        local_id: line.id,
        id: line.id,
        kind: line.kind,
        device_id: line.device_id,
        variant_id: line.variant_id,
        service_id: line.service_id,
        quantity: line.transaction_quantity ?? line.quantity,
        unit_price: line.unit_price,
        pack_version_id: line.pack_version_id,
      }))
    )
    setActionError(null)
    setView("draft")
  }

  function patchLine(localId: string, patch: Partial<DraftLine>) {
    setLines((current) =>
      current.map((line) =>
        line.local_id === localId ? { ...line, ...patch } : line
      )
    )
  }

  function selectItem(line: DraftLine, value: string) {
    if (line.kind === "accessory") {
      const item = variantById.get(value)
      patchLine(line.local_id, {
        variant_id: value,
        device_id: null,
        service_id: null,
        unit_price: item?.base_selling_price ?? "",
      })
    } else if (line.kind === "service") {
      const item = activeServices.find((service) => service.id === value)
      patchLine(line.local_id, {
        service_id: value,
        device_id: null,
        variant_id: null,
        unit_price: item?.base_selling_price ?? "",
      })
    } else {
      const item = (devices.data ?? []).find((device) => device.id === value)
      const variant = item ? variantById.get(item.variant_id) : undefined
      patchLine(line.local_id, {
        device_id: value,
        variant_id: null,
        service_id: null,
        quantity: "1",
        unit_price: variant?.base_selling_price ?? "",
      })
    }
  }

  function stockItemPrerequisite(line: DraftLine): string | null {
    if (line.kind !== "accessory" || !line.variant_id) return null
    const variant = variantById.get(line.variant_id)
    if (!variant)
      return "This item is unavailable. Refresh catalog choices or choose another item."
    if (
      !variant.base_unit_id ||
      (baseUnits.isSuccess &&
        !baseUnits.data.some(
          (unit) => unit.id === variant.base_unit_id && unit.is_active
        ))
    ) {
      return "This item needs an active base unit before it can be planned. In Catalog, assign its base unit if editing is available, then refresh catalog choices; otherwise choose a configured item."
    }
    return null
  }

  function refreshCatalogChoices() {
    void Promise.all([
      variants.refetch(),
      baseUnits.refetch(),
      unitProfiles.refetch(),
    ])
  }

  const draftValid =
    lines.length > 0 &&
    lines.every((line) => {
      const itemId =
        line.kind === "device"
          ? line.device_id
          : line.kind === "service"
            ? line.service_id
            : line.variant_id
      return Boolean(
        itemId &&
        Number(line.quantity) > 0 &&
        Number(line.unit_price) > 0 &&
        !stockItemPrerequisite(line) &&
        (line.kind !== "accessory" || baseUnits.isSuccess)
      )
    })
  const fulfillmentTotal =
    selected?.lines.reduce((total, line) => {
      const quantity = fulfillmentLines[line.id]
      if (!quantity || Number(quantity) <= 0) return total
      try {
        return addMoney(
          total,
          line.fulfillment_value_mode === "legacy_per_movement"
            ? multiplyMoneyByQuantity(line.unit_price, quantity)
            : line.remaining_net_entitlement !== null &&
                line.remaining_net_entitlement !== undefined
              ? allocateRemainingReceiptValue(
                  line.remaining_net_entitlement,
                  quantity,
                  line.remaining_quantity
                )
              : allocateRemainingReceiptValue(
                  line.remaining_amount ?? line.line_amount,
                  quantity,
                  line.remaining_quantity
                )
        )
      } catch {
        return total
      }
    }, "0.00") ?? "0.00"
  const settlementMatches =
    settlementsDraftTotal(settlement, Boolean(selected?.party_id)) ===
    fulfillmentTotal
  const fulfillmentValid = Boolean(
    selected &&
    periodId &&
    Object.values(fulfillmentLines).some((quantity) => Number(quantity) > 0) &&
    selected.lines.every(
      (line) =>
        Number(fulfillmentLines[line.id] ?? "0") <=
        Number(line.remaining_quantity)
    ) &&
    (fulfillmentTotal === "0.00" ||
      hasValidSettlements(settlement, Boolean(selected.party_id)))
  )

  if (view === "draft") {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PlanningHeader
          title="Sales planning"
          description="Save work without posting stock or accounting. Prices and availability are checked again before acceptance."
          action={
            <Button
              type="button"
              aria-label="Save draft"
              size="header-action"
              onClick={() => save.mutate()}
              disabled={!draftValid || save.isPending}
            >
              {save.isPending ? (
                "Saving…"
              ) : (
                <>
                  <span className="md:hidden">Save</span>
                  <span className="hidden md:inline">Save draft</span>
                </>
              )}
            </Button>
          }
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-12 shrink-0 [&_svg]:size-6"
            aria-label="Back to planning"
            disabled={save.isPending}
            onClick={() => setView(editing ? "detail" : "list")}
          >
            <HugeiconsIcon
              icon={ArrowLeft01Icon}
              aria-hidden="true"
              className="rtl:rotate-180"
            />
          </Button>
          <h2 className="font-heading text-xl font-semibold">
            {editing ? `Edit ${editing.work_number}` : "Plan a sale"}
          </h2>
          <Button
            type="button"
            variant="outline"
            onClick={refreshCatalogChoices}
            disabled={
              save.isPending ||
              variants.isFetching ||
              baseUnits.isFetching ||
              unitProfiles.isFetching
            }
          >
            Refresh catalog choices
          </Button>
        </div>
        {actionError ? (
          <ErrorAlert error={actionError} title="Could not save draft" />
        ) : null}
        {variants.error || baseUnits.error || unitProfiles.error ? (
          <ErrorAlert
            error={variants.error || baseUnits.error || unitProfiles.error}
            title="Catalog choices unavailable"
            onRetry={refreshCatalogChoices}
          />
        ) : null}
        <Card className="@container">
          <CardContent>
            <div className="grid gap-5 @lg:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="sales-work-kind">Document type</FieldLabel>
                <AppSelect
                  id="sales-work-kind"
                  value={kind}
                  onChange={(value) => setKind(value as SalesWorkKind)}
                  placeholder="Document type"
                  options={[
                    { value: "held_cart", label: "Held cart" },
                    { value: "quotation", label: "Quotation" },
                    { value: "sales_order", label: "Sales order" },
                  ]}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="sales-work-customer">Customer</FieldLabel>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <AppSelect
                      id="sales-work-customer"
                      value={partyId}
                      onChange={setPartyId}
                      placeholder="Walk-in customer"
                      options={customers.map((item) => ({
                        value: item.id,
                        label: item.display_name,
                      }))}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setQuickCustomerOpen(true)}
                  >
                    Add customer
                  </Button>
                </div>
                <FieldDescription>
                  Choose a customer to allow on-account settlement.
                </FieldDescription>
              </Field>
              <Field className="@lg:col-span-2">
                <FieldLabel htmlFor="sales-work-memo">Memo</FieldLabel>
                <Textarea
                  id="sales-work-memo"
                  value={memo}
                  onChange={(event) => setMemo(event.target.value)}
                  maxLength={500}
                />
              </Field>
            </div>
          </CardContent>
        </Card>
        <div className="flex flex-col gap-3">
          {lines.map((line, index) => {
            const options =
              line.kind === "device"
                ? (devices.data ?? []).map((item) => ({
                    value: item.id,
                    label: deviceLabel(item, variantNames),
                  }))
                : line.kind === "service"
                  ? activeServices.map((item) => ({
                      value: item.id,
                      label: item.name,
                    }))
                  : activeVariants
                      .filter((item) => item.tracking_mode === "quantity")
                      .map((item) => ({
                        value: item.id,
                        label: `${item.name} · ${item.sku}`,
                      }))
            const value =
              line.kind === "device"
                ? (line.device_id ?? "")
                : line.kind === "service"
                  ? (line.service_id ?? "")
                  : (line.variant_id ?? "")
            const prerequisite = stockItemPrerequisite(line)
            return (
              <Card key={line.local_id} className="@container">
                <CardHeader className="items-center">
                  <CardTitle>Line {index + 1}</CardTitle>
                  <CardAction>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setLines((current) =>
                          current.filter(
                            (item) => item.local_id !== line.local_id
                          )
                        )
                      }
                    >
                      Remove
                    </Button>
                  </CardAction>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 @xl:grid-cols-2 @4xl:grid-cols-4">
                    <Field>
                      <FieldLabel htmlFor={`line-kind-${line.local_id}`}>
                        Item type
                      </FieldLabel>
                      <AppSelect
                        id={`line-kind-${line.local_id}`}
                        value={line.kind}
                        onChange={(value) =>
                          patchLine(line.local_id, {
                            kind: value as DraftLine["kind"],
                            device_id: null,
                            variant_id: null,
                            service_id: null,
                            quantity: "1",
                            unit_price: "",
                          })
                        }
                        options={[
                          { value: "accessory", label: "Stock item" },
                          { value: "device", label: "Serialized device" },
                          { value: "service", label: "Service" },
                        ]}
                        placeholder="Item type"
                      />
                    </Field>
                    <Field
                      className="@4xl:col-span-2"
                      data-invalid={Boolean(prerequisite)}
                    >
                      <FieldLabel htmlFor={`line-item-${line.local_id}`}>
                        Item
                      </FieldLabel>
                      <AppSelect
                        id={`line-item-${line.local_id}`}
                        value={value}
                        onChange={(next) => selectItem(line, next)}
                        placeholder="Choose item"
                        options={options}
                        aria-invalid={Boolean(prerequisite)}
                        aria-describedby={
                          prerequisite
                            ? `line-item-error-${line.local_id}`
                            : undefined
                        }
                      />
                      {prerequisite ? (
                        <FieldError id={`line-item-error-${line.local_id}`}>
                          {prerequisite}
                        </FieldError>
                      ) : null}
                    </Field>
                    <Field>
                      <FieldLabel htmlFor={`line-quantity-${line.local_id}`}>
                        Quantity
                      </FieldLabel>
                      <Input
                        id={`line-quantity-${line.local_id}`}
                        inputMode="decimal"
                        disabled={line.kind === "device"}
                        value={line.quantity ?? "1"}
                        onChange={(event) =>
                          patchLine(line.local_id, {
                            quantity: event.target.value,
                          })
                        }
                      />
                    </Field>
                    {line.kind === "accessory" ? (
                      <Field>
                        <FieldLabel htmlFor={`line-pack-${line.local_id}`}>
                          Selling unit
                        </FieldLabel>
                        <AppSelect
                          id={`line-pack-${line.local_id}`}
                          value={line.pack_version_id ?? ""}
                          onChange={(value) =>
                            patchLine(line.local_id, {
                              pack_version_id: value || null,
                            })
                          }
                          options={[
                            { value: "", label: "Base stock unit" },
                            ...((unitProfiles.data ?? [])
                              .find(
                                (profile) =>
                                  profile.variant_id === line.variant_id
                              )
                              ?.packs.filter((pack) => pack.is_active)
                              .map((pack) => ({
                                value: pack.id,
                                label: `${pack.name} (${pack.symbol})`,
                              })) ?? []),
                          ]}
                          placeholder="Base stock unit"
                        />
                        <FieldDescription>
                          Quantity and price use selected pack; stock stays in
                          base unit.
                        </FieldDescription>
                      </Field>
                    ) : null}
                    <Field>
                      <FieldLabel htmlFor={`line-price-${line.local_id}`}>
                        Unit price
                      </FieldLabel>
                      <Input
                        id={`line-price-${line.local_id}`}
                        inputMode="decimal"
                        value={line.unit_price}
                        onChange={(event) =>
                          patchLine(line.local_id, {
                            unit_price: event.target.value,
                          })
                        }
                      />
                    </Field>
                  </div>
                </CardContent>
              </Card>
            )
          })}
          <Button
            variant="outline"
            onClick={() => setLines((current) => [...current, blankLine()])}
          >
            Add line
          </Button>
        </div>
      </div>
    )
  }

  if (view === "detail" && selected) {
    const canFulfill =
      selected.status === "accepted" ||
      selected.status === "partially_fulfilled"
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PlanningHeader
          title={selected.work_number}
          description={`${kindLabel(selected.kind)} · ${statusLabel(selected.status)}`}
          action={
            <Button
              type="button"
              variant="outline"
              aria-label="Back to list"
              size="header-action"
              disabled={detailBusy}
              onClick={() => {
                if (!detailRequestInFlight.current && !detailBusy)
                  setView("list")
              }}
            >
              <span className="md:hidden">Back</span>
              <span className="hidden md:inline">Back to list</span>
            </Button>
          }
        />
        {actionError ? <ErrorAlert error={actionError} /> : null}
        <fieldset disabled={detailBusy} className="flex min-w-0 flex-col gap-6">
          <Alert>
            <AlertTitle>Non-reserving workflow</AlertTitle>
            <AlertDescription>
              Saving or accepting this work does not reserve stock and does not
              post accounting. Availability is guaranteed only when a
              fulfillment sale posts.
            </AlertDescription>
          </Alert>
          {selected.has_price_changes || selected.has_availability_changes ? (
            <Alert variant="destructive">
              <AlertTitle>
                {selected.status === "draft" || selected.status === "issued"
                  ? "Current catalog differs"
                  : "Live conditions changed"}
              </AlertTitle>
              <AlertDescription>
                {selected.status === "draft" || selected.status === "issued"
                  ? "Review every highlighted line. Acceptance requires an explicit choice to keep the captured prices or refresh to current prices."
                  : "The accepted snapshot remains fixed. Availability is checked again when a fulfillment posts."}
                {(selected.status === "draft" ||
                  selected.status === "issued") &&
                selected.has_availability_changes ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    onClick={() => void refreshSelected()}
                  >
                    Refresh current conditions
                  </Button>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle>{selected.party_name ?? "Walk-in customer"}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-col gap-4">
                <div className="overflow-x-auto">
                  <Table className="w-full min-w-[720px]">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Item</TableHead>
                        <TableHead>Captured</TableHead>
                        <TableHead>Current</TableHead>
                        <TableHead>Remaining</TableHead>
                        <TableHead>Availability</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {selected.lines.map((line) => (
                        <TableRow key={line.id}>
                          <TableCell wrap>
                            <div className="font-medium">{line.item_name}</div>
                            <div className="text-muted-foreground">
                              {line.sku ?? line.kind}
                            </div>
                          </TableCell>
                          <TableCell>
                            <MoneyText value={line.unit_price} />
                          </TableCell>
                          <TableCell
                            tone={
                              line.price_changed ? "destructive" : "default"
                            }
                          >
                            {line.current_unit_price ? (
                              <MoneyText value={line.current_unit_price} />
                            ) : (
                              "No saved price"
                            )}
                          </TableCell>
                          <TableCell>
                            {line.remaining_quantity}{" "}
                            {line.base_unit_symbol ?? ""}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                line.available ? "secondary" : "destructive"
                              }
                            >
                              {line.available
                                ? "Available now"
                                : (line.availability_reason ?? "Unavailable")}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-sm text-muted-foreground">
                    Version {selected.version} · Updated{" "}
                    {new Date(selected.updated_at).toLocaleString()}
                  </span>
                  <strong>
                    Captured total <MoneyText value={selected.total} />
                  </strong>
                </div>
                {selected.keep_preview || selected.refresh_preview ? (
                  <div
                    className="flex flex-col gap-1 text-sm"
                    aria-live="polite"
                  >
                    {selected.keep_preview ? (
                      <div>
                        Accept captured prices: gross{" "}
                        <MoneyText value={selected.keep_preview.gross} /> ·
                        discount{" "}
                        <MoneyText value={selected.keep_preview.discount} /> ·
                        net <MoneyText value={selected.keep_preview.net} />
                      </div>
                    ) : null}
                    {selected.refresh_preview ? (
                      <div>
                        Refresh prices and accept: gross{" "}
                        <MoneyText value={selected.refresh_preview.gross} /> ·
                        discount{" "}
                        <MoneyText value={selected.refresh_preview.discount} />{" "}
                        · net <MoneyText value={selected.refresh_preview.net} />
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </CardContent>
          </Card>
          <div className="flex flex-wrap gap-2">
            {selected.status === "draft" ? (
              <Button variant="outline" onClick={() => startEdit(selected)}>
                Edit draft
              </Button>
            ) : null}
            {selected.kind === "quotation" &&
            selected.status === "draft" &&
            !user?.capabilities?.includes("sales_document_issue") ? (
              <Button
                onClick={() => {
                  runTransition({ action: "issue" })
                }}
              >
                Issue quotation
              </Button>
            ) : null}
            {canAccept &&
            ((selected.kind === "quotation" &&
              selected.status === "issued" &&
              (!user?.capabilities?.includes("sales_document_issue") ||
                (revisionAvailability?.id === selected.id &&
                  revisionAvailability.availability === "legacy"))) ||
              (selected.kind === "sales_order" &&
                selected.status === "draft")) ? (
              <>
                <Button
                  disabled={selected.has_availability_changes}
                  onClick={() => {
                    runTransition({
                      action: "accept",
                      priceAction: "keep",
                    })
                  }}
                >
                  {selected.keep_preview
                    ? `Accept captured prices · QAR ${selected.keep_preview.net}`
                    : "Accept captured prices"}
                </Button>
                {selected.has_price_changes &&
                selected.lines
                  .filter((line) => line.price_changed)
                  .every((line) => line.current_unit_price !== null) ? (
                  <Button
                    variant="outline"
                    disabled={selected.has_availability_changes}
                    onClick={() => {
                      runTransition({
                        action: "accept",
                        priceAction: "refresh",
                      })
                    }}
                  >
                    {selected.refresh_preview
                      ? `Refresh prices and accept · QAR ${selected.refresh_preview.net}`
                      : "Refresh prices and accept"}
                  </Button>
                ) : null}
              </>
            ) : null}
            {!(["fulfilled", "cancelled"] as string[]).includes(
              selected.status
            ) ? (
              <Button
                variant="outline"
                onClick={() => {
                  runTransition({ action: "cancel" })
                }}
              >
                Cancel
              </Button>
            ) : null}
          </div>
          {selected.kind === "quotation" &&
          user?.capabilities?.includes("sales_document_read") ? (
            <QuoteRevisionPanel
              key={selected.id}
              work={selected}
              canApprove={canAccept}
              canIssue={user.capabilities.includes("sales_document_issue")}
              canSend={user.capabilities.includes("delivery_request")}
              canExport={user.capabilities.includes("document_export")}
              onChanged={reloadSelected}
              onAvailability={(availability) =>
                setRevisionAvailability((current) =>
                  current?.id === selected.id &&
                  current.availability === availability
                    ? current
                    : { id: selected.id, availability }
                )
              }
            />
          ) : null}
          <SalesReservationsPanel
            work={selected}
            canReserve={canAccept}
            onChanged={() => void refreshSelected()}
          />
          {canFulfill ? (
            <Card>
              <CardHeader>
                <CardTitle>Post a fulfillment sale</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-col gap-5">
                  <Alert>
                    <AlertTitle>Posting boundary</AlertTitle>
                    <AlertDescription>
                      This is the only step that reduces stock and posts the
                      sale to accounting. Partial quantities stay open on the
                      order.
                    </AlertDescription>
                  </Alert>
                  {reviewFulfillment ? (
                    <div className="flex flex-col gap-4">
                      <Alert>
                        <AlertTitle>
                          Ready to post QAR {fulfillmentTotal}
                        </AlertTitle>
                        <AlertDescription>
                          Confirming creates the sale, reduces stock, and posts
                          its settlement and accounting entries. This cannot be
                          edited as a draft afterward.
                        </AlertDescription>
                      </Alert>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          onClick={() => {
                            if (!detailRequestInFlight.current && !detailBusy)
                              setReviewFulfillment(false)
                          }}
                        >
                          Back to payment
                        </Button>
                        <Button
                          disabled={detailBusy}
                          onClick={() => {
                            runFulfillment()
                          }}
                        >
                          {fulfill.isPending
                            ? "Posting…"
                            : "Confirm and post fulfillment"}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <PeriodField
                        id="sales-work-period"
                        value={periodId}
                        onChange={setPeriodId}
                      />
                      <div className="grid gap-3">
                        {selected.lines
                          .filter((line) => Number(line.remaining_quantity) > 0)
                          .map((line) => (
                            <Field key={line.id}>
                              <FieldLabel htmlFor={`fulfill-${line.id}`}>
                                {line.item_name} · up to{" "}
                                {line.remaining_quantity}
                              </FieldLabel>
                              <FieldDescription>
                                {line.fulfillment_value_mode ===
                                "legacy_per_movement"
                                  ? "Legacy order: each movement uses historical per-movement rounding."
                                  : line.remaining_net_entitlement !== null &&
                                      line.remaining_net_entitlement !==
                                        undefined
                                    ? `Frozen net remaining: QAR ${line.remaining_net_entitlement}${line.fulfilled_net_entitlement ? ` · already fulfilled QAR ${line.fulfilled_net_entitlement}` : ""}`
                                    : `Frozen gross remaining: QAR ${line.remaining_amount ?? line.line_amount}`}
                              </FieldDescription>
                              <Input
                                id={`fulfill-${line.id}`}
                                inputMode="decimal"
                                value={fulfillmentLines[line.id] ?? ""}
                                onChange={(event) =>
                                  setFulfillmentLines((current) => ({
                                    ...current,
                                    [line.id]: event.target.value,
                                  }))
                                }
                                placeholder="0"
                              />
                            </Field>
                          ))}
                      </div>
                      <SettlementFields
                        value={settlement}
                        onChange={setSettlement}
                        allowOnAccount={Boolean(selected.party_id)}
                        showCashSession
                      />
                      {!settlementMatches &&
                      settlementsDraftTotal(
                        settlement,
                        Boolean(selected.party_id)
                      ) !== "0.00" ? (
                        <p className="text-sm text-destructive">
                          Settlement must equal QAR {fulfillmentTotal}.
                        </p>
                      ) : null}
                      <Button
                        disabled={!fulfillmentValid || !settlementMatches}
                        onClick={() => {
                          if (!detailRequestInFlight.current && !detailBusy)
                            setReviewFulfillment(true)
                        }}
                      >
                        Review fulfillment
                      </Button>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          ) : null}
          {selected.fulfillments.length ? (
            <Card>
              <CardHeader>
                <CardTitle>Posted invoices</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-col gap-2">
                  {selected.fulfillments.map((item) => (
                    <Link
                      key={item.id}
                      to="/documents/$documentId"
                      params={{ documentId: item.document_id }}
                      aria-disabled={detailBusy || undefined}
                      tabIndex={detailBusy ? -1 : undefined}
                      onClick={(event) => {
                        if (detailRequestInFlight.current || detailBusy)
                          event.preventDefault()
                      }}
                      className="flex items-center justify-between rounded-lg border p-3 hover:bg-muted"
                    >
                      <span>{item.document_number}</span>
                      <MoneyText value={item.total} />
                    </Link>
                  ))}
                </div>
              </CardContent>
            </Card>
          ) : null}
        </fieldset>
      </div>
    )
  }

  return (
    <div className="flex min-h-[calc(100dvh-3rem)] min-w-0 flex-col gap-5 sm:min-h-[calc(100dvh-4rem)]">
      <QuickPartySheet
        open={quickCustomerOpen}
        onOpenChange={setQuickCustomerOpen}
        origin="sale"
        kind="customer"
        existingParties={parties.data ?? []}
        onSelected={setPartyId}
      />
      <PlanningHeader
        title="Sales planning"
        action={
          <Button
            type="button"
            aria-label="New planned sale"
            size="header-action"
            onClick={startNew}
          >
            <span className="md:hidden">New</span>
            <span className="hidden md:inline">New plan</span>
          </Button>
        }
      />
      {actionError ? (
        <ErrorAlert error={actionError} title="Could not open planned sale" />
      ) : null}
      <SalesPlanningBrowser
        items={visibleWork}
        pending={work.isPending || planningSearch.trim() !== settledSearch}
        error={work.isFetchNextPageError ? null : work.error}
        onRetry={() => void work.refetch()}
        onOpen={openWorkItem}
        planningView={planningView}
        onPlanningViewChange={setPlanningView}
        search={planningSearch}
        onSearchChange={setPlanningSearch}
        kindFilter={planningKindFilter}
        onKindFilterChange={setPlanningKindFilter}
        stageFilter={planningStageFilter}
        onStageFilterChange={setPlanningStageFilter}
      />
      <LoadMoreRecords
        hasMore={Boolean(work.hasNextPage)}
        pending={work.isFetchingNextPage}
        onLoad={() => void work.fetchNextPage()}
        label="Load more plans"
        pendingLabel="Loading plans…"
      />
      {work.isFetchNextPageError ? (
        <p role="alert" className="text-sm text-destructive">
          More plans could not be loaded. Use Load more plans to retry.
        </p>
      ) : null}
    </div>
  )
}
