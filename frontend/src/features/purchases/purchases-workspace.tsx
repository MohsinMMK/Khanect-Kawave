import {
  blockRetainedPosting,
  useRetainedPostingGuard,
} from "@/components/command-palette/retained-posting-guard"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { isDefiniteRejection } from "@/lib/http"
import {
  PostingDateFields,
  PostingDateNotice,
} from "@/components/posting-date-fields"
import { useTransactionDate } from "@/lib/use-transaction-date"
import { RecordPanel } from "@/components/ui/record-panel"
import {
  CenteredWorkspaceHeader,
  SectionTitle,
} from "@/components/workspace-heading"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { useEffect, useMemo, useRef, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  CircleQuestionMarkIcon,
  Download04Icon,
  MoreVerticalIcon,
  Package01Icon,
} from "@hugeicons/core-free-icons"
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { Link, useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import {
  DeviceIdentifierInput,
  DeviceIdentifierValue,
} from "@/components/device-identifier-input"
import { errorMessage } from "@/components/form-utils"
import { MoneyText } from "@/components/money-text"
import { PageHeader } from "@/components/page-header"
import { PeriodField } from "@/components/period-field"
import { PostingReview } from "@/components/posting-review"
import { ErrorAlert } from "@/components/query-state"
import { SettlementFields } from "@/components/settlement-fields"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { Checkbox } from "@/components/ui/checkbox"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldSet,
  FieldLegend,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item"
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  fetchDevices,
  fetchDocument,
  fetchDocumentPage,
  fetchDocuments,
  fetchParties,
  fetchPeriods,
  fetchOpenPeriods,
  fetchVariantUnitProfiles,
  fetchVariants,
  postPurchase,
  postPurchaseReturn,
  validateCatalogConversion,
} from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { PartyCreateSheet } from "@/features/parties/party-create-sheet"
import { useIdempotencyKey } from "@/lib/idempotency"
import { useOriginReturnDocuments } from "@/lib/document-list"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import { can } from "@/lib/permissions"
import { isBooksRole } from "@/lib/roles"
import {
  addMoney,
  isQuantityString,
  isWholeQuantity,
  moneyEqual,
  multiplyMoneyByQuantity,
  parseStaffMoney,
  quantityPositive,
} from "@/lib/money"
import {
  accessoryQtyExceedsRemaining,
  remainingPurchaseAccessories,
  remainingPurchaseDevices,
} from "@/lib/purchase-return"
import { selectedPurchaseReturnTotal } from "@/lib/return-preview"
import type {
  AccessoryIntake,
  DeviceIntake,
  IdentifierInput,
  Variant,
} from "@/lib/types"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { AddItemSheet } from "@/features/catalog/add-item-flow"
import { ReceivedLabels } from "@/features/catalog/received-labels"
import { PurchaseBillBrowser } from "./purchase-bill-browser"
import { PurchaseWorkflowHeader } from "./purchase-workflow-header"
import { buildPurchaseRequest } from "./purchase-request"

export function PurchasesWorkspace({
  createRequested = false,
}: {
  createRequested?: boolean
}) {
  const { user } = useAuth()
  const navigate = useNavigate()
  // Reading purchases follows the role; recording purchases and supplier
  // returns follows the per-person permission.
  const canWrite = user ? isBooksRole(user.role) : false
  const canRecord = can(user, "purchase_record")
  const [workspaceMode, setWorkspaceMode] = useState<
    "reader" | "new" | "return"
  >("reader")
  const [readerKind, setReaderKind] = useState<"purchases" | "returns">(
    "purchases"
  )
  const [readerSearch, setReaderSearch] = useState("")
  const [debouncedReaderSearch, setDebouncedReaderSearch] = useState("")
  const [readerPurchaseType, setReaderPurchaseType] = useState("all")
  const [readerDateRange, setReaderDateRange] = useState("all")
  const [readerSort, setReaderSort] = useState<"newest" | "oldest">("newest")
  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedReaderSearch(readerSearch),
      250
    )
    return () => window.clearTimeout(timer)
  }, [readerSearch])
  const todayInQatar = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Qatar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    // oxlint-disable-next-line react/purity -- Today's Qatar date bounds the default date range on each render.
  }).format(new Date())
  const daysBack =
    readerDateRange === "last-7" ? 6 : readerDateRange === "last-30" ? 29 : 0
  const firstDate = new Date(`${todayInQatar}T12:00:00Z`)
  firstDate.setUTCDate(firstDate.getUTCDate() - daysBack)
  const readerScope =
    readerKind === "returns"
      ? "purchase_return"
      : readerPurchaseType === "all"
        ? "purchases"
        : readerPurchaseType
  const readerFilter = JSON.stringify({
    readerScope,
    debouncedReaderSearch,
    readerDateRange,
    readerSort,
    todayInQatar,
  })
  const documentPages = useInfiniteQuery({
    queryKey: keys.documentPages(readerFilter),
    queryFn: ({ pageParam }) =>
      fetchDocumentPage({
        scope: readerScope as
          | "purchases"
          | "purchase_return"
          | "supplier_purchase"
          | "customer_purchase",
        search: debouncedReaderSearch,
        date_from:
          readerDateRange === "all"
            ? undefined
            : firstDate.toISOString().slice(0, 10),
        date_to: readerDateRange === "all" ? undefined : todayInQatar,
        oldest_first: readerSort === "oldest",
        offset: pageParam,
        limit: 50,
      }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, pages) =>
      lastPage.has_more
        ? pages.reduce((count, page) => count + page.rows.length, 0)
        : undefined,
    enabled: canWrite && workspaceMode === "reader",
  })
  const readerDocuments =
    documentPages.data?.pages.flatMap((page) => page.rows) ?? []
  const [returnOriginId, setReturnOriginId] = useState("")
  const [openedForms, setOpenedForms] = useState({
    newPurchase: false,
    supplierReturn: false,
  })
  const newPurchaseRef = useRef<HTMLDivElement>(null)
  const supplierReturnRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!createRequested || !canRecord) return
    let active = true
    queueMicrotask(() => {
      if (!active) return
      setOpenedForms((current) => ({ ...current, newPurchase: true }))
      setWorkspaceMode("new")
      void navigate({
        to: "/purchases",
        search: { create: undefined },
        replace: true,
      })
    })
    return () => {
      active = false
    }
  }, [canRecord, createRequested, navigate])
  useEffect(() => {
    if (workspaceMode === "reader") return
    const activeWrapper =
      workspaceMode === "new"
        ? newPurchaseRef.current
        : supplierReturnRef.current
    const focusTimer = window.setTimeout(() => {
      activeWrapper
        ?.querySelector<HTMLHeadingElement>("h2[tabindex='-1']")
        ?.focus()
    }, 0)
    return () => window.clearTimeout(focusTimer)
  }, [returnOriginId, workspaceMode])
  const parties = useQuery({
    queryKey: keys.parties,
    queryFn: fetchParties,
    enabled: canWrite,
  })

  if (!canWrite) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Purchases" />
        <Empty kind="read-only">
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

  return (
    <div
      className="flex min-w-0 flex-col gap-6"
      data-workflow-enter={
        workspaceMode !== "reader" ? workspaceMode : undefined
      }
    >
      {workspaceMode !== "reader" ? (
        <PurchaseWorkflowHeader
          title={workspaceMode === "new" ? "New purchase" : "Supplier return"}
          description={
            workspaceMode === "new"
              ? "Record the stock you received, then check payment before saving."
              : "Choose a saved purchase and record the items you are returning to the supplier."
          }
          compact={workspaceMode === "return"}
          actions={
            workspaceMode === "return" ? <PurchaseReturnHelp /> : undefined
          }
          backLabel="Back to purchases"
          onBack={() => {
            if (!blockRetainedPosting()) setWorkspaceMode("reader")
          }}
        />
      ) : null}
      <div hidden={workspaceMode !== "reader"}>
        <PurchaseBillBrowser
          renderHeader={({
            visibleCount,
            sortDirection,
            onSortDirectionChange,
            onExportCsv,
          }) => (
            <CenteredWorkspaceHeader
              title="Purchases"
              leading={
                <SidebarTrigger className="relative z-10 size-11 shrink-0" />
              }
              trailing={
                <div className="relative z-10 ms-auto flex shrink-0 items-center gap-2">
                  {canRecord ? (
                    <Button
                      type="button"
                      aria-label="New purchase"
                      size="header-action"
                      className="hidden md:inline-flex"
                      onClick={() => {
                        setOpenedForms((current) => ({
                          ...current,
                          newPurchase: true,
                        }))
                        setWorkspaceMode("new")
                      }}
                    >
                      <HugeiconsIcon
                        icon={Add01Icon}
                        className="hidden md:block"
                        aria-hidden="true"
                      />
                      <span className="md:hidden">New</span>
                      <span className="hidden md:inline">New purchase</span>
                    </Button>
                  ) : null}
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          variant="outline"
                          aria-label="More purchase actions"
                          className="size-11 md:size-9"
                        />
                      }
                    >
                      <HugeiconsIcon
                        icon={MoreVerticalIcon}
                        className="size-5"
                        aria-hidden="true"
                      />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56">
                      <DropdownMenuGroup>
                        <DropdownMenuLabel>
                          {visibleCount} {visibleCount === 1 ? "bill" : "bills"}
                        </DropdownMenuLabel>
                      </DropdownMenuGroup>
                      <DropdownMenuSeparator />
                      <DropdownMenuGroup>
                        <DropdownMenuLabel>Sort purchases</DropdownMenuLabel>
                        <DropdownMenuRadioGroup
                          value={sortDirection}
                          onValueChange={(value) => {
                            if (value === "newest" || value === "oldest") {
                              onSortDirectionChange(value)
                            }
                          }}
                        >
                          <DropdownMenuRadioItem value="newest">
                            Newest first
                          </DropdownMenuRadioItem>
                          <DropdownMenuRadioItem value="oldest">
                            Oldest first
                          </DropdownMenuRadioItem>
                        </DropdownMenuRadioGroup>
                      </DropdownMenuGroup>
                      <DropdownMenuSeparator />
                      <DropdownMenuGroup>
                        <DropdownMenuItem
                          disabled={visibleCount === 0}
                          onClick={onExportCsv}
                        >
                          <HugeiconsIcon
                            icon={Download04Icon}
                            aria-hidden="true"
                          />
                          Download CSV
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() =>
                            void navigate({ to: "/purchase-orders" })
                          }
                        >
                          Purchase orders
                        </DropdownMenuItem>
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              }
            />
          )}
          purchases={readerKind === "purchases" ? readerDocuments : []}
          returns={readerKind === "returns" ? readerDocuments : []}
          parties={parties.data ?? []}
          kind={readerKind}
          onKindChange={setReaderKind}
          onReturn={
            canRecord
              ? (id) => {
                  setReturnOriginId(id)
                  setOpenedForms((current) => ({
                    ...current,
                    supplierReturn: true,
                  }))
                  setWorkspaceMode("return")
                }
              : undefined
          }
          pending={documentPages.isPending || parties.isPending}
          error={
            (documentPages.isPending ? documentPages.error : null) ??
            parties.error
          }
          onRetry={() => {
            void documentPages.refetch()
            void parties.refetch()
          }}
          onFiltersChange={({
            search,
            purchaseType,
            dateRange,
            sortDirection,
          }) => {
            setReaderSearch(search)
            setReaderPurchaseType(purchaseType)
            setReaderDateRange(dateRange)
            setReaderSort(sortDirection)
          }}
          hasMore={Boolean(documentPages.hasNextPage)}
          onLoadMore={() => void documentPages.fetchNextPage()}
          loadingMore={documentPages.isFetchingNextPage}
          loadMoreError={documentPages.isFetchNextPageError}
        />
      </div>
      {openedForms.newPurchase ? (
        <div
          ref={newPurchaseRef}
          hidden={workspaceMode !== "new"}
          className="flex flex-col gap-6"
        >
          <PurchasePolicy kind="purchase" />
          <PurchaseForm />
        </div>
      ) : null}
      {openedForms.supplierReturn ? (
        <div
          ref={supplierReturnRef}
          hidden={workspaceMode !== "return"}
          className="flex flex-col gap-6"
        >
          <PurchaseReturnForm
            key={returnOriginId}
            initialOriginalId={returnOriginId}
          />
        </div>
      ) : null}
    </div>
  )
}

