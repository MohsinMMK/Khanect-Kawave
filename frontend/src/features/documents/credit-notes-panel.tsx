import { useEffect, useRef, useState, type FormEvent } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { PeriodField } from "@/components/period-field"
import { MoneyText } from "@/components/money-text"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"
import { businessQueryKey } from "@/lib/session-runtime"
import {
  createCreditDraft,
  listCreditNotes,
  transitionCreditNote,
  type CreditDraft,
  type CreditNote,
} from "@/lib/credit-notes"
import { useRetainedCommand } from "@/lib/use-retained-command"
import { newIdempotencyKey } from "@/lib/idempotency"
import { moneyPositive, parseStaffMoney } from "@/lib/money"
import type { DocumentView } from "@/lib/types"
import { allowanceEligibilityReason } from "@/features/invoices/invoice-actions"
import { creditNotesQueryKey } from "./document-query-keys"
/**
 * Credit notes for items the customer keeps for a sale. The page's Actions menu opens
 * the proposal through `proposing`; a proposal opens with empty fields.
 */
export function CreditNotesPanel({
  document,
  reversed = false,
  proposing,
  onProposingChange,
}: {
  document: DocumentView
  reversed?: boolean
  proposing: boolean
  onProposingChange: (proposing: boolean) => void
}) {
  const client = useQueryClient()
  const query = useQuery({
    queryKey: creditNotesQueryKey(document.id),
    queryFn: ({ signal }) => listCreditNotes(document.id, signal),
    retry: false,
  })
  const [period, setPeriod] = useState("")
  const [reason, setReason] = useState("")
  const [disposition, setDisposition] =
    useState<CreditNote["disposition"]>("reduce_receivable")
  const [amounts, setAmounts] = useState<Record<number, string>>({})
  const [validation, setValidation] = useState<string | null>(null)
  const command = useRetainedCommand(createCreditDraft)
  const heading = useRef<HTMLHeadingElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const validLines =
    document.render_document?.lines.filter(
      (line) => line.net_amount !== null
    ) ?? []
  const ineligibleReason = allowanceEligibilityReason(document, reversed)
  const eligible = ineligibleReason === null
  const [open, setOpen] = useState(false)
  // Opening needs the current credit list; an open proposal stays open
  // through later refreshes so a retained command remains visible.
  const creating = proposing && eligible && (open || query.isSuccess)
  if (creating !== open) {
    // Each newly opened proposal starts empty; a retained command is kept.
    setOpen(creating)
    if (creating) {
      setAmounts({})
      setReason("")
      setPeriod("")
      setValidation(null)
    }
  }
  useEffect(() => {
    if (creating) {
      form.current?.scrollIntoView?.({ block: "nearest" })
      form.current
        ?.querySelector<HTMLElement>("#allowance-period")
        ?.focus({ preventScroll: true })
    }
  }, [creating])
  function setCreating(next: boolean) {
    onProposingChange(next)
    if (!next) heading.current?.focus({ preventScroll: true })
  }
  async function refresh() {
    const latest = await query.refetch()
    if (latest.error) throw latest.error
    await client.invalidateQueries({
      queryKey: businessQueryKey(["document-balances"]),
    })
    await client.invalidateQueries({ queryKey: businessQueryKey(["parties"]) })
    await client.invalidateQueries({ queryKey: businessQueryKey(["reports"]) })
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (command.uncertain) {
      if (await command.retry()) {
        setCreating(false)
        await refresh().catch(() => undefined)
      }
      return
    }
    const lines = Object.entries(amounts)
      .filter(([, value]) => value.trim())
      .map(([no, value]) => ({
        original_line_no: Number(no),
        amount: parseStaffMoney(value),
      }))
    if (
      !period ||
      !reason.trim() ||
      !lines.length ||
      lines.some((line) => !line.amount || !moneyPositive(line.amount))
    ) {
      setValidation(
        "Choose an open period, enter a reason and at least one credit amount above zero."
      )
      return
    }
    setValidation(null)
    const request: CreditDraft = {
      idempotency_key: newIdempotencyKey("allowance-draft"),
      period_id: period,
      original_sale_id: document.id,
      disposition,
      reason: reason.trim(),
      lines: lines.map((line) => ({
        original_line_no: line.original_line_no,
        amount: line.amount!,
      })),
    }
    if (await command.run(request)) {
      setCreating(false)
      await refresh().catch(() => undefined)
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2
            ref={heading}
            tabIndex={-1}
            className="outline-none"
            id="allowance-credits-heading"
          >
            Credit notes for items the customer keeps
          </h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Use a return for goods coming back. A credit note here lets the
            customer keep the items, does not change stock and gives no cash
            refund. The amount left to credit and what is still owed are checked
            before it is saved.
          </p>
          {query.isPending ? (
            <LoadingBlock label="Loading credit notes" />
          ) : query.isError ? (
            <ErrorAlert
              error={query.error}
              title="Credit notes unavailable"
              onRetry={() => void query.refetch()}
            />
          ) : query.data.rows.length ? (
            query.data.rows.map((note) => (
              <CreditRecord
                key={`${note.id}:${note.version}`}
                note={note}
                onChanged={refresh}
              />
            ))
          ) : (
            <p className="text-sm">No credit notes yet.</p>
          )}
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Refresh credit notes
          </Button>
          {query.data?.next_before_id ? (
            <p className="text-sm text-muted-foreground">
              More than 100 notes exist. This view shows the latest 100.
            </p>
          ) : null}
          {creating ? (
            <form
              ref={form}
              noValidate
              aria-label="New credit note"
              onSubmit={(event) => void submit(event)}
            >
              <FieldGroup density="form-compact">
                {command.error ? (
                  <ErrorAlert
                    error={command.error}
                    recovery={
                      command.needsReview
                        ? "Your entries are kept. Refresh the invoice and what is still owed before trying again."
                        : command.uncertain
                          ? "We couldn't confirm this was saved. Try again — it won't be saved twice."
                          : undefined
                    }
                  />
                ) : null}
                {command.needsReview ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={async () => {
                      try {
                        await refresh()
                        command.reviewed()
                      } catch {
                        // Keep the proposal until the latest credit list is available.
                      }
                    }}
                  >
                    Refresh and check
                  </Button>
                ) : null}
                {validation ? (
                  <p role="alert" className="text-sm text-destructive">
                    {validation}
                  </p>
                ) : null}
                <fieldset
                  disabled={command.frozen}
                  className="flex flex-col gap-4"
                >
                  <PeriodField
                    id="allowance-period"
                    value={period}
                    onChange={setPeriod}
                  />
                  <Field>
                    <FieldLabel htmlFor="allowance-disposition">
                      Credit goes to
                    </FieldLabel>
                    <NativeSelect
                      id="allowance-disposition"
                      value={disposition}
                      onChange={(event) => {
                        if (
                          event.target.value === "reduce_receivable" ||
                          event.target.value === "customer_credit"
                        )
                          setDisposition(event.target.value)
                      }}
                    >
                      <NativeSelectOption value="reduce_receivable">
                        Reduce what this invoice still owes
                      </NativeSelectOption>
                      <NativeSelectOption value="customer_credit">
                        Give the customer store credit
                      </NativeSelectOption>
                    </NativeSelect>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="allowance-reason">Reason</FieldLabel>
                    <Textarea
                      id="allowance-reason"
                      maxLength={500}
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                    />
                  </Field>
                  {validLines.map((line) => (
                    <Field key={line.line_no}>
                      <FieldLabel htmlFor={`allowance-${line.line_no}`}>
                        Line {line.line_no} ·{" "}
                        {line.identity.product_name ??
                          line.identity.service_name ??
                          "Recorded item"}{" "}
                        · original net <MoneyText value={line.net_amount!} />
                      </FieldLabel>
                      <Input
                        id={`allowance-${line.line_no}`}
                        inputMode="decimal"
                        aria-label={`Credit for line ${line.line_no}`}
                        value={amounts[line.line_no] ?? ""}
                        onChange={(event) =>
                          setAmounts({
                            ...amounts,
                            [line.line_no]: event.target.value,
                          })
                        }
                      />
                    </Field>
                  ))}
                </fieldset>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="submit"
                    disabled={command.pending || command.needsReview}
                  >
                    {command.pending
                      ? "Creating…"
                      : command.uncertain
                        ? "Try again"
                        : "Save credit note draft"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={command.frozen}
                    onClick={() => setCreating(false)}
                  >
                    Close
                  </Button>
                </div>
              </FieldGroup>
            </form>
          ) : null}
          {!eligible ? (
            <p className="text-sm text-muted-foreground">
              Needs a saved customer invoice with item amounts. For older
              invoices, use a return instead.
            </p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}
function CreditRecord({
  note,
  onChanged,
}: {
  note: CreditNote
  onChanged: () => Promise<void>
}) {
  const [action, setAction] = useState<"issue" | "cancel" | null>(null)
  const command = useRetainedCommand(
    (body: {
      action: "issue" | "cancel"
      idempotency_key: string
      expected_version: number
    }) =>
      transitionCreditNote(note.id, body.action, {
        idempotency_key: body.idempotency_key,
        expected_version: body.expected_version,
      })
  )
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">{note.status}</Badge>
        <MoneyText value={note.amount} />
        <span className="text-sm">
          {note.disposition === "reduce_receivable"
            ? "Reduces what the invoice owes"
            : "Store credit for the customer"}
        </span>
      </div>
      <p className="text-sm">{note.reason}</p>
      {note.issued_document_id ? (
        <Button
          variant="link"
          render={
            <Link
              to="/documents/$documentId"
              params={{ documentId: note.issued_document_id }}
            />
          }
        >
          Open credit note
        </Button>
      ) : null}
      {note.status === "draft" ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setAction("issue")}>
            Review and give
          </Button>
          <Button variant="outline" onClick={() => setAction("cancel")}>
            Cancel draft
          </Button>
        </div>
      ) : null}
      <Dialog
        open={Boolean(action)}
        onOpenChange={(open) => {
          if (!open && !command.frozen) setAction(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {action === "issue"
                ? "Give a credit note"
                : "Cancel credit note draft"}
            </DialogTitle>
            <DialogDescription>
              {action === "issue"
                ? "This gives the customer the credit, either against what they owe or as store credit. It does not return stock or give a cash refund. Once given, a credit note cannot be edited or cancelled."
                : "Cancelling changes no stock or money. The draft cannot be given afterwards."}
            </DialogDescription>
          </DialogHeader>
          <p>
            <MoneyText value={note.amount} /> ·{" "}
            {note.disposition === "reduce_receivable"
              ? "Reduces what the invoice owes"
              : "Store credit"}
          </p>
          {command.error ? (
            <ErrorAlert
              error={command.error}
              recovery={
                command.needsReview
                  ? "Close and reload the latest credit note before another action."
                  : command.uncertain
                    ? "We couldn't confirm this was saved. Try again — it won't be saved twice."
                    : undefined
              }
            />
          ) : null}
          {command.needsReview ? (
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  await onChanged()
                  command.reviewed()
                  setAction(null)
                } catch {
                  // Keep the conflict locked; the query exposes its refresh error.
                }
              }}
            >
              Reload credit note
            </Button>
          ) : null}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={command.frozen}
              onClick={() => setAction(null)}
            >
              Back
            </Button>
            <Button
              disabled={command.pending || command.needsReview}
              onClick={async () => {
                if (!action) return
                const result = command.uncertain
                  ? await command.retry()
                  : await command.run({
                      action,
                      expected_version: note.version,
                      idempotency_key: newIdempotencyKey(`allowance-${action}`),
                    })
                if (result) {
                  setAction(null)
                  await onChanged().catch(() => undefined)
                }
              }}
            >
              {command.pending
                ? "Working…"
                : command.uncertain
                  ? "Try again"
                  : action === "issue"
                    ? "Give credit"
                    : "Cancel credit note"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
