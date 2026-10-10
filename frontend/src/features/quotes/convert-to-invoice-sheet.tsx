import { useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"

import { FormSheet } from "@/components/form-sheet"
import { MoneyText } from "@/components/money-text"
import { PeriodField } from "@/components/period-field"
import { PostingReview } from "@/components/posting-review"
import { ErrorAlert } from "@/components/query-state"
import { SettlementFields } from "@/components/settlement-fields"
import { StepFlow, StepPanel } from "@/components/step-flow"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { displayQuantity } from "@/features/sales-documents/display-quantity"
import { PostedInvoiceActions } from "@/features/invoices/posted-invoice-actions"
import { fetchOpenPeriods, fulfillSalesWork } from "@/lib/api"
import { useIdempotencyKey } from "@/lib/idempotency"
import { isQuantityString } from "@/lib/money"
import { keys } from "@/lib/query-keys"
import {
  buildSettlements,
  EMPTY_SETTLEMENT,
  settlementsDraftTotal,
  type SettlementDraft,
} from "@/lib/settlement"
import type {
  SalesWorkFulfillmentResult,
  SalesWorkItem,
  SalesWorkLine,
} from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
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

function entitlementDescription(line: SalesWorkLine): string {
  return line.fulfillment_value_mode === "legacy_per_movement"
    ? "Legacy order: each movement uses historical per-movement rounding."
    : line.remaining_net_entitlement !== null &&
        line.remaining_net_entitlement !== undefined
      ? `Frozen net remaining: QAR ${line.remaining_net_entitlement}${line.fulfilled_net_entitlement ? ` · already fulfilled QAR ${line.fulfilled_net_entitlement}` : ""}`
      : `Frozen gross remaining: QAR ${line.remaining_amount ?? line.line_amount}`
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

/**
 * Convert to invoice: a guided sheet that posts one fulfillment sale for an
 * accepted (or partly fulfilled) order. Quantities → Payment → Review →
 * posted result. This is the only step that reduces stock and posts the
 * sale; a rejection keeps every entry and the same request key.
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
  const fulfillmentKey = useIdempotencyKey("sales-work-fulfillment")
  const requestLock = useRef(false)
  const [draftVersion, setDraftVersion] = useState(work.version)
  const [quantities, setQuantities] = useState(() => defaultQuantities(work))
  const [periodId, setPeriodId] = useState("")
  const [settlement, setSettlement] =
    useState<SettlementDraft>(EMPTY_SETTLEMENT)
  const [step, setStep] = useState(0)
  const [posted, setPosted] = useState<SalesWorkFulfillmentResult | null>(null)
  const successHeading = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (open && posted) successHeading.current?.focus()
  }, [open, posted])
  const periods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: open,
  })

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
      setPosted(result)
      await onPosted(result)
    },
    onSettled: () => {
      requestLock.current = false
    },
  })
  const posting = fulfill.isPending

  // A new order version (for example after this sheet posted) starts a
  // fresh draft from the new remaining quantities.
  if (draftVersion !== work.version && !posting) {
    setDraftVersion(work.version)
    setQuantities(defaultQuantities(work))
    setSettlement(EMPTY_SETTLEMENT)
    setStep(0)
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
  const selectedLines = work.lines.filter(
    (line) => Number(quantities[line.id] ?? "0") > 0
  )
  const periodName =
    periods.data?.find((period) => period.id === periodId)?.name ?? "—"
  const tendered = settlementsDraftTotal(settlement, allowOnAccount)

  function post() {
    if (requestLock.current || posting || !paymentValid) return
    requestLock.current = true
    fulfill.mutate()
  }

  function close() {
    if (posting) return
    onOpenChange(false)
    if (posted) {
      setPosted(null)
      fulfill.reset()
    }
  }

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
      title={
        posted
          ? "Invoice posted"
          : work.status === "partially_fulfilled"
            ? `Invoice remaining · ${work.work_number}`
            : `Convert ${work.work_number} to invoice`
      }
      description={
        posted
          ? "The invoice is saved. View it or return to the order."
          : "Choose quantities and payment, then review before posting."
      }
      size="lg"
      pending={posting}
      footer={null}
      showMobileClose={false}
    >
      {posted ? (
        <div className="flex flex-col gap-4">
          <Alert>
            <AlertTitle
              ref={successHeading}
              role="heading"
              aria-level={2}
              tabIndex={-1}
            >
              Invoice {posted.document.doc_number} posted
            </AlertTitle>
            <AlertDescription>
              Stock and accounting are posted.{" "}
              {posted.work_item.status === "fulfilled"
                ? "The order is fully invoiced."
                : "Remaining quantities stay open on the order."}
            </AlertDescription>
          </Alert>
          <PostedInvoiceActions document={posted.document}>
            <Button variant="outline" onClick={close}>
              Done
            </Button>
          </PostedInvoiceActions>
        </div>
      ) : (
        <div className="flex min-h-full flex-col gap-5">
          {fulfill.error ? (
            <div className="flex flex-col gap-2">
              <ErrorAlert error={fulfill.error} title="Invoice not posted" />
              <p className="text-sm text-muted-foreground">
                Your quantities and payment are kept. Review them and post
                again.
              </p>
            </div>
          ) : null}
          <StepFlow
            pending={posting}
            fill
            step={step}
            onStepChange={setStep}
            onClose={close}
            finalAction={
              <Button
                type="button"
                disabled={posting || !paymentValid}
                onClick={post}
              >
                {posting ? (
                  <>
                    <Spinner data-icon="inline-start" />
                    Posting…
                  </>
                ) : (
                  "Post invoice"
                )}
              </Button>
            }
            steps={[
              {
                title: "Quantities",
                description: "Choose what to invoice now.",
                valid: quantitiesValid,
                hint: "Enter at least one quantity within what remains.",
              },
              {
                title: "Payment",
                description: "Record how the invoice is settled.",
                valid: paymentValid,
                hint:
                  total === "0.00"
                    ? "Choose an open period."
                    : `Choose an open period and settle exactly QAR ${total}.`,
              },
              {
                title: "Review invoice",
                description: "Check the invoice before posting.",
              },
            ]}
          >
            <StepPanel step={0}>
              <p className="text-sm text-muted-foreground">
                Remaining quantities are filled in. Partial quantities stay open
                on the order.
              </p>
              <div className="grid gap-4">
                {lines.map((line) => {
                  const error = quantityError(line, quantities[line.id])
                  return (
                    <Field key={line.id} data-invalid={Boolean(error)}>
                      <FieldLabel htmlFor={`fulfill-${line.id}`}>
                        {line.item_name} · up to{" "}
                        {displayQuantity(line.remaining_quantity)}
                      </FieldLabel>
                      <FieldDescription>
                        {entitlementDescription(line)}
                      </FieldDescription>
                      <Input
                        id={`fulfill-${line.id}`}
                        inputMode="decimal"
                        placeholder="0"
                        value={quantities[line.id] ?? ""}
                        aria-invalid={Boolean(error) || undefined}
                        aria-describedby={
                          error ? `fulfill-${line.id}-error` : undefined
                        }
                        onChange={(event) =>
                          setQuantities((current) => ({
                            ...current,
                            [line.id]: event.target.value,
                          }))
                        }
                      />
                      {error ? (
                        <FieldError id={`fulfill-${line.id}-error`}>
                          {error}
                        </FieldError>
                      ) : null}
                    </Field>
                  )
                })}
              </div>
              <p className="text-sm">
                Invoice total <MoneyText value={total} />
              </p>
            </StepPanel>
            <StepPanel step={1}>
              <PeriodField
                id="sales-work-period"
                value={periodId}
                onChange={setPeriodId}
              />
              <p className="text-sm text-muted-foreground">
                The invoice is dated today in Qatar.
              </p>
              <SettlementFields
                value={settlement}
                onChange={setSettlement}
                allowOnAccount={allowOnAccount}
                showCashSession
              />
              {!settlementMatches && tendered !== "0.00" ? (
                <p className="text-sm text-destructive">
                  Settlement must equal QAR {total}.
                </p>
              ) : null}
            </StepPanel>
            <StepPanel step={2}>
              <PostingReview
                items={[
                  { label: "Order", value: work.work_number },
                  {
                    label: "Customer",
                    value: work.party_name ?? "Walk-in customer",
                  },
                  { label: "Period", value: periodName },
                  {
                    label: "Lines",
                    value: selectedLines
                      .map(
                        (line) =>
                          `${line.item_name} × ${displayQuantity(quantities[line.id] ?? "")}`
                      )
                      .join(", "),
                  },
                  {
                    label: "Invoice total",
                    value: <MoneyText value={total} />,
                  },
                  {
                    label: "Settled",
                    value: <MoneyText value={tendered ?? "0.00"} />,
                  },
                ]}
                warning={
                  <Alert>
                    <AlertTitle>Ready to post QAR {total}</AlertTitle>
                    <AlertDescription>
                      Posting creates the invoice, reduces stock and posts its
                      settlement and accounting entries. It cannot be edited
                      afterward.
                    </AlertDescription>
                  </Alert>
                }
              />
            </StepPanel>
          </StepFlow>
        </div>
      )}
    </FormSheet>
  )
}
