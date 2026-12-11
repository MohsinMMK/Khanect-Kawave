import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { ArrowTurnBackwardIcon } from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "@/lib/toast"

import {
  blockRetainedPosting,
  useRetainedPostingGuard,
} from "@/components/command-palette/retained-posting-guard"
import { MoneyText } from "@/components/money-text"
import { PostingDateRows } from "@/components/posting-date-row"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import { RecordFieldSection, RecordSections } from "@/components/record-profile"
import { SettlementFields } from "@/components/settlement-fields"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { documentBalancesQueryKey } from "@/features/documents/document-query-keys"
import {
  fetchDevicesByIds,
  fetchDocument,
  fetchOpenPeriods,
  fetchServices,
  fetchVariants,
  postSaleReturn,
  previewSaleReturn,
} from "@/lib/api"
import { fetchDocumentBalances } from "@/lib/document-balances"
import { useOriginReturnDocuments } from "@/lib/document-list"
import { newIdempotencyKey } from "@/lib/idempotency"
import { keepEnterFromPosting } from "@/lib/keep-enter-from-posting"
import { leftToReturnText } from "@/lib/line-identity"
import {
  displayQuantity,
  isQuantityString,
  isWholeQuantity,
  moneyAtLeast,
  moneyEqual,
  moneyPositive,
  quantityPositive,
  subMoney,
  sumMoney,
  zeroMoney,
} from "@/lib/money"
import { shopCurrency } from "@/lib/shop-location"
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
  returnAccessoryKey,
  remainingSaleDevices,
  remainingSaleServices,
  type RemainingSaleAccessory,
} from "@/lib/sale-return"
import { businessQueryKey } from "@/lib/session-runtime"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  settlementEntered,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import type { LineIdentityView } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useBusinessToday } from "@/lib/use-business-today"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"

type SaleReturnCommand = {
  idempotency_key: string
  period_id: string
  original_sale_id: string
  devices: { device_id: string }[]
  accessories: { variant_id: string; options_key?: string; quantity: string }[]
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
    return `${name}: Only ${displayQuantity(line.remaining)} can be returned`
  }
  return null
}

/** The sold line's options key, sent only for a line that had options. */
function returnOptionsKey(line: RemainingSaleAccessory) {
  return line.options_key ? { options_key: line.options_key } : {}
}

function postedItemName(identity: LineIdentityView, unavailable: string) {
  return (
    [...new Set([identity.product_name, identity.variant_name])]
      .filter(Boolean)
      .join(" ") || unavailable
  )
}

/**
 * Sale return in one sheet over the Invoices register: the invoice's
 * remaining items, date and refund, with the refund total and Save return in
 * the footer. `originalId` comes from the register's `returnFor` URL key: a
 * new value opens the sheet for that invoice with a fresh selection; closing
 * calls `onClose`, which removes it. An `exchange` fills the refund in and
 * goes on to Sell, where the new items are chosen and the difference shown.
 */
