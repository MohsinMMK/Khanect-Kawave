import { useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { Invoice01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { PostingDateRows } from "@/components/posting-date-row"
import { ErrorAlert } from "@/components/query-state"
import { RecordFieldSection, RecordSections } from "@/components/record-profile"
import { SettlementFields } from "@/components/settlement-fields"
import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { invoiceRecordLink } from "@/features/invoices/invoice-links"
import { qatarToday } from "@/features/invoices/invoice-terms"
import { displayQuantity } from "@/features/sales-documents/display-quantity"
import { fetchOpenPeriods, fulfillSalesWork } from "@/lib/api"
import { useIdempotencyKey } from "@/lib/idempotency"
import { isQuantityString } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  type SettlementDraft,
} from "@/lib/settlement"
import type {
  SalesWorkFulfillmentResult,
  SalesWorkItem,
  SalesWorkLine,
} from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"
import {
  fulfillmentSettlementMatches,
  fulfillmentTotal,
  fulfillmentValid,
} from "./quote-lines"

function openLines(work: SalesWorkItem): SalesWorkLine[] {
  return work.lines.filter((line) => Number(line.remaining_quantity) > 0)
}

function defaultQuantities(work: SalesWorkItem): Record<string, string> {
  return Object.fromEntries(
    openLines(work).map((line) => [
      line.id,
      line.kind === "device"
        ? displayQuantity(line.remaining_quantity)
        : line.remaining_quantity,
    ])
  )
}

/** What is left to invoice on the line, in money. */
function remainingAmount(line: SalesWorkLine): string {
  return (
    line.remaining_net_entitlement ?? line.remaining_amount ?? line.line_amount
  )
}

function quantityError(line: SalesWorkLine, raw: string | undefined) {
  const quantity = (raw ?? "").trim()
  if (!quantity) return null
  if (!isQuantityString(quantity))
    return "Enter a quantity with up to 4 decimals."
  if (Number(quantity) > Number(line.remaining_quantity))
    return `Up to ${displayQuantity(line.remaining_quantity)} remains on this order.`
  return null
}

/** Enter in a quantity box never saves the invoice. */
function stopEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === "Enter") event.preventDefault()
}

/**
 * Convert to invoice: one sheet that posts one fulfillment sale for an
 * accepted (or partly fulfilled) order: quantities (remaining filled in),
 * date and payment, with the invoice total and Save invoice in the footer.
 * This is the only step that reduces stock and posts the sale; a rejection
 * keeps every entry and the same request key.
 */