function PurchaseReturnHelp() {
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="About returns to suppliers"
                />
              }
            />
          }
        >
          <HugeiconsIcon icon={CircleQuestionMarkIcon} aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent>About returns to suppliers</TooltipContent>
      </Tooltip>
      <PopoverContent align="end">
        <PopoverTitle>About returns to suppliers</PopoverTitle>
        <p>
          A return to a supplier is linked to a saved purchase. Saving it sends
          stock back and changes what you owe the supplier.
        </p>
        <p>
          Accessory quantities cannot be more than what is left on that
          purchase. Devices must still be available.
        </p>
      </PopoverContent>
    </Popover>
  )
}

function PurchasePolicy({ kind }: { kind: "purchase" | "return" }) {
  return (
    <RecordPanel
      render={<p />}
      variant="muted"
      padding="row"
      className="max-w-4xl text-foreground/80"
    >
      {kind === "purchase" ? (
        <>
          This purchase adds the stock you received and updates what you owe the
          supplier. To order stock for later, use{" "}
          <Link
            to="/purchase-orders"
            className="font-medium text-primary underline underline-offset-4"
          >
            Purchase orders
          </Link>
          .
        </>
      ) : (
        "This return is linked to a saved purchase. Saving it sends stock back and changes what you owe the supplier."
      )}
    </RecordPanel>
  )
}

