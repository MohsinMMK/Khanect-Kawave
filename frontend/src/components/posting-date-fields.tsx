import { Button } from "@/components/ui/button"
import { TransactionDateFields } from "@/components/transaction-date-fields"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import type { useTransactionDate } from "@/lib/use-transaction-date"

export function PostingDateFields({
  date,
  idPrefix,
  pending = false,
}: {
  date: ReturnType<typeof useTransactionDate>
  idPrefix: string
  pending?: boolean
}) {
  if (date.isPending) return <LoadingBlock label="Loading date rules" />
  return (
    <>
      {date.error ? (
        <ErrorAlert
          error={date.error}
          onRetry={() => void date.refresh()}
          recovery="The date rules are unavailable. Your changes are kept."
        />
      ) : null}
      <TransactionDateFields
        idPrefix={idPrefix}
        value={date.draft}
        onChange={date.setDraft}
        rules={date.rules}
        pending={pending}
      />
      {!date.error ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => void date.refresh()}
        >
          Refresh date rules
        </Button>
      ) : null}
    </>
  )
}

/** Keep a date rejection and chronological consequence visible at final review. */
export function PostingDateNotice({
  date,
}: {
  date: ReturnType<typeof useTransactionDate>
}) {
  const error = date.state.dateError || date.state.reasonError
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {error} Go back to the date details to check them; your changes are
        kept.
      </p>
    )
  if (date.rules?.canBackdate && !date.state.historical)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Saving with today’s date means you cannot enter an earlier date
        afterward.
      </p>
    )
  return null
}
