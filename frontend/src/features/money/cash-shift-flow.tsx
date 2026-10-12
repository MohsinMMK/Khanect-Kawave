import { useLayoutEffect, useRef } from "react"

import { PeriodField } from "@/components/period-field"
import { MoneyText } from "@/components/money-text"
import { RecordPanel } from "@/components/ui/record-panel"
import { StepContinue, StepFlow, StepPanel } from "@/components/step-flow"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { formatQar } from "@/lib/money"
import type { DailyReconciliation } from "@/lib/types"

import {
  differenceKind,
  plainAvailability,
  TILL_NOTE_VALUES,
  totalsByMethod,
} from "./cash-shift"
import type { MoneyCompletion } from "./money-model"

export function CashShiftSuccess({
  title,
  description,
  outcome,
  tillClose,
  nextLabel,
  onNext,
  onPrint,
}: {
  title: string
  description: string
  outcome: "opened" | "closed"
  tillClose?: MoneyCompletion["tillClose"]
  nextLabel: string
  onNext: () => void
  onPrint?: () => void
}) {
  const closed = outcome === "closed" && tillClose
  const headingRef = useRef<HTMLHeadingElement>(null)
  // The Open or Close button that had focus is gone. Move focus here so
  // keyboard users hear the result and can tab to the next action.
  useLayoutEffect(() => {
    headingRef.current?.focus()
  }, [title])
  return (
    <div className="flex flex-1 flex-col gap-4">
      <Alert role="status">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-sm font-medium outline-none"
        >
          {title}
        </h2>
        <AlertDescription>{description}</AlertDescription>
      </Alert>
      {closed ? (
        <div className="flex flex-col gap-4">
          <TillDifference
            expected={tillClose.expected}
            counted={tillClose.counted}
            difference={tillClose.difference}
          />
          <div className="flex flex-wrap gap-3 print:hidden">
            <Button type="button" variant="outline" onClick={onPrint}>
              Print
            </Button>
            <Button type="button" onClick={onNext}>
              {nextLabel}
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" onClick={onNext}>
          {nextLabel}
        </Button>
      )}
    </div>
  )
}