export function ConvertToInvoiceSheet({
  open,
  onOpenChange,
  work,
  onPosted,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  work: SalesWorkItem
  /** Receives the updated order after a committed posting. */
  onPosted: (result: SalesWorkFulfillmentResult) => Promise<void>
}) {
  const navigate = useNavigate()
  const fulfillmentKey = useIdempotencyKey("sales-work-fulfillment")
  const requestLock = useRef(false)
  const [draftVersion, setDraftVersion] = useState(work.version)
  const [quantities, setQuantities] = useState(() => defaultQuantities(work))
  const [periodId, setPeriodId] = useState("")
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const [showErrors, setShowErrors] = useState(false)
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: open,
  })
  // The order converts at today's Qatar date; the server sets it.
  const transactionDate = useTransactionDate(periodId, {})
  const [today] = useState(qatarToday)

  const fulfill = useMutation({
    mutationFn: () =>
      fulfillSalesWork(work.id, {
        idempotency_key: fulfillmentKey.key,
        expected_version: work.version,
        period_id: periodId,
        memo: "Sales order fulfillment",
        lines: work.lines
          .filter((line) => Number(quantities[line.id] ?? "0") > 0)
          .map((line) => ({
            work_line_id: line.id,
            quantity: quantities[line.id],
          })),
        settlements: buildSettlements(settlement, Boolean(work.party_id)),
      }),
    onSuccess: async (result) => {
      fulfillmentKey.rotate()
      setShowErrors(false)
      onOpenChange(false)
      toast.success(`Invoice ${result.document.doc_number} saved.`, {
        action: {
          label: "View invoice",
          onClick: () => void navigate(invoiceRecordLink(result.document.id)),
        },
      })
      await onPosted(result)
    },
    onSettled: () => {
      requestLock.current = false
    },
  })
  const posting = fulfill.isPending
  const { markTouched: markPeriodTouched, isDefault: periodIsDefault } =
    useDefaultPeriod({
      periods: periods.data,
      effectiveDate: today,
      value: periodId,
      onChange: setPeriodId,
      locked: posting || !open,
    })

  // A new order version (for example after this sheet posted) starts a
  // fresh draft from the new remaining quantities.
  if (draftVersion !== work.version && !posting) {
    setDraftVersion(work.version)
    setQuantities(defaultQuantities(work))
    setSettlement(EMPTY_SETTLEMENT)
  }

  const allowOnAccount = Boolean(work.party_id)
  const total = fulfillmentTotal(work, quantities)
  const settlementMatches = fulfillmentSettlementMatches(
    work,
    settlement,
    total
  )
  const lines = openLines(work)
  const quantitiesValid =
    Object.values(quantities).some((quantity) => Number(quantity) > 0) &&
    lines.every((line) => !quantityError(line, quantities[line.id]))
  const paymentValid =
    fulfillmentValid({
      selected: work,
      periodId,
      quantities,
      settlement,
      total,
    }) && settlementMatches

  function post(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setShowErrors(true)
    markPeriodTouched()
    if (requestLock.current || posting || !quantitiesValid || !paymentValid)
      return
    requestLock.current = true
    fulfill.mutate()
  }

  function close() {
    if (posting) return
    setShowErrors(false)
    onOpenChange(false)
  }

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
      title={
        work.status === "partially_fulfilled"
          ? "Invoice remaining"
          : "Convert to invoice"
      }
      description={`${work.work_number} · ${work.party_name ?? "Walk-in customer"}`}
      headerLayout="record"
      titleLeading={
        <IconTile size="sm" className="size-8">
          <HugeiconsIcon
            icon={Invoice01Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      size="profile"
      keepMounted
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
      pending={posting}
      form={{ onSubmit: post, noValidate: true }}
      footer={
        <div className="flex w-full min-w-0 items-center justify-between gap-3">
          <span className="min-w-0 truncate text-sm text-muted-foreground">
            Total <MoneyText value={total} />
          </span>
          <Button type="submit" disabled={posting}>
            {posting ? (
              <>
                <Spinner data-icon="inline-start" />
                Saving…
              </>
            ) : (
              "Save invoice"
            )}
          </Button>
        </div>
      }
    >
      <fieldset disabled={posting} className="m-0 min-w-0 border-0 p-0">
        <RecordSections>
          <RecordFieldSection title="Items">
            <ul className="flex min-w-0 flex-col divide-y">
              {lines.map((line) => {
                const error = quantityError(line, quantities[line.id])
                const id = `fulfill-${line.id}`
                return (
                  <li
                    key={line.id}
                    className="flex min-w-0 flex-col gap-1 py-2 first:pt-0"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <label htmlFor={id} className="min-w-0 flex-1 text-sm">
                        <span className="block truncate">{line.item_name}</span>
                        <span className="block text-muted-foreground">
                          Up to {displayQuantity(line.remaining_quantity)} ·{" "}
                          <MoneyText value={remainingAmount(line)} />
                        </span>
                      </label>
                      <Input
                        id={id}
                        className="w-24 shrink-0 text-end"
                        inputMode="decimal"
                        placeholder="0"
                        value={quantities[line.id] ?? ""}
                        aria-invalid={Boolean(error) || undefined}
                        aria-describedby={error ? `${id}-error` : undefined}
                        onKeyDown={stopEnter}
                        onChange={(event) =>
                          setQuantities((current) => ({
                            ...current,
                            [line.id]: event.target.value,
                          }))
                        }
                      />
                    </div>
                    {error ? (
                      <FieldError id={`${id}-error`}>{error}</FieldError>
                    ) : null}
                  </li>
                )
              })}
            </ul>
            {showErrors && !quantitiesValid ? (
              <FieldError>Enter at least one quantity.</FieldError>
            ) : null}
          </RecordFieldSection>

          <RecordFieldSection title="Invoice">
            <PostingDateRows
              date={transactionDate}
              idPrefix="sales-work"
              pending={posting}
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

          <RecordFieldSection title="Payment">
            <SettlementFields
              value={settlement}
              onChange={setSettlement}
              allowOnAccount={allowOnAccount}
              showCashSession
            />
            {showErrors && !settlementMatches ? (
              <FieldError>Payment must equal QAR {total}.</FieldError>
            ) : null}
          </RecordFieldSection>

          {fulfill.error ? (
            <ErrorAlert error={fulfill.error} title="Invoice not saved" />
          ) : null}
        </RecordSections>
      </fieldset>
    </FormSheet>
  )
}
