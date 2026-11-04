import { useMemo, useRef, useState, type FormEvent } from "react"
import { DeliveryReturn01Icon } from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import {
  blockRetainedPosting,
  useRetainedPostingGuard,
} from "@/components/command-palette/retained-posting-guard"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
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
import { Checkbox } from "@/components/ui/checkbox"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { FieldError } from "@/components/ui/field"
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
import {
  fetchDevicesByIds,
  fetchDocument,
  fetchDocuments,
  fetchOpenPeriods,
  fetchVariants,
  postPurchaseReturn,
} from "@/lib/api"
import { useOriginReturnDocuments } from "@/lib/document-list"
import { isDefiniteRejection } from "@/lib/http"
import { useIdempotencyKey } from "@/lib/idempotency"
import {
  displayQuantity,
  isQuantityString,
  isWholeQuantity,
  moneyEqual,
  quantityPositive,
} from "@/lib/money"
import { UNCERTAIN_OUTCOME_MESSAGE } from "@/lib/plain-messages"
import {
  accessoryQtyExceedsRemaining,
  remainingPurchaseAccessories,
  remainingPurchaseDevices,
} from "@/lib/purchase-return"
import { shopToday } from "@/lib/qatar"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { selectedPurchaseReturnTotal } from "@/lib/return-preview"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  settlementEntered,
  hasValidSettlements,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"
import { keepEnterFromPosting } from "@/lib/keep-enter-from-posting"
import { leftToReturnText } from "@/lib/line-identity"

/**
 * A return to a supplier as one record sheet: the date, period and
 * original purchase, then what is left on that purchase (accessory
 * quantities and available devices) with the amount each returns, then
 * the refund. The footer shows the return total and one Save return
 * button; missing parts show after the first press. A save whose outcome
 * is unknown keeps the sheet open and retries the same command.
 */
