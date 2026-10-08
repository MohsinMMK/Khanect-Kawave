import { businessQueryKey } from "@/lib/session-runtime"
import { useNewSale } from "@/features/sell/use-new-sale"
import { CenteredWorkspaceHeader } from "@/components/workspace-heading"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { useEffect, useMemo, useRef, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Package01Icon } from "@hugeicons/core-free-icons"
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { MoneyText } from "@/components/money-text"
import { InvoiceBrowser, InvoiceRegisterTabs } from "./invoice-browser"
import { InvoiceDraftsList } from "@/features/invoices/invoice-drafts-list"
import { PeriodField } from "@/components/period-field"
import { PostingReview } from "@/components/posting-review"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { SettlementFields } from "@/components/settlement-fields"
import { Button } from "@/components/ui/button"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { Checkbox } from "@/components/ui/checkbox"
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
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { formatPostedOn } from "@/lib/posted-on"
import {
  fetchDevices,
  fetchDocument,
  fetchDocumentPage,
  fetchDocuments,
  fetchParties,
  fetchServices,
  fetchVariants,
  postSaleReturn,
  previewSaleReturn,
} from "@/lib/api"
import { useOriginReturnDocuments } from "@/lib/document-list"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  isQuantityString,
  isWholeQuantity,
  moneyEqual,
  quantityPositive,
} from "@/lib/money"
import { keys } from "@/lib/query-keys"
import type { LineIdentityView } from "@/lib/types"
import {
  saleReturnNetPreview,
  selectedSaleReturnGross,
} from "@/lib/return-preview"
import {
  qtyExceedsRemaining,
  remainingSaleAccessories,
  remainingSaleDevices,
  remainingSaleServices,
  type RemainingSaleAccessory,
} from "@/lib/sale-return"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"

function accessoryQuantityError(
  line: RemainingSaleAccessory,
  name: string,
  raw: string | undefined
): string | null {
  const quantity = (raw ?? "").trim()
  if (!quantity) {
    return null
  }
  if (!isQuantityString(quantity)) {
    return `${name}: Accessory qty must be a decimal up to 4 places`
  }
  if (line.stock_precision_class === "whole" && !isWholeQuantity(quantity)) {
    return `${name}: Original whole-stock sale requires an integer accessory qty`
  }
  if (qtyExceedsRemaining(quantity, line.remaining)) {
    return `${name}: Qty exceeds remaining ${line.remaining} for that accessory`
  }
  return null
}

function postedItemName(identity: LineIdentityView, unavailable: string) {
  return (
    [...new Set([identity.product_name, identity.variant_name])]
      .filter(Boolean)
      .join(" ") || unavailable
  )
}

/** `/invoices` search: defaults (Invoices tab, all dates) stay out of the URL. */
export type InvoicesSearch = {
  tab?: "returns" | "drafts"
  q?: string
  date?: "today"
  /** Opens the guided return for this original invoice. */
  returnFor?: string
}

type RegisterTab = "invoices" | "returns" | "drafts" | "new-return"

function listTab(tab: InvoicesSearch["tab"]): RegisterTab {
  return tab ?? "invoices"
}

function registerTab(search: InvoicesSearch): RegisterTab {
  return search.returnFor ? "new-return" : listTab(search.tab)
}