export function SaleReturnSheet({
  originalId: requestedOriginalId,
  exchange = false,
  onClose,
}: {
  /** The original invoice to return against; undefined keeps the sheet closed. */
  originalId: string | undefined
  /** The customer takes other items in their place. */
  exchange?: boolean
  onClose: () => void
}) {
  const open = Boolean(requestedOriginalId)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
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
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: open,
  })
  const [periodId, setPeriodId] = useState("")
  const [originalId, setOriginalId] = useState(requestedOriginalId ?? "")
  const [selectedDevices, setSelectedDevices] = useState<string[]>([])
  const [accQty, setAccQty] = useState<Record<string, string>>({})
  const [selectedServices, setSelectedServices] = useState<string[]>([])
  const [capError, setCapError] = useState<string | null>(null)
  const [showErrors, setShowErrors] = useState(false)
  const [enteredSettlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  // An exchange fills the refund in until staff change it.
  const [refundEdited, setRefundEdited] = useState(false)
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    newIdempotencyKey("sr")
  )
  // Returns save at the shop's business date; the server sets it.
  const transactionDate = useTransactionDate(periodId, {})
  const today = useBusinessToday({ enabled: open })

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
      setShowErrors(false)
      setSettlement(EMPTY_SETTLEMENT)
      setRefundEdited(false)
    }
  }

  const original = useQuery({
    queryKey: keys.document(originalId),
    queryFn: () => fetchDocument(originalId),
    enabled: Boolean(originalId),
  })
  // Only this sale's devices are looked up for their labels, so each is
  // named however many devices the shop holds.
  const saleDeviceIds = useMemo(
    () =>
      [
        ...new Set(
          (original.data?.lines ?? []).flatMap((line) =>
            line.line_kind === "device" && line.device_id
              ? [line.device_id]
              : []
          )
        ),
      ].sort(),
    [original.data]
  )
  const devices = useQuery({
    queryKey: keys.devices(`sale-return:${saleDeviceIds.join(",")}`),
    queryFn: ({ signal }) => fetchDevicesByIds(saleDeviceIds, signal),
    enabled: open && saleDeviceIds.length > 0,
  })
  // On account only lowers what the customer still owes on this invoice, so
  // it is offered only while the invoice has an open receivable; the server
  // refuses more than that.
  const originalBalances = useQuery({
    queryKey: documentBalancesQueryKey(originalId),
    queryFn: ({ signal }) => fetchDocumentBalances(originalId, signal),
    enabled: open && Boolean(originalId),
    retry: false,
  })
  const owedOnInvoice = sumMoney(
    (originalBalances.data?.balances ?? []).flatMap((balance) =>
      balance.entry_kind === "receivable" && moneyPositive(balance.open_amount)
        ? [balance.open_amount]
        : []
    )
  )
  const allowOnAccount = moneyPositive(owedOnInvoice)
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
      toast.success(`Return ${document.doc_number} saved.`)
      setIdempotencyKey(newIdempotencyKey("sr"))
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(
            "Return saved. Reload the page to see the latest details."
          )
      })
      if (exchange) {
        await navigate({
          to: "/sell",
          search: {
            replacementFor: originalId,
            customer: original.data?.party_id ?? undefined,
            exchange: document.id,
          },
        })
        return
      }
      await navigate({
        to: "/documents/$documentId",
        params: { documentId: document.id },
      })
    },
  })
  const postingLocked = mutation.isPending || uncertain
  // Closing, reopening or another invoice drops the last refusal, so the
  // next return does not show an earlier invoice's error.
  const { reset: resetMutation } = mutation
  useEffect(() => {
    resetMutation()
  }, [requestedOriginalId, resetMutation])
  const {
    markTouched: markPeriodTouched,
    reset: resetPeriod,
    isDefault: periodIsDefault,
  } = useDefaultPeriod({
    periods: periods.data,
    effectiveDate: today,
    value: periodId,
    onChange: setPeriodId,
    locked: postingLocked || !open,
  })
  // A new opening follows the date's period again, so an untouched sheet
  // never counts the last return's choice as a change.
  useEffect(() => {
    if (open) resetPeriod()
  }, [open, resetPeriod])

  function submitReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (mutation.isPending) return
    if (attemptedCommand.current) {
      mutation.mutate(attemptedCommand.current)
      return
    }
    setShowErrors(true)
    markPeriodTouched()
    if (!canPostReturn) return
    setCapError(null)
    const accessories = remainingAccessories.flatMap((line) => {
      const quantity = (accQty[returnAccessoryKey(line)] ?? "").trim()
      if (!quantity || !quantityPositive(quantity)) {
        return []
      }
      return [
        { variant_id: line.variant_id, ...returnOptionsKey(line), quantity },
      ]
    })
    for (const line of remainingAccessories) {
      const quantity = (accQty[returnAccessoryKey(line)] ?? "").trim()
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
      settlements: buildSettlements(settlement, allowOnAccount),
    }
    attemptedCommand.current = command
    mutation.mutate(command)
  }

  const selectedAccessoryCount = remainingAccessories.filter((line) =>
    quantityPositive((accQty[returnAccessoryKey(line)] ?? "").trim())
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
          const quantity = (accQty[returnAccessoryKey(line)] ?? "").trim()
          return quantityPositive(quantity)
            ? [
                {
                  variant_id: line.variant_id,
                  ...returnOptionsKey(line),
                  quantity,
                },
              ]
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
  // What is still owed comes off the invoice first; the rest goes out and
  // back in as cash, so the till ends with only the difference.
  const offAccount =
    returnNet && allowOnAccount
      ? moneyAtLeast(owedOnInvoice, returnNet)
        ? returnNet
        : owedOnInvoice
      : zeroMoney()
  const settlement: SettlementDraft =
    exchange && !refundEdited && returnNet
      ? {
          ...enteredSettlement,
          on_account: moneyPositive(offAccount) ? offAccount : "",
          cash: moneyEqual(returnNet, offAccount)
            ? ""
            : subMoney(returnNet, offAccount),
        }
      : enteredSettlement
  function changeSettlement(next: SettlementDraft) {
    // The till picks itself, which is not an edit of the refund.
    const { cash_session_id: nextTill, ...amounts } = next
    const edited = Object.entries(amounts).some(
      ([key, value]) => settlement[key as keyof typeof amounts] !== value
    )
    if (edited) setRefundEdited(true)
    setSettlement(
      edited || refundEdited
        ? next
        : { ...enteredSettlement, cash_session_id: nextTill }
    )
  }
  const tenderTotal = settlementsDraftTotal(settlement, allowOnAccount)
  const validReturnSelection =
    selectedDevices.every((id) =>
      remainingDevices.some((line) => line.device_id === id)
    ) &&
    remainingAccessories.every((line) => {
      const quantity = (accQty[returnAccessoryKey(line)] ?? "").trim()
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
  const refundMatches = Boolean(
    returnNet !== null &&
    (moneyEqual(returnNet, zeroMoney()) ||
      hasValidSettlements(settlement, allowOnAccount)) &&
    moneyEqual(tenderTotal ?? "", returnNet)
  )
  const canPostReturn = Boolean(
    validReturnSelection &&
    periodId &&
    originalId &&
    !priorReturnsQuery.isPending &&
    !priorReturnsQuery.isError &&
    selectedCount > 0 &&
    returnPreviewReady &&
    refundMatches
  )
  const noRemaining =
    Boolean(original.data) &&
    priorReturnsQuery.isSuccess &&
    remainingDevices.length === 0 &&
    remainingAccessories.length === 0 &&
    remainingServices.length === 0

  const itemRows = (
    <ul className="flex min-w-0 flex-col divide-y">
      {remainingDevices.map((line) => {
        const identity = original.data?.lines.find(
          (item) =>
            item.line_kind === "device" && item.device_id === line.device_id
        )?.identity
        const device = (devices.data ?? []).find(
          (row) => row.id === line.device_id
        )
        const ident =
          device?.identifiers.map((item) => item.value).join(" / ") ?? ""
        const variant = (variants.data ?? []).find(
          (row) => row.id === device?.variant_id
        )
        const label = identity?.recorded_at_posting
          ? [
              identity.sku || "Item code unavailable",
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
          : [variant ? `${variant.sku} ${variant.name}` : "Device", ident]
              .filter(Boolean)
              .join(" · ")
        const fieldId = `sr-dev-${line.device_id}`
        return (
          <li
            key={line.device_id}
            className="flex min-w-0 items-center gap-3 py-2 first:pt-0"
          >
            <Checkbox
              id={fieldId}
              checked={selectedDevices.includes(line.device_id)}
              onCheckedChange={(next) =>
                setSelectedDevices((current) =>
                  next
                    ? [...current, line.device_id]
                    : current.filter((id) => id !== line.device_id)
                )
              }
            />
            <label htmlFor={fieldId} className="min-w-0 flex-1 text-sm">
              {label}
            </label>
          </li>
        )
      })}
      {remainingAccessories.map((line, index) => {
        const identity = original.data?.lines.find(
          (item) =>
            item.line_kind === "accessory" &&
            item.variant_id === line.variant_id &&
            (item.identity?.options_key ?? "") === (line.options_key ?? "")
        )?.identity
        const variant = (variants.data ?? []).find(
          (row) => row.id === line.variant_id
        )
        const name = identity?.recorded_at_posting
          ? `${identity.sku || "Item code unavailable"} ${postedItemName(identity, "Accessory name unavailable")}`
          : variant
            ? `${variant.sku} ${variant.name}`
            : "Accessory"
        const unit = identity?.recorded_at_posting
          ? identity.base_unit_symbol || identity.base_unit_name
          : variant?.base_unit_symbol
        const inputId = line.options_key
          ? `sr-acc-${line.variant_id}-${index}`
          : `sr-acc-${line.variant_id}`
        const errorId = `${inputId}-error`
        const error = accessoryQuantityError(
          line,
          name,
          accQty[returnAccessoryKey(line)]
        )
        return (
          <li
            key={returnAccessoryKey(line)}
            className="flex min-w-0 flex-col gap-1 py-2 first:pt-0"
          >
            <div className="flex min-w-0 items-center gap-3">
              <label htmlFor={inputId} className="min-w-0 flex-1 text-sm">
                <span className="block truncate">{name}</span>
                {line.options?.length ? (
                  <span className="block truncate text-muted-foreground">
                    {line.options.map((option) => option.name).join(", ")}
                  </span>
                ) : null}
                <span className="block text-muted-foreground">
                  {leftToReturnText(line.remaining, unit)}
                </span>
              </label>
              <Input
                id={inputId}
                className="w-24 shrink-0 text-end"
                value={accQty[returnAccessoryKey(line)] ?? ""}
                onKeyDown={keepEnterFromPosting}
                onChange={(event) =>
                  setAccQty((current) => ({
                    ...current,
                    [returnAccessoryKey(line)]: event.target.value,
                  }))
                }
                autoComplete="off"
                inputMode="decimal"
                placeholder="0"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
              />
            </div>
            {error ? <FieldError id={errorId}>{error}</FieldError> : null}
          </li>
        )
      })}
      {remainingServices.map((line) => {
        const identity = original.data?.lines.find(
          (item) =>
            item.line_kind === "service" && item.service_id === line.service_id
        )?.identity
        const service = (services.data ?? []).find(
          (row) => row.id === line.service_id
        )
        const fieldId = `sr-svc-${line.service_id}`
        return (
          <li
            key={line.service_id}
            className="flex min-w-0 items-center gap-3 py-2 first:pt-0"
          >
            <Checkbox
              id={fieldId}
              checked={selectedServices.includes(line.service_id)}
              onCheckedChange={(next) =>
                setSelectedServices((current) =>
                  next
                    ? [...current, line.service_id]
                    : current.filter((id) => id !== line.service_id)
                )
              }
            />
            <label htmlFor={fieldId} className="min-w-0 flex-1 text-sm">
              {identity?.recorded_at_posting
                ? identity.service_name || "Service name unavailable"
                : (service?.name ?? "Service")}{" "}
              · {leftToReturnText(line.remaining, null)}
            </label>
          </li>
        )
      })}
    </ul>
  )

  // Closing drops the selection (reopening starts afresh), so it asks first.
  const dirty =
    Boolean(periodId && !periodIsDefault) ||
    selectedDevices.length > 0 ||
    selectedServices.length > 0 ||
    Object.values(accQty).some((quantity) => quantity.trim() !== "") ||
    settlementEntered(enteredSettlement)

  return (
    <RecordAddSheet
      icon={ArrowTurnBackwardIcon}
      open={open}
      onOpenChange={(next) => {
        // A save that is pending or unconfirmed keeps the sheet open.
        if (next || blockRetainedPosting()) return
        onClose()
      }}
      title={`${exchange ? "Exchange" : "Return"} for ${original.data?.doc_number ?? "invoice"}`}
      description={
        exchange
          ? "Items coming back, then new ones in Sell"
          : "Items coming back"
      }
      keepMounted
      dirty={dirty}
      pending={postingLocked}
      form={{ onSubmit: submitReturn, noValidate: true }}
      footer={
        <RecordAddFooter
          summary={
            <>
              {exchange ? "Coming back" : "Refund"}{" "}
              {returnNet ? <MoneyText value={returnNet} /> : "—"}
            </>
          }
        >
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? (
              <>
                <Spinner data-icon="inline-start" />
                Saving…
              </>
            ) : uncertain ? (
              "Try again"
            ) : exchange ? (
              "Choose new items"
            ) : (
              "Save return"
            )}
          </Button>
        </RecordAddFooter>
      }
    >
      <fieldset disabled={postingLocked} className="m-0 min-w-0 border-0 p-0">
        <RecordSections>
          <RecordFieldSection title="Items">
            <div className="flex min-w-0 flex-col gap-3">
              {original.isPending || priorReturnsQuery.isPending ? (
                <LoadingBlock label="Loading invoice items" />
              ) : original.isError ? (
                <ErrorAlert
                  error={original.error}
                  title="Could not load the invoice"
                  onRetry={() => void original.refetch()}
                />
              ) : priorReturnsQuery.isError ? (
                <ErrorAlert
                  error={priorReturnsQuery.error}
                  title="Could not load earlier returns"
                  onRetry={() => void priorReturnsQuery.refetch()}
                />
              ) : noRemaining ? (
                <p className="text-sm text-muted-foreground">
                  Nothing left to return on this invoice.
                </p>
              ) : (
                itemRows
              )}
              {showErrors && selectedCount === 0 && !noRemaining ? (
                <FieldError>Choose at least one item.</FieldError>
              ) : null}
            </div>
          </RecordFieldSection>

          <RecordFieldSection title="Return">
            <PostingDateRows
              date={transactionDate}
              idPrefix="sr"
              pending={postingLocked}
              showErrors={showErrors}
              period={{
                value: periodId,
                onChange: (value) => {
                  markPeriodTouched()
                  setPeriodId(value)
                },
                periods: periods.data,
                automatic: periodIsDefault,
                error:
                  showErrors && !periodId
                    ? "Choose an open accounting period."
                    : null,
              }}
            />
          </RecordFieldSection>

          <RecordFieldSection
            title={exchange ? "Towards the new items" : "Refund"}
          >
            {usesLineEntitlements && selectedCount > 0 ? (
              returnPreview.isFetching || returnPreview.isPending ? (
                <LoadingBlock label="Checking return refund" />
              ) : returnPreview.isError ? (
                <ErrorAlert
                  error={returnPreview.error}
                  title="Could not check return refund"
                  retryLabel="Try refund check again"
                  onRetry={() => void returnPreview.refetch()}
                />
              ) : null
            ) : null}
            <SettlementFields
              value={settlement}
              onChange={changeSettlement}
              allowOnAccount={allowOnAccount}
              showCashSession
            />
            {showErrors && selectedCount > 0 && !refundMatches && returnNet ? (
              <FieldError>
                Refund must equal {shopCurrency()} {returnNet}.
              </FieldError>
            ) : null}
          </RecordFieldSection>

          {capError ? (
            <p role="alert" className="text-sm text-destructive">
              {capError}
            </p>
          ) : null}
          {uncertain ? (
            <p role="status" className="text-sm text-muted-foreground">
              {UNCERTAIN_OUTCOME_MESSAGE}
            </p>
          ) : null}
          {mutation.error ? <ErrorAlert error={mutation.error} /> : null}
        </RecordSections>
      </fieldset>
    </RecordAddSheet>
  )
}