export function CloseTillFlow({
  counted,
  onCountedChange,
  noteCounts,
  onNoteCountsChange,
  closePeriod,
  onClosePeriodChange,
  closeStep,
  onCloseStepChange,
  closePeriodName,
  reconciliation,
  expectedCash,
  countedCash,
  difference,
  countedValid,
  reviewReady,
  reviewHint,
  canClose,
  closePending,
  lifecycleLocked,
  lifecycleError,
  showExpectedRetry,
  onClose,
  onRetryExpected,
}: {
  counted: string
  onCountedChange: (value: string) => void
  noteCounts: Record<string, string>
  onNoteCountsChange: (counts: Record<string, string>) => void
  closePeriod: string
  onClosePeriodChange: (period: string) => void
  closeStep: number
  onCloseStepChange: (step: number) => void
  closePeriodName?: string
  reconciliation?: DailyReconciliation
  expectedCash?: string
  countedCash: string | null
  difference: string | null
  countedValid: boolean
  reviewReady: boolean
  reviewHint?: string
  canClose: boolean
  closePending: boolean
  lifecycleLocked: boolean
  lifecycleError: string | null
  showExpectedRetry: boolean
  onClose: () => void
  onRetryExpected: () => void
}) {
  const locked = lifecycleLocked || closePending
  const noteInvalid = Object.entries(noteCounts).some(([value, count]) => {
    if (!TILL_NOTE_VALUES.includes(value as (typeof TILL_NOTE_VALUES)[number]))
      return false
    const trimmed = count.trim()
    return trimmed.length > 0 && !/^\d{1,6}$/.test(trimmed)
  })
  const methodTotals = reconciliation
    ? totalsByMethod(reconciliation.sources)
    : []

  return (
    <StepFlow
      steps={[
        {
          title: "Count cash",
          description: "Count the cash in the drawer.",
          // A frozen close stays on Close and print if the till list drops it.
          valid: locked || (countedValid && !noteInvalid),
          hint: noteInvalid
            ? "Enter a whole number of notes or coins."
            : "Enter the counted cash in QAR. Zero is allowed.",
          inlineNavigation: true,
        },
        {
          title: "Check the difference",
          description: "Compare the count with what should be in the drawer.",
          valid: locked || reviewReady,
          hint: reviewHint,
          inlineNavigation: true,
        },
        {
          title: "Close and print",
          description: "Save the count and close the till.",
          valid: true,
        },
      ]}
      pending={locked}
      step={closeStep}
      onStepChange={onCloseStepChange}
      finalAction={
        <Button
          type="button"
          disabled={closePending || (!lifecycleLocked && !canClose)}
          onClick={onClose}
        >
          {closePending ? (
            <>
              <Spinner data-icon="inline-start" />
              Closing…
            </>
          ) : (
            "Close and print"
          )}
        </Button>
      }
    >
      <StepPanel step={0}>
        <Field
          data-invalid={!countedValid && counted.trim() ? true : undefined}
        >
          <FieldLabel htmlFor="counted">Counted cash</FieldLabel>
          <Input
            id="counted"
            value={counted}
            disabled={locked}
            onChange={(event) => onCountedChange(event.target.value)}
            inputMode="decimal"
            autoComplete="off"
            aria-describedby="counted-hint"
          />
          <FieldDescription id="counted-hint">
            Amount in QAR. Zero is allowed.
          </FieldDescription>
          {!countedValid && counted.trim() ? (
            <FieldError>Enter the counted cash in QAR, 0 or more.</FieldError>
          ) : null}
        </Field>
        <Collapsible variant="guide-stage">
          <CollapsibleTrigger variant="guide-stage">
            Count notes and coins
          </CollapsibleTrigger>
          <CollapsibleContent variant="guide-stage">
            <FieldGroup density="compact" layout="responsive-two-column">
              {TILL_NOTE_VALUES.map((value) => (
                <Field key={value}>
                  <FieldLabel htmlFor={`till-note-${value}`}>
                    {formatQar(value)}
                  </FieldLabel>
                  <Input
                    id={`till-note-${value}`}
                    value={noteCounts[value] ?? ""}
                    disabled={locked}
                    onChange={(event) =>
                      onNoteCountsChange({
                        ...noteCounts,
                        [value]: event.target.value,
                      })
                    }
                    inputMode="numeric"
                    autoComplete="off"
                  />
                </Field>
              ))}
            </FieldGroup>
            <FieldDescription>
              Fills the counted amount. You can still type the total.
            </FieldDescription>
            {noteInvalid ? (
              <FieldError>Enter a whole number of notes or coins.</FieldError>
            ) : null}
          </CollapsibleContent>
        </Collapsible>
        <StepContinue>Continue</StepContinue>
      </StepPanel>
      <StepPanel step={1}>
        {expectedCash && countedCash && difference ? (
          <TillDifference
            expected={expectedCash}
            counted={countedCash}
            difference={difference}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            {reviewHint ?? "The expected cash is not available yet."}
          </p>
        )}
        {reconciliation ? (
          <>
            <section
              aria-label="Cash in this till"
              className="flex flex-col gap-3"
            >
              <h3 className="text-sm font-medium">Cash in this till</h3>
              <dl className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ["Starting cash", reconciliation.opening_cash],
                    ["Cash put in", reconciliation.cash_movements_in],
                    ["Cash taken out", reconciliation.cash_movements_out],
                    ["Cash received", reconciliation.cash_settlements_in],
                    ["Cash paid out", reconciliation.cash_settlements_out],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="mt-1">
                      <MoneyText value={value} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
            {methodTotals.length > 0 ? (
              <section
                aria-label="By payment method"
                className="flex flex-col gap-2"
              >
                <h3 className="text-sm font-medium">By payment method</h3>
                <ul className="flex flex-col gap-2 text-sm">
                  {methodTotals.map((row) => (
                    <li key={row.label}>
                      {row.label}
                      {row.shopWide ? " (shop-wide)" : ""}
                      {" · In "}
                      <MoneyText value={row.cashIn} />
                      {" · Out "}
                      <MoneyText value={row.cashOut} />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <section
              aria-label="Shop-wide card totals"
              className="flex flex-col gap-3"
            >
              <h3 className="text-sm font-medium">
                Card totals for the whole shop
              </h3>
              <p className="text-sm text-muted-foreground">
                Shop-wide, not cash counted in this till.
              </p>
              <dl className="grid gap-3 sm:grid-cols-3">
                {(
                  [
                    ["Collected", reconciliation.card_collected],
                    ["Paid out", reconciliation.card_settled],
                    ["Waiting for the bank", reconciliation.card_outstanding],
                  ] as const
                ).map(([label, amount]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="mt-1">
                      {amount.amount ? (
                        <MoneyText value={amount.amount} />
                      ) : (
                        plainAvailability(amount.status)
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          </>
        ) : showExpectedRetry ? (
          <Button type="button" variant="outline" onClick={onRetryExpected}>
            Retry
          </Button>
        ) : null}
        <fieldset disabled={locked}>
          <PeriodField
            id="close-period"
            value={closePeriod}
            onChange={onClosePeriodChange}
          />
        </fieldset>
        <StepContinue>Continue</StepContinue>
      </StepPanel>
      <StepPanel step={2}>
        {expectedCash && countedCash && difference ? (
          <TillDifference
            expected={expectedCash}
            counted={countedCash}
            difference={difference}
          />
        ) : null}
        <p className="text-sm">
          Accounting period: {closePeriodName ?? "Choose a period"}
        </p>
        <p className="text-sm text-muted-foreground">
          Closing saves this count. You can print the summary after it is saved.
        </p>
        {lifecycleError ? (
          <Alert variant="destructive">
            <AlertTitle>
              {lifecycleLocked
                ? "We couldn’t confirm the till action"
                : "Till action not done"}
            </AlertTitle>
            <AlertDescription>
              {lifecycleError}
              {lifecycleLocked
                ? " Try again — it won’t be saved twice."
                : " Go back, check the details, then try again."}
            </AlertDescription>
          </Alert>
        ) : null}
      </StepPanel>
    </StepFlow>
  )
}

function TillDifference({
  expected,
  counted,
  difference,
}: {
  expected: string
  counted: string
  difference: string
}) {
  const kind = differenceKind(difference)
  return (
    <section
      aria-label="Count compared with what should be in the till"
      className="flex flex-col gap-3"
    >
      <h3 className="text-sm font-medium">Expected, counted and difference</h3>
      <dl className="grid gap-3 sm:grid-cols-3">
        <RecordPanel variant="muted" padding="sm">
          <dt className="text-xs text-muted-foreground">Expected</dt>
          <dd className="mt-1">
            <MoneyText value={expected} />
          </dd>
        </RecordPanel>
        <RecordPanel variant="muted" padding="sm">
          <dt className="text-xs text-muted-foreground">Counted</dt>
          <dd className="mt-1">
            <MoneyText value={counted} />
          </dd>
        </RecordPanel>
        <RecordPanel variant="muted" padding="sm">
          <dt className="text-xs text-muted-foreground">Difference</dt>
          <dd className="mt-1">
            {kind.tone === "none" ? (
              "No difference"
            ) : kind.tone === "short" ? (
              <>
                Short <MoneyText value={kind.amount} />
              </>
            ) : (
              <>
                Over <MoneyText value={kind.amount} />
              </>
            )}
          </dd>
        </RecordPanel>
      </dl>
    </section>
  )
}