export function SalesWorkspace({
  search = {},
  onSearchChange,
}: {
  search?: InvoicesSearch
  /** Writes changed register state back to the URL (replacing history). */
  onSearchChange?: (patch: Partial<InvoicesSearch>) => void
} = {}) {
  const { openSale, warmSale } = useNewSale()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const initialOriginalId = search.returnFor
  const [activeTab, setActiveTabState] = useState<RegisterTab>(() =>
    registerTab(search)
  )
  const latestSearchChange = useRef(onSearchChange)
  useEffect(() => {
    latestSearchChange.current = onSearchChange
  })
  function setActiveTab(next: RegisterTab, originalForReturn?: string) {
    setActiveTabState(next)
    latestSearchChange.current?.(
      next === "new-return"
        ? { returnFor: originalForReturn }
        : {
            tab: next === "returns" || next === "drafts" ? next : undefined,
            returnFor: undefined,
          }
    )
  }
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: activeTab === "new-return",
  })
  const services = useQuery({
    queryKey: keys.services,
    queryFn: fetchServices,
    enabled: activeTab === "new-return",
  })
  const devices = useQuery({
    queryKey: keys.devices("all"),
    queryFn: () => fetchDevices(),
    enabled: activeTab === "new-return",
  })
  const [periodId, setPeriodId] = useState("")
  const [originalId, setOriginalId] = useState(initialOriginalId ?? "")
  const [selectedDevices, setSelectedDevices] = useState<string[]>([])
  const [accQty, setAccQty] = useState<Record<string, string>>({})
  const [selectedServices, setSelectedServices] = useState<string[]>([])
  const [capError, setCapError] = useState<string | null>(null)
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    newIdempotencyKey("sr")
  )
  const sales = useQuery({
    queryKey: keys.documents("sale"),
    queryFn: () => fetchDocuments("sale"),
    enabled: activeTab === "new-return",
  })
  const [readerSearch, setReaderSearch] = useState(search.q ?? "")
  const [debouncedReaderSearch, setDebouncedReaderSearch] = useState(
    search.q ?? ""
  )
  const [readerDateRange, setReaderDateRange] = useState<string>(
    search.date ?? "all"
  )
  const urlQuery = search.q ?? ""
  const latestUrlQuery = useRef(urlQuery)
  useEffect(() => {
    latestUrlQuery.current = urlQuery
  })
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedReaderSearch(readerSearch)
      const next = readerSearch.trim()
      if (next !== latestUrlQuery.current.trim())
        latestSearchChange.current?.({ q: next || undefined })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [readerSearch])
  // Adopt filters changed from outside the page (for example a link to plain
  // /invoices); this page's own debounced writes already match its state.
  const urlDate = search.date ?? "all"
  const [previousUrlFilters, setPreviousUrlFilters] = useState({
    q: urlQuery,
    date: urlDate,
    tab: search.tab,
  })
  if (
    previousUrlFilters.q !== urlQuery ||
    previousUrlFilters.date !== urlDate ||
    previousUrlFilters.tab !== search.tab
  ) {
    setPreviousUrlFilters({ q: urlQuery, date: urlDate, tab: search.tab })
    if (urlQuery.trim() !== debouncedReaderSearch.trim()) {
      setReaderSearch(urlQuery)
      setDebouncedReaderSearch(urlQuery)
    }
    if (urlDate !== readerDateRange) setReaderDateRange(urlDate)
    if (activeTab !== "new-return") setActiveTabState(listTab(search.tab))
  }
  const todayInQatar = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Qatar",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
  const readerScope = activeTab === "returns" ? "sale_return" : "sale"
  const readerFilter = JSON.stringify({
    readerScope,
    debouncedReaderSearch,
    readerDateRange,
    todayInQatar,
  })
  const documentPages = useInfiniteQuery({
    queryKey: keys.documentPages(readerFilter),
    queryFn: ({ pageParam }) =>
      fetchDocumentPage({
        scope: readerScope,
        search: debouncedReaderSearch,
        date_from: readerDateRange === "today" ? todayInQatar : undefined,
        date_to: readerDateRange === "today" ? todayInQatar : undefined,
        offset: pageParam,
        limit: 50,
      }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, pages) =>
      lastPage.has_more
        ? pages.reduce((count, page) => count + page.rows.length, 0)
        : undefined,
    enabled: activeTab !== "new-return" && activeTab !== "drafts",
  })
  const readerDocuments =
    documentPages.data?.pages.flatMap((page) => page.rows) ?? []

  const returnPanel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (activeTab !== "new-return") return
    const frame = requestAnimationFrame(() =>
      returnPanel.current?.querySelector<HTMLHeadingElement>("h2")?.focus()
    )
    return () => cancelAnimationFrame(frame)
  }, [activeTab])

  const [previousOriginalId, setPreviousOriginalId] =
    useState(initialOriginalId)
  if (previousOriginalId !== initialOriginalId) {
    setPreviousOriginalId(initialOriginalId)
    if (initialOriginalId) {
      if (initialOriginalId !== originalId || activeTab !== "new-return") {
        setOriginalId(initialOriginalId)
        setSelectedDevices([])
        setAccQty({})
        setSelectedServices([])
        setCapError(null)
        setSettlement(EMPTY_SETTLEMENT)
      }
      setActiveTabState("new-return")
    } else if (activeTab === "new-return") {
      setActiveTabState(listTab(search.tab))
    }
  }

  const original = useQuery({
    queryKey: keys.document(originalId),
    queryFn: () => fetchDocument(originalId),
    enabled: Boolean(originalId),
  })
  const priorReturnsQuery = useOriginReturnDocuments(originalId)
  const priorReturns = useMemo(
    () => priorReturnsQuery.data ?? [],
    [priorReturnsQuery.data]
  )

  const remainingDevices = useMemo(() => {
    if (!original.data || !priorReturnsQuery.isSuccess) {
      return []
    }
    return remainingSaleDevices(original.data, priorReturns)
  }, [original.data, priorReturns, priorReturnsQuery.isSuccess])
  const remainingAccessories = useMemo(() => {
    if (!original.data || !priorReturnsQuery.isSuccess) {
      return []
    }
    return remainingSaleAccessories(original.data, priorReturns)
  }, [original.data, priorReturns, priorReturnsQuery.isSuccess])
  const remainingServices = useMemo(() => {
    if (!original.data || !priorReturnsQuery.isSuccess) {
      return []
    }
    return remainingSaleServices(original.data, priorReturns)
  }, [original.data, priorReturns, priorReturnsQuery.isSuccess])

  const originOptions = useMemo(() => {
    const partyName = (partyId: string | null, partyLabel?: string | null) =>
      partyLabel ||
      (parties.data ?? []).find((party) => party.id === partyId)?.display_name
    const options = (sales.data ?? [])
      .filter((row) => row.status === "posted")
      .map((row) => ({
        value: row.id,
        label: `${row.doc_number}${partyName(row.party_id, row.party_name) ? ` · ${partyName(row.party_id, row.party_name)}` : ""}${row.posted_at ? ` · ${formatPostedOn(row.posted_at)}` : ""} · ${row.total}`,
      }))
    const selectedOriginal = original.data
    if (
      selectedOriginal?.doc_type === "sale" &&
      !options.some((option) => option.value === selectedOriginal.id)
    ) {
      options.unshift({
        value: selectedOriginal.id,
        label: `${selectedOriginal.doc_number}${partyName(selectedOriginal.party_id) ? ` · ${partyName(selectedOriginal.party_id)}` : ""}${selectedOriginal.posted_at ? ` · ${formatPostedOn(selectedOriginal.posted_at)}` : ""}`,
      })
    }
    return options
  }, [sales.data, parties.data, original.data])

  const mutation = useMutation({
    mutationFn: postSaleReturn,
    onSuccess: async (document) => {
      toast.success(`Posted ${document.doc_number}`)
      setIdempotencyKey(newIdempotencyKey("sr"))
      void queryClient.invalidateQueries({
        queryKey: businessQueryKey(["documents"]),
      })
      void queryClient.invalidateQueries({
        queryKey: businessQueryKey(["devices"]),
      })
      await navigate({
        to: "/documents/$documentId",
        params: { documentId: document.id },
      })
    },
  })

  function clearDependent(nextOriginalId: string) {
    setOriginalId(nextOriginalId)
    setSelectedDevices([])
    setAccQty({})
    setSelectedServices([])
    setCapError(null)
    setSettlement(EMPTY_SETTLEMENT)
  }

  function submitReturn() {
    if (!canPostReturn) {
      setCapError(
        "Open period, original, returned line, and positive tender required"
      )
      return
    }
    setCapError(null)
    const accessories = remainingAccessories.flatMap((line) => {
      const quantity = (accQty[line.variant_id] ?? "").trim()
      if (!quantity || !quantityPositive(quantity)) {
        return []
      }
      return [{ variant_id: line.variant_id, quantity }]
    })
    for (const line of remainingAccessories) {
      const quantity = (accQty[line.variant_id] ?? "").trim()
      if (!quantity) {
        continue
      }
      if (!isQuantityString(quantity)) {
        setCapError("Accessory qty must be a decimal up to 4 places")
        return
      }
      if (
        line.stock_precision_class === "whole" &&
        !isWholeQuantity(quantity)
      ) {
        setCapError(
          "Original whole-stock sale requires an integer accessory qty"
        )
        return
      }
      if (qtyExceedsRemaining(quantity, line.remaining)) {
        setCapError(
          `Qty exceeds remaining ${line.remaining} for that accessory`
        )
        return
      }
    }
    mutation.mutate({
      idempotency_key: idempotencyKey,
      period_id: periodId,
      original_sale_id: originalId,
      devices: selectedDevices.map((device_id) => ({ device_id })),
      accessories,
      services: selectedServices.flatMap((service_id) => {
        const line = remainingServices.find(
          (item) => item.service_id === service_id
        )
        if (!line) {
          return []
        }
        return [{ service_id, quantity: line.remaining }]
      }),
      settlements: buildSettlements(settlement, true),
    })
  }

  const tenderTotal = settlementsDraftTotal(settlement, true)
  const selectedAccessoryCount = remainingAccessories.filter((line) =>
    quantityPositive((accQty[line.variant_id] ?? "").trim())
  ).length
  const selectedCount =
    selectedDevices.length + selectedAccessoryCount + selectedServices.length
  const returnGross = original.data
    ? selectedSaleReturnGross(
        original.data,
        selectedDevices,
        accQty,
        selectedServices,
        Object.fromEntries(
          remainingServices.map((line) => [line.service_id, line.remaining])
        ),
        priorReturns
      )
    : null
  const usesLineEntitlements = Boolean(
    original.data?.lines.some((line) => line.pricing?.net_entitlement)
  )
  const returnPreview = useQuery({
    queryKey: businessQueryKey([
      "sale-return-preview",
      originalId,
      selectedDevices,
      accQty,
      selectedServices,
    ]),
    queryFn: () =>
      previewSaleReturn({
        original_sale_id: originalId,
        devices: selectedDevices.map((device_id) => ({ device_id })),
        accessories: remainingAccessories.flatMap((line) => {
          const quantity = (accQty[line.variant_id] ?? "").trim()
          return quantityPositive(quantity)
            ? [{ variant_id: line.variant_id, quantity }]
            : []
        }),
        services: selectedServices.map((service_id) => ({
          service_id,
          quantity: remainingServices.find(
            (line) => line.service_id === service_id
          )?.remaining,
        })),
      }),
    enabled: Boolean(
      usesLineEntitlements &&
      originalId &&
      (selectedDevices.length > 0 ||
        selectedServices.length > 0 ||
        Object.values(accQty).some((value) => quantityPositive(value.trim())))
    ),
  })
  const returnPreviewReady =
    !usesLineEntitlements ||
    (returnPreview.isSuccess &&
      !returnPreview.isFetching &&
      !returnPreview.isError)
  const returnNet = usesLineEntitlements
    ? returnPreviewReady
      ? (returnPreview.data?.net ?? null)
      : null
    : original.data && returnGross
      ? saleReturnNetPreview(original.data, priorReturns, returnGross)
      : null
  const validReturnSelection =
    selectedDevices.every((id) =>
      remainingDevices.some((line) => line.device_id === id)
    ) &&
    remainingAccessories.every((line) => {
      const quantity = (accQty[line.variant_id] ?? "").trim()
      return (
        !quantity ||
        (isQuantityString(quantity) &&
          (line.stock_precision_class !== "whole" ||
            isWholeQuantity(quantity)) &&
          !qtyExceedsRemaining(quantity, line.remaining))
      )
    }) &&
    selectedServices.every((id) =>
      remainingServices.some((line) => line.service_id === id)
    )
  const canPostReturn = Boolean(
    validReturnSelection &&
    periodId &&
    originalId &&
    !priorReturnsQuery.isPending &&
    !priorReturnsQuery.isError &&
    selectedCount > 0 &&
    returnPreviewReady &&
    returnNet !== null &&
    (returnNet === "0.00" || hasValidSettlements(settlement, true)) &&
    moneyEqual(tenderTotal ?? "", returnNet)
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
          selectedServices.length
            ? `${selectedServices.length} service${selectedServices.length === 1 ? "" : "s"}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ")

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <CenteredWorkspaceHeader
        title="Invoices"
        leading={<SidebarTrigger className="relative z-10 size-11 shrink-0" />}
        trailing={
          <div className="relative z-10 ms-auto flex items-center gap-4">
            <time
              dir="ltr"
              className="hidden text-sm text-foreground/70 md:inline"
            >
              {new Intl.DateTimeFormat("en-GB", {
                dateStyle: "full",
                timeZone: "Asia/Qatar",
              }).format(new Date())}
            </time>
            <Button
              size="header-action"
              className="max-md:hidden"
              aria-label="New sale"
              onClick={() => openSale()}
              onPointerEnter={warmSale}
              onFocus={warmSale}
            >
              New sale
            </Button>
          </div>
        }
      />
      {activeTab === "drafts" ? (
        <InvoiceDraftsList
          tabs={
            <InvoiceRegisterTabs
              value="drafts"
              onValueChange={(value) =>
                setActiveTab(
                  value === "returns" || value === "drafts" ? value : "invoices"
                )
              }
            />
          }
        />
      ) : (
        <InvoiceBrowser
          showEmptyNewSaleAction={false}
          documents={readerDocuments}
          parties={parties.data ?? []}
          kind={activeTab === "returns" ? "returns" : "invoices"}
          onKindChange={(kind) =>
            setActiveTab(
              kind === "returns" || kind === "drafts" ? kind : "invoices"
            )
          }
          onReturn={(id) => {
            clearDependent(id)
            setActiveTab("new-return", id)
          }}
          search={readerSearch}
          dateRange={readerDateRange}
          pending={documentPages.isPending || parties.isPending}
          error={
            (documentPages.isPending ? documentPages.error : null) ||
            parties.error
          }
          onRetry={() => {
            void documentPages.refetch()
            void parties.refetch()
          }}
          onFiltersChange={(nextSearch, dateRange) => {
            setReaderSearch(nextSearch)
            if (dateRange !== readerDateRange) {
              setReaderDateRange(dateRange)
              latestSearchChange.current?.({
                date: dateRange === "today" ? "today" : undefined,
              })
            }
          }}
          hasMore={Boolean(documentPages.hasNextPage)}
          onLoadMore={() => void documentPages.fetchNextPage()}
          loadingMore={documentPages.isFetchingNextPage}
          loadMoreError={documentPages.isFetchNextPageError}
        />
      )}
      <FormSheet
        open={activeTab === "new-return"}
        onOpenChange={(open) => {
          if (!open) setActiveTab("invoices")
        }}
        title={`Return for ${original.data?.doc_number ?? "invoice"}`}
        description="Choose items, refund, and review before posting."
        size="lg"
        pending={mutation.isPending}
        footer={null}
        showMobileClose={false}
      >
        <div ref={returnPanel} className="flex min-h-full flex-col gap-5">
          {usesLineEntitlements && selectedCount > 0 ? (
            returnPreview.isFetching || returnPreview.isPending ? (
              <LoadingBlock label="Checking return refund" />
            ) : returnPreview.isError ? (
              <ErrorAlert
                error={returnPreview.error}
                title="Could not check return refund"
                recovery="Your invoice and items are retained. Retry the refund check before continuing."
                retryLabel="Retry refund check"
                onRetry={() => void returnPreview.refetch()}
              />
            ) : null
          ) : null}
          <StepFlow
            pending={mutation.isPending}
            fill
            onClose={() => setActiveTab("invoices")}
            finalAction={
              <Button
                type="button"
                disabled={mutation.isPending || !canPostReturn}
                onClick={submitReturn}
              >
                {mutation.isPending ? (
                  <>
                    <Spinner data-icon="inline-start" />
                    Posting…
                  </>
                ) : (
                  "Post return"
                )}
              </Button>
            }
            steps={[
              {
                title: "Choose return items",
                description:
                  "Select an invoice and the remaining items to return.",
                valid: Boolean(
                  validReturnSelection &&
                  periodId &&
                  originalId &&
                  selectedCount > 0 &&
                  returnPreviewReady &&
                  returnNet !== null
                ),
                hint: "Choose a period, an invoice, and valid return items.",
              },
              {
                title: "Refund details",
                description: "Record a refund matching the selected return.",
                valid: Boolean(canPostReturn),
                hint: "Enter valid refunds matching the return amount.",
              },
              {
                title: "Review return",
                description:
                  "Check the selected invoice and refund before posting.",
              },
            ]}
          >
            <StepPanel step={0}>
              <section className="flex flex-col gap-5">
                <p className="text-sm text-muted-foreground">
                  Choose quantities from the original invoice. Returned devices
                  are held for inspection.
                </p>
                <FieldGroup density="compact" layout="responsive-two-column">
                  <PeriodField
                    id="sr-period"
                    value={periodId}
                    onChange={setPeriodId}
                  />
                  <Field>
                    <FieldLabel htmlFor="sr-origin">
                      Original invoice
                    </FieldLabel>
                    <AppSelect
                      id="sr-origin"
                      value={originalId}
                      onChange={clearDependent}
                      placeholder="Posted sale"
                      options={originOptions}
                    />
                  </Field>
                </FieldGroup>
                {originalId && original.isPending ? (
                  <LoadingBlock label="Loading original invoice" />
                ) : originalId && original.isError ? (
                  <ErrorAlert
                    error={original.error}
                    title="Could not load original invoice"
                    onRetry={() => void original.refetch()}
                  />
                ) : original.data ? (
                  <p className="text-sm text-foreground/80">
                    Invoice {original.data.doc_number} · Remaining items account
                    for posted returns.
                  </p>
                ) : (
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <HugeiconsIcon icon={Package01Icon} />
                      </EmptyMedia>
                      <EmptyTitle>No invoice selected</EmptyTitle>
                      <EmptyDescription>
                        Choose a posted sale to see remaining devices,
                        accessories, and services.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )}
                {originalId && priorReturnsQuery.isPending ? (
                  <LoadingBlock label="Loading prior returns" />
                ) : priorReturnsQuery.isError ? (
                  <ErrorAlert
                    error={priorReturnsQuery.error}
                    title="Could not load prior returns"
                    onRetry={() => void priorReturnsQuery.refetch()}
                  />
                ) : null}
                {original.data &&
                priorReturnsQuery.isSuccess &&
                remainingDevices.length === 0 &&
                remainingAccessories.length === 0 &&
                remainingServices.length === 0 ? (
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <HugeiconsIcon icon={Package01Icon} />
                      </EmptyMedia>
                      <EmptyTitle>No items available to return</EmptyTitle>
                      <EmptyDescription>
                        No returnable quantity remains on this invoice.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ) : null}
                {remainingDevices.map((line) => {
                  const identity = original.data?.lines.find(
                    (item) =>
                      item.line_kind === "device" &&
                      item.device_id === line.device_id
                  )?.identity
                  const device = (devices.data ?? []).find(
                    (row) => row.id === line.device_id
                  )
                  const ident =
                    device?.identifiers.map((item) => item.value).join(" / ") ??
                    ""
                  const variant = (variants.data ?? []).find(
                    (row) => row.id === device?.variant_id
                  )
                  const label = identity?.recorded_at_posting
                    ? [
                        identity.sku || "SKU unavailable",
                        postedItemName(identity, "Device name unavailable"),
                        [
                          ...(identity.imeis ?? []),
                          identity.serial
                            ? `${identity.serial}${identity.serial_manufacturer_scope ? ` (${identity.serial_manufacturer_scope})` : ""}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" / ") || "Identifiers unavailable",
                      ].join(" · ")
                    : `${[variant ? `${variant.sku} ${variant.name}` : "Device", ident].filter(Boolean).join(" · ")} · Current identity (not recorded at posting)`
                  const fieldId = `sr-dev-${line.device_id}`
                  const checked = selectedDevices.includes(line.device_id)
                  return (
                    <Field key={line.device_id} orientation="horizontal">
                      <Checkbox
                        id={fieldId}
                        checked={checked}
                        onCheckedChange={(next) =>
                          setSelectedDevices((current) =>
                            next
                              ? [...current, line.device_id]
                              : current.filter((id) => id !== line.device_id)
                          )
                        }
                      />
                      <FieldLabel htmlFor={fieldId}>{label}</FieldLabel>
                    </Field>
                  )
                })}
                {remainingAccessories.map((line) => {
                  const identity = original.data?.lines.find(
                    (item) =>
                      item.line_kind === "accessory" &&
                      item.variant_id === line.variant_id
                  )?.identity
                  const variant = (variants.data ?? []).find(
                    (row) => row.id === line.variant_id
                  )
                  const name = identity?.recorded_at_posting
                    ? `${identity.sku || "SKU unavailable"} ${postedItemName(identity, "Accessory name unavailable")}`
                    : variant
                      ? `${variant.sku} ${variant.name}`
                      : "Accessory"
                  const unit = identity?.recorded_at_posting
                    ? identity.base_unit_symbol ||
                      identity.base_unit_name ||
                      "unit unavailable"
                    : variant?.base_unit_symbol
                  const inputId = `sr-acc-${line.variant_id}`
                  const hintId = `${inputId}-hint`
                  const errorId = `${inputId}-error`
                  const error = accessoryQuantityError(
                    line,
                    name,
                    accQty[line.variant_id]
                  )
                  return (
                    <Field key={line.variant_id}>
                      <FieldLabel htmlFor={inputId}>
                        {name} remaining {line.remaining}
                        {unit ? ` ${unit}` : ""}
                        {!identity?.recorded_at_posting
                          ? " · Current identity (not recorded at posting)"
                          : ""}
                      </FieldLabel>
                      <Input
                        id={inputId}
                        value={accQty[line.variant_id] ?? ""}
                        onChange={(event) =>
                          setAccQty((current) => ({
                            ...current,
                            [line.variant_id]: event.target.value,
                          }))
                        }
                        autoComplete="off"
                        inputMode="decimal"
                        placeholder="0"
                        aria-invalid={error ? true : undefined}
                        aria-describedby={
                          error ? `${hintId} ${errorId}` : hintId
                        }
                      />
                      <FieldDescription id={hintId}>
                        Return qty cannot exceed remaining {line.remaining}
                        {unit ? ` ${unit}` : ""}.
                      </FieldDescription>
                      {error ? (
                        <FieldError id={errorId}>{error}</FieldError>
                      ) : null}
                    </Field>
                  )
                })}
                {remainingServices.map((line) => {
                  const identity = original.data?.lines.find(
                    (item) =>
                      item.line_kind === "service" &&
                      item.service_id === line.service_id
                  )?.identity
                  const service = (services.data ?? []).find(
                    (row) => row.id === line.service_id
                  )
                  const fieldId = `sr-svc-${line.service_id}`
                  const checked = selectedServices.includes(line.service_id)
                  return (
                    <Field key={line.service_id} orientation="horizontal">
                      <Checkbox
                        id={fieldId}
                        checked={checked}
                        onCheckedChange={(next) =>
                          setSelectedServices((current) =>
                            next
                              ? [...current, line.service_id]
                              : current.filter((id) => id !== line.service_id)
                          )
                        }
                      />
                      <FieldLabel htmlFor={fieldId}>
                        {identity?.recorded_at_posting
                          ? identity.service_name || "Service name unavailable"
                          : (service?.name ?? "Service")}{" "}
                        remaining {line.remaining}
                        {!identity?.recorded_at_posting
                          ? " · Current identity (not recorded at posting)"
                          : ""}
                      </FieldLabel>
                    </Field>
                  )
                })}
                <p className="text-sm">Selected {selectedSummary}.</p>
              </section>
            </StepPanel>
            <StepPanel step={1}>
              <section className="flex flex-col gap-5">
                <p className="text-sm text-muted-foreground">
                  Match the refund to the selected items.
                </p>
                <div className="flex items-center justify-between gap-4 border-b pb-3 text-base font-medium">
                  <span>Refund due</span>
                  {returnNet ? (
                    <MoneyText value={returnNet} />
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
              <section className="flex flex-col gap-5">
                <PostingReview
                  items={[
                    {
                      label: "Original",
                      value: original.data
                        ? original.data.doc_number
                        : "No invoice selected",
                    },
                    { label: "Selected", value: selectedSummary },
                    {
                      label: "Tender",
                      value: tenderTotal ? (
                        <MoneyText value={tenderTotal} />
                      ) : (
                        "invalid"
                      ),
                    },
                    {
                      label: "After posting",
                      value: "The return updates stock and accounting.",
                    },
                  ]}
                  warning={
                    !periodId || !originalId || selectedCount === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        {!periodId
                          ? "Open period required before post. "
                          : null}
                        {!originalId ? "Select an original invoice. " : null}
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
                {mutation.error ? <ErrorAlert error={mutation.error} /> : null}
                <p className="text-xs text-muted-foreground">
                  If posting fails, you can safely retry.
                </p>
              </section>
            </StepPanel>
          </StepFlow>
        </div>
      </FormSheet>
    </div>
  )
}