function PurchaseForm() {
  const { user } = useAuth()
  // Quick-add of a supplier or catalog item follows those permissions.
  const canAddParty = can(user, "party_write")
  const canAddItem = can(user, "catalog_write")
  const queryClient = useQueryClient()
  const [postedPurchase, setPostedPurchase] = useState<{
    id: string
    docNumber: string
  } | null>(null)
  useEffect(() => {
    if (!postedPurchase) return
    const timer = window.setTimeout(() => {
      document.getElementById("purchase-posted-title")?.focus()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [postedPurchase])
  const periods = useQuery({ queryKey: keys.periods, queryFn: fetchPeriods })
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  const unitProfiles = useQuery({
    queryKey: keys.catalogUnitProfiles,
    queryFn: fetchVariantUnitProfiles,
  })
  const [periodId, setPeriodId] = useState("")
  const [reviewPeriodName, setReviewPeriodName] = useState("")
  const [step, setStep] = useState(0)
  const [partyId, setPartyId] = useState("")
  const [source, setSource] = useState("supplier")
  const [quickPartyOpen, setQuickPartyOpen] = useState(false)
  const [itemKind, setItemKind] = useState<"device" | "accessory">("device")
  const [newItemOpen, setNewItemOpen] = useState(false)
  const [newItemKey, setNewItemKey] = useState(0)
  const [variantId, setVariantId] = useState("")
  const [selectedDeviceChoice, setSelectedDeviceChoice] = useState<{
    value: string
    label: string
  } | null>(null)
  const [condition, setCondition] = useState("new")
  const [unitCost, setUnitCost] = useState("")
  const [imei1, setImei1] = useState("")
  const [imei2, setImei2] = useState("")
  const [serial, setSerial] = useState("")
  const [serialScope, setSerialScope] = useState("")
  const [intakeError, setIntakeError] = useState<string | null>(null)
  const [devices, setDevices] = useState<DeviceIntake[]>([])
  const [accVariant, setAccVariant] = useState("")
  const [accPackId, setAccPackId] = useState("")
  const [accQty, setAccQty] = useState("1")
  const [accCost, setAccCost] = useState("")
  const [accLot, setAccLot] = useState("")
  const [accExpiry, setAccExpiry] = useState("")
  const [accessories, setAccessories] = useState<AccessoryIntake[]>([])
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const purchaseKey = useIdempotencyKey("po")
  const transactionDate = useTransactionDate(periodId, {
    workflow: "purchase",
    variantIds: [
      ...devices.map((line) => line.variant_id),
      ...accessories.map((line) => line.variant_id),
    ],
    unsupportedReason:
      source !== "supplier"
        ? "Buying from customers and trade-ins can only use today’s date."
        : buildSettlements(settlement, true).some(
              (entry) =>
                entry.method === "cash" || entry.method === "card_terminal"
            )
          ? "Past-dated purchases must be paid by bank transfer or put on account."
          : accessories.some(
                (line) => line.supplier_lot_code || line.expiry_date
              )
            ? "Batch or expiry stock can only use today’s date."
            : null,
  })

  const serialized = useMemo(
    () =>
      (variants.data ?? []).filter(
        (variant) => variant.tracking_mode === "serialized" && variant.is_active
      ),
    [variants.data]
  )
  const quantity = useMemo(
    () =>
      (variants.data ?? []).filter(
        (variant) => variant.tracking_mode === "quantity" && variant.is_active
      ),
    [variants.data]
  )
  const deviceVariantUnavailable = Boolean(
    variantId && !serialized.some((variant) => variant.id === variantId)
  )
  const deviceChoices = serialized.map((variant) => ({
    value: variant.id,
    label: `${variant.sku} ${variant.name}`,
  }))
  if (deviceVariantUnavailable && selectedDeviceChoice) {
    deviceChoices.push({
      ...selectedDeviceChoice,
      label: `${selectedDeviceChoice.label} (unavailable)`,
    })
  }
  const selectedAccProfile = (unitProfiles.data ?? []).find(
    (profile) => profile.variant_id === accVariant
  )
  const selectedAccPacks = (selectedAccProfile?.packs ?? []).filter(
    (pack) => pack.is_active
  )
  const selectedAccPack = selectedAccPacks.find((pack) => pack.id === accPackId)
  const selectedAccUnit =
    quantity.find((variant) => variant.id === accVariant)?.base_unit_symbol ??
    selectedAccProfile?.base_unit_symbol

  const attemptedCommand = useRef<ReturnType<
    typeof buildPurchaseRequest
  > | null>(null)
  const outcomeUnknown = useRef(false)
  const [uncertain, setUncertain] = useState(false)
  useRetainedPostingGuard(() => attemptedCommand.current !== null)
  const mutation = useMutation({
    mutationFn: async (command: ReturnType<typeof buildPurchaseRequest>) => {
      const document = await postPurchase(command)
      if (!document?.id || !document.doc_number)
        throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
      return document
    },
    onError: (error) => {
      const keepCommand = outcomeUnknown.current || !isDefiniteRejection(error)
      outcomeUnknown.current = keepCommand
      setUncertain(keepCommand)
      if (!keepCommand) {
        attemptedCommand.current = null
        purchaseKey.rotate()
      }
      void transactionDate.refresh()
    },
    onSuccess: (document) => {
      attemptedCommand.current = null
      outcomeUnknown.current = false
      setUncertain(false)
      setPostedPurchase({ id: document.id, docNumber: document.doc_number })
      transactionDate.reset()
      void transactionDate.refresh()
      purchaseKey.rotate()
      // Stock, balances, payables and reports changed, not only the registers.
      // Not awaited, so the form unlocks while the screens refresh.
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(
            "Purchase saved. Reload the page to see the latest details."
          )
      })
    },
  })

  const postingLocked = mutation.isPending || uncertain
  const { markTouched: markPeriodTouched } = useDefaultPeriod({
    periods: periods.data,
    effectiveDate: transactionDate.state.effectiveDate,
    value: periodId,
    onChange: setPeriodId,
    locked: postingLocked || step > 0,
  })

  const draftTotal = useMemo(() => {
    try {
      const deviceAmounts = devices.map((device) => {
        const canonical =
          parseStaffMoney(device.unit_cost.trim()) ?? device.unit_cost.trim()
        if (!parseStaffMoney(canonical)) {
          throw new Error("invalid")
        }
        return canonical
      })
      const accessoryAmounts = accessories.map((line) => {
        const unit =
          parseStaffMoney(line.unit_cost.trim()) ?? line.unit_cost.trim()
        return multiplyMoneyByQuantity(unit, line.quantity.trim())
      })
      return [...deviceAmounts, ...accessoryAmounts].reduce(
        (sum, amount) => addMoney(sum, amount),
        "0.00"
      )
    } catch {
      return null
    }
  }, [devices, accessories])

  const tenderTotal = settlementsDraftTotal(settlement, true)
  const selectedParty = (parties.data ?? []).find(
    (party) => party.id === partyId
  )
  const canPost = Boolean(
    transactionDate.canPost &&
    periodId &&
    partyId &&
    selectedParty?.is_active &&
    (devices.length > 0 || accessories.length > 0) &&
    draftTotal &&
    tenderTotal &&
    hasValidSettlements(settlement, true) &&
    moneyEqual(draftTotal, tenderTotal) &&
    (source !== "supplier" || selectedParty?.is_supplier) &&
    !(
      source === "individual" &&
      settlement.on_account.trim() &&
      !selectedParty?.is_supplier
    )
  )
  const lineSummary =
    devices.length === 0 && accessories.length === 0
      ? "No items yet"
      : [
          devices.length
            ? `${devices.length} device${devices.length === 1 ? "" : "s"}`
            : null,
          accessories.length
            ? `${accessories.length} accessor${accessories.length === 1 ? "y line" : "y lines"}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ")

  const sourceValid = Boolean(
    transactionDate.canPost &&
    periodId &&
    selectedParty?.is_active &&
    (source !== "supplier" || selectedParty.is_supplier)
  )
  const itemsValid = Boolean(
    (devices.length > 0 || accessories.length > 0) && draftTotal
  )

  // One label per device, and one per counted accessory in its stock unit.
  const receivedLabels = (() => {
    const counts = new Map<string, number>()
    for (const device of devices) {
      counts.set(device.variant_id, (counts.get(device.variant_id) ?? 0) + 1)
    }
    for (const line of accessories) {
      const pack = line.pack_version_id
        ? unitProfiles.data
            ?.find((profile) => profile.variant_id === line.variant_id)
            ?.packs.find((entry) => entry.id === line.pack_version_id)
        : undefined
      const stockQuantity = pack
        ? (Number(line.quantity) * Number(pack.stock_numerator)) /
          Number(pack.stock_denominator)
        : Number(line.quantity)
      counts.set(
        line.variant_id,
        (counts.get(line.variant_id) ?? 0) + Math.ceil(stockQuantity)
      )
    }
    return Array.from(counts, ([id, count]) => ({
      variant: (variants.data ?? []).find((variant) => variant.id === id),
      count,
    })).filter(
      (entry): entry is { variant: Variant; count: number } =>
        entry.variant !== undefined
    )
  })()

  function openNewItem() {
    setNewItemKey((value) => value + 1)
    setNewItemOpen(true)
  }

  function chooseNewItem(variant: Variant) {
    if (variant.tracking_mode === "serialized") {
      setItemKind("device")
      setVariantId(variant.id)
      setSelectedDeviceChoice({
        value: variant.id,
        label: `${variant.sku} ${variant.name}`,
      })
      setIntakeError(null)
    } else {
      setItemKind("accessory")
      setAccVariant(variant.id)
      setAccPackId("")
    }
  }

  function receiveAnother() {
    setStep(0)
    setReviewPeriodName("")
    setPostedPurchase(null)
    setDevices([])
    setAccessories([])
    setSettlement(EMPTY_SETTLEMENT)
    setIntakeError(null)
    setUnitCost("")
    setImei1("")
    setImei2("")
    setSerial("")
    setSerialScope("")
    setAccQty("1")
    setAccCost("")
    setAccLot("")
    setAccExpiry("")
  }

  function submitPurchase() {
    if (mutation.isPending) return
    if (attemptedCommand.current) {
      mutation.mutate(attemptedCommand.current)
      return
    }
    if (!canPost) {
      toast.error(
        "Choose the accounting period and supplier, add a valid item, and make the payment match the total."
      )
      return
    }
    const command = buildPurchaseRequest({
      dateInput: transactionDate.prepare() as Record<string, unknown>,
      idempotencyKey: purchaseKey.key,
      periodId,
      partyId,
      source,
      devices,
      accessories,
      settlement,
    })
    attemptedCommand.current = command
    mutation.mutate(command)
  }

  function addDevice() {
    setIntakeError(null)
    const variant = serialized.find((item) => item.id === variantId)
    if (!variant || !parseStaffMoney(unitCost)) {
      setIntakeError("Choose a device and enter a cost above zero")
      return
    }
    if (
      (variant.required_identifier_kind === "imei" && !imei1.trim()) ||
      (variant.required_identifier_kind === "serial" && !serial.trim())
    ) {
      setIntakeError(
        `${variant.required_identifier_kind === "serial" ? "Serial" : "IMEI"} needed for this device`
      )
      return
    }
    const identifiers: IdentifierInput[] = []
    if (imei1.trim()) {
      identifiers.push({ identifier_type: "imei", value: imei1.trim() })
    }
    if (imei2.trim()) {
      identifiers.push({ identifier_type: "imei", value: imei2.trim() })
    }
    if (serial.trim()) {
      identifiers.push({
        identifier_type: "serial",
        value: serial.trim(),
        manufacturer_scope: serialScope.trim() || null,
      })
    }
    const imeis = identifiers.filter(
      (identifier) => identifier.identifier_type === "imei"
    )
    if (imeis.some((identifier) => !/^\d{8,16}$/.test(identifier.value))) {
      setIntakeError(
        "IMEI must contain 8 to 16 digits. Check the scanned or pasted number."
      )
      return
    }
    const draftImeis = devices.flatMap((device) =>
      device.identifiers
        .filter((identifier) => identifier.identifier_type === "imei")
        .map((identifier) => identifier.value)
    )
    if (
      new Set(imeis.map((identifier) => identifier.value)).size !==
        imeis.length ||
      imeis.some((identifier) => draftImeis.includes(identifier.value))
    ) {
      setIntakeError(
        "This IMEI is already in this purchase. Each physical device needs its own IMEI or serial number."
      )
      return
    }
    setDevices((current) => [
      ...current,
      {
        variant_id: variantId,
        condition,
        unit_cost: parseStaffMoney(unitCost) ?? unitCost.trim(),
        identifiers,
      },
    ])
    setImei1("")
    setImei2("")
    setSerial("")
  }

  return (
    <>
      <PartyCreateSheet
        open={quickPartyOpen}
        onOpenChange={setQuickPartyOpen}
        origin="purchase"
        kind={source === "supplier" ? "supplier" : "customer"}
        existingParties={parties.data ?? []}
        onSelected={setPartyId}
      />
      {/* Mounted on first use; each New item starts a fresh sheet. */}
      {newItemKey > 0 ? (
        <AddItemSheet
          key={newItemKey}
          purpose="purchase"
          open={newItemOpen}
          onOpenChange={setNewItemOpen}
          initialKind={itemKind}
          onSaved={({ variant }) => chooseNewItem(variant)}
        />
      ) : null}
      {postedPurchase ? (
        <section
          aria-labelledby="purchase-posted-title"
          className="flex w-full max-w-4xl min-w-0 flex-col gap-6"
        >
          <header className="flex flex-col gap-1">
            <SectionTitle
              level={2}
              id="purchase-posted-title"
              tabIndex={-1}
              className="outline-none"
            >
              Purchase {postedPurchase.docNumber} saved
            </SectionTitle>
            <p className="text-sm text-muted-foreground">
              Stock and what you owe the supplier are updated together.
            </p>
          </header>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              render={
                <Link
                  to="/documents/$documentId"
                  params={{ documentId: postedPurchase.id }}
                />
              }
            >
              View purchase
            </Button>
            <Button type="button" variant="outline" onClick={receiveAnother}>
              Receive another
            </Button>
          </div>
          <ReceivedLabels entries={receivedLabels} />
        </section>
      ) : (
        <StepFlow
          finalAction={
            <Button
              type="button"
              disabled={mutation.isPending || (!uncertain && !canPost)}
              onClick={() => submitPurchase()}
            >
              {mutation.isPending ? (
                <>
                  <Spinner data-icon="inline-start" />
                  Saving…
                </>
              ) : uncertain ? (
                "Try again"
              ) : (
                "Save purchase"
              )}
            </Button>
          }
          step={step}
          onStepChange={(next) => {
            if (step === 0 && next > 0) {
              markPeriodTouched()
              setReviewPeriodName(
                periods.data?.find((period) => period.id === periodId)?.name ??
                  "Selected accounting period unavailable"
              )
            }
            setStep(next)
          }}
          pending={postingLocked}
          steps={[
            {
              title: "Source",
              description: "Choose the date, accounting period and supplier.",
              valid: postingLocked || sourceValid,
              hint: "Enter a valid date, an open accounting period and a supplier or seller.",
            },
            {
              title: "Items",
              description: "Add the stock received now.",
              valid: postingLocked || itemsValid,
              hint: "Add at least one valid device or accessory.",
            },
            {
              title: "Payment",
              description: "What you paid and what you still owe.",
              valid: postingLocked || Boolean(canPost),
              hint: "Match payment to the purchase total. Credit requires a supplier.",
            },
            {
              title: "Review",
              description: "Check the stock and payment before saving.",
            },
          ]}
        >
          <StepPanel step={0}>
            <section className="flex flex-col gap-6">
              <header className="flex flex-col gap-1">
                <SectionTitle level={3} size="sm">
                  Who you bought from
                </SectionTitle>
                <p className="text-sm text-muted-foreground">
                  A direct purchase records stock already in hand. To order
                  stock for later, use purchase orders instead.
                </p>
              </header>
              <PostingDateFields
                date={transactionDate}
                idPrefix="purchase"
                pending={postingLocked}
              />
              <FieldGroup
                density="compact"
                className="grid @2xl/page-frame:grid-cols-2"
              >
                <Field>
                  <FieldLabel htmlFor="po-period">Accounting period</FieldLabel>
                  <AppSelect
                    id="po-period"
                    value={periodId}
                    onChange={(value) => {
                      markPeriodTouched()
                      setPeriodId(value)
                    }}
                    placeholder="Open accounting period"
                    options={(periods.data ?? [])
                      .filter((period) => period.status === "open")
                      .map((period) => ({
                        value: period.id,
                        label: period.name,
                      }))}
                  />
                </Field>
                <Field>
                  <FieldLabel id="po-source-label">Bought from</FieldLabel>
                  <ToggleGroup
                    variant="outline"
                    aria-labelledby="po-source-label"
                    value={[source]}
                    onValueChange={(next) => {
                      if (next.length > 0) {
                        setSource(next[0])
                        setPartyId("")
                      }
                    }}
                  >
                    <ToggleGroupItem value="supplier">Supplier</ToggleGroupItem>
                    <ToggleGroupItem value="individual">
                      Buy from customer
                    </ToggleGroupItem>
                  </ToggleGroup>
                </Field>
                <Field>
                  <FieldLabel htmlFor="po-party">
                    {source === "supplier"
                      ? "Supplier"
                      : "Customer selling to you"}
                  </FieldLabel>
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <AppSelect
                        id="po-party"
                        value={partyId}
                        onChange={setPartyId}
                        placeholder={
                          source === "supplier"
                            ? "Select supplier"
                            : "Select customer"
                        }
                        options={(parties.data ?? [])
                          .filter(
                            (party) =>
                              party.is_active &&
                              (source === "supplier"
                                ? party.is_supplier
                                : party.is_customer || party.is_supplier)
                          )
                          .map((party) => ({
                            value: party.id,
                            label: party.display_name,
                          }))}
                      />
                    </div>
                    {canAddParty ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setQuickPartyOpen(true)}
                      >
                        Add {source === "supplier" ? "supplier" : "seller"}
                      </Button>
                    ) : null}
                  </div>
                </Field>
              </FieldGroup>
            </section>
          </StepPanel>
          <StepPanel step={1}>
            <section className="flex flex-col gap-6">
              <header className="flex flex-col gap-1">
                <SectionTitle level={3} size="sm">
                  Items in this purchase
                </SectionTitle>
                <p className="text-sm text-muted-foreground">
                  {source === "supplier"
                    ? `Receiving from ${selectedParty?.display_name ?? "the chosen supplier"}.`
                    : `Buying from ${selectedParty?.display_name ?? "the chosen customer"}.`}
                </p>
              </header>
              <Tabs
                value={itemKind}
                onValueChange={(value) => {
                  if (value === "device" || value === "accessory") {
                    setItemKind(value)
                  }
                }}
                className="min-w-0"
              >
                <TabsList
                  aria-label="Item type"
                  className="w-full self-start sm:w-auto"
                >
                  <TabsTrigger value="device">Device</TabsTrigger>
                  <TabsTrigger value="accessory">Accessory</TabsTrigger>
                </TabsList>
                <TabsContent value="device">
                  <div className="flex flex-col gap-4 pt-2">
                    <FieldGroup
                      density="compact"
                      className="grid @2xl/page-frame:grid-cols-2"
                    >
                      <Field data-invalid={deviceVariantUnavailable}>
                        <FieldLabel htmlFor="po-variant">Device</FieldLabel>
                        <div className="flex items-center gap-2">
                          <div className="min-w-0 flex-1">
                            <AppSelect
                              id="po-variant"
                              value={variantId}
                              onChange={(value) => {
                                // Base UI may clear a value when refreshed options disappear.
                                if (!value) return
                                setVariantId(value)
                                const choice = deviceChoices.find(
                                  (option) => option.value === value
                                )
                                if (
                                  choice &&
                                  value !== selectedDeviceChoice?.value
                                ) {
                                  setSelectedDeviceChoice(choice)
                                }
                              }}
                              placeholder="Device"
                              options={deviceChoices}
                              aria-invalid={deviceVariantUnavailable}
                              aria-describedby={
                                deviceVariantUnavailable
                                  ? "po-variant-unavailable"
                                  : undefined
                              }
                            />
                          </div>
                          {canAddItem ? (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={openNewItem}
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
                        {deviceVariantUnavailable ? (
                          <FieldDescription id="po-variant-unavailable">
                            This device is no longer available. Choose another
                            device, or add it as a new item.
                          </FieldDescription>
                        ) : null}
                      </Field>
                      <Field>
                        <FieldLabel id="po-condition-label">
                          Condition
                        </FieldLabel>
                        <ToggleGroup
                          variant="outline"
                          aria-labelledby="po-condition-label"
                          value={[condition]}
                          onValueChange={(next) => {
                            if (next.length > 0) {
                              setCondition(next[0])
                            }
                          }}
                        >
                          <ToggleGroupItem value="new">New</ToggleGroupItem>
                          <ToggleGroupItem value="used">Used</ToggleGroupItem>
                          <ToggleGroupItem value="refurbished">
                            Refurbished
                          </ToggleGroupItem>
                        </ToggleGroup>
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="po-cost">Unit cost</FieldLabel>
                        <Input
                          id="po-cost"
                          aria-invalid={Boolean(intakeError)}
                          aria-describedby={
                            intakeError ? "po-intake-error" : undefined
                          }
                          value={unitCost}
                          onChange={(event) => setUnitCost(event.target.value)}
                          autoComplete="off"
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="po-imei1">IMEI 1</FieldLabel>
                        <DeviceIdentifierInput
                          id="po-imei1"
                          label="IMEI 1"
                          kind="imei"
                          invalid={Boolean(intakeError)}
                          describedBy={
                            intakeError ? "po-intake-error" : undefined
                          }
                          value={imei1}
                          onChange={setImei1}
                        />
                        <FieldDescription>
                          Scan the device label or paste its number. Saved when
                          you save the purchase.
                        </FieldDescription>
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="po-imei2">IMEI 2</FieldLabel>
                        <DeviceIdentifierInput
                          id="po-imei2"
                          label="IMEI 2"
                          kind="imei"
                          value={imei2}
                          onChange={setImei2}
                        />
                        <FieldDescription>
                          Optional second IMEI on same device.
                        </FieldDescription>
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="po-serial">Serial</FieldLabel>
                        <DeviceIdentifierInput
                          id="po-serial"
                          label="Serial"
                          kind="serial"
                          value={serial}
                          onChange={setSerial}
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="po-scope">
                          Brand the serial number belongs to
                        </FieldLabel>
                        <Input
                          id="po-scope"
                          value={serialScope}
                          onChange={(event) =>
                            setSerialScope(event.target.value)
                          }
                          autoComplete="off"
                        />
                      </Field>
                    </FieldGroup>
                    <Button type="button" variant="outline" onClick={addDevice}>
                      Add device
                    </Button>
                    {intakeError ? (
                      <p
                        id="po-intake-error"
                        role="alert"
                        className="text-sm text-destructive"
                      >
                        {intakeError}
                      </p>
                    ) : null}
                  </div>
                </TabsContent>
                <TabsContent value="accessory">
                  <div className="flex flex-col gap-4 pt-2">
                    <FieldGroup
                      density="compact"
                      className="grid @2xl/page-frame:grid-cols-2 @4xl/page-frame:grid-cols-4"
                    >
                      <Field>
                        <FieldLabel htmlFor="po-acc">Accessory</FieldLabel>
                        <div className="flex items-center gap-2">
                          <div className="min-w-0 flex-1">
                            <AppSelect
                              id="po-acc"
                              value={accVariant}
                              onChange={(value) => {
                                setAccVariant(value)
                                setAccPackId("")
                              }}
                              placeholder="Accessory"
                              options={quantity.map((variant) => ({
                                value: variant.id,
                                label: `${variant.sku} ${variant.name}${variant.base_unit_symbol ? ` · per ${variant.base_unit_symbol}` : ""}`,
                              }))}
                            />
                          </div>
                          {canAddItem ? (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={openNewItem}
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
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="po-aunit">Unit</FieldLabel>
                        <AppSelect
                          id="po-aunit"
                          value={accPackId}
                          onChange={setAccPackId}
                          placeholder={
                            selectedAccUnit
                              ? `Unit (${selectedAccUnit})`
                              : "Unit"
                          }
                          disabled={!accVariant}
                          options={[
                            {
                              value: "",
                              label: selectedAccUnit
                                ? `Unit (${selectedAccUnit})`
                                : "Unit",
                            },
                            ...selectedAccPacks.map((pack) => ({
                              value: pack.id,
                              label: `${pack.name} (${pack.symbol}) · ${pack.stock_numerator}/${pack.stock_denominator} ${selectedAccUnit ?? "stock"}`,
                            })),
                          ]}
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="po-aqty">
                          Quantity
                          {selectedAccPack
                            ? ` (${selectedAccPack.symbol})`
                            : selectedAccUnit
                              ? ` (${selectedAccUnit})`
                              : ""}
                        </FieldLabel>
                        <Input
                          id="po-aqty"
                          value={accQty}
                          onChange={(event) => setAccQty(event.target.value)}
                          autoComplete="off"
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="po-alot">
                          Supplier batch number (needed if the item tracks
                          batches)
                        </FieldLabel>
                        <Input
                          id="po-alot"
                          value={accLot}
                          onChange={(event) => setAccLot(event.target.value)}
                          autoComplete="off"
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="po-aexp">
                          Expiry (YYYY-MM-DD)
                        </FieldLabel>
                        <Input
                          id="po-aexp"
                          value={accExpiry}
                          onChange={(event) => setAccExpiry(event.target.value)}
                          autoComplete="off"
                          placeholder="Required if the item has an expiry date"
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="po-acost">
                          Unit cost
                          {selectedAccPack
                            ? ` per ${selectedAccPack.symbol}`
                            : ""}
                        </FieldLabel>
                        <Input
                          id="po-acost"
                          value={accCost}
                          onChange={(event) => setAccCost(event.target.value)}
                          autoComplete="off"
                        />
                      </Field>
                    </FieldGroup>
                    {selectedAccPack ? (
                      <p className="text-sm text-muted-foreground">
                        <bdi dir="ltr">
                          1 {selectedAccPack.symbol} ={" "}
                          {selectedAccPack.stock_numerator}/
                          {selectedAccPack.stock_denominator}{" "}
                          {selectedAccUnit ?? "stock"}
                        </bdi>
                        . The exact stock quantity is checked before the item is
                        added.
                      </p>
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        void (async () => {
                          const validQuantity =
                            /^\d+(?:\.\d{1,4})?$/.test(accQty.trim()) &&
                            Number(accQty) > 0
                          if (
                            !quantity.some(
                              (variant) => variant.id === accVariant
                            ) ||
                            !validQuantity ||
                            !parseStaffMoney(accCost)
                          ) {
                            toast.error(
                              "Choose an accessory, enter a quantity above zero (up to 4 decimals) and a cost"
                            )
                            return
                          }
                          if (accPackId) {
                            try {
                              const preview = await validateCatalogConversion({
                                pack_version_id: accPackId,
                                quantity: accQty.trim(),
                              })
                              toast.message(
                                `${accQty.trim()} ${selectedAccPack?.symbol ?? "pack"} = ${preview.stock_quantity} ${selectedAccUnit ?? "stock"}`
                              )
                            } catch (cause) {
                              toast.error(errorMessage(cause))
                              return
                            }
                          }
                          setAccessories((current) => [
                            ...current,
                            {
                              variant_id: accVariant,
                              quantity: accQty.trim(),
                              unit_cost: parseStaffMoney(accCost)!,
                              ...(accPackId
                                ? { pack_version_id: accPackId }
                                : {}),
                              ...(accLot.trim()
                                ? { supplier_lot_code: accLot.trim() }
                                : {}),
                              ...(accExpiry.trim()
                                ? { expiry_date: accExpiry.trim() }
                                : {}),
                            },
                          ])
                          setAccQty("1")
                          setAccCost("")
                        })()
                      }}
                    >
                      Add accessory
                    </Button>
                  </div>
                </TabsContent>
              </Tabs>
              <div className="flex flex-col gap-3">
                <div className="flex items-baseline justify-between gap-3">
                  <SectionTitle level={3} size="sm" id="purchase-items-title">
                    Added items
                  </SectionTitle>
                  <span className="text-sm text-muted-foreground">
                    {lineSummary}
                  </span>
                </div>
                {devices.length === 0 && accessories.length === 0 ? (
                  <RecordPanel
                    render={<p />}
                    variant="muted"
                    padding="default"
                    className="text-muted-foreground"
                  >
                    Add a device or accessory received from this customer or
                    supplier.
                  </RecordPanel>
                ) : (
                  <RecordPanel divided>
                    {devices.map((device, index) => (
                      <div
                        key={`${device.variant_id}-${index}`}
                        className="flex items-center justify-between gap-3 px-3 py-3 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium">
                            {serialized.find(
                              (variant) => variant.id === device.variant_id
                            )?.name ?? "Device"}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Device · <MoneyText value={device.unit_cost} />
                          </p>
                          <div className="flex flex-wrap gap-x-3 text-sm">
                            {device.identifiers.map(
                              (identifier, identifierIndex) => (
                                <DeviceIdentifierValue
                                  key={`${identifier.identifier_type}-${identifier.value}`}
                                  value={identifier.value}
                                  label={`Device ${index + 1} ${identifier.identifier_type === "imei" ? `IMEI ${identifierIndex + 1}` : "Serial"}`}
                                />
                              )
                            )}
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setDevices((current) =>
                              current.filter(
                                (_, itemIndex) => itemIndex !== index
                              )
                            )
                          }
                        >
                          Remove
                        </Button>
                      </div>
                    ))}
                    {accessories.map((line, index) => (
                      <div
                        key={`${line.variant_id}-${index}`}
                        className="flex items-center justify-between gap-3 px-3 py-3 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium">
                            {quantity.find(
                              (variant) => variant.id === line.variant_id
                            )?.name ?? "Accessory"}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Accessory · × {line.quantity}{" "}
                            {line.pack_version_id
                              ? ((unitProfiles.data ?? [])
                                  .flatMap((profile) => profile.packs)
                                  .find(
                                    (pack) => pack.id === line.pack_version_id
                                  )?.symbol ?? "pack")
                              : (quantity.find(
                                  (variant) => variant.id === line.variant_id
                                )?.base_unit_symbol ?? "unit")}{" "}
                            · <MoneyText value={line.unit_cost} />
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setAccessories((current) =>
                              current.filter(
                                (_, itemIndex) => itemIndex !== index
                              )
                            )
                          }
                        >
                          Remove
                        </Button>
                      </div>
                    ))}
                  </RecordPanel>
                )}
                <div className="flex items-center justify-between gap-3 text-sm font-medium">
                  <span>Draft total</span>
                  <span>
                    {draftTotal ? <MoneyText value={draftTotal} /> : "—"}
                  </span>
                </div>
              </div>
            </section>
          </StepPanel>
          <StepPanel step={2}>
            <section className="flex flex-col gap-6">
              <header className="flex flex-col gap-1">
                <SectionTitle level={3} size="sm">
                  Payment
                </SectionTitle>
                <p className="text-sm text-muted-foreground">
                  Payments must add up to the purchase total. For card, only the
                  terminal reference is saved, never the card number.
                </p>
              </header>
              <div className="flex items-center justify-between gap-4 border-b pb-3 text-base font-medium">
                <span>Purchase total</span>
                {draftTotal ? (
                  <MoneyText value={draftTotal} />
                ) : (
                  "Complete the previous step"
                )}
              </div>

              <PostingDateNotice date={transactionDate} />
              <SettlementFields
                value={settlement}
                onChange={setSettlement}
                allowOnAccount
                showCashSession
              />
            </section>
          </StepPanel>
          <StepPanel step={3}>
            <section className="flex flex-col gap-6">
              <PostingDateNotice date={transactionDate} />
              <PostingReview
                items={[
                  {
                    label: "Date",
                    value: transactionDate.reviewDate,
                  },
                  {
                    label: "Saved at",
                    value: "Set when you save",
                  },
                  { label: "Accounting period", value: reviewPeriodName },
                  { label: "Items", value: lineSummary },
                  {
                    label: "Draft total",
                    value: draftTotal ? <MoneyText value={draftTotal} /> : "—",
                  },
                  {
                    label: "Payment",
                    value: tenderTotal ? (
                      <MoneyText value={tenderTotal} />
                    ) : (
                      "invalid"
                    ),
                  },
                  {
                    label: "Payment matches total",
                    value:
                      draftTotal &&
                      tenderTotal &&
                      moneyEqual(draftTotal, tenderTotal) ? (
                        <Badge variant="secondary">Matches</Badge>
                      ) : (
                        <Badge variant="outline">Not yet</Badge>
                      ),
                  },
                  {
                    label: "Final totals",
                    value: "These totals change stock and what you owe.",
                  },
                ]}
                warning={
                  !periodId ||
                  !partyId ||
                  (devices.length === 0 && accessories.length === 0) ? (
                    <p className="text-sm text-muted-foreground">
                      {!periodId
                        ? "Choose an open accounting period before saving. "
                        : null}
                      {!partyId
                        ? "Choose a supplier or seller before saving. "
                        : null}
                      {devices.length === 0 && accessories.length === 0
                        ? "Add at least one item before saving."
                        : null}
                    </p>
                  ) : undefined
                }
              />
              {mutation.error ? <ErrorAlert error={mutation.error} /> : null}

              <p className="text-xs text-muted-foreground">
                If saving is interrupted, try again — the purchase won't be
                saved twice.
              </p>
            </section>
          </StepPanel>
        </StepFlow>
      )}
    </>
  )
}

function PurchaseReturnForm({
  initialOriginalId = "",
}: {
  initialOriginalId?: string
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [periodId, setPeriodId] = useState("")
  const [originalId, setOriginalId] = useState(initialOriginalId)
  const [selectedDevices, setSelectedDevices] = useState<string[]>([])
  const [accQty, setAccQty] = useState<Record<string, string>>({})
  const [capError, setCapError] = useState<string | null>(null)
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const returnKey = useIdempotencyKey("pr")
  const [step, setStep] = useState(0)
  const [reviewPeriodName, setReviewPeriodName] = useState("")
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
  })
  const attemptedCommand = useRef<{
    idempotency_key: string
    period_id: string
    original_purchase_id: string
    devices: { device_id: string }[]
    accessories: { variant_id: string; quantity: string }[]
    settlements: ReturnType<typeof buildSettlements>
  } | null>(null)
  const outcomeUnknown = useRef(false)
  const [uncertain, setUncertain] = useState(false)
  useRetainedPostingGuard(() => attemptedCommand.current !== null)
  const purchases = useQuery({
    queryKey: keys.documents("supplier_purchase"),
    queryFn: () => fetchDocuments("supplier_purchase"),
  })
  const buybacks = useQuery({
    queryKey: keys.documents("customer_purchase"),
    queryFn: () => fetchDocuments("customer_purchase"),
  })
  const priorReturnsQuery = useOriginReturnDocuments(originalId)
  const priorReturns = useMemo(
    () => priorReturnsQuery.data ?? [],
    [priorReturnsQuery.data]
  )
  const original = useQuery({
    queryKey: keys.document(originalId),
    queryFn: () => fetchDocument(originalId),
    enabled: Boolean(originalId),
  })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
  })
  const devices = useQuery({
    queryKey: keys.devices("available"),
    queryFn: () => fetchDevices({ status: "available" }),
  })
  const remaining = useMemo(() => {
    if (!original.data || !priorReturnsQuery.isSuccess) {
      return []
    }
    return remainingPurchaseAccessories(original.data, priorReturns)
  }, [original.data, priorReturns, priorReturnsQuery.isSuccess])
  const remainingDevices = useMemo(() => {
    if (!original.data || !priorReturnsQuery.isSuccess) {
      return []
    }
    return remainingPurchaseDevices(
      original.data,
      priorReturns,
      (devices.data ?? []).map((row) => row.id)
    )
  }, [original.data, priorReturns, devices.data, priorReturnsQuery.isSuccess])
  const originOptions = [
    ...(purchases.data ?? []),
    ...(buybacks.data ?? []),
  ].map((row) => ({
    value: row.id,
    label: `${row.doc_number} · ${row.doc_type === "supplier_purchase" ? "Purchase" : "Bought from customer"}`,
  }))
  if (
    original.data &&
    !originOptions.some((option) => option.value === original.data.id)
  ) {
    originOptions.unshift({
      value: original.data.id,
      label: `${original.data.doc_number} · ${original.data.doc_type === "supplier_purchase" ? "Purchase" : "Bought from customer"}`,
    })
  }

  const mutation = useMutation({
    mutationFn: async (
      command: NonNullable<typeof attemptedCommand.current>
    ) => {
      const document = await postPurchaseReturn(command)
      if (!document?.id || !document.doc_number)
        throw new Error(UNCERTAIN_OUTCOME_MESSAGE)
      return document
    },
    onError: (error) => {
      const keepCommand = outcomeUnknown.current || !isDefiniteRejection(error)
      outcomeUnknown.current = keepCommand
      setUncertain(keepCommand)
      if (!keepCommand) {
        attemptedCommand.current = null
        returnKey.rotate()
      }
    },
    onSuccess: async (document) => {
      attemptedCommand.current = null
      outcomeUnknown.current = false
      setUncertain(false)
      toast.success(`Saved ${document.doc_number}`)
      returnKey.rotate()
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(
            "Return saved. Reload the page to see the latest details."
          )
      })
      await navigate({
        to: "/documents/$documentId",
        params: { documentId: document.id },
      })
    },
  })

  const postingLocked = mutation.isPending || uncertain

  function submitReturn() {
    if (mutation.isPending) return
    if (attemptedCommand.current) {
      mutation.mutate(attemptedCommand.current)
      return
    }
    if (!canPostReturn) {
      setCapError(
        "Choose an open accounting period, the original purchase, a returned item and a payment above zero"
      )
      return
    }
    setCapError(null)
    const accessories = remaining.flatMap((line) => {
      const quantity = (accQty[line.variant_id] ?? "").trim()
      if (!quantity || !quantityPositive(quantity)) {
        return []
      }
      return [{ variant_id: line.variant_id, quantity }]
    })
    for (const line of remaining) {
      const quantity = (accQty[line.variant_id] ?? "").trim()
      if (!quantity) {
        continue
      }
      if (!isQuantityString(quantity)) {
        setCapError("Accessory quantity can have up to 4 decimals")
        return
      }
      if (
        line.stock_precision_class === "whole" &&
        !isWholeQuantity(quantity)
      ) {
        setCapError(
          "This accessory was bought in whole units, so enter a whole number"
        )
        return
      }
      if (accessoryQtyExceedsRemaining(quantity, line.remaining)) {
        setCapError(`Quantity is more than the ${line.remaining} remaining`)
        return
      }
    }
    const command = {
      idempotency_key: returnKey.key,
      period_id: periodId,
      original_purchase_id: originalId,
      devices: selectedDevices.map((device_id) => ({ device_id })),
      accessories,
      settlements: buildSettlements(settlement, true),
    }
    attemptedCommand.current = command
    mutation.mutate(command)
  }

  const tenderTotal = settlementsDraftTotal(settlement, true)
  const selectedAccessoryCount = remaining.filter((line) =>
    quantityPositive((accQty[line.variant_id] ?? "").trim())
  ).length
  const selectedCount = selectedDevices.length + selectedAccessoryCount
  const returnTotal = original.data
    ? selectedPurchaseReturnTotal(
        original.data,
        selectedDevices,
        accQty,
        priorReturns
      )
    : null
  const validReturnSelection =
    selectedDevices.every((id) =>
      remainingDevices.some((line) => line.device_id === id)
    ) &&
    remaining.every((line) => {
      const quantity = (accQty[line.variant_id] ?? "").trim()
      return (
        !quantity ||
        (isQuantityString(quantity) &&
          (line.stock_precision_class !== "whole" ||
            isWholeQuantity(quantity)) &&
          !accessoryQtyExceedsRemaining(quantity, line.remaining))
      )
    })
  const canPostReturn = Boolean(
    validReturnSelection &&
    periodId &&
    originalId &&
    !priorReturnsQuery.isPending &&
    !priorReturnsQuery.isError &&
    selectedCount > 0 &&
    hasValidSettlements(settlement, true) &&
    returnTotal &&
    moneyEqual(tenderTotal ?? "", returnTotal)
  )
  const selectedSummary =
    selectedCount === 0
      ? "Nothing selected"
      : [
          selectedDevices.length
            ? `${selectedDevices.length} device${selectedDevices.length === 1 ? "" : "s"}`
            : null,
          selectedAccessoryCount
            ? `${selectedAccessoryCount} accessor${selectedAccessoryCount === 1 ? "y" : "ies"}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ")

  return (
    <>
      <StepFlow
        step={step}
        onStepChange={(next) => {
          if (step === 0 && next > 0) {
            setReviewPeriodName(
              periods.data?.find((period) => period.id === periodId)?.name ??
                "Selected accounting period unavailable"
            )
          }
          setStep(next)
        }}
        finalAction={
          <Button
            type="button"
            disabled={mutation.isPending || (!uncertain && !canPostReturn)}
            onClick={submitReturn}
          >
            {mutation.isPending ? (
              <>
                <Spinner data-icon="inline-start" />
                Saving…
              </>
            ) : uncertain ? (
              "Try again"
            ) : (
              "Save return to supplier"
            )}
          </Button>
        }
        pending={postingLocked}
        steps={[
          {
            title: "Return items",
            description: "Choose a purchase and the items to return.",
            valid:
              postingLocked ||
              Boolean(
                validReturnSelection &&
                periodId &&
                originalId &&
                selectedCount > 0 &&
                returnTotal
              ),
            hint: "Choose an accounting period, a purchase and valid return items.",
          },
          {
            title: "Refund details",
            description: "Record the refund from the supplier.",
            valid: postingLocked || Boolean(canPostReturn),
            hint: "Enter valid refunds matching the return amount.",
          },
          {
            title: "Review return to supplier",
            description: "Check the purchase and refund before saving.",
          },
        ]}
      >
        <StepPanel step={0}>
          <section className="flex flex-col gap-6">
            <FieldGroup
              density="compact"
              className="grid @2xl/page-frame:grid-cols-2"
            >
              <PeriodField
                id="pr-period"
                value={periodId}
                onChange={setPeriodId}
              />
              <Field>
                <FieldLabel htmlFor="pr-origin">Original purchase</FieldLabel>
                <AppSelect
                  id="pr-origin"
                  value={originalId}
                  onChange={(value) => {
                    setOriginalId(value)
                    setSelectedDevices([])
                    setAccQty({})
                    setCapError(null)
                    setSettlement(EMPTY_SETTLEMENT)
                  }}
                  placeholder="Saved purchase"
                  options={originOptions}
                />
              </Field>
            </FieldGroup>
            {!original.data ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <HugeiconsIcon icon={Package01Icon} />
                  </EmptyMedia>
                  <EmptyTitle>No purchase selected</EmptyTitle>
                  <EmptyDescription>
                    Choose a saved purchase to see remaining accessory
                    quantities and available devices.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : null}
            {originalId && priorReturnsQuery.isPending ? (
              <p className="text-sm text-muted-foreground">
                Loading prior returns…
              </p>
            ) : priorReturnsQuery.isError ? (
              <ErrorAlert
                error={priorReturnsQuery.error}
                title="Could not load prior returns"
                onRetry={() => void priorReturnsQuery.refetch()}
              />
            ) : null}
            {original.data &&
            priorReturnsQuery.isSuccess &&
            remaining.length > 0 ? (
              <FieldSet density="compact">
                <FieldLegend>Accessories</FieldLegend>
                <ItemGroup>
                  {remaining.map((line) => {
                    const variant = (variants.data ?? []).find(
                      (row) => row.id === line.variant_id
                    )
                    const posted = original.data?.lines.find(
                      (row) =>
                        row.line_kind === "accessory" &&
                        row.variant_id === line.variant_id
                    )?.identity
                    const name =
                      [posted?.product_name, posted?.variant_name]
                        .filter(Boolean)
                        .join(" ") ||
                      variant?.name ||
                      "Accessory"
                    const sku = posted?.sku ?? variant?.sku
                    const unit =
                      posted?.base_unit_symbol ?? variant?.base_unit_symbol
                    const quantity = accQty[line.variant_id] ?? ""
                    const invalid =
                      Boolean(quantity.trim()) &&
                      (!isQuantityString(quantity.trim()) ||
                        (line.stock_precision_class === "whole" &&
                          !isWholeQuantity(quantity.trim())) ||
                        accessoryQtyExceedsRemaining(
                          quantity.trim(),
                          line.remaining
                        ))
                    const errorId = `pr-acc-error-${line.variant_id}`
                    return (
                      <Item
                        key={line.variant_id}
                        role="listitem"
                        variant="muted"
                        size="sm"
                        className="flex-nowrap items-start"
                      >
                        <ItemContent className="min-w-0">
                          <ItemTitle variant="multiline">{name}</ItemTitle>
                          {sku ? (
                            <ItemDescription>Item code {sku}</ItemDescription>
                          ) : null}
                          <ItemDescription>
                            Remaining {line.remaining}
                            {unit ? ` ${unit}` : ""}
                          </ItemDescription>
                        </ItemContent>
                        <Field className="w-28 shrink-0" data-invalid={invalid}>
                          <FieldLabel htmlFor={`pr-acc-${line.variant_id}`}>
                            Return quantity
                          </FieldLabel>
                          <Input
                            id={`pr-acc-${line.variant_id}`}
                            aria-label={`Return quantity for ${name}, remaining ${line.remaining}`}
                            aria-invalid={invalid}
                            aria-describedby={invalid ? errorId : undefined}
                            inputMode="decimal"
                            placeholder="0"
                            value={quantity}
                            onChange={(event) =>
                              setAccQty((current) => ({
                                ...current,
                                [line.variant_id]: event.target.value,
                              }))
                            }
                            autoComplete="off"
                          />
                          {invalid ? (
                            <FieldError id={errorId}>
                              {line.stock_precision_class === "whole" &&
                              isQuantityString(quantity.trim()) &&
                              !isWholeQuantity(quantity.trim())
                                ? "Use a whole quantity."
                                : `Enter a valid quantity up to ${line.remaining}.`}
                            </FieldError>
                          ) : null}
                        </Field>
                      </Item>
                    )
                  })}
                </ItemGroup>
              </FieldSet>
            ) : null}
            {original.data &&
            priorReturnsQuery.isSuccess &&
            remainingDevices.length > 0 ? (
              <FieldSet density="compact">
                <FieldLegend>Devices</FieldLegend>
                <ItemGroup>
                  {remainingDevices.map((line) => {
                    const device = (devices.data ?? []).find(
                      (row) => row.id === line.device_id
                    )
                    const variant = (variants.data ?? []).find(
                      (row) => row.id === device?.variant_id
                    )
                    const posted = original.data?.lines.find(
                      (row) => row.device_id === line.device_id
                    )?.identity
                    const name =
                      [posted?.product_name, posted?.variant_name]
                        .filter(Boolean)
                        .join(" ") ||
                      variant?.name ||
                      "Device"
                    const sku = posted?.sku ?? variant?.sku
                    const ident = posted?.imeis?.length
                      ? posted.imeis.join(" / ")
                      : posted?.serial ||
                        device?.identifiers
                          .map((item) => item.value)
                          .join(" / ") ||
                        ""
                    const label = [[sku, name].filter(Boolean).join(" "), ident]
                      .filter(Boolean)
                      .join(" · ")
                    const fieldId = `pr-dev-${line.device_id}`
                    return (
                      <Item
                        key={line.device_id}
                        role="listitem"
                        variant="muted"
                        size="sm"
                      >
                        <Field orientation="horizontal">
                          <Checkbox
                            id={fieldId}
                            aria-label={label}
                            checked={selectedDevices.includes(line.device_id)}
                            onCheckedChange={(next) =>
                              setSelectedDevices((current) =>
                                next
                                  ? [...current, line.device_id]
                                  : current.filter(
                                      (id) => id !== line.device_id
                                    )
                              )
                            }
                          />
                          <ItemContent className="min-w-0">
                            <FieldLabel htmlFor={fieldId} className="sr-only">
                              {label}
                            </FieldLabel>
                            <ItemTitle variant="multiline">{name}</ItemTitle>
                            {sku ? (
                              <ItemDescription>Item code {sku}</ItemDescription>
                            ) : null}
                            {ident ? (
                              <ItemDescription
                                variant="multiline"
                                className="break-all"
                              >
                                {ident}
                              </ItemDescription>
                            ) : null}
                          </ItemContent>
                        </Field>
                      </Item>
                    )
                  })}
                </ItemGroup>
              </FieldSet>
            ) : null}
            {original.data &&
            priorReturnsQuery.isSuccess &&
            devices.isSuccess &&
            remaining.length === 0 &&
            remainingDevices.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <HugeiconsIcon icon={Package01Icon} />
                  </EmptyMedia>
                  <EmptyTitle>No returnable items</EmptyTitle>
                  <EmptyDescription>
                    This purchase has no remaining accessory quantities or
                    available devices.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : null}
            <div
              className="flex flex-wrap items-center justify-between gap-3 text-sm"
              aria-live="polite"
            >
              <span>{selectedSummary}</span>
              {returnTotal ? (
                <span className="font-medium">
                  Return total <MoneyText value={returnTotal} />
                </span>
              ) : null}
            </div>
          </section>
        </StepPanel>
        <StepPanel step={1}>
          <section className="flex flex-col gap-6">
            <header className="flex flex-col gap-1">
              <SectionTitle level={3} size="sm">
                Refund method
              </SectionTitle>
              <p className="text-sm text-muted-foreground">
                Match the refund to the return total. On-account refunds reduce
                what you owe the supplier; for card refunds only the terminal
                reference is saved.
              </p>
            </header>
            <div className="flex items-center justify-between gap-4 border-b pb-3 text-base font-medium">
              <span>Refund due</span>
              {returnTotal ? (
                <MoneyText value={returnTotal} />
              ) : (
                "Complete the previous step"
              )}
            </div>

            <SettlementFields
              value={settlement}
              onChange={setSettlement}
              allowOnAccount
              showCashSession
            />
          </section>
        </StepPanel>
        <StepPanel step={2}>
          <section className="flex flex-col gap-6">
            <PostingReview
              items={[
                { label: "Accounting period", value: reviewPeriodName },
                {
                  label: "Original",
                  value: original.data
                    ? original.data.doc_number
                    : "No purchase selected",
                },
                { label: "Selected", value: selectedSummary },
                {
                  label: "Payment",
                  value: tenderTotal ? (
                    <MoneyText value={tenderTotal} />
                  ) : (
                    "invalid"
                  ),
                },
              ]}
              warning={
                !periodId || !originalId || selectedCount === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {!periodId
                      ? "Choose an open accounting period before saving. "
                      : null}
                    {!originalId ? "Select an original purchase. " : null}
                    {selectedCount === 0
                      ? "Select at least one remaining line."
                      : null}
                  </p>
                ) : undefined
              }
            />
            <div
              className="min-h-11 transition-opacity duration-200 motion-reduce:transition-none"
              aria-live="polite"
            >
              {capError ? (
                <p role="alert" className="text-sm text-destructive">
                  {capError}
                </p>
              ) : null}
            </div>
            {uncertain ? (
              <p role="status" className="text-sm text-muted-foreground">
                We couldn't confirm this was saved. Try again — it won't be
                saved twice — before leaving.
              </p>
            ) : null}
            {mutation.error ? <ErrorAlert error={mutation.error} /> : null}
          </section>
        </StepPanel>
      </StepFlow>
    </>
  )
}