export function SupplierReturnSheet({
  open,
  onOpenChange,
  initialOriginalId = "",
  onViewReturn,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialOriginalId?: string
  /** Opens the saved return in the host; defaults to its document page. */
  onViewReturn?: (id: string) => void
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [periodId, setPeriodId] = useState("")
  const [originalId, setOriginalId] = useState(initialOriginalId)
  const [selectedDevices, setSelectedDevices] = useState<string[]>([])
  const [accQty, setAccQty] = useState<Record<string, string>>({})
  const [submitted, setSubmitted] = useState(false)
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const returnKey = useIdempotencyKey("pr")
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
  })
  // A supplier return posts at today's Qatar date; the date row says so.
  const [today] = useState(shopToday)
  const transactionDate = useTransactionDate(periodId, {})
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
  // Only this purchase's devices are looked up, so one still in stock is
  // offered however many devices the shop holds.
  const purchaseDeviceIds = useMemo(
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
    queryKey: keys.devices(`purchase-return:${purchaseDeviceIds.join(",")}`),
    queryFn: ({ signal }) => fetchDevicesByIds(purchaseDeviceIds, signal),
    enabled: Boolean(original.data),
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
      (devices.data ?? [])
        .filter((row) => row.status === "available")
        .map((row) => row.id)
    )
  }, [original.data, priorReturns, devices.data, priorReturnsQuery.isSuccess])
  // The purchase lists hold the latest 200 of each kind; an older purchase
  // is returned from its own page.
  const originListCut =
    (purchases.data?.length ?? 0) >= 200 || (buybacks.data?.length ?? 0) >= 200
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
      toast.success("Return saved.")
      returnKey.rotate()
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(
            "Return saved. Reload the page to see the latest details."
          )
      })
      if (onViewReturn) {
        onViewReturn(document.id)
        return
      }
      await navigate({
        to: "/documents/$documentId",
        params: { documentId: document.id },
      })
    },
  })

  const postingLocked = mutation.isPending || uncertain
  const {
    markTouched: markPeriodTouched,
    reset: resetPeriod,
    isDefault: periodIsDefault,
  } = useDefaultPeriod({
    periods: periods.data,
    effectiveDate: today,
    value: periodId,
    onChange: setPeriodId,
    locked: postingLocked,
  })
  // The preselected purchase and automatic period are not edits. A save
  // that is pending or unconfirmed is held by the close guard instead.
  const dirty = Boolean(
    !postingLocked &&
    (originalId !== initialOriginalId ||
      selectedDevices.length > 0 ||
      Object.values(accQty).some((quantity) => quantity.trim()) ||
      settlementEntered(settlement) ||
      (periodId && !periodIsDefault))
  )
  const discardDraft = () => {
    setPeriodId("")
    resetPeriod()
    setOriginalId(initialOriginalId)
    setSelectedDevices([])
    setAccQty({})
    setSettlement(EMPTY_SETTLEMENT)
    setSubmitted(false)
    mutation.reset()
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
  const refundMatches = Boolean(
    hasValidSettlements(settlement, true) &&
    returnTotal &&
    moneyEqual(tenderTotal ?? "", returnTotal)
  )
  const canPostReturn = Boolean(
    validReturnSelection &&
    periodId &&
    originalId &&
    !priorReturnsQuery.isPending &&
    !priorReturnsQuery.isError &&
    selectedCount > 0 &&
    refundMatches
  )

  // Problems with missing parts show once Save return was pressed; invalid
  // quantities show beside their row as they are typed.
  const problems = submitted
    ? {
        period: periodId ? null : "Choose an open accounting period.",
        origin: originalId ? undefined : "Choose the original purchase.",
        items:
          originalId && selectedCount === 0
            ? "Choose at least one item to return."
            : undefined,
        refund:
          selectedCount > 0 && !refundMatches
            ? "The refund must add up to the return total."
            : undefined,
      }
    : { period: null, origin: undefined, items: undefined, refund: undefined }
  function submitReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (event.target !== event.currentTarget) return
    if (mutation.isPending) return
    if (attemptedCommand.current) {
      mutation.mutate(attemptedCommand.current)
      return
    }
    setSubmitted(true)
    if (!canPostReturn) return
    const accessories = remaining.flatMap((line) => {
      const quantity = (accQty[line.variant_id] ?? "").trim()
      if (!quantity || !quantityPositive(quantity)) {
        return []
      }
      return [{ variant_id: line.variant_id, quantity }]
    })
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

  const showLines = Boolean(original.data && priorReturnsQuery.isSuccess)
  const formBody = (
    <fieldset
      disabled={postingLocked}
      className="m-0 min-w-0 border-0 p-0"
      onKeyDown={keepEnterFromPosting}
    >
      <RecordSections>
        <RecordFieldSection title="Return">
          <PostingDateRows
            date={transactionDate}
            idPrefix="pr"
            pending={postingLocked}
            period={{
              value: periodId,
              onChange: (value) => {
                markPeriodTouched()
                setPeriodId(value)
              },
              periods: periods.data,
              automatic: periodIsDefault,
              error: problems.period,
            }}
          />
          <RecordFieldRow
            label="Original purchase"
            htmlFor="pr-origin"
            invalid={Boolean(problems.origin)}
          >
            <AppSelect
              id="pr-origin"
              value={originalId}
              onChange={(value) => {
                setOriginalId(value)
                setSelectedDevices([])
                setAccQty({})
                setSettlement(EMPTY_SETTLEMENT)
              }}
              placeholder="Saved purchase"
              options={originOptions}
              aria-invalid={problems.origin ? true : undefined}
              aria-describedby={problems.origin ? "pr-origin-error" : undefined}
            />
            {problems.origin ? (
              <FieldError id="pr-origin-error">{problems.origin}</FieldError>
            ) : null}
            {originListCut ? (
              <p className="text-xs text-muted-foreground">
                Only the latest purchases are listed. To return an older one,
                open it and choose Return.
              </p>
            ) : null}
          </RecordFieldRow>
        </RecordFieldSection>

        <RecordFieldSection title="Items">
          <div className="flex min-w-0 flex-col gap-3">
            {!originalId ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>No purchase chosen</EmptyTitle>
                  <EmptyDescription>
                    Choose the original purchase.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : original.isPending ? (
              <p className="text-sm text-muted-foreground">Loading purchase…</p>
            ) : original.isError ? (
              <ErrorAlert
                error={original.error}
                title="Could not load the purchase"
                onRetry={() => void original.refetch()}
              />
            ) : null}
            {original.data && priorReturnsQuery.isPending ? (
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
            {showLines &&
            (remaining.length > 0 || remainingDevices.length > 0) ? (
              <div className="@container min-w-0">
                <Table grid>
                  <caption className="sr-only">Items left to return</caption>
                  <TableHeader className="@max-2xl:sr-only">
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead>Return</TableHead>
                      <TableHead>Remaining</TableHead>
                      <TableHead variant="records" numeric>
                        Amount
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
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
                      const amount =
                        original.data &&
                        !invalid &&
                        quantityPositive(quantity.trim())
                          ? selectedPurchaseReturnTotal(
                              original.data,
                              [],
                              { [line.variant_id]: quantity },
                              priorReturns
                            )
                          : null
                      const errorId = `pr-acc-error-${line.variant_id}`
                      return (
                        <TableRow
                          key={line.variant_id}
                          variant="line-item"
                          aria-invalid={invalid ? true : undefined}
                        >
                          <TableCell variant="line-item-identity">
                            <div className="flex min-w-0 flex-col gap-1">
                              <span className="font-medium">{name}</span>
                              {sku ? (
                                <span className="text-xs text-muted-foreground">
                                  Item code {sku}
                                </span>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell variant="line-item-quantity">
                            <Label
                              htmlFor={`pr-acc-${line.variant_id}`}
                              variant="line-item"
                            >
                              Return quantity
                            </Label>
                            <Input
                              id={`pr-acc-${line.variant_id}`}
                              aria-label={`Return quantity for ${name}, ${leftToReturnText(line.remaining, unit)}`}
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
                                  : `Enter a valid quantity up to ${displayQuantity(line.remaining)}.`}
                              </FieldError>
                            ) : null}
                          </TableCell>
                          <TableCell variant="line-item-unit">
                            <span className="block">
                              {leftToReturnText(line.remaining, unit)}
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
                      const label = [
                        [sku, name].filter(Boolean).join(" "),
                        ident,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                      const fieldId = `pr-dev-${line.device_id}`
                      const checked = selectedDevices.includes(line.device_id)
                      const amount =
                        original.data && checked
                          ? selectedPurchaseReturnTotal(
                              original.data,
                              [line.device_id],
                              {},
                              priorReturns
                            )
                          : null
                      return (
                        <TableRow key={line.device_id} variant="line-item">
                          <TableCell variant="line-item-identity">
                            <div className="flex min-w-0 flex-col gap-1">
                              <span className="font-medium">{name}</span>
                              {sku ? (
                                <span className="text-xs text-muted-foreground">
                                  Item code {sku}
                                </span>
                              ) : null}
                              {ident ? (
                                <span className="text-xs break-all text-muted-foreground">
                                  {ident}
                                </span>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell variant="line-item-quantity">
                            <div className="flex min-h-9 items-center gap-2">
                              <Checkbox
                                id={fieldId}
                                aria-label={label}
                                checked={checked}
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
                              <Label htmlFor={fieldId} variant="line-item">
                                Return this device
                              </Label>
                            </div>
                          </TableCell>
                          <TableCell variant="line-item-unit">
                            <span className="block">Available</span>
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
            ) : null}
            {devices.isError ? (
              <ErrorAlert
                error={devices.error}
                title="Could not load the purchase's devices"
                onRetry={() => void devices.refetch()}
              />
            ) : null}
            {showLines &&
            devices.isSuccess &&
            remaining.length === 0 &&
            remainingDevices.length === 0 ? (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>Nothing left to return</EmptyTitle>
                </EmptyHeader>
              </Empty>
            ) : null}
            {problems.items ? <FieldError>{problems.items}</FieldError> : null}
          </div>
        </RecordFieldSection>

        <RecordFieldSection title="Refund">
          <div className="flex min-w-0 flex-col gap-3">
            <SettlementFields
              value={settlement}
              onChange={setSettlement}
              allowOnAccount
              showCashSession
            />
            <p className="text-sm text-muted-foreground">
              Refunded <MoneyText value={tenderTotal ?? "0.00"} /> of{" "}
              {returnTotal ? <MoneyText value={returnTotal} /> : "—"}
            </p>
            {problems.refund ? (
              <FieldError>{problems.refund}</FieldError>
            ) : null}
          </div>
        </RecordFieldSection>

        {uncertain ? (
          <p role="status" className="text-sm text-muted-foreground">
            We couldn't confirm this was saved. Try again — it won't be saved
            twice — before leaving.
          </p>
        ) : null}
        {mutation.error ? (
          <ErrorAlert error={mutation.error} title="Not saved" />
        ) : null}
      </RecordSections>
    </fieldset>
  )

  return (
    <RecordAddSheet
      icon={DeliveryReturn01Icon}
      open={open}
      onOpenChange={(next) => {
        // A save that is pending or unconfirmed keeps the sheet open.
        if (!next && blockRetainedPosting()) return
        onOpenChange(next)
      }}
      title="Return to supplier"
      description="Stock going back"
      keepMounted
      dirty={dirty}
      onDiscard={discardDraft}
      pending={mutation.isPending}
      form={{ onSubmit: submitReturn, noValidate: true }}
      footer={
        <RecordAddFooter
          summary={
            <>Total {returnTotal ? <MoneyText value={returnTotal} /> : "—"}</>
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
            ) : (
              "Save return"
            )}
          </Button>
        </RecordAddFooter>
      }
    >
      {formBody}
    </RecordAddSheet>
  )
}
