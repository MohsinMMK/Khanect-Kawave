import { useState, type FormEvent } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon } from "@hugeicons/core-free-icons"
import { toast } from "sonner"

import { FormSheet } from "@/components/form-sheet"
import { IconTile } from "@/components/icon-tile"
import { MoneyText } from "@/components/money-text"
import { PostingDateRows } from "@/components/posting-date-row"
import { ErrorAlert } from "@/components/query-state"
import { RecordFieldSection, RecordSections } from "@/components/record-profile"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { qatarToday } from "@/features/invoices/invoice-terms"
import { fetchOpenPeriods, reverseDocument } from "@/lib/api"
import { useIdempotencyKey } from "@/lib/idempotency"
import { keys, refreshAfterPosting } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"
import type { DocumentView } from "@/lib/types"
import { useBusinessMutation as useMutation } from "@/lib/use-business-mutation"
import { useDefaultPeriod } from "@/lib/use-default-period"
import { useTransactionDate } from "@/lib/use-transaction-date"

/**
 * Cancel an invoice (or undo another record) in one sheet: today's date in
 * the open period that holds it, and the one destructive button. The
 * original stays; the server adds a record that cancels it out and refuses
 * with its reason when a later payment, return or credit is in the way. A
 * failed save keeps the same request key, so trying again never posts twice.
 */
export function ReverseDocumentSheet({
  document,
  open,
  onOpenChange,
}: {
  document: DocumentView
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const isInvoice = document.doc_type === "sale"
  const reverseKey = useIdempotencyKey("rv")
  const [periodId, setPeriodId] = useState("")
  const [showErrors, setShowErrors] = useState(false)
  const openPeriods = useQuery({
    queryKey: keys.openPeriods,
    queryFn: fetchOpenPeriods,
    enabled: open,
  })
  // Cancelling records today; the server sets the date.
  const transactionDate = useTransactionDate(periodId, {})
  const [today] = useState(qatarToday)
  const {
    markTouched: markPeriodTouched,
    reset: resetPeriodDefault,
    isDefault: periodIsDefault,
  } = useDefaultPeriod({
    periods: openPeriods.data,
    effectiveDate: today,
    value: periodId,
    onChange: setPeriodId,
    locked: !open,
  })
  const done = isInvoice ? "Invoice cancelled" : "Undone"

  const reverse = useMutation({
    mutationFn: () =>
      reverseDocument(document.id, {
        idempotency_key: reverseKey.key,
        period_id: periodId,
      }),
    onSuccess: (result) => {
      toast.success(`${done}. Record ${result.doc_number} added.`)
      reverseKey.rotate()
      setShowErrors(false)
      setPeriodId("")
      resetPeriodDefault()
      onOpenChange(false)
      queryClient.setQueryData(keys.document(result.id), result)
      // Cancelling moves stock, balances and reports back, not only the
      // document registers.
      void refreshAfterPosting(queryClient).then((refreshed) => {
        if (!refreshed)
          toast.warning(`${done}. Reload the page to see the latest details.`)
      })
    },
  })

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setShowErrors(true)
    markPeriodTouched()
    if (reverse.isPending || !periodId) return
    reverse.mutate()
  }

  const total = document.render_document?.amounts.total

  return (
    <FormSheet
      open={open}
      onOpenChange={(next) => {
        if (next || !reverse.isPending) onOpenChange(next)
        // A closed sheet drops the last refusal, so reopening starts clean.
        if (!next && !reverse.isPending) {
          setShowErrors(false)
          reverse.reset()
        }
      }}
      title={isInvoice ? "Cancel invoice" : "Undo"}
      description={`${staffLabel(document.doc_type)} ${document.doc_number}`}
      headerLayout="record"
      titleLeading={
        <IconTile size="sm" className="size-8">
          <HugeiconsIcon
            icon={Cancel01Icon}
            aria-hidden="true"
            className="size-5"
          />
        </IconTile>
      }
      size="profile"
      mobileDrawerSize="tall"
      mobileClosePlacement="header"
      footerDensity="band"
      pending={reverse.isPending}
      form={{ onSubmit: save, noValidate: true }}
      footer={
        <div className="flex w-full min-w-0 items-center justify-between gap-3">
          <span className="min-w-0 truncate text-sm text-muted-foreground">
            {isInvoice && total ? (
              <>
                Cancels <MoneyText value={total} />
              </>
            ) : (
              `Cancels ${document.doc_number}`
            )}
          </span>
          <Button
            type="submit"
            variant="destructive"
            disabled={reverse.isPending}
          >
            {reverse.isPending ? (
              <>
                <Spinner data-icon="inline-start" />
                {isInvoice ? "Cancelling…" : "Undoing…"}
              </>
            ) : isInvoice ? (
              "Cancel invoice"
            ) : (
              "Undo"
            )}
          </Button>
        </div>
      }
    >
      <fieldset
        disabled={reverse.isPending}
        className="m-0 min-w-0 border-0 p-0"
      >
        <RecordSections>
          <RecordFieldSection title={isInvoice ? "Cancel" : "Undo"}>
            <PostingDateRows
              date={transactionDate}
              idPrefix="rev"
              pending={reverse.isPending}
              showErrors={showErrors}
              period={{
                value: periodId,
                onChange: (value) => {
                  markPeriodTouched()
                  setPeriodId(value)
                },
                periods: openPeriods.data,
                automatic: periodIsDefault,
                error:
                  showErrors && !periodId
                    ? "Choose an open accounting period."
                    : null,
              }}
            />
          </RecordFieldSection>
          {reverse.error ? (
            <ErrorAlert
              error={reverse.error}
              title={isInvoice ? "Invoice not cancelled" : "Not undone"}
            />
          ) : null}
        </RecordSections>
      </fieldset>
    </FormSheet>
  )
}
