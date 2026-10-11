import { useEffect, useMemo, useRef, useState } from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { Package01Icon } from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"

import { useRetainedPostingGuard } from "@/components/command-palette/retained-posting-guard"
import { AppSelect } from "@/components/app-select"
import { FormSheet } from "@/components/form-sheet"
import { MoneyText } from "@/components/money-text"
import { PeriodField } from "@/components/period-field"
import { PostingReview } from "@/components/posting-review"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { SettlementFields } from "@/components/settlement-fields"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { Button } from "@/components/ui/button"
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
import { Spinner } from "@/components/ui/spinner"
import {
  fetchDevices,
  fetchDocument,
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
import { formatPostedOn } from "@/lib/posted-on"
import { isDefiniteRejection } from "@/lib/http"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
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
import { businessQueryKey } from "@/lib/session-runtime"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import type { LineIdentityView } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"

type SaleReturnCommand = {
  idempotency_key: string
  period_id: string
  original_sale_id: string
  devices: { device_id: string }[]
  accessories: { variant_id: string; quantity: string }[]
  services: { service_id: string; quantity: string | undefined }[]
  settlements: ReturnType<typeof buildSettlements>
}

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
    return `${name}: Accessory quantity can have up to 4 decimals`
  }
  if (line.stock_precision_class === "whole" && !isWholeQuantity(quantity)) {
    return `${name}: This accessory was sold in whole units, so enter a whole number`
  }
  if (qtyExceedsRemaining(quantity, line.remaining)) {
    return `${name}: Quantity is more than the remaining ${line.remaining} for that accessory`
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

/**
 * Guided sale return (Choose return items → Refund details → Review return)
 * in a FormSheet over the Invoices register. `originalId` comes from the
 * register's `returnFor` URL key: a new value opens the sheet for that
 * invoice with a fresh selection; closing calls `onClose`, which removes it.
 */
export function SaleReturnSheet({
  originalId: requestedOriginalId,
  onClose,
}: {
  /** The original invoice to return against; undefined keeps the sheet closed. */
  originalId: string | undefined
  onClose: () => void
}) {
  const open = Boolean(requestedOriginalId)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const parties = useQuery({ queryKey: keys.parties, queryFn: fetchParties })
  const variants = useQuery({
    queryKey: keys.variants,
    queryFn: () => fetchVariants(),
    enabled: open,
  })
  const services = useQuery({
    queryKey: keys.services,
    queryFn: fetchServices,
    enabled: open,
  })
  const devices = useQuery({
    queryKey: keys.devices("all"),
    queryFn: () => fetchDevices(),
    enabled: open,
  })
  const [periodId, setPeriodId] = useState("")
  const [originalId, setOriginalId] = useState(requestedOriginalId ?? "")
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
    enabled: open,
  })
  const returnPanel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() =>
      returnPanel.current?.querySelector<HTMLHeadingElement>("h2")?.focus()
    )
    return () => cancelAnimationFrame(frame)
  }, [open])

  // A newly requested invoice (or reopening) starts a fresh selection; the
  // selection is kept only while the same return stays open.
  const [previousRequest, setPreviousRequest] = useState<string | undefined>(
    requestedOriginalId
  )
  if (previousRequest !== requestedOriginalId) {
    setPreviousRequest(requestedOriginalId)
    if (requestedOriginalId) {
      setOriginalId(requestedOriginalId)
      setSelectedDevices([])
      setAccQty({})
      setSelectedServices([])
      setCapError(null)
      setSettlement(EMPTY_SETTLEMENT)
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

  // The exact command of the current attempt. After an unknown outcome
  // (lost response, malformed or unrecognised error) it stays frozen and
  // Retry resends it unchanged with the same key, so edits made meanwhile
  // can never post as a second return.
  const attemptedCommand = useRef<SaleReturnCommand | null>(null)
  const outcomeUnknown = useRef(false)
  const [uncertain, setUncertain] = useState(false)
  useRetainedPostingGuard(() => attemptedCommand.current !== null)

  const mutation = useMutation({
    mutationFn: postSaleReturn,
    onError: (error) => {
      const keepCommand = outcomeUnknown.current || !isDefiniteRejection(error)
      outcomeUnknown.current = keepCommand
      setUncertain(keepCommand)
      // A definite rejection committed nothing, so the command is released
      // for editing and the same key stays valid for the next attempt.
      if (!keepCommand) attemptedCommand.current = null
    },
    onSuccess: async (document) => {
      attemptedCommand.current = null
      outcomeUnknown.current = false
      setUncertain(false)
      toast.success(`Saved ${document.doc_number}`)
      setIdempotencyKey(newIdempotencyKey("sr"))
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

  function clearDependent(nextOriginalId: string) {
    setOriginalId(nextOriginalId)
    setSelectedDevices([])
    setAccQty({})
    setSelectedServices([])
    setCapError(null)
    setSettlement(EMPTY_SETTLEMENT)
  }

  function submitReturn() {
    if (mutation.isPending) return
    if (attemptedCommand.current) {
      mutation.mutate(attemptedCommand.current)
      return
    }
    if (!canPostReturn) {
      setCapError(
        "Choose an open accounting period, the original invoice, a returned item and a payment above zero"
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
        setCapError("Accessory quantity can have up to 4 decimals")
        return
      }
      if (
        line.stock_precision_class === "whole" &&
        !isWholeQuantity(quantity)
      ) {
        setCapError(
          "This accessory was sold in whole units, so enter a whole number"
        )
        return
      }
      if (qtyExceedsRemaining(quantity, line.remaining)) {
        setCapError(
          `Quantity is more than the remaining ${line.remaining} for that accessory`
        )
        return
      }
    }
    const command: SaleReturnCommand = {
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
    }
    attemptedCommand.current = command
    mutation.mutate(command)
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
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={`Return for ${original.data?.doc_number ?? "invoice"}`}
      description="Choose items and the refund, then check before saving."
      size="lg"
      pending={postingLocked}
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
              recovery="Your invoice and items are kept. Try the refund check again before continuing."
              retryLabel="Try refund check again"
              onRetry={() => void returnPreview.refetch()}
            />
          ) : null
        ) : null}
        <StepFlow
          pending={postingLocked}
          fill
          onClose={onClose}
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
                "Save return"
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
              hint: "Choose an accounting period, an invoice and valid return items.",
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
                "Check the selected invoice and refund before saving.",
            },
          ]}
        >
          <StepPanel step={0}>
            <section className="flex flex-col gap-5">
              <p className="text-sm text-muted-foreground">
                Choose quantities from the original invoice. Returned devices
                wait for inspection.
              </p>
              <FieldGroup density="compact" layout="responsive-two-column">
                <PeriodField
                  id="sr-period"
                  value={periodId}
                  onChange={setPeriodId}
                />
                <Field>
                  <FieldLabel htmlFor="sr-origin">Original invoice</FieldLabel>
                  <AppSelect
                    id="sr-origin"
                    value={originalId}
                    onChange={clearDependent}
                    placeholder="Saved sale"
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
                  for saved returns.
                </p>
              ) : (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <HugeiconsIcon icon={Package01Icon} />
                    </EmptyMedia>
                    <EmptyTitle>No invoice selected</EmptyTitle>
                    <EmptyDescription>
                      Choose a saved sale to see remaining devices, accessories,
                      and services.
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
                      identity.sku || "Product code unavailable",
                      postedItemName(identity, "Device name unavailable"),
                      [
                        ...(identity.imeis ?? []),
                        identity.serial
                          ? `${identity.serial}${identity.serial_manufacturer_scope ? ` (${identity.serial_manufacturer_scope})` : ""}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" / ") || "IMEI or serial number unavailable",
                    ].join(" · ")
                  : `${[variant ? `${variant.sku} ${variant.name}` : "Device", ident].filter(Boolean).join(" · ")} · Current details (not saved with the sale)`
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
                  ? `${identity.sku || "Product code unavailable"} ${postedItemName(identity, "Accessory name unavailable")}`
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
                        ? " · Current details (not saved with the sale)"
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
                      aria-describedby={error ? `${hintId} ${errorId}` : hintId}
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
                        ? " · Current details (not saved with the sale)"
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
                    label: "Payment",
                    value: tenderTotal ? (
                      <MoneyText value={tenderTotal} />
                    ) : (
                      "invalid"
                    ),
                  },
                  {
                    label: "After saving",
                    value:
                      "The return updates stock and what the customer is owed.",
                  },
                ]}
                warning={
                  !periodId || !originalId || selectedCount === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {!periodId
                        ? "Choose an open accounting period before saving. "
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
              {uncertain ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {UNCERTAIN_OUTCOME_MESSAGE}
                </p>
              ) : null}
              {mutation.error ? <ErrorAlert error={mutation.error} /> : null}
              <p className="text-xs text-muted-foreground">
                If saving fails, you can safely try again.
              </p>
            </section>
          </StepPanel>
        </StepFlow>
      </div>
    </FormSheet>
  )
}
