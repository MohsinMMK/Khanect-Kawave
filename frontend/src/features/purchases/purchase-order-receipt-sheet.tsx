import { useState, type FormEvent } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Note01Icon,
  PackageReceiveIcon,
  Store01Icon,
  Task01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { toast } from "sonner"

import { AppSelect } from "@/components/app-select"
import { blockRetainedPosting } from "@/components/command-palette/retained-posting-guard"
import { DeviceIdentifierInput } from "@/components/device-identifier-input"
import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { PostingDateRows } from "@/components/posting-date-row"
import { ErrorAlert } from "@/components/query-state"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { SettlementFields } from "@/components/settlement-fields"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { fetchOpenPeriods, receivePurchaseOrder } from "@/lib/api"
import { useIdempotencyKey } from "@/lib/idempotency"
import {
  addMoney,
  allocateRemainingReceiptValue,
  displayQuantity,
  isQuantityString,
  isWholeQuantity,
  multiplyMoneyByQuantity,
  quantityGreater,
  quantityPositive,
  subMoney,
} from "@/lib/money"
import { utcToQatarWall } from "@/lib/qatar"
import { keys } from "@/lib/query-keys"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import type { PurchaseOrder, PurchaseOrderLine } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"

import type { ReceivedCount } from "./purchase-order-draft"
import { keepEnterFromPosting } from "@/lib/keep-enter-from-posting"

