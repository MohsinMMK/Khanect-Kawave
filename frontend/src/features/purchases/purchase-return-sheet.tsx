import { useMemo, useRef, useState, type FormEvent } from "react"
import {
  DeliveryReturn01Icon,
  HashtagIcon,
  Money03Icon,
  Package01Icon,
} from "@hugeicons/core-free-icons"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "@/lib/toast"

import { AppSelect } from "@/components/app-select"
import {
  DatabaseMoneyCell,
  DatabaseQuantityCell,
  DatabaseReadCell,
} from "@/components/database/database-cells"
import { DatabaseLinesTable } from "@/components/database/database-lines-table"
import type { DatabaseColumn } from "@/components/database/database-model"
import {
  blockRetainedPosting,
  useRetainedPostingGuard,
} from "@/components/command-palette/retained-posting-guard"
import { RecordAddFooter, RecordAddSheet } from "@/components/record-add-sheet"
import { MoneyText } from "@/components/money-text"
import { PostingDateRows } from "@/components/posting-date-row"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import {
  RecordFieldRow,
  RecordFieldSection,
  RecordSections,
} from "@/components/record-profile"
import { SettlementFields } from "@/components/settlement-fields"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { DatabaseCellBox } from "@/components/ui/database"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { FieldError } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import {
  fetchDevicesByIds,
  fetchDocument,
  fetchDocuments,
  fetchOpenPeriods,
  fetchVariants,
  postPurchaseReturn,
} from "@/lib/api"
import { useOriginReturnDocuments } from "@/lib/document-list"
import { isCancelledDocument } from "@/lib/document-status"
import { isDefiniteRejection } from "@/lib/http"
import { useIdempotencyKey } from "@/lib/idempotency"
import {
  displayQuantity,
  formatMoney,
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
import { useBusinessToday } from "@/lib/use-business-today"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"
import { keepEnterFromPosting } from "@/lib/keep-enter-from-posting"
import { leftToReturnText } from "@/lib/line-identity"

const RETURN_LINES_STORAGE_KEY = "kawave.purchases.return-lines.views.v1"

/** A line left on the original purchase, as the return's lines show it. */
type ReturnLine =
  | {
      kind: "accessory"
      id: string
      variantId: string
      name: string
      sku: string | null
      /** Such as "2 ea left to return". */
      remainingText: string
      /** The return quantity as typed. */
      quantity: string
      /** Why the typed quantity cannot be returned. */
      problem: string | undefined
      amount: string | null
    }
  | {
      kind: "device"
      id: string
      deviceId: string
      name: string
      sku: string | null
      /** The device's IMEIs or serial number. */
      ident: string
      checkboxLabel: string
      checked: boolean
      amount: string | null
    }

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
  // A supplier return posts at the shop's business date; the date row says so.
  const today = useBusinessToday()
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
  // A cancelled purchase has nothing left to return, so it is not offered.
  const originOptions = [...(purchases.data ?? []), ...(buybacks.data ?? [])]
    .filter((row) => !isCancelledDocument(row))
    .map((row) => ({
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
  // What is left on the purchase, accessories then devices, each with the
  // amount its chosen return refunds. The lines table only draws them.
  const variantById = new Map(
    (variants.data ?? []).map((variant) => [variant.id, variant])
  )
  const deviceById = new Map(
    (devices.data ?? []).map((device) => [device.id, device])
  )
  const accessoryLines = remaining.map((line): ReturnLine => {
    const variant = variantById.get(line.variant_id)
    const posted = original.data?.lines.find(
      (row) =>
        row.line_kind === "accessory" && row.variant_id === line.variant_id
    )?.identity
    const name =
      [posted?.product_name, posted?.variant_name].filter(Boolean).join(" ") ||
      variant?.name ||
      "Accessory"
    const unit = posted?.base_unit_symbol ?? variant?.base_unit_symbol
    const quantity = accQty[line.variant_id] ?? ""
    const typed = quantity.trim()
    const wrongPrecision =
      line.stock_precision_class === "whole" &&
      isQuantityString(typed) &&
      !isWholeQuantity(typed)
    const invalid =
      Boolean(typed) &&
      (!isQuantityString(typed) ||
        wrongPrecision ||
        accessoryQtyExceedsRemaining(typed, line.remaining))
    return {
      kind: "accessory",
      id: `accessory:${line.variant_id}`,
      variantId: line.variant_id,
      name,
      sku: posted?.sku ?? variant?.sku ?? null,
      remainingText: leftToReturnText(line.remaining, unit),
      quantity,
      problem: invalid
        ? wrongPrecision
          ? "Use a whole quantity."
          : `Enter a valid quantity up to ${displayQuantity(line.remaining)}.`
        : undefined,
      amount:
        original.data && !invalid && quantityPositive(typed)
          ? selectedPurchaseReturnTotal(
              original.data,
              [],
              { [line.variant_id]: quantity },
              priorReturns
            )
          : null,
    }
  })
  const deviceLines = remainingDevices.map((line): ReturnLine => {
    const device = deviceById.get(line.device_id)
    const variant = device ? variantById.get(device.variant_id) : undefined
    const posted = original.data?.lines.find(
      (row) => row.device_id === line.device_id
    )?.identity
    const name =
      [posted?.product_name, posted?.variant_name].filter(Boolean).join(" ") ||
      variant?.name ||
      "Device"
    const sku = posted?.sku ?? variant?.sku ?? null
    const ident = posted?.imeis?.length
      ? posted.imeis.join(" / ")
      : posted?.serial ||
        device?.identifiers.map((item) => item.value).join(" / ") ||
        ""
    const checked = selectedDevices.includes(line.device_id)
    return {
      kind: "device",
      id: `device:${line.device_id}`,
      deviceId: line.device_id,
      name,
      sku,
      ident,
      checkboxLabel: [[sku, name].filter(Boolean).join(" "), ident]
        .filter(Boolean)
        .join(" · "),
      checked,
      amount:
        original.data && checked
          ? selectedPurchaseReturnTotal(
              original.data,
              [line.device_id],
              {},
              priorReturns
            )
          : null,
    }
  })
  const returnLines = [...accessoryLines, ...deviceLines]
  const returnLineColumns: DatabaseColumn<ReturnLine>[] = [
    {
      id: "item",
      label: "Item",
      icon: Package01Icon,
      width: 260,
      type: "text",
      noRules: true,
      title: true,
      value: (line) => line.name,
      cell: (line, wrapped) => {
        const details = [
          line.sku ? `Item code ${line.sku}` : "",
          line.kind === "device" ? line.ident : "",
        ]
          .filter(Boolean)
          .join(" · ")
        return (
          <DatabaseReadCell wrapped={wrapped}>
            <bdi className="truncate font-medium">{line.name}</bdi>
            {details ? (
              <span className="truncate text-muted-foreground">
                <bdi>{details}</bdi>
              </span>
            ) : null}
          </DatabaseReadCell>
        )
      },
    },
    {
      id: "quantity",
      label: "Return",
      // Where the line's required figure is entered: never hidden.
      locked: true,
      icon: DeliveryReturn01Icon,
      width: 130,
      type: "quantity",
      noRules: true,
      value: (line) =>
        line.kind === "accessory"
          ? line.quantity.trim() || null
          : line.checked
            ? "Return"
            : null,
      cell: (line) =>
        line.kind === "accessory" ? (
          <DatabaseQuantityCell
            id={`pr-acc-${line.variantId}`}
            label={`Return quantity for ${line.name}, ${line.remainingText}`}
            placeholder="0"
            value={line.quantity}
            onChange={(next) =>
              setAccQty((current) => ({
                ...current,
                [line.variantId]: next,
              }))
            }
          />
        ) : (
          <DatabaseCellBox>
            <Checkbox
              id={`pr-dev-${line.deviceId}`}
              aria-label={line.checkboxLabel}
              checked={line.checked}
              onCheckedChange={(next) =>
                setSelectedDevices((current) =>
                  next
                    ? [...current, line.deviceId]
                    : current.filter((id) => id !== line.deviceId)
                )
              }
            />
          </DatabaseCellBox>
        ),
    },
    {
      id: "remaining",
      label: "Remaining",
      icon: HashtagIcon,
      width: 170,
      type: "text",
      noRules: true,
      value: (line) =>
        line.kind === "accessory" ? line.remainingText : "Available",
      cell: (line) => (
        <DatabaseReadCell>
          {line.kind === "accessory" ? line.remainingText : "Available"}
        </DatabaseReadCell>
      ),
    },
    {
      id: "amount",
      label: "Amount",
      icon: Money03Icon,
      width: 130,
      type: "money",
      noRules: true,
      numeric: true,
      money: true,
      format: (value) => formatMoney(String(value)),
      value: (line) => (line.amount ? Number(line.amount) : null),
      cell: (line) => (
        <DatabaseMoneyCell label="Amount" value={line.amount ?? ""} />
      ),
    },
  ]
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
              <LoadingBlock label="Loading purchase" />
            ) : original.isError ? (
              <ErrorAlert
                error={original.error}
                title="Could not load the purchase"
                onRetry={() => void original.refetch()}
              />
            ) : null}
            {original.data && priorReturnsQuery.isPending ? (
              <LoadingBlock label="Loading prior returns" />
            ) : priorReturnsQuery.isError ? (
              <ErrorAlert
                error={priorReturnsQuery.error}
                title="Could not load prior returns"
                onRetry={() => void priorReturnsQuery.refetch()}
              />
            ) : null}
            {showLines && returnLines.length > 0 ? (
              <DatabaseLinesTable
                label="Items left to return"
                storageKey={RETURN_LINES_STORAGE_KEY}
                columns={returnLineColumns}
                rows={returnLines}
                rowId={(line) => line.id}
                rowLabel={(line) => line.name}
                errors={(line) =>
                  line.kind === "accessory"
                    ? { quantity: line.problem }
                    : undefined
                }
              />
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
