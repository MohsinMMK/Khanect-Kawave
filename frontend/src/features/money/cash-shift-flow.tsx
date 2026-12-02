import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react"

import { MoneyText } from "@/components/money-text"
import { RecordFieldRow, RecordFieldSection } from "@/components/record-profile"
import { RecordPanel } from "@/components/ui/record-panel"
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
import { formatMoney, zeroMoney } from "@/lib/money"
import type { DailyReconciliation } from "@/lib/types"

import {
  differenceKind,
  noteCountsInvalid,
  tillNoteValues,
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
  printOnShow = false,
  printReady = true,
  report,
}: {
  title: string
  description: string
  outcome: "opened" | "closed"
  tillClose?: MoneyCompletion["tillClose"]
  nextLabel: string
  onNext: () => void
  onPrint?: () => void
  /** Close and print: print the close summary once it is on screen. */
  printOnShow?: boolean
  /** False while the Z report loads, so the print waits for it. */
  printReady?: boolean
  /** The closed till's Z report, shown and printed under the count. */
  report?: ReactNode
}) {
  const closed = outcome === "closed" && tillClose
  const headingRef = useRef<HTMLHeadingElement>(null)
  const printed = useRef(false)
  useEffect(() => {
    if (!printOnShow || !closed || !printReady || printed.current) return
    printed.current = true
    onPrint?.()
  }, [printOnShow, closed, printReady, onPrint])
  // The Open or Close button that had focus is gone. Move focus here so
  // keyboard users hear the result and can tab to the next action.
  useLayoutEffect(() => {
    headingRef.current?.focus()
  }, [title])
  return (
    <div className="flex flex-1 flex-col gap-4">
      <Alert role="status">
        <AlertTitle>
          <h2 ref={headingRef} tabIndex={-1} className="outline-none">
            {title}
          </h2>
        </AlertTitle>
        <AlertDescription>{description}</AlertDescription>
      </Alert>
      {closed ? (
        <div className="flex flex-col gap-4">
          <TillDifference
            expected={tillClose.expected}
            counted={tillClose.counted}
            difference={tillClose.difference}
          />
          {report}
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

/**
 * Closing the till on one page: the count (with the optional note and coin
 * count), then what should be there and the difference, then the date rows
 * the caller passes in. The sheet's footer holds the one Close action.
 */
export function CloseTillBody({
  counted,
  onCountedChange,
  noteCounts,
  onNoteCountsChange,
  reconciliation,
  expectedCash,
  countedCash,
  difference,
  countedValid,
  reviewHint,
  locked,
  showExpectedRetry,
  onRetryExpected,
  children,
}: {
  counted: string
  onCountedChange: (value: string) => void
  noteCounts: Record<string, string>
  onNoteCountsChange: (counts: Record<string, string>) => void
  reconciliation?: DailyReconciliation
  expectedCash?: string
  countedCash: string | null
  difference: string | null
  countedValid: boolean
  reviewHint?: string
  locked: boolean
  showExpectedRetry: boolean
  onRetryExpected: () => void
  /** The date and accounting period rows. */
  children?: ReactNode
}) {
  const noteInvalid = noteCountsInvalid(noteCounts)
  const methodTotals = reconciliation
    ? totalsByMethod(reconciliation.sources)
    : []
  const countedError = !countedValid && counted.trim()
  const noteValues = tillNoteValues()

  return (
    <>
      <RecordFieldSection title="Count">
        <RecordFieldRow
          label="Counted cash"
          htmlFor="counted"
          invalid={Boolean(countedError)}
        >
          <Input
            id="counted"
            value={counted}
            disabled={locked}
            onChange={(event) => onCountedChange(event.target.value)}
            inputMode="decimal"
            autoComplete="off"
            placeholder={zeroMoney()}
            aria-invalid={Boolean(countedError)}
            aria-describedby={countedError ? "counted-error" : undefined}
          />
          {countedError ? (
            <FieldError id="counted-error">
              Enter the counted cash, 0 or more.
            </FieldError>
          ) : null}
        </RecordFieldRow>
        {noteValues ? (
          <Collapsible variant="guide-stage">
            <CollapsibleTrigger variant="guide-stage">
              Count notes and coins
            </CollapsibleTrigger>
            <CollapsibleContent variant="guide-stage">
              <FieldGroup density="compact" layout="responsive-two-column">
                {noteValues.map((value) => (
                  <Field key={value}>
                    <FieldLabel htmlFor={`till-note-${value}`}>
                      {formatMoney(value)}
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
        ) : null}
      </RecordFieldSection>
      <RecordFieldSection title="Difference">
        <div className="flex flex-col gap-4">
          {expectedCash && countedCash && difference ? (
            <TillDifference
              expected={expectedCash}
              counted={countedCash}
              difference={difference}
            />
          ) : countedValid && reviewHint ? (
            <p className="text-sm text-muted-foreground">{reviewHint}</p>
          ) : null}
          {!reconciliation && showExpectedRetry ? (
            <div>
              <Button type="button" variant="outline" onClick={onRetryExpected}>
                Retry expected cash
              </Button>
            </div>
          ) : null}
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
        </div>
      </RecordFieldSection>
      {children}
    </>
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