type ReceiptDeviceDraft = {
  local_id: string
  condition: "new" | "used" | "refurbished"
  identifier: string
  second_imei: string
  manufacturer_scope: string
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

/** What this line adds to the receipt at the confirmed price, or null. */
function receiptLineAmount(line: PurchaseOrderLine, quantity: string) {
  try {
    return line.pack_version_id
      ? allocateRemainingReceiptValue(
          subMoney(line.line_amount, line.received_line_amount ?? "0.00"),
          quantity,
          line.remaining_quantity
        )
      : multiplyMoneyByQuantity(line.unit_cost, quantity)
  } catch {
    return null
  }
}

/**
 * Receiving stock against a confirmed purchase order, as one record sheet:
 * the receipt rows (supplier, order, date and period, notes), the order
 * lines with the quantity received now, each device's IMEI or serial and
 * each batch, then the payment. Costs stay as confirmed on the order; the
 * footer shows the receipt total and one Receive stock button. Problems
 * with missing parts show after the first press.
 */
export function PurchaseOrderReceiptSheet({
  open,
  order,
  onOpenChange,
  onPosted,
}: {
  open: boolean
  order: PurchaseOrder
  onOpenChange: (open: boolean) => void
  onPosted: (order: PurchaseOrder, received: ReceivedCount[]) => void
}) {
  const queryClient = useQueryClient()
  const receiptKey = useIdempotencyKey("purchase-order-receipt")
  const openPeriods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
  })
  // A receipt posts at today's Qatar date; the date row only says so.
  const [today] = useState(() => utcToQatarWall(new Date()).slice(0, 10))
  const [submitted, setSubmitted] = useState(false)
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
  const transactionDate = useTransactionDate(periodId, {})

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
  const openLines = order.lines.filter(
    (line) => Number(line.remaining_quantity) > 0
  )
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
    const amount = receiptLineAmount(line, quantities[line.id] ?? "0")
    return amount ? addMoney(total, amount) : total
  }, "0.00")
  const settlementTotal = settlementsDraftTotal(settlement, true)
  const paymentMatches =
    hasValidSettlements(settlement, true) && settlementTotal === receiptTotal
  const settlementValid = Boolean(periodId) && paymentMatches

  const {
    markTouched: markPeriodTouched,
    reset: resetPeriodDefault,
    isDefault: periodIsDefault,
  } = useDefaultPeriod({
    periods: openPeriods.data,
    effectiveDate: today,
    value: periodId,
    onChange: setPeriodId,
  })

  // The cash session fills itself once cash is entered, and the automatic
  // period is not an entry, so neither counts alone.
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
    Boolean(periodId && !periodIsDefault) ||
    Boolean(memo.trim()) ||
    Boolean(
      settlement.cash.trim() ||
      settlement.card.trim() ||
      settlement.terminal_reference.trim() ||
      settlement.bank.trim() ||
      settlement.on_account.trim()
    )

  const problems = submitted
    ? {
        items:
          selectedLines.length === 0
            ? "Enter a quantity to receive on at least one line."
            : undefined,
        period: periodId ? null : "Choose an open accounting period.",
        payment: paymentMatches
          ? undefined
          : "The payments must add up to the receipt total.",
      }
    : { items: undefined, period: null, payment: undefined }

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
      toast.success("Receipt saved.")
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

  const { reset: resetMutation } = mutation

  function discard() {
    setSubmitted(false)
    setQuantities({})
    setLotCodes({})
    setLotExpiries({})
    setDevices({})
    setPeriodId("")
    resetPeriodDefault()
    setMemo("")
    setSettlement(EMPTY_SETTLEMENT)
    resetMutation()
  }

  function submitReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (event.target !== event.currentTarget) return
    if (posting) return
    setSubmitted(true)
    if (!identifiersValid || !settlementValid) return
    mutation.mutate()
  }

  const formBody = (
    <fieldset
      disabled={posting}
      className="m-0 min-w-0 border-0 p-0"
      onKeyDown={keepEnterFromPosting}
    >
      <RecordSections>
        <RecordFieldSection title="Receipt">
          <RecordFieldRow
            icon={Store01Icon}
            label="Supplier"
            htmlFor="receipt-supplier"
            labelWidth="wide"
          >
            <output id="receipt-supplier" className="flex min-h-9 items-center">
              {order.supplier_name}
            </output>
          </RecordFieldRow>
          <RecordFieldRow
            icon={Task01Icon}
            label="Order"
            htmlFor="receipt-order"
            labelWidth="wide"
          >
            <output id="receipt-order" className="flex min-h-9 items-center">
              {order.supplier_reference
                ? `${order.order_number} · ${order.supplier_reference}`
                : order.order_number}
            </output>
          </RecordFieldRow>
          {openPeriods.error ? (
            <ErrorAlert
              error={openPeriods.error}
              title="Accounting period status unavailable"
              recovery="Cannot load the accounting periods. Try again before saving."
              onRetry={() => void openPeriods.refetch()}
              isRetrying={openPeriods.isFetching}
            />
          ) : null}
          <PostingDateRows
            date={transactionDate}
            idPrefix="purchase-order-receipt"
            pending={posting}
            period={{
              value: periodId,
              onChange: (value) => {
                markPeriodTouched()
                setPeriodId(value)
              },
              periods: openPeriods.data,
              automatic: periodIsDefault,
              error: problems.period,
            }}
          />
          <RecordFieldRow
            icon={Note01Icon}
            label="Notes"
            htmlFor="purchase-order-receipt-memo"
            labelWidth="wide"
          >
            <Textarea
              id="purchase-order-receipt-memo"
              value={memo}
              maxLength={2000}
              onChange={(event) => setMemo(event.target.value)}
              placeholder="Optional receiving note"
            />
          </RecordFieldRow>
        </RecordFieldSection>

        <RecordFieldSection title="Items">
          <div className="flex min-w-0 flex-col gap-3">
            <div className="@container min-w-0">
              <Table>
                <caption className="sr-only">Order lines to receive</caption>
                <TableHeader className="@max-2xl:sr-only">
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead>Receive now</TableHead>
                    <TableHead>Remaining</TableHead>
                    <TableHead>Unit cost</TableHead>
                    <TableHead variant="records" numeric>
                      Amount
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {openLines.map((line) => {
                    const error = quantityErrors[line.id]
                    const quantity = quantities[line.id] ?? ""
                    const amount =
                      !error && quantityPositive(quantity)
                        ? receiptLineAmount(line, quantity)
                        : null
                    const helpId = `receipt-quantity-help-${line.id}`
                    const errorId = `receipt-quantity-error-${line.id}`
                    return (
                      <TableRow
                        key={line.id}
                        variant="line-item"
                        aria-invalid={error ? true : undefined}
                      >
                        <TableCell variant="line-item-identity">
                          <div className="flex min-w-0 flex-col gap-1">
                            <span className="font-medium">
                              {line.product_name} · {line.variant_name}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {line.sku}
                              {line.pack_symbol
                                ? ` · Ordered ${displayQuantity(line.transaction_quantity ?? "")} ${line.pack_symbol}; the confirmed price is shared across the units received.`
                                : ""}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell variant="line-item-quantity">
                          <Label
                            htmlFor={`receipt-quantity-${line.id}`}
                            variant="line-item"
                          >
                            Receive now
                            {line.base_unit_symbol
                              ? ` (${line.base_unit_symbol})`
                              : ""}
                          </Label>
                          <Input
                            id={`receipt-quantity-${line.id}`}
                            aria-invalid={Boolean(error)}
                            aria-describedby={`${helpId}${error ? ` ${errorId}` : ""}`}
                            inputMode="decimal"
                            autoComplete="off"
                            value={quantity}
                            onChange={(event) =>
                              updateQuantity(line, event.target.value)
                            }
                            placeholder="0"
                          />
                          {error ? (
                            <FieldError id={errorId}>{error}</FieldError>
                          ) : null}
                        </TableCell>
                        <TableCell variant="line-item-unit">
                          <span className="sr-only @max-2xl:not-sr-only @max-2xl:text-xs @max-2xl:text-muted-foreground">
                            Remaining{" "}
                          </span>
                          <span id={helpId} className="block">
                            <span className="sr-only">Up to </span>
                            {displayQuantity(line.remaining_quantity)}
                            {line.base_unit_symbol
                              ? ` ${line.base_unit_symbol}`
                              : ""}
                          </span>
                        </TableCell>
                        <TableCell variant="line-item-price">
                          <span className="sr-only @max-2xl:not-sr-only @max-2xl:text-xs @max-2xl:text-muted-foreground">
                            Unit cost{" "}
                          </span>
                          <span className="block">
                            <MoneyText value={line.unit_cost} />
                            {line.pack_symbol ? ` per ${line.pack_symbol}` : ""}
                          </span>
                        </TableCell>
                        <TableCell variant="line-item-amount">
                          <span className="sr-only @max-2xl:not-sr-only @max-2xl:mb-1 @max-2xl:text-xs @max-2xl:text-muted-foreground">
                            Amount{" "}
                          </span>
                          {amount ? <MoneyText value={amount} /> : "—"}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
            {imeiError ? (
              <p role="alert" className="text-sm text-destructive">
                {imeiError}
              </p>
            ) : null}
            {problems.items ? <FieldError>{problems.items}</FieldError> : null}
          </div>
        </RecordFieldSection>

        {selectedLines.length > 0 ? (
          <RecordFieldSection title="Devices and batches">
            <div className="flex min-w-0 flex-col gap-4">
              {selectedLines.map((line) => (
                <section
                  key={line.id}
                  aria-label={`${line.product_name} · ${line.variant_name}`}
                  className="flex min-w-0 flex-col gap-2"
                >
                  <p className="font-medium">
                    {line.product_name} · {line.variant_name}
                  </p>
                  {line.tracking_mode !== "serialized" ? (
                    <FieldGroup
                      density="compact"
                      className="grid @xl:grid-cols-2"
                    >
                      <Field>
                        <FieldLabel htmlFor={`receipt-lot-${line.id}`}>
                          Batch number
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
                          autoComplete="off"
                        />
                        <FieldDescription>
                          Needed when the item tracks batches.
                        </FieldDescription>
                      </Field>
                      <Field>
                        <FieldLabel htmlFor={`receipt-expiry-${line.id}`}>
                          Expiry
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
                        <FieldDescription>
                          Needed when the item tracks expiry.
                        </FieldDescription>
                      </Field>
                    </FieldGroup>
                  ) : (
                    activeDevices[line.id].map((device, index) => {
                      const kind = line.required_identifier_kind ?? "imei"
                      const identifierMissing =
                        submitted && !device.identifier.trim()
                      const scopeMissing =
                        submitted &&
                        kind === "serial" &&
                        !device.manufacturer_scope.trim()
                      const identifierErrorId = `receipt-identifier-error-${device.local_id}`
                      const scopeErrorId = `receipt-scope-error-${device.local_id}`
                      return (
                        <div key={device.local_id} className="border-t pt-3">
                          <FieldGroup
                            density="compact"
                            className="grid @xl:grid-cols-3"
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
                                  {
                                    value: "refurbished",
                                    label: "Refurbished",
                                  },
                                ]}
                              />
                            </Field>
                            <Field data-invalid={identifierMissing}>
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
                                invalid={identifierMissing}
                                describedBy={
                                  identifierMissing
                                    ? identifierErrorId
                                    : undefined
                                }
                                onChange={(identifier) =>
                                  updateDevice(line.id, device.local_id, {
                                    identifier,
                                  })
                                }
                              />
                              {identifierMissing ? (
                                <FieldError id={identifierErrorId}>
                                  {kind === "serial"
                                    ? "Enter the serial number."
                                    : "Enter the IMEI."}
                                </FieldError>
                              ) : null}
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
                            ) : (
                              <Field data-invalid={scopeMissing}>
                                <FieldLabel
                                  htmlFor={`receipt-scope-${device.local_id}`}
                                >
                                  Manufacturer
                                </FieldLabel>
                                <Input
                                  id={`receipt-scope-${device.local_id}`}
                                  value={device.manufacturer_scope}
                                  aria-invalid={scopeMissing}
                                  aria-describedby={
                                    scopeMissing ? scopeErrorId : undefined
                                  }
                                  onChange={(event) =>
                                    updateDevice(line.id, device.local_id, {
                                      manufacturer_scope: event.target.value,
                                    })
                                  }
                                />
                                {scopeMissing ? (
                                  <FieldError id={scopeErrorId}>
                                    Enter the manufacturer.
                                  </FieldError>
                                ) : null}
                              </Field>
                            )}
                          </FieldGroup>
                        </div>
                      )
                    })
                  )}
                </section>
              ))}
            </div>
          </RecordFieldSection>
        ) : null}

        <RecordFieldSection title="Payment">
          <div className="flex min-w-0 flex-col gap-3">
            <SettlementFields
              idPrefix="purchase-order-receipt"
              value={settlement}
              onChange={setSettlement}
              allowOnAccount
              showCashSession={Boolean(settlement.cash.trim())}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                Paid or owed <MoneyText value={settlementTotal ?? "0.00"} /> of{" "}
                <MoneyText value={receiptTotal} />
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setSettlement({
                    ...EMPTY_SETTLEMENT,
                    on_account: receiptTotal,
                  })
                }
              >
                Owe the supplier the full amount
              </Button>
            </div>
            {problems.payment ? (
              <FieldError>{problems.payment}</FieldError>
            ) : null}
          </div>
        </RecordFieldSection>

        {mutation.error ? (
          <ErrorAlert
            error={mutation.error}
            title="Not saved"
            recovery="Your entries are still here. Fix the problem shown, or reload the order if the remaining quantity changed."
          />
        ) : null}
      </RecordSections>
    </fieldset>
  )

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        // A receipt being saved keeps the sheet open.
        if (!next && blockRetainedPosting()) return
        // Problems shown for this visit clear when the sheet closes.
        if (!next) setSubmitted(false)
        onOpenChange(next)
      }}
      onDiscard={discard}
      dirty={dirty}
      pending={posting}
      title={`Receive ${order.order_number}`}
      description="Stock arriving on this order"
      headerLayout="record"
      titleLeading={
        <IconTile size="sm" className="size-8">
          <HugeiconsIcon
            icon={PackageReceiveIcon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      size="profile"
      contentSizing="fill"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
      form={{ onSubmit: submitReceipt, noValidate: true }}
      footer={
        <div className="flex w-full min-w-0 items-center justify-between gap-3">
          <span className="min-w-0 truncate text-sm text-muted-foreground">
            Total <MoneyText value={receiptTotal} />
          </span>
          <Button type="submit" disabled={posting}>
            {posting ? (
              <>
                <Spinner data-icon="inline-start" />
                Saving…
              </>
            ) : (
              "Receive stock"
            )}
          </Button>
        </div>
      }
    >
      {formBody}
    </FormSheet>
  )
}
