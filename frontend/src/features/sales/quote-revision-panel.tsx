import { QuoteArtifactsPanel } from "./quote-artifacts-panel"
import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ErrorAlert, LoadingBlock } from "@/components/query-state"
import { MoneyText } from "@/components/money-text"
import { ApiRequestError } from "@/lib/http"
import { businessQueryKey } from "@/lib/session-runtime"
import { useRetainedCommand } from "@/lib/use-retained-command"
import { newIdempotencyKey } from "@/lib/idempotency"
import {
  approveStaffQuote,
  fetchQuoteRevision,
  issueQuoteRevision,
  localDateTime,
  reviseQuote,
  sendQuote,
  type QuoteIssue,
  type QuoteRevisionCommand,
  type QuoteSend,
} from "@/lib/quote-approval"
import type { SalesWorkItem } from "@/lib/types"
import { QuoteSnapshotView } from "./quote-snapshot"
type Operation =
  | { kind: "issue"; body: QuoteIssue }
  | { kind: "accept" | "revise"; body: QuoteRevisionCommand }
  | { kind: "send"; revision: string; body: QuoteSend }
export function QuoteRevisionPanel({
  work,
  canApprove,
  canIssue,
  canSend,
  canExport,
  onChanged,
  onAvailability,
}: {
  work: SalesWorkItem
  canApprove: boolean
  canIssue: boolean
  canSend: boolean
  canExport: boolean
  onChanged: () => Promise<void>
  onAvailability: (availability: "frozen" | "legacy" | "unknown") => void
}) {
  const client = useQueryClient()
  const key = businessQueryKey(["quote-revision", work.id])
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchQuoteRevision(work.id, signal),
    enabled: work.status !== "draft",
    retry: false,
  })
  const quote = work.status === "draft" ? undefined : query.data
  const [expires, setExpires] = useState(() =>
    localDateTime(new Date(Date.now() + 7 * 86_400_000))
  )
  const [terms, setTerms] = useState("")
  const [reference, setReference] = useState("")
  const [priceAction, setPriceAction] = useState<"keep" | "refresh">("keep")
  const [reason, setReason] = useState("")
  const [email, setEmail] = useState("")
  const [name, setName] = useState("")
  const [action, setAction] = useState<
    "accept" | "revise" | "send" | "issue" | null
  >(null)
  const [notice, setNotice] = useState("")
  const [validation, setValidation] = useState<string | null>(null)
  const [paper, setPaper] = useState<"a4" | "a5" | "thermal">("a4")
  const command = useRetainedCommand(async (operation: Operation) => {
    if (operation.kind === "issue")
      return issueQuoteRevision(work.id, operation.body)
    if (operation.kind === "send")
      return sendQuote(work.id, operation.revision, operation.body)
    return operation.kind === "accept"
      ? approveStaffQuote(work.id, operation.body)
      : reviseQuote(work.id, operation.body)
  })
  useEffect(() => {
    if (quote) onAvailability("frozen")
    else if (
      work.status === "draft" ||
      (query.error instanceof ApiRequestError && query.error.status === 404)
    )
      onAvailability("legacy")
    else onAvailability("unknown")
  }, [quote, query.error, work.status, onAvailability])
  async function resultChanged(
    result: Awaited<ReturnType<typeof command.run>>
  ) {
    if (!result) return
    if ("delivery_status" in result)
      setNotice(
        `Delivery ${result.delivery_status}. Provider acceptance and inbox receipt are separate states.`
      )
    else if ("accepted_at" in result)
      setNotice(
        "Revision accepted. Use the existing fulfillment action to post the actual sale."
      )
    else if ("snapshot" in result) {
      client.setQueryData(key, result)
      setNotice("Detailed revision issued. No stock or accounting posted.")
    } else
      setNotice(
        "Revision reopened for a new reviewed offer. Earlier approval links are obsolete."
      )
    setAction(null)
    await client.invalidateQueries({
      queryKey: businessQueryKey(["quote-deliveries", work.id]),
    })
    try {
      await onChanged()
      if (!("snapshot" in result)) await query.refetch()
    } catch {
      setValidation(
        "The action was recorded, but the latest quotation could not be refreshed. Reload before another action."
      )
    }
  }
  async function confirm() {
    if (command.uncertain) {
      await resultChanged(await command.retry())
      return
    }
    setValidation(null)
    if (!action) return
    let operation: Operation
    if (action === "issue") {
      const date = new Date(expires)
      const revalidation =
        priceAction === "refresh"
          ? (work.refresh_revalidation_token ?? work.revalidation_token)
          : work.revalidation_token
      if (
        !Number.isFinite(date.getTime()) ||
        date.getTime() <= Date.now() ||
        !revalidation
      ) {
        setValidation(
          "Choose a future expiry and refresh the saved quote before issue."
        )
        return
      }
      operation = {
        kind: "issue",
        body: {
          idempotency_key: newIdempotencyKey("quote-issue"),
          expected_version: work.version,
          revalidation_token: revalidation,
          price_action: priceAction,
          expires_at: date.toISOString(),
          terms: terms.trim() || null,
          customer_reference: reference.trim() || null,
        },
      }
    } else {
      if (!quote) return
      if (action === "send") {
        const date = new Date(expires)
        if (
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
          !Number.isFinite(date.getTime()) ||
          date.getTime() <= Date.now() ||
          date.getTime() > new Date(quote.expires_at).getTime()
        ) {
          setValidation(
            "Enter the recipient email and a future link expiry within the quotation's validity."
          )
          return
        }
        operation = {
          kind: "send",
          revision: quote.revision_id,
          body: {
            idempotency_key: newIdempotencyKey("quote-send"),
            expected_version: quote.version,
            snapshot_hash: quote.snapshot_hash,
            recipient_email: email.trim(),
            recipient_name: name.trim() || null,
            expires_at: date.toISOString(),
            selection: { template: "detailed", template_version: 1, paper },
          },
        }
      } else {
        if (!reason.trim()) {
          setValidation("Record the reason for this action.")
          return
        }
        operation = {
          kind: action,
          body: {
            idempotency_key: newIdempotencyKey(`quote-${action}`),
            expected_version: quote.version,
            revision_id: quote.revision_id,
            snapshot_hash: quote.snapshot_hash,
            reason: reason.trim(),
          },
        }
      }
    }
    await resultChanged(await command.run(operation))
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Detailed quotation and approval</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex min-w-0 flex-col gap-4">
          {quote && query.isError ? (
            <ErrorAlert
              error={query.error}
              title="Latest quote state unavailable"
              onRetry={() => void query.refetch()}
            />
          ) : null}
          {work.status !== "draft" && query.isPending ? (
            <LoadingBlock label="Loading frozen quote revision" />
          ) : quote ? (
            <QuoteSnapshotView quote={quote} />
          ) : query.isError &&
            !(
              query.error instanceof ApiRequestError &&
              query.error.status === 404
            ) ? (
            <ErrorAlert
              error={query.error}
              title="Quote revision unavailable"
              onRetry={() => void query.refetch()}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {work.status === "draft"
                ? "Issue a frozen detailed revision from the saved draft. Customer contacts and agreed terms become historical facts; current profiles can change later."
                : "This legacy quote has no frozen approval revision. Its existing staff acceptance remains available."}
            </p>
          )}
          {quote && (canExport || canSend) ? (
            <QuoteArtifactsPanel
              key={`${quote.revision_id}:${quote.snapshot_hash}`}
              quote={quote}
              canExport={canExport}
              canReadHistory={canSend}
              onReload={async () => {
                const latest = await query.refetch()
                if (latest.error) throw latest.error
                if (!latest.data)
                  throw new Error("The quotation revision could not be loaded.")
                return latest.data
              }}
            />
          ) : null}
          {notice ? (
            <p role="status" className="text-sm">
              {notice}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {work.status === "draft" && canIssue ? (
              <Button
                disabled={work.has_availability_changes}
                onClick={() => setAction("issue")}
              >
                Prepare detailed quotation
              </Button>
            ) : null}
            {quote?.state === "pending" &&
            work.status === "issued" &&
            !query.isError ? (
              <>
                {canSend ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setExpires(localDateTime(new Date(quote.expires_at)))
                      setEmail(quote.snapshot.customer?.email ?? "")
                      setAction("send")
                    }}
                  >
                    Send approval link
                  </Button>
                ) : null}
                {canApprove ? (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setReason("")
                        setAction("accept")
                      }}
                    >
                      Review staff acceptance
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setReason("")
                        setAction("revise")
                      }}
                    >
                      Revise quotation
                    </Button>
                  </>
                ) : null}
              </>
            ) : null}
            {work.status !== "draft" ? (
              <Button
                variant="outline"
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                Refresh revision
              </Button>
            ) : null}
          </div>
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
                    ? "Issue detailed quotation"
                    : action === "send"
                      ? "Send quotation for approval"
                      : action === "accept"
                        ? "Accept this revision"
                        : "Revise this quotation"}
                </DialogTitle>
                <DialogDescription>
                  {action === "issue"
                    ? "Issue freezes the reviewed business, customer, lines and terms. It does not post stock or accounting."
                    : action === "send"
                      ? "Queue an email with this exact revision and PDF. A queued response does not mean the recipient has received it."
                      : action === "accept"
                        ? "Record staff acceptance of this immutable offer. Acceptance does not reserve stock, record payment or post a sale."
                        : "Reopen the work for a new revision. Old approval links become obsolete and a changed offer requires renewed acceptance."}
                </DialogDescription>
              </DialogHeader>
              {command.error ? (
                <ErrorAlert
                  error={command.error}
                  recovery={
                    command.needsReview
                      ? "Reload the revision and review the latest facts before another action."
                      : command.uncertain
                        ? "Retry retains the original action, fields and request key."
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
                      const latest = await query.refetch()
                      if (!latest.error) {
                        command.reviewed()
                        setAction(null)
                      }
                    } catch (failure) {
                      setValidation(
                        failure instanceof Error
                          ? failure.message
                          : "The latest quotation could not be loaded. Retry review."
                      )
                    }
                  }}
                >
                  Reload for review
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
                <FieldGroup density="form-compact">
                  {action === "issue" || action === "send" ? (
                    <Field>
                      <FieldLabel htmlFor="quote-expiry">
                        {action === "send"
                          ? "Approval link expires"
                          : "Valid until"}
                      </FieldLabel>
                      <Input
                        id="quote-expiry"
                        type="datetime-local"
                        value={expires}
                        onChange={(event) => setExpires(event.target.value)}
                      />
                    </Field>
                  ) : null}
                  {action === "issue" ? (
                    <>
                      <Field>
                        <FieldLabel htmlFor="quote-pricing">
                          Reviewed prices
                        </FieldLabel>
                        <NativeSelect
                          id="quote-pricing"
                          value={priceAction}
                          onChange={(event) => {
                            if (
                              event.target.value === "keep" ||
                              event.target.value === "refresh"
                            )
                              setPriceAction(event.target.value)
                          }}
                        >
                          <NativeSelectOption value="keep">
                            Keep captured prices
                          </NativeSelectOption>
                          {work.refresh_preview &&
                          work.refresh_revalidation_token ? (
                            <NativeSelectOption value="refresh">
                              Use refreshed prices
                            </NativeSelectOption>
                          ) : null}
                        </NativeSelect>
                      </Field>
                      <p className="text-sm">
                        Reviewed total:{" "}
                        <MoneyText
                          value={
                            (priceAction === "refresh"
                              ? work.refresh_preview?.net
                              : work.keep_preview?.net) ?? work.total
                          }
                        />
                      </p>
                      <Field>
                        <FieldLabel htmlFor="quote-reference">
                          Customer PO / reference (optional)
                        </FieldLabel>
                        <Input
                          id="quote-reference"
                          value={reference}
                          maxLength={500}
                          onChange={(event) => setReference(event.target.value)}
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="quote-terms">
                          Offered terms (optional)
                        </FieldLabel>
                        <Textarea
                          id="quote-terms"
                          value={terms}
                          maxLength={4000}
                          onChange={(event) => setTerms(event.target.value)}
                        />
                      </Field>
                    </>
                  ) : action === "send" ? (
                    <>
                      <Field>
                        <FieldLabel htmlFor="quote-recipient">
                          Recipient email
                        </FieldLabel>
                        <Input
                          id="quote-recipient"
                          type="email"
                          value={email}
                          maxLength={254}
                          onChange={(event) => setEmail(event.target.value)}
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="quote-recipient-name">
                          Recipient name (optional)
                        </FieldLabel>
                        <Input
                          id="quote-recipient-name"
                          value={name}
                          maxLength={256}
                          onChange={(event) => setName(event.target.value)}
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="quote-paper">PDF paper</FieldLabel>
                        <NativeSelect
                          id="quote-paper"
                          value={paper}
                          onChange={(event) => {
                            if (
                              ["a4", "a5", "thermal"].includes(
                                event.target.value
                              )
                            )
                              setPaper(event.target.value as typeof paper)
                          }}
                        >
                          <NativeSelectOption value="a4">A4</NativeSelectOption>
                          <NativeSelectOption value="a5">A5</NativeSelectOption>
                          <NativeSelectOption value="thermal">
                            80 mm thermal
                          </NativeSelectOption>
                        </NativeSelect>
                      </Field>
                    </>
                  ) : (
                    <Field>
                      <FieldLabel htmlFor="quote-reason">Reason</FieldLabel>
                      <Textarea
                        id="quote-reason"
                        value={reason}
                        maxLength={1000}
                        onChange={(event) => setReason(event.target.value)}
                      />
                    </Field>
                  )}
                </FieldGroup>
              </fieldset>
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
                  onClick={() => void confirm()}
                >
                  {command.pending
                    ? "Working…"
                    : command.uncertain
                      ? "Retry original request"
                      : action === "issue"
                        ? "Issue revision"
                        : action === "send"
                          ? "Queue approval email"
                          : action === "accept"
                            ? "Confirm acceptance"
                            : "Confirm revision"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </CardContent>
    </Card>
  )
}
